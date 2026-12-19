import { maxDaysForRegion } from "@/lib/regionTypicalDays";
import { NextRequest, NextResponse } from "next/server";
import { withApiErrorHandling } from "@/lib/server/apiHandler";
import { classifyVisit } from "@/lib/botUserAgent";
import { getCourseBrief, loadCourseMapInput, parseDays, renderCourseMapPng, TransientApiFailureError, UnsupportedRegionError } from "@/lib/server/courseBrief";
import { recordCourseMapRenderAfter } from "@/lib/server/courseMapRenderStats";
import { resolveRegionAlias, styleForRegion } from "@/lib/discoverData";

/**
 * 트레쥴 콘텐츠 API — 동선 지도 이미지 전용 엔드포인트. 작업지시서
 * 2026-09-05 "AutoPipeline 통합" §B-1/§D-2 반영: 블로그가 직접 지도
 * API를 부르면 지도 키가 파이프라인 쪽으로 새고 브랜딩도 제각각이
 * 되니, 트레쥴이 이미지를 만들어 하나의 URL로 내려준다.
 *
 * 작업지시서 2026-10-13 "긴급: Vercel Blob 한도 초과" — 지도는 Blob 에 저장하지 않고 이 라우트가 요청 때
 * 저장된 지도 입력(courseBrief.ts prepareCourseMaps)으로 Static Maps PNG 를 만들어 직접 응답한다.
 * Cache-Control s-maxage 30일 + ETag(지도 내용 해시)라 Vercel CDN 이 캐시하고, 코스가 같으면 재생성이 없다.
 *
 * 작업지시서 2026-12-03 "코스 지도 LCP" — 기본은 1200×630 PNG 그대로(블로그·OG·course-brief 소비처).
 * 코스 페이지만 `fmt=webp&w=640|828|1080[&q=30..60]` 로 같은 PNG 를 sharp 로 줄인 WebP 를 받는다(Next 이미지 최적화 캐시 MISS 회피).
 * 허용 형식·크기는 고정 목록뿐이고 그 밖 값은 조용히 기존 PNG — 캐시 키가 무한히 늘지 않는다. 변형마다 ETag 가 다르다.
 */
export const MAP_WEBP_WIDTHS = [640, 828, 1080] as const;
/** 작업지시서 2026-12-03 "코스 지도 WebP 크기" — 큰 폭은 품질을 낮춰 ≤ 60KB. q 없는 주소는 예전과 같은 품질 60(이미 CDN 에 캐시된 640·1080 응답 유지). */
export const MAP_WEBP_QUALITIES = [30, 35, 40, 45, 50, 60] as const;
export const MAP_WEBP_DEFAULT_QUALITY = 60;
/** v= 가 있는 지도 응답의 브라우저 캐시(1일). */
export const MAP_BROWSER_MAX_AGE_SECONDS = 86400;

/** fmt=webp 이고 w(·q)가 허용 목록이면 그 폭·품질, 아니면 null(기존 PNG). q 가 있는데 허용 밖이어도 null. */
export function parseWebpVariant(fmt: string | null, w: string | null, q: string | null = null): { width: (typeof MAP_WEBP_WIDTHS)[number]; quality: number; explicitQuality: boolean } | null {
  if (fmt !== "webp" || w == null) return null;
  const width = MAP_WEBP_WIDTHS.find((x) => String(x) === w);
  if (!width) return null;
  if (q == null) return { width, quality: MAP_WEBP_DEFAULT_QUALITY, explicitQuality: false };
  const quality = MAP_WEBP_QUALITIES.find((x) => String(x) === q);
  return quality ? { width, quality, explicitQuality: true } : null;
}

/** 앱 화면(계획·지도)이 여는 요청 — 브라우저 UA + Accept-Language 면 사람(user), 로봇·내부·그 밖은 해당 출처(작업지시서 2026-10-27). */
function visitSource(request: Request): "user" | "bot" | "internal" | "api" {
  const v = classifyVisit(request.headers.get("user-agent"), request.headers.get("accept-language"), "page");
  return v === "human" ? "user" : v;
}

export const dynamic = "force-dynamic";
export const maxDuration = 60; // course-brief와 동일(2026-09-06 §4-2로 60초 상향) — 캐시 미스 시 코스 생성+지도 생성을 처음부터 해야 할 수 있다.

/** WebP 변환 불가 시 같은 region·days·v·day 의 파라미터 없는 PNG 주소로 307(s-maxage=300). */
function pngFallbackRedirect(request: NextRequest, region: string, days: number, day: number | null, hash: string): NextResponse {
  const url = new URL(request.nextUrl.pathname, request.nextUrl.origin);
  url.searchParams.set("region", region);
  url.searchParams.set("days", String(days));
  const v = request.nextUrl.searchParams.get("v");
  url.searchParams.set("v", v ?? hash);
  if (day != null) url.searchParams.set("day", String(day));
  return new NextResponse(null, { status: 307, headers: { location: url.toString(), "cache-control": "public, s-maxage=300" } });
}

export const GET = withApiErrorHandling(async (request: NextRequest) => {
  const region = (request.nextUrl.searchParams.get("region") ?? "").trim().slice(0, 40);
  if (!region) return NextResponse.json({ error: "missing region" }, { status: 400 });
  // 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형 7일)" §1·§6 —
  // course-brief/route.ts와 같은 스타일별 상한 검사(styleForRegion 주석 참고).
  const days = parseDays(request.nextUrl.searchParams.get("days"));
  if (days == null) return NextResponse.json({ error: "days must be an integer from 1 to 7" }, { status: 400 });
  const style = styleForRegion(region);
  const maxDays = maxDaysForRegion(region);
  if (days > maxDays) {
    return NextResponse.json({ error: "days exceeds this region's style limit", style, maxDays }, { status: 400 });
  }
  // 작업지시서 2026-09-29 "일자별 동선 지도" §1 — day=N이 있으면 그 하루
  // 스팟·구간 경로만 그린 지도를 돌려준다(없으면 기존 전체 지도 그대로).
  // 범위(1..days) 밖이면 조용히 깎지 않고 400 — days 검사와 같은 원칙.
  const dayRaw = (request.nextUrl.searchParams.get("day") ?? "").trim();
  let day: number | null = null;
  if (dayRaw !== "") {
    const n = Number(dayRaw);
    if (!Number.isInteger(n) || n < 1 || n > days) {
      return NextResponse.json({ error: "day must be an integer from 1 to days", days }, { status: 400 });
    }
    day = n;
  }

  const canonicalRegion = resolveRegionAlias(region);
  // 지도 입력(스팟·경로선)이 저장돼 있으면 코스를 다시 만들지 않는다 — 이 요청은 CDN 에 캐시되고, 캐시 미스에서 코스 생성(수십 초)을 기다리게 하지 않는다.
  let input = await loadCourseMapInput(canonicalRegion, days);
  if (!input) {
    try {
      console.log(`[courseBrief] route=course-map region=${region} days=${days}`);
      await getCourseBrief(region, days, undefined, { requestSource: visitSource(request), humanEntry: "course-map" }); // 코스가 만들어지면서 지도 입력도 함께 저장된다
    } catch (err) {
      // course-brief/route.ts와 같은 이유(작업지시서 2026-09-14 §3) — 미지원
      // 지역엔 엉뚱한 코스 지도 대신 명시적으로 거부한다.
      if (err instanceof UnsupportedRegionError) {
        return NextResponse.json({ error: "unsupported_region", region: err.region, message: "지원하지 않는 지역입니다." }, { status: 404 });
      }
      // course-brief/route.ts와 같은 이유(작업지시서 2026-09-27 A-6).
      if (err instanceof TransientApiFailureError) {
        return NextResponse.json({ error: "temporarily_unavailable", region: err.region, message: "일시적으로 지도를 만들 수 없습니다. 잠시 후 다시 시도해주세요." }, { status: 503 });
      }
      throw err;
    }
    input = await loadCourseMapInput(canonicalRegion, days);
  }
  if (!input) {
    // 지도를 못 만든 이유는 다양하다(Static Maps 키 미설정, 해당 지역에 스팟이 아예 없음, 422 코스 …) — 가짜 이미지를 만들 수는 없으니 정직하게 404.
    return NextResponse.json({ error: day != null ? "day map not available for this region yet" : "map not available for this region yet", ...(day != null ? { day } : {}) }, { status: 404 });
  }
  if (day != null && !(input.dayLengths[day - 1] > 0)) {
    return NextResponse.json({ error: "day map not available for this region yet", day }, { status: 404 });
  }

  // ETag = 지도 내용 해시(+일자) — 같으면 Static Maps 를 부르지 않고 304. CDN: 30일 캐시 + 하루 stale 허용(작업지시서 2026-10-13 §3②).
  const variant = parseWebpVariant(request.nextUrl.searchParams.get("fmt"), request.nextUrl.searchParams.get("w"), request.nextUrl.searchParams.get("q"));
  const webpWidth = variant?.width ?? null;
  const etag = `"${input.hash}${day != null ? `-d${day}` : ""}${variant ? `-webp${variant.width}${variant.explicitQuality ? `q${variant.quality}` : ""}` : ""}"`;
  // 작업지시서 2026-12-19 "course-map-cache-after-deploy" §1-2 — 주소에 내용 해시 v 가 있으면 같은 주소 = 같은 그림이라 브라우저도 1일 붙잡는다(max-age).
  // Vercel 은 s-maxage 를 CDN 용으로 떼고 브라우저엔 max-age 없는 public 만 내려 다시 방문마다 재요청했다. v 없는 주소는 예전 규칙 그대로.
  const hasVersion = (request.nextUrl.searchParams.get("v") ?? "").trim() !== "";
  const cacheControl = `public, ${hasVersion ? `max-age=${MAP_BROWSER_MAX_AGE_SECONDS}, ` : ""}s-maxage=2592000, stale-while-revalidate=86400`;
  const cacheHeaders = { "cache-control": cacheControl, etag };
  if (request.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers: cacheHeaders });

  // WebP 변형이면 렌더(Static Maps 유료 호출) 전에 sharp 부터 불러온다 — 못 불러오면 렌더 없이 곧장 PNG 주소로 307.
  let sharpFn: typeof import("sharp").default | null = null;
  if (webpWidth) {
    try {
      sharpFn = (await import("sharp")).default;
    } catch (err) {
      console.error(`[courseBrief] course-map sharp import failed region=${region} days=${days}: ${err instanceof Error ? err.message : String(err)}`);
      return pngFallbackRedirect(request, region, days, day, input.hash);
    }
  }

  const png = await renderCourseMapPng(input, day);
  if (!png) {
    console.error(`[courseBrief] course-map render failed region=${region} days=${days} day=${day ?? "all"}`);
    return NextResponse.json({ error: "map_render_failed" }, { status: 502, headers: { "cache-control": "no-store" } });
  }
  // Static Maps 호출 1회가 성공했다 — 오늘·7일·배포별 렌더 수를 응답 뒤에 센다(health.courseMapRenders).
  await recordCourseMapRenderAfter();
  if (variant && sharpFn) {
    try {
      const webp = await sharpFn(png).resize({ width: variant.width, withoutEnlargement: true }).webp({ quality: variant.quality, effort: 6, smartSubsample: true }).toBuffer();
      return new NextResponse(new Uint8Array(webp), { status: 200, headers: { ...cacheHeaders, "content-type": "image/webp" } });
    } catch (err) {
      // 변환 실패 — PNG 를 no-store 로 내리면 조회마다 Static Maps 를 부른다. 파라미터 없는 PNG 주소(CDN 캐시됨)로 짧게 캐시되는 307.
      console.error(`[courseBrief] course-map webp convert failed region=${region} days=${days}: ${err instanceof Error ? err.message : String(err)}`);
      return pngFallbackRedirect(request, region, days, day, input.hash);
    }
  }
  return new NextResponse(new Uint8Array(png), { status: 200, headers: { ...cacheHeaders, "content-type": "image/png" } });
});
