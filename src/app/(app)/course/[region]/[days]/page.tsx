import { headers } from "next/headers";
import { classifyVisit } from "@/lib/botUserAgent";
import { isIndexedCourse } from "@/lib/indexedCourses";
import { recordCourseVisit } from "@/lib/server/courseVisits";
import { bumpCourseCounter, recordBlogLandingCourse, recordCoursePageVisit, recordHumanOutcome } from "@/lib/server/courseBuildStatus";
import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import Link from "next/link";
import { preload } from "react-dom";
import { ChevronDown, MapPin } from "lucide-react";
import { courseCoverPhoto } from "@/lib/courseCoverPhotos";
import CourseCover, { courseCoverPreloadProps } from "@/components/CourseCover";
import { GoogleAttribution } from "@/components/GoogleAttribution";
import { applyDisplayNames, applyDisplayNamesStale } from "@/lib/server/placeDisplayNames";
import { briefCacheKey, DegradedBriefError, getCourseBrief, peekBrief, peekStaleBrief, resolveScope, SyncBuildSkippedError, UnsupportedRegionError, type CourseBrief, type CourseDays } from "@/lib/server/courseBrief";
import { landmarkOutline, readCourseSkeleton } from "@/lib/server/courseSkeleton";
import { fetchRelatedTripPosts } from "@/lib/server/coursePageLinks";
import { CoursePageUnavailableError, judgeCourseBrief, resolveCoursePageRoute } from "@/lib/server/coursePageGate";
import { fetchConfirmedCoursePages, parentOfRegion, pickRelatedCourseLinks } from "@/lib/server/coursePageIndex";
import {
  buildCourseBreadcrumbJsonLd,
  buildCourseDescription,
  buildCourseIntro,
  buildCourseTitle,
  buildCourseTouristTripJsonLd,
  buildRefreshingCourseDescription,
  buildRefreshingCourseTitle,
  buildSpotMetaLine,
  buildTransitLine,
  buildTransitNotes,
  transitDirectionsUrl,
  COURSE_HUB_PATH,
  courseCanonicalPath,
  courseRegionHubPath,
  dayDisplayLabel,
  groupSpotsByDay,
  pickRepresentativeSpots,
  withSearchParams,
  COURSE_STALE_NOTICE,
} from "@/lib/coursePages";
import { CourseWebVitals } from "@/components/CourseWebVitals";
import { CourseCtaLink } from "@/components/CourseCtaLink";
import { TravelpayoutsDriveScript } from "@/components/TravelpayoutsDriveScript";
import { LodgingAffiliateLinks } from "@/components/LodgingAffiliateLinks";
import { AdSlot } from "@/components/AdSlot";
import { CourseSpotDetail } from "@/components/CourseSpotDetail";
import { TransitLink } from "@/components/TransitLink";
import { TicketLink } from "@/components/TicketLink";
import { withDisplayCategories, withDisplayMealNames } from "@/lib/spotDisplayCategory";
import { hasTicketLink, ticketLinkUrl } from "@/lib/ticketAffiliate";
import { FlightPriceCard } from "@/components/FlightPriceCard";
import { getFlightCard } from "@/lib/server/flightPrices";
import { TravelGearLinks } from "@/components/TravelGearLinks";
import { EsimAffiliateLinks } from "@/components/EsimAffiliateLinks";
import { courseEsimSubId, esimAffiliateLinks } from "@/lib/travelpayoutsEsim";
import { lodgingAffiliateProviders } from "@/lib/lodgingAffiliate";
import { GhCard, ghButtonPrimary } from "@/components/ui/gh";
import CourseLink from "@/components/CourseLink";
import { CourseBuildingNotice } from "./CourseBuildingNotice";
import { CourseSummaryActions } from "./CourseSummaryActions";

/**
 * `/course/{지역}/{일수}` — 작업지시서 2026-09-18 "트레쥴이 구글에
 * 7페이지만 올라가 있습니다" §4: course-brief가 이미 갖고 있는 실제
 * 코스(장소명·구간 이동시간·지도)에 검색엔진이 색인할 수
 * 있는 주소를 준다. /discover가 클라이언트에서 그려 봇이 빈 페이지를
 * 보는 것과 정반대로, 이 페이지는 순수 서버 컴포넌트("use client" 없음)
 * 라 course-brief 데이터가 그대로 최초 HTML 응답에 담긴다.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs"; // 작업지시서 2026-09-22 "이번엔 라우트 자체가 인식되지 않습니다" §4 — pg(Postgres) 드라이버가 Edge 런타임과 호환되지 않는다. 다른 course-brief 소비처(route.ts들)는 App Router 기본 런타임(nodejs)으로 이미 잘 동작하지만, 이 페이지에서만 원인 불명으로 라우트 자체가 인식되지 않는 회귀가 있어 추론에 맡기지 않고 명시한다.
export const maxDuration = 60; // /api/content/course-brief와 같은 예산 — 코스 생성(LLM+DP)이 캐시 미스면 느릴 수 있다. 같은 값을 쓰는 그 라우트가 정상 동작하는 것으로 실측 확인돼(작업지시서 §5 회신), 이 값 자체가 이번 회귀의 원인은 아닌 것으로 판단한다 — 그래도 낮추지 않고 그대로 둔다.

interface CoursePageParams {
  region: string;
  days: string;
}

/**
 * 작업지시서 2026-09-23 "404 원인 확정: params가 디코딩되지 않습니다" —
 * Vercel 런타임 로그로 확정된 진짜 원인. 이전 라운드들은 `params.region`이
 * 이미 URL 디코딩된 "경주" 문자열로 온다고 가정했지만, 실측 로그는
 * `region="%EA%B2%BD%EC%A3%BC"`(퍼센트 인코딩 그대로), `codePoints`의
 * 첫 값이 37('%')임을 보여줬다 — 애초에 한글이 아니었다. #266의 NFC
 * 정규화(isCoursePageEnabled 내부)는 원인이 아니었다(인코딩된 문자열은
 * 정규화해도 "경주"가 되지 않는다) — 그래도 유지한다, 정상적으로
 * 디코딩된 입력에 NFC 변형이 섞이는 경우까지 함께 방어하기 위해서다.
 *
 * decodeURIComponent를 try/catch로 감싼다 — params가 이미 디코딩된
 * 상태(정상 케이스)에서 값 자체에 '%' 문자가 포함돼 있으면(예:
 * 실제로 '%'가 들어간 지역명은 없지만 방어적으로) URIError가 난다.
 * 디코딩 다음에 NFC 정규화한다 — 순서가 바뀌면 인코딩된 문자열을
 * 정규화하는 의미 없는 일이 된다.
 */
/** imageUrl 은 절대 URL(https://www.tradule.co.kr/api/content/course-map?...) — 같은 사이트 로컬 경로로 바꿔야 localPatterns 로 최적화된다. 다른 형태면 그대로 둔다. */
function courseMapImageSrc(imageUrl: string): string {
  try {
    const u = new URL(imageUrl);
    if (u.pathname === "/api/content/course-map") return `${u.pathname}${u.search}`;
  } catch {
    // 파싱 불가면 원본 그대로
  }
  return imageUrl;
}

/** 코스 페이지 지도용 WebP 변형 주소(fmt=webp&w=…) — 원본 라우트가 직접 내려 CDN 30일 캐시로 HIT 된다(Next 이미지 최적화 MISS 회피). */
function courseMapWebpSrc(src: string, w: 640 | 828 | 1080, q?: number): string {
  return `${src}${src.includes("?") ? "&" : "?"}fmt=webp&w=${w}${q ? `&q=${q}` : ""}`;
}

function normalizeParam(value: string): string {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // 이미 디코딩된 값이거나 '%'를 포함한 형식이 아닌 문자열 — 원본을 그대로 쓴다.
  }
  return decoded.normalize("NFC");
}

/**
 * 작업지시서 2026-09-22 "sitemap에 올린 코스 페이지 20개가 전부
 * 404입니다" §2 이후 세 라운드에 걸친 히스토리:
 *
 * 1) 원래 이 함수는 getCourseBrief(캐시 미스 시 라이브 생성 폴백)를
 *    썼는데, generateMetadata는 실제 코스를 불러오고 본문만 notFound()를
 *    던지는 모순이 실측됐다 — 캐시가 비어 있을 때 두 호출이 결과를
 *    공유하지 못한 채 각자 독립적으로 라이브 생성을 한 번씩 더 돌렸기
 *    때문으로 보인다(courseBrief.ts의 getCourseBrief/dedupeInFlight
 *    주석 참고 — 1일차 LLM 취향 큐레이션에 temperature 고정이 없어
 *    같은 입력에도 다른 결과가 날 수 있다).
 * 2) 그 다음 라운드(PR #262)는 라이브 생성 자체를 없앤 getCachedCourseBrief로
 *    바꿨는데, "캐시가 없으면 크론이 돌 때까지 무조건 404"라는 더 나쁜
 *    회귀를 냈다(작업지시서 "24개 전부 아직 404입니다").
 * 3) getCourseBrief로 되돌리고 courseBrief.ts에 dedupeInFlight(모듈
 *    스코프 Map)를 추가했는데(작업지시서 "이번엔 라우트 자체가 인식되지
 *    않습니다"), 이번엔 generateMetadata조차 실행되지 않는 것처럼
 *    보이는 더 심한 증상이 실측됐다 — Next 자체 404 문구가 아니라
 *    Vercel 플랫폼 404 문구("404: This page could not be found.",
 *    콜론 표기)에 가까워 코드가 아예 실행되지 않았거나 아주 이른
 *    단계에서 처리되지 않은 예외로 죽었을 가능성이 있다. 이 세션은
 *    Vercel 런타임 로그에 접근할 수 없어 확정하지 못했다 — 대신 아래
 *    catch를 UnsupportedRegionError만이 아니라 모든 에러로 넓혀서,
 *    getCourseBrief가 무엇을 던지든(예: LLM/외부 API 일시 장애, 환경
 *    변수 문제) 페이지가 정체불명의 방식으로 죽는 대신 항상 제어된
 *    notFound()로 내려가게 한다 — 로그로 원인은 남긴다.
 */
type LoadedCoursePage =
  | {
      kind: "ok";
      brief: CourseBrief;
      region: string;
      days: CourseDays;
      /** 색인 대상(indexedCourses.json) 여부 — 아니면 noindex·JSON-LD 없음. */
      indexed: boolean;
      /** 2026-12-14 — 오늘 워밍에서 밀려(몫 소진) 지난 저장본을 그대로 내보내는 중. 내용은 실제 코스라 색인은 유지한다. */
      stale?: boolean;
    }
  /** 색인 대상이 아닌 코스를 봇·직접 호출이 열었는데 캐시가 없다 — Google 을 부르지 않고 가벼운 200(noindex)으로 답한다. */
  | { kind: "preparing"; region: string; days: CourseDays }
  /** 색인 대상 코스인데 저장본이 없고 그 자리 빌드도 못 했다 — 500 대신 "새로 고치는 중" 안내(200, noindex 없음). */
  | { kind: "refreshing"; region: string; days: CourseDays; reason: string }
  | { kind: "redirect"; to: string }
  | { kind: "missing"; reason: string; /** 존재하지 않는 지역·일수(영구 404) — false 면 일시적으로 못 만든 것(503 대신 5xx 로 색인 보호). */ permanent: boolean };

/**
 * 작업지시서 2026-10-08 "코스 페이지가 전부 404입니다" §1·§2 — 입구는 허용목록이 아니라
 * resolveCoursePageRoute(지원 지역 × 스타일별 일수 범위, 숫자 일수·별칭은 정본 주소로 리다이렉트)다.
 * 탈락하면 이유(region/days/brief 상태)를 한 줄로 남긴다.
 */
function isBlogUtm(sp: Record<string, string | string[] | undefined> | undefined): boolean {
  const v = sp?.utm_source;
  return (Array.isArray(v) ? v[0] : v) === "maeilg";
}

const loadCoursePage = cache(async (region: string, daysSegment: string, fromBlog: boolean): Promise<LoadedCoursePage> => {
  const route = resolveCoursePageRoute(region, daysSegment);
  if (route.kind === "redirect") return route;
  if (route.kind === "reject") {
    console.warn(`[course-page] gate rejected: region=${JSON.stringify(region)} daysSegment=${JSON.stringify(daysSegment)} reason=${route.reason}`);
    return { kind: "missing", reason: route.reason, permanent: true };
  }
  // 작업지시서 2026-10-21 "#333 검증" §2① — 검색 로봇은 방문 기록(워밍 대상)·재생성을 일으키지 않는다.
  let userAgent: string | null = null;
  let acceptLanguage: string | null = null;
  try {
    const h = await headers();
    userAgent = h.get("user-agent");
    acceptLanguage = h.get("accept-language");
  } catch {
    // 요청 스코프 밖(테스트·프리렌더) — 로봇이 아닌 것으로 본다
  }
  // 작업지시서 2026-10-27 — 사람 = 브라우저 UA + Accept-Language + 이 화면(HTML) 요청. 요청 스코프 밖(테스트)은 UA 가 없어 api 로 본다.
  const visit = classifyVisit(userAgent, acceptLanguage, "page");
  if (visit === "human") recordCourseVisit(route.region, route.days); // 작업지시서 2026-10-14 §2③ — 워밍 크론은 최근 방문된 조합만 갱신한다
  const indexed = isIndexedCourse(route.region, route.days);
  let brief: CourseBrief;
  try {
    // 작업지시서 2026-10-28 "사람이 열 때만" — 색인 대상이 아닌 코스는 사람(또는 내부 호출)만 그 자리에서 만든다. 봇·직접 호출은 캐시(직전 버전 포함)만 읽고, 없으면 만들지 않고 가벼운 200 으로 답한다.
    if (!indexed && visit !== "human" && visit !== "internal") {
      const cached = await peekBrief(route.region, route.days).catch(() => null);
      if (!cached) {
        console.log(`[course-page] path=preparing region=${route.region} days=${route.days} source=${visit} (색인 대상 아님 · 캐시 없음 → Google 호출 없이 200)`);
        return { kind: "preparing", region: route.region, days: route.days };
      }
      brief = cached;
    } else {
      brief = await getCourseBrief(route.region, route.days, undefined, { requestSource: visit === "human" ? "user" : visit, userAgent, fromBlog: fromBlog && visit === "human", humanEntry: "page", preferStaleOnDegraded: indexed });
    }
  } catch (err) {
    // 작업지시서 2026-12-21 degraded-brief-guard — 검색이 막힌 채 부실하게 만든 색인 코스는 저장하지 않았다. 쓸 수 있는 지난 저장본을 보여 주고, 저장본이 페이지 기준에 못 미치면 새로 만든 것을 그대로 보여 준다(빈 화면보다 낫다).
    if (err instanceof DegradedBriefError) {
      console.warn(`[course-page] path=degraded region=${route.region} days=${route.days} reason=${err.reason}`);
      const stale = await peekStaleBrief(route.region, route.days).catch(() => null);
      if (stale && judgeCourseBrief(stale, route.region, route.days) == null) {
        return { kind: "ok", brief: await applyDisplayNamesStale(stale), region: route.region, days: route.days, indexed, stale: true };
      }
      if (judgeCourseBrief(err.brief, route.region, route.days) == null) {
        return { kind: "ok", brief: await applyDisplayNames(err.brief).catch(() => err.brief), region: route.region, days: route.days, indexed };
      }
      return { kind: "refreshing", region: route.region, days: route.days, reason: err.reason };
    }
    // 작업지시서 2026-12-06 #611 — 동기 빌드 쿨다운·하루 몫 상한으로 건너뛴 것: Google 호출 없이 준비 중 화면(200, noindex).
    if (err instanceof SyncBuildSkippedError) {
      if (indexed) {
        // 2026-12-14 — 빈 "새로 고치는 중" 화면(200, 내용 0)은 색인된 돈 버는 페이지를 soft 404 로 만든다.
        // TTL 을 넘긴 저장본이라도 있으면 그 코스를 그대로 보여주고, 갱신은 내일 워밍이 맡는다.
        const stale = await peekStaleBrief(route.region, route.days).catch(() => null);
        if (stale && judgeCourseBrief(stale, route.region, route.days) == null) {
          return { kind: "ok", brief: await applyDisplayNamesStale(stale), region: route.region, days: route.days, indexed, stale: true };
        }
        return { kind: "refreshing", region: route.region, days: route.days, reason: `sync-skipped(${err.skipReason})` };
      }
      console.log(`[course-page] path=preparing region=${route.region} days=${route.days} source=${visit} (동기 빌드 건너뜀: ${err.skipReason})`);
      return { kind: "preparing", region: route.region, days: route.days };
    }
    console.error(`[course-page] getCourseBrief threw: region=${route.region} days=${route.days}`, err);
    // 지원하지 않는 지역은 존재하지 않는 페이지(영구 404), 그 밖의 예외는 일시적 실패다.
    const permanent = err instanceof UnsupportedRegionError;
    // 작업지시서 2026-12-08 — 색인 코스는 5xx 를 내지 않는다(5xx 가 이어지면 Google 이 색인에서 뺀다).
    if (indexed && !permanent) {
      const stale = await peekStaleBrief(route.region, route.days).catch(() => null);
      if (stale && judgeCourseBrief(stale, route.region, route.days) == null) {
        return { kind: "ok", brief: await applyDisplayNamesStale(stale), region: route.region, days: route.days, indexed, stale: true };
      }
      return { kind: "refreshing", region: route.region, days: route.days, reason: "brief-threw" };
    }
    return { kind: "missing", reason: "brief-threw", permanent };
  }
  // 작업지시서 2026-09-28 §2-② · 2026-09-29 "#277 검증" §2 — API(course-brief route.ts)·사이트맵과 같은
  // 기준(judgeCourseBrief: minViableSpots · 얇은 콘텐츠 · 휴양형 해변)을 쓴다.
  const rejected = judgeCourseBrief(brief, route.region, route.days);
  if (rejected) {
    console.warn(`[course-page] brief rejected: region=${route.region} days=${route.days} reason=${rejected}`);
    // 작업지시서 2026-10-16 ⑤ — 후보 풀 출처(cache|google)와 후보 수를 사유에 함께 남긴다.
    const pool = brief.poolStats ? ` pool=cache:${brief.poolStats.cache}/google:${brief.poolStats.google} candidates=${brief.poolStats.candidates}` : "";
    if (indexed) {
      // 작업지시서 2026-12-21 — 다른 두 실패 경로와 같이, 새로 만든 코스가 기준에 못 미쳐도 쓸 만한 이전 저장본이 있으면 그것을 보여 준다(내용 0 인 "새로 고치는 중" 화면 방지).
      const stale = await peekStaleBrief(route.region, route.days).catch(() => null);
      if (stale && judgeCourseBrief(stale, route.region, route.days) == null) {
        return { kind: "ok", brief: await applyDisplayNamesStale(stale), region: route.region, days: route.days, indexed, stale: true };
      }
      return { kind: "refreshing", region: route.region, days: route.days, reason: `${rejected}${pool}` };
    }
    return { kind: "missing", reason: `${rejected}${pool}`, permanent: false };
  }
  // 작업지시서 2026-11-22 ①② — 캐시된 브리프는 그대로 두고 표시 단계에서 이름만 정리·한글 병기한다.
  brief = await applyDisplayNames(brief).catch(() => brief);
  return { kind: "ok", brief, region: route.region, days: route.days, indexed };
});

export async function generateMetadata({ params, searchParams }: { params: Promise<CoursePageParams>; searchParams?: Promise<Record<string, string | string[] | undefined>> }): Promise<Metadata> {
  const raw = await params;
  const loaded = await loadCoursePage(normalizeParam(raw.region), normalizeParam(raw.days), isBlogUtm(await searchParams));
  if (loaded.kind === "preparing") return { title: "코스를 준비하고 있어요 - 트레쥴", robots: { index: false, follow: true } };
  // 색인된 페이지가 빠지지 않게 robots 를 넣지 않는다(noindex 금지) — 정본 주소만 알려 준다.
  // 작업지시서 2026-12-09 — 제목·설명은 코스 고유 정보(지역·일수·대표 명소 사전)로 채운다. 저장본·Google 데이터는 쓰지 않는다.
  if (loaded.kind === "refreshing") {
    return {
      title: { absolute: buildRefreshingCourseTitle(loaded.region, loaded.days) },
      description: buildRefreshingCourseDescription(loaded.region, loaded.days),
      alternates: { canonical: courseCanonicalPath(loaded.region, loaded.days) },
    };
  }
  if (loaded.kind === "missing" && !loaded.permanent) return { title: "코스를 준비하고 있어요 - 트레쥴", robots: { index: false, follow: true } };
  if (loaded.kind !== "ok") return { title: "코스를 찾을 수 없어요 - 트레쥴", robots: { index: false, follow: true } };
  const { brief, region, days, indexed } = loaded;

  const title = buildCourseTitle(brief);
  const description = buildCourseDescription(brief);
  const canonical = courseCanonicalPath(region, days);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    ...(indexed ? {} : { robots: { index: false, follow: true } }), // 색인 대상이 아닌 코스는 noindex, follow
    openGraph: {
      title,
      description,
      type: "article",
      url: canonical,
      images: brief.imageUrl ? [{ url: brief.imageUrl, width: 1200, height: 630 }] : undefined,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: brief.imageUrl ? [brief.imageUrl] : undefined,
    },
  };
}

type CoursePageProps = { params: Promise<CoursePageParams>; searchParams?: Promise<Record<string, string | string[] | undefined>> };

/**
 * 작업지시서 2026-12-21 course-loading-shell — 이 요청이 "그 자리에서 코스를 새로 만들어야" 하는가.
 * 읽기 전용(peekBrief: 현재 버전 → 직전 버전). 만들 수 있는 요청(사람·내부)이고 저장본이 없을 때만 true.
 * 봇·직접 호출은 어차피 만들지 않으므로 false(가벼운 응답이 대기 껍데기 없이 나간다). cache() 로 한 요청에 한 번만 읽는다.
 */
const needsLiveBuild = cache(async (region: string, days: CourseDays): Promise<boolean> => {
  try {
    const h = await headers();
    const visit = classifyVisit(h.get("user-agent"), h.get("accept-language"), "page");
    if (visit !== "human" && visit !== "internal") return false;
  } catch {
    return false; // 요청 스코프 밖(테스트·프리렌더) — 기다릴 일이 없다
  }
  try {
    return (await peekBrief(region, days)) == null;
  } catch {
    return true;
  }
});

/**
 * 껍데기(Suspense fallback)를 먼저 보내면 응답 상태가 200 으로 굳어 뒤의 notFound·permanentRedirect 가 상태 코드를 못 바꾼다.
 * 그래서 주소 판정(resolveCoursePageRoute — 동기·가벼움)은 Suspense 밖에서 끝내고, 거절·이동이면 곧바로 본문(=notFound/permanentRedirect)을 부른다.
 * 저장본이 있으면 대기 화면 없이 본문을 그대로 HTML 에 넣고, 새로 만들어야 할 때만 대기 안내를 보인다(그 도중 notFound·오류는 200 일 수 있다).
 */
export default async function CoursePage(props: CoursePageProps) {
  const raw = await props.params;
  const route = resolveCoursePageRoute(normalizeParam(raw.region), normalizeParam(raw.days));
  if (route.kind === "ok" && (await needsLiveBuild(route.region, route.days))) {
    return (
      <Suspense fallback={<CourseBuildingNotice />}>
        <CoursePageBody {...props} />
      </Suspense>
    );
  }
  return CoursePageBody(props);
}

async function CoursePageBody({ params, searchParams }: CoursePageProps) {
  const raw = await params;
  const loaded = await loadCoursePage(normalizeParam(raw.region), normalizeParam(raw.days), isBlogUtm(await searchParams));
  // DIRECTION.md 백로그 — 블로그(maeilg.com) CTA 의 utm_source=maeilg 로 들어온 사람 방문을 health courseBuild.blogLandingToday 로 센다.
  if (loaded.kind === "refreshing") {
    // health courseBuild.indexedUnavailableToday — 봇(Googlebot 포함)도 센다. 5xx 대신 이 화면으로 나간 횟수다.
    console.warn(`[course-page] indexed-unavailable: region=${loaded.region} days=${loaded.days} reason=${loaded.reason}`);
    try {
      await bumpCourseCounter("indexedUnavailable");
      const h = await headers();
      if (classifyVisit(h.get("user-agent"), h.get("accept-language"), "page") === "human") await recordHumanOutcome("missing", { path: `${loaded.region}/${normalizeParam(raw.days)}`, reason: "indexed-unavailable" });
    } catch {
      // 집계 실패는 페이지를 막지 않는다
    }
  }
  if (loaded.kind === "ok" || loaded.kind === "preparing" || loaded.kind === "missing") {
    try {
      const h = await headers();
      if (classifyVisit(h.get("user-agent"), h.get("accept-language"), "page") === "human") {
        const path = `${normalizeParam(raw.region)}/${normalizeParam(raw.days)}`;
        // 측정만 — 결과 종류별 수(health courseBuild.humanByOutcomeToday)와 missing 주소·사유(missingCoursePagesToday). topCoursePagesToday 는 ok·preparing 만 센다(기존 의미 유지).
        await recordHumanOutcome(loaded.kind, loaded.kind === "missing" ? { path, reason: loaded.reason } : undefined);
        if (loaded.kind !== "missing") {
          await recordCoursePageVisit(path); // health courseBuild.topCoursePagesToday
          if (isBlogUtm(await searchParams)) {
            await bumpCourseCounter("blogLanding");
            await recordBlogLandingCourse(`${loaded.region}/${loaded.days}`); // health courseBuild.blogLandingByCourseToday
          }
        }
      }
    } catch {
      // 집계 실패는 페이지를 막지 않는다
    }
  }
  if (loaded.kind === "redirect") permanentRedirect(withSearchParams(loaded.to, await searchParams));
  if (loaded.kind === "refreshing") {
    // 이 Next.js 의 App Router 페이지는 상태 코드를 직접 못 정한다 — 503 대신 200 + 안내 화면(noindex 없음). 선택 이유는 PR 본문.
    const label = dayDisplayLabel(loaded.region, loaded.days);
    const confirmed = await fetchConfirmedCoursePages().catch(() => []);
    const related = pickRelatedCourseLinks({ region: loaded.region, days: loaded.days }, confirmed, parentOfRegion);
    const others = [...related.sameRegion, ...related.sameCountry, ...related.otherDestinations].slice(0, 6);
    // 우리 명소 사전의 이름만 쓴다 — Google 호출도, Google 에서 받은 이름도 없다(#702).
    const outline = landmarkOutline(loaded.region, loaded.days, await readCourseSkeleton(briefCacheKey(resolveScope(loaded.region), loaded.region, loaded.days)));
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-6">
        {/* 정상 페이지와 같은 BreadcrumbList(화면의 빵부스러기와 동일) */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(buildCourseBreadcrumbJsonLd(loaded.region, loaded.days)) }} />
        <nav aria-label="breadcrumb" className="text-[13px] text-gh-muted dark:text-slate-400">
          <Link href="/" className="hover:underline">트레쥴</Link> › <Link href={COURSE_HUB_PATH} className="hover:underline">여행 코스 모음</Link> › <Link href={courseRegionHubPath(loaded.region)} className="hover:underline">{loaded.region}</Link> › <span className="text-gh-ink-2 dark:text-slate-300">{label}</span>
        </nav>
        {/* 12/18 합의 — '새로 고치는 중' 화면은 #808 이 같은 자리를 고치는 중이라 제목·문단·버튼 3줄은 손대지 않는다(충돌 방지). 병합 뒤 토큰만 따로 교체. */}
        <h1 className="mt-3 text-2xl font-bold text-slate-900 dark:text-slate-100">{loaded.region} {label} 코스를 새로 고치는 중이에요</h1>
        <p className="mt-2 text-[13.5px] text-slate-600 dark:text-slate-300">코스를 새로 고치는 중이에요 — 잠시 후 다시 열어 주세요.</p>
        {outline && (
          <section aria-labelledby="refreshing-landmarks" className="mt-5 rounded-2xl border border-slate-100 px-4 py-3 dark:border-slate-800">
            <h2 id="refreshing-landmarks" className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
              {outline.kind === "days" ? "일차별 대표 명소" : `${loaded.region} 대표 명소`}
            </h2>
            {outline.kind === "days" ? (
              <ol className="mt-2 space-y-1.5 text-[14px] text-slate-700 dark:text-slate-200">
                {outline.groups.map((g) => (
                  <li key={g.day}><span className="font-semibold">{g.day}일차</span> {g.names.join(" → ")}</li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 text-[14px] text-slate-700 dark:text-slate-200">{outline.names.join(" · ")}</p>
            )}
            {outline.kind === "days" && <p className="mt-2 text-[12.5px] text-slate-500">식당·카페와 나머지 장소는 코스를 새로 고친 뒤에 보여 드려요.</p>}
          </section>
        )}
        <Link href={courseRegionHubPath(loaded.region)} className="mt-5 flex h-11 w-full items-center justify-center rounded-2xl bg-brand-700 text-[14px] font-semibold text-white transition-colors hover:bg-brand-800">
          {loaded.region} 코스 모아 보기
        </Link>
        {/* 숙소·eSIM 은 지역 이름만으로 만든 검색 링크라 Google 호출이 없다. 클릭은 placement="refreshing" 으로 정상 본문과 구분. */}
        <p className="mt-6 text-[12.5px] text-gh-muted">코스를 새로 고치는 동안 숙소·eSIM 은 먼저 둘러볼 수 있어요</p>
        <LodgingAffiliateLinks
          region={loaded.region}
          providers={lodgingAffiliateProviders({ city: loaded.region, region: resolveScope(loaded.region) === "domestic" ? "domestic" : "international" })}
          placement="refreshing"
          className="mt-3 rounded-2xl border border-gh-line px-3 py-2 dark:border-slate-800"
        />
        {resolveScope(loaded.region) !== "domestic" && (
          <EsimAffiliateLinks region={loaded.region} links={esimAffiliateLinks(courseEsimSubId(loaded.region), loaded.region)} placement="refreshing" />
        )}
        {others.length > 0 && (
          <nav aria-label="다른 코스" className="mt-8 border-t border-gh-line pt-4 dark:border-slate-800">
            <p className="text-[13px] font-semibold text-gh-ink-2 dark:text-slate-100">다른 코스 둘러보기</p>
            <ul className="mt-2 space-y-1.5">
              {others.map((p) => (
                <li key={`${p.region}-${p.days}`}>
                  <CourseLink href={courseCanonicalPath(p.region, p.days)} className="text-[13.5px] text-gh-plum hover:underline dark:text-brand-300">{p.region} {dayDisplayLabel(p.region, p.days)} 코스</CourseLink>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    );
  }
  if (loaded.kind === "preparing") {
    const label = dayDisplayLabel(loaded.region, loaded.days);
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-6">
        <nav aria-label="breadcrumb" className="text-[13px] text-gh-muted dark:text-slate-400">
          <Link href="/" className="hover:underline">트레쥴</Link> › <Link href={COURSE_HUB_PATH} className="hover:underline">여행 코스 모음</Link> › <span className="text-gh-ink-2 dark:text-slate-300">{loaded.region} {label}</span>
        </nav>
        <h1 className="mt-3 text-2xl font-extrabold text-gh-ink dark:text-slate-100">{loaded.region} {label} 코스를 준비하고 있어요</h1>
        <p className="mt-2 text-[15px] text-gh-ink-2 dark:text-slate-300">앱에서 이 코스를 바로 만들 수 있어요.</p>
        <CourseCtaLink
          region={loaded.region}
          days={loaded.days}
          className={`${ghButtonPrimary} mt-5 w-full`}
        >
          앱에서 만들기
        </CourseCtaLink>
      </div>
    );
  }
  if (loaded.kind === "missing") {
    // Vercel 로그에서 사유(unsupported-region · days-out-of-range · thin · no-beach · brief-threw)를 바로 본다.
    console.warn(`[course-page] ${loaded.permanent ? "notFound" : "unavailable"}: region=${normalizeParam(raw.region)} daysSegment=${normalizeParam(raw.days)} reason=${loaded.reason}`);
    // 작업지시서 2026-10-15 장애 §2③ — 404 는 "존재하지 않는 지역·일수"일 때만. 코스를 일시적으로 못 만든 경우(예산 가드로 스팟 부족 · 생성 실패)는 404 로 끝내지 않는다:
    // Google 이 404 가 이어지면 색인에서 뺀다. App Router 페이지는 상태 코드를 직접 못 정해 5xx(error 경계)로 응답한다 — 일시적 오류라 색인을 유지한다(503 + Retry-After 는 못 줌).
    if (loaded.permanent) notFound();
    throw new CoursePageUnavailableError(loaded.reason);
  }
  const { brief, region, days, indexed } = loaded;
  const daysLabel = dayDisplayLabel(region, days);
  const coverPhoto = courseCoverPhoto(region);

  const intro = buildCourseIntro(brief);
  // 지시서 2026-12-21 — 종류 "기타" 는 표시 단계에서만 바꾼다(목록·상세 창·구조화 데이터 공통). 소개문·대표 명소 선정은 원본 brief 기준.
  const displayBrief = { ...brief, spots: withDisplayMealNames(withDisplayCategories(brief.spots, region), region) };
  const touristTripJsonLd = buildCourseTouristTripJsonLd(displayBrief, intro);
  const breadcrumbJsonLd = buildCourseBreadcrumbJsonLd(region, days);
  const dayGroups = groupSpotsByDay(displayBrief);
  // 참고값 설명은 페이지에 한 번만(작업지시서 2026-12-01) — 해당 구간이 없으면 빈 배열.
  const transitNotes = Array.from(new Set(dayGroups.flatMap((g) => buildTransitNotes(g.spots))));
  const [relatedPosts, confirmed] = await Promise.all([fetchRelatedTripPosts(region).catch(() => []), fetchConfirmedCoursePages()]);
  const related = pickRelatedCourseLinks({ region, days }, confirmed, parentOfRegion);
  // 항공권 최저가(참고) — 실패·데이터 없음이면 null(칸 숨김). 6시간 캐시라 페이지 지연은 거의 없다.
  const flightCard = await getFlightCard(region, "course").catch(() => null);
  // 이 지역 숙소 보기(작업지시서 2026-10-30) — 날짜 없는 도시 단위 검색 링크, 제휴 링크가 있을 때만 보인다.
  const lodgingLinks = lodgingAffiliateProviders({ city: region, region: resolveScope(region) === "domestic" ? "domestic" : "international" });

  // 지도 WebP 변형 주소(640w·828w) — 아래 <img> 와 같은 값으로 LCP preload 를 건다.
  const mapBase = brief.imageUrl ? courseMapImageSrc(brief.imageUrl) : null;
  const map640 = mapBase ? courseMapWebpSrc(mapBase, 640) : null;
  // 828w 는 품질 30 새 주소(q=) — 도쿄 실측 51.5KB. 1080w 는 q20 으로도 60KB 초과라 srcSet 에서 뺐다(배율 3 폰도 828w).
  const map828 = mapBase ? courseMapWebpSrc(mapBase, 828, 30) : null;
  const mapSrcSet = map640 && map828 ? `${map640} 640w, ${map828} 828w` : null;
  // P1-1 2단 레이아웃 — 좌측 7/12(≈640px), 그 아래(1023px 미만)는 전체 폭. preload 와 <img sizes> 가 같은 값이어야 한다.
  const mapSizes = "(max-width: 1023px) 100vw, 640px";
  const [repSpot] = pickRepresentativeSpots(brief.spots, 1, region);
  // LCP 요소: 768px 미만(휴대폰)은 18:7 표지가 작아져 동선 지도(data-lcp="map")가, 768px 이상은 표지(data-lcp="cover")가 된다.
  // 그래서 preload 를 media 로 나눈다 — 768px 미만: 지도 high · 표지는 preload 없음, <img> 도 auto(지도와 대역 경쟁 방지, 2026-12-27).
  // 768px 이상: 표지 high(min-width:768px preload) · 지도 low(표지에 대역폭을 내어 줌, 12/18 합의).
  // React 는 preload 를 imageSrcSet+imageSizes 로 중복 제거하므로 두 번째 imageSizes 문자열을 다르게 준다(<768px 에서 고르는 후보는 같다: 100vw).
  // <img> 는 fetchPriority 를 두지 않는다 — preload 요청을 그대로 이어받는다(주소·srcSet·sizes 는 변경 없음).
  if (coverPhoto) {
    const cover = courseCoverPreloadProps(coverPhoto);
    preload(cover.href, cover.options);
  }
  if (map828 && mapSrcSet) {
    preload(map828, { as: "image", imageSrcSet: mapSrcSet, imageSizes: "100vw", fetchPriority: "high", media: "(max-width: 767px)" });
    preload(map828, { as: "image", imageSrcSet: mapSrcSet, imageSizes: mapSizes, fetchPriority: "low", media: "(min-width: 768px)" });
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 pb-12 sm:px-6 md:pb-16">
      {/* JSON-LD는 스크립트가 아니라 데이터라 XSS 경로가 아니다(작업지시서 §4 "JSON-LD ItemList + TouristTrip"). */}
      {indexed && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(touristTripJsonLd) }} />}
      {indexed && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />}

      {/* 작업지시서 2026-10-08 "#300 검증" §2 — /course/** 도 Drive 로드(공유 토큰이 URL에 없다). */}
      <TravelpayoutsDriveScript />
      {/* 작업지시서 2026-12-09 — 실제 방문자 LCP·INP·CLS 계측(사람만, 화면 변화 없음). */}
      {indexed && <CourseWebVitals />}

      {/* 2026-12-25 모바일 지도 우선 레이아웃 — DOM 순서(키보드·화면 읽기 순서)를 화면 순서와 같게 둔다:
          머리말(사진·제목·소개) → 지도 → 요약·숙소 → 일정(여행 준비물·일자별).
          · 768px 미만: 요약 카드(GhCard)는 숨기고(`hidden md:block`) 제목 오른쪽 공유 아이콘·지도·숙소(접는 줄 없이)·일정만.
          · 768~1023px: 지도 → 요약 카드 → 숙소 → 일정(1단).
          · lg(1024px 이상) 12열 그리드: 좌 7 = 머리말(row 1)·지도(row 2)·일정(row 3) / 우 5 = 요약·숙소(row 1~3 span, lg:sticky). */}
      <div className="lg:grid lg:grid-cols-12 lg:gap-x-8">
        <div className="min-w-0 lg:col-span-7 lg:col-start-1 lg:row-start-1">
          <nav aria-label="breadcrumb" className="text-[13px] text-gh-muted dark:text-slate-400">
            <Link href="/" className="hover:underline">트레쥴</Link> › <Link href={COURSE_HUB_PATH} className="hover:underline">여행 코스 모음</Link> › <Link href={courseRegionHubPath(region)} className="hover:underline">{region}</Link> › <span className="text-gh-ink-2 dark:text-slate-300">{daysLabel}</span>
          </nav>
          {coverPhoto && <CourseCover photo={coverPhoto} region={region} />}
          <p className="mt-4 text-[12px] font-semibold uppercase tracking-wide text-gh-plum dark:text-brand-300">{region}</p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <h1 className="min-w-0 text-[length:clamp(1.75rem,2.4vw,2.5rem)] font-extrabold leading-tight tracking-[-0.03em] text-gh-ink dark:text-slate-100">
              {region} {daysLabel} 코스
            </h1>
            {/* 768px 미만 — 요약 카드를 숨기면서 공유 버튼이 사라지지 않게 제목 오른쪽에 아이콘 버튼(44px)을 둔다. 768px 이상은 요약 카드의 공유 버튼을 그대로 쓴다. */}
            <CourseSummaryActions iconOnly className="md:hidden" />
          </div>
          <p className="mt-2 max-w-[42rem] text-[15px] leading-[1.65] text-gh-ink-2 dark:text-slate-300">{intro}</p>
          {loaded.stale && (
            // 2026-12-14 — 지난 저장본을 그대로 보여주는 중이라는 사실을 숨기지 않는다(새 가격·영업시간이 아닐 수 있음).
            <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              {COURSE_STALE_NOTICE}
            </p>
          )}
        </div>

        {/* 지도 칸 — 일정 칸에서 떼어 별도 칸으로 둔다(HTML 순서 = 화면 순서). 2026-12-25 — lg 2단에서도 지도 위 mt-6 간격을 유지한다(소개글 바로 밑에 붙지 않게). */}
        <div className="mt-6 min-w-0 lg:col-span-7 lg:col-start-1 lg:row-start-2">
          {map828 && mapSrcSet && (
            // 첫 화면 LCP 지도 — /_next/image 를 거치지 않고 원본 라우트가 직접 내리는 WebP(640w·828w)를 쓴다.
            // 작업지시서 2026-12-03: 최적화본은 방문이 적어 캐시 MISS(1.3초)가 잦았다. 원본 라우트 응답은 s-maxage 30일 CDN HIT.
            // 파라미터 없는 원본 PNG 응답은 그대로(블로그·OG·course-brief). 1200×630 비율 유지로 CLS 없음.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={map828}
              srcSet={mapSrcSet}
              alt={`${region} ${daysLabel} 코스 동선 지도`}
              width={1200}
              height={630}
              sizes={mapSizes}
              data-lcp="map"
              decoding="async"
              className="h-auto w-full rounded-2xl border border-gh-line dark:border-slate-700"
            />
          )}
        </div>

        <aside className="mt-5 min-w-0 lg:col-span-5 lg:col-start-8 lg:row-span-3 lg:row-start-1 lg:mt-0">
          <div className="space-y-3 lg:sticky lg:top-20">
            {/* 요약 카드(제목·곳 수·거리·버튼) — 768px 미만에서는 숨긴다. 같은 정보가 소개글에 이미 있고, 공유는 제목 오른쪽 아이콘·CTA 는 하단 고정 버튼이 맡는다. */}
            <GhCard className="hidden p-5 md:block">
              <p className="text-[12px] font-semibold uppercase tracking-wide text-gh-plum dark:text-brand-300">{region}</p>
              <h2 className="mt-0.5 text-[22px] font-extrabold leading-tight tracking-[-0.02em] text-gh-ink dark:text-slate-100">{region} {daysLabel}</h2>
              <p className="mt-1.5 text-[13px] font-semibold text-gh-ink-2 dark:text-slate-300">
                {brief.spots.length}곳 · 총 이동 {brief.totalDistanceKm.toFixed(1)}km
              </p>
              {repSpot && (
                <p className="mt-1 flex items-center gap-1 text-[13px] text-gh-muted dark:text-slate-400">
                  <MapPin size={13} aria-hidden="true" className="shrink-0 text-gh-coral" />
                  <span className="truncate">{repSpot} 포함</span>
                </p>
              )}
              <CourseCtaLink region={region} days={brief.days} placement="top" className={`${ghButtonPrimary} mt-4 w-full`}>
                이 코스로 내 일정 만들기
              </CourseCtaLink>
              <CourseSummaryActions />
            </GhCard>

            {/* 12/18 합의 — 숙소 제휴는 #681 클릭 근거(위 CTA 11 : 아래 1)에 따라 기본 펼침(open).
                2026-12-25 — 768px 미만에서는 접는 제목줄(숙소 제휴 링크 보기)을 숨기고 숙소 칸만 바로 보여 준다(제목줄과 '{region} 숙소 보기'가 겹치지 않게). 제휴 고지 문구는 그대로 남는다. */}
            {lodgingLinks.some((p) => p.isAffiliate) && (
              <details open className="group rounded-2xl border border-gh-line bg-white px-4 py-1 shadow-[var(--gh-shadow-card)] dark:border-slate-800 dark:bg-slate-900">
                <summary className="hidden min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-[13px] font-semibold text-gh-ink-2 md:flex dark:text-slate-200 [&::-webkit-details-marker]:hidden">
                  숙소 제휴 링크 보기
                  <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-gh-muted transition-transform group-open:rotate-180" />
                </summary>
                <LodgingAffiliateLinks region={region} providers={lodgingLinks} title={`${region} 숙소 보기`} className="border-t-0 pb-3 pt-3 md:mt-1 md:border-t md:border-gh-line dark:border-slate-800" />
              </details>
            )}
          </div>
        </aside>

        {/* 일정 칸 — 여행 준비물·일자별 카드·하단 CTA·관련 코스. lg 2단에서는 지도(row 2) 아래 row 3. */}
        <div className="min-w-0 lg:col-span-7 lg:col-start-1 lg:row-start-3">
          {/* 여행 준비물 제휴(쿠팡 파트너스) — env 가 비면 렌더 0. */}
          <TravelGearLinks region={region} surface="course" />

          {/* 일자별 카드 — 장소 · 종류 · 다음 이동을 텍스트로 렌더한다(이미지만 X, 블로그 일자 카드와 같은 데이터). */}
          <div className="mt-6 space-y-5">
            {dayGroups.map((group) => (
              <section key={group.day} aria-labelledby={`day-${group.day}`} className="rounded-2xl border border-gh-line bg-white p-4 shadow-[var(--gh-shadow-card)] dark:border-slate-700 dark:bg-slate-900">
                <h2 id={`day-${group.day}`} className="text-[16px] font-extrabold tracking-tight text-gh-ink dark:text-slate-100">
                  {group.day}일차
                  <span className="ml-2 text-[12.5px] font-normal text-gh-muted dark:text-slate-400">
                    {group.spots.length}곳{group.distanceKm != null ? ` · 이동 ${group.distanceKm.toFixed(1)}km` : ""}
                    {group.facilityDay ? " · 종일 시설 일정" : ""}
                  </span>
                </h2>
                {group.facilityMeal && <p className="mt-1 text-[12.5px] text-gh-muted dark:text-slate-400">식사는 시설 안 식당 이용</p>}
                <ol className="mt-3 space-y-3">
                  {group.spots.map((spot, i) => {
                    const next = group.spots[i + 1];
                    const transit = buildTransitLine(spot, next);
                    const transitUrl = transitDirectionsUrl(spot, next);
                    return (
                    <li key={`${spot.day}-${spot.order}`} className="flex gap-3">
                      <span className="mt-0.5 w-5 shrink-0 text-right text-[13px] tabular-nums text-gh-muted">{spot.order}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <CourseSpotDetail name={spot.name} category={spot.category} lat={spot.lat} lng={spot.lng} placeId={spot.placeId} region={region} days={brief.days} />
                          {hasTicketLink(spot, region) && ticketLinkUrl(spot, region) && <TicketLink inline url={ticketLinkUrl(spot, region) as string} region={region} spot={spot.name} />}
                        </div>
                        <p className="text-[12.5px] text-gh-muted dark:text-slate-400">
                          {buildSpotMetaLine(spot, next)}
                          {transit && transitUrl && (
                            <>
                              {" · "}
                              <TransitLink url={transitUrl} region={region} days={brief.days} />
                            </>
                          )}
                        </p>
                      </div>
                    </li>
                    );
                  })}
                </ol>
              </section>
            ))}
          </div>
          {/* 광고 — 일자별 카드(본문)를 다 읽은 지점. 2026-12-14 수익화 초안: env 없으면 아무것도 안 나온다. */}
          <AdSlot kind="inline" className="mt-6" />
          {transitNotes.map((note) => (
            <p key={note} className="mt-3 text-[12px] text-gh-muted dark:text-slate-400">
              {note}
            </p>
          ))}
          {/* 긴 페이지를 끝까지 읽은 사람을 위한 두 번째 진입점 — 태블릿·데스크톱(md 이상). 그보다 좁은 모바일은 화면 하단 sticky CTA(md 미만)가 상시 보인다.
             2026-12-25 — 이전 hidden lg:block 은 768~1023px 구간에서 sticky(md:hidden)와 함께 사라져 버튼이 비었다. */}
          <div className="mt-5 hidden md:block">
            <CourseCtaLink
              region={region}
              days={brief.days}
              placement="bottom"
              className={`${ghButtonPrimary} w-full`}
            >
              이 코스로 내 일정 만들기
            </CourseCtaLink>
          </div>
          {/* 평점은 코스에 없다 — 이름·위치가 Google 콘텐츠라 출처만 밝힌다(작업지시서 2026-10-20). */}
          <GoogleAttribution variant="place" className="mt-3" />

          {/* 항공권 — 날짜 고르기 + 검색. 가격은 "최근 검색된 최저가"(예시)이고 없으면 가격 줄만 안내로 바뀐다. */}
          <FlightPriceCard card={flightCard} region={region} days={brief.days} surface="course" />
          {/* 해외 코스만 — 각 사 홈페이지로 가는 제휴 링크(특정 상품 추천 아님). */}
          {resolveScope(region) !== "domestic" && <EsimAffiliateLinks region={region} links={esimAffiliateLinks(courseEsimSubId(region), region)} />}

          {/* 광고 — 본문 끝(관련 코스로 넘어가기 전). */}
          <AdSlot kind="bottom" className="mt-8 border-t border-gh-line pt-4 dark:border-slate-800" />

          {(related.sameRegion.length > 0 || related.sameCountry.length > 0 || related.otherDestinations.length > 0) && (
            <nav aria-label="관련 코스" className="mt-8 border-t border-gh-line pt-4 dark:border-slate-800">
              {related.sameRegion.length > 0 && (
                <div>
                  <p className="mb-2 text-[13px] font-semibold text-gh-ink-2 dark:text-slate-200">{region} 다른 일정</p>
                  <ul className="flex flex-wrap gap-2">
                    {related.sameRegion.map((p) => (
                      <li key={`${p.region}-${p.days}`}>
                        <CourseLink href={courseCanonicalPath(p.region, p.days)} className="inline-flex min-h-11 items-center rounded-full border border-gh-line px-3 py-1 text-[12.5px] text-gh-plum hover:bg-gh-cream-deep dark:border-slate-700 dark:text-brand-300">
                          {p.region} {dayDisplayLabel(p.region, p.days)}
                        </CourseLink>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {related.sameCountry.length > 0 && (
                <div className="mt-4">
                  <p className="mb-2 text-[13px] font-semibold text-gh-ink-2 dark:text-slate-200">같은 나라·지역의 다른 코스</p>
                  <ul className="flex flex-wrap gap-2">
                    {related.sameCountry.map((p) => (
                      <li key={`${p.region}-${p.days}`}>
                        <CourseLink href={courseCanonicalPath(p.region, p.days)} className="inline-flex min-h-11 items-center rounded-full border border-gh-line px-3 py-1 text-[12.5px] text-gh-plum hover:bg-gh-cream-deep dark:border-slate-700 dark:text-brand-300">
                          {p.region} {dayDisplayLabel(p.region, p.days)}
                        </CourseLink>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {related.otherDestinations.length > 0 && (
                <div className="mt-4">
                  <p className="mb-2 text-[13px] font-semibold text-gh-ink-2 dark:text-slate-200">다른 여행지 코스</p>
                  <ul className="flex flex-wrap gap-2">
                    {related.otherDestinations.map((p) => (
                      <li key={`${p.region}-${p.days}`}>
                        <CourseLink href={courseCanonicalPath(p.region, p.days)} className="inline-flex min-h-11 items-center rounded-full border border-gh-line px-3 py-1 text-[12.5px] text-gh-plum hover:bg-gh-cream-deep dark:border-slate-700 dark:text-brand-300">
                          {p.region} {dayDisplayLabel(p.region, p.days)}
                        </CourseLink>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </nav>
          )}

          {relatedPosts.length > 0 && (
            <div className="mt-8 border-t border-gh-line pt-4 dark:border-slate-800">
              <p className="mb-2 text-[13px] font-semibold text-gh-ink-2 dark:text-slate-200">{region} 여행 후기</p>
              <ul className="space-y-1.5">
                {relatedPosts.map((post) => (
                  <li key={post.id}>
                    {/* Drive가 로드된 문서(이 페이지)에서 토큰 민감 목적지(/trip)로 가는 링크는 전체 문서 이동 — documentNavigation.ts */}
                    <a href={`/trip/${post.id}`} className="inline-flex min-h-11 items-center text-[13px] text-gh-plum hover:underline dark:text-brand-300">
                      {post.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* 모바일 고정(sticky) CTA — BottomTabBar(fixed, h-14+safe-area) 바로 위에 붙는다. md 이상에서는 숨김.
          12/18 합의 — 페이지 맨 아래 CTA(placement="bottom")와 섞이지 않게 placement="sticky" 로 따로 기록한다. */}
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] z-20 -mx-4 mt-6 border-t border-gh-line bg-gh-cream/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 md:hidden dark:border-slate-800 dark:bg-slate-900/95">
        <CourseCtaLink region={region} days={brief.days} placement="sticky" className={`${ghButtonPrimary} w-full`}>
          이 코스로 내 일정 만들기
        </CourseCtaLink>
      </div>
    </div>
  );
}
