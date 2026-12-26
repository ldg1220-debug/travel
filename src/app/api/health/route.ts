import { NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { pool } from "@/lib/server/db";
import { externalSearchWarning } from "@/lib/searchCaller";
import { getCourseMapRenderHealth } from "@/lib/server/courseMapRenderStats";
import { getMapsUsage, PACED_SKUS } from "@/lib/server/mapsBudget";
import { briefCacheKey, COURSE_ALGO_VERSION, resolveScope } from "@/lib/server/courseBrief";
import { INDEXED_COURSES } from "@/lib/indexedCourses";
import { getCourseBuildStatus, computeWarmBudgetFit, expiringBeforeNextWarmWarning, humanJsConfirmedWarning, crawlerSpreadWarning, indexedMissingWarning, warmBudgetWarning, zeroLandmarkWarning } from "@/lib/server/courseBuildStatus";
import { getFlightsHealth } from "@/lib/server/flightPrices";
import { featureEventWriteWarnings, getFeatureEventWrites } from "@/lib/server/featureEventWrites";
import { getDisplayNameHealth } from "@/lib/server/displayNameStats";
import { getLlmHealth, llmRejectWarnings } from "@/lib/server/llmStats";
import { getAffiliateClickStats } from "@/lib/server/affiliateClickStats";
import { BLOB_ADVANCED_MONTHLY_LIMIT, getBlobAdvancedOps, isBlobLimitError } from "@/lib/server/blobBudget";

/**
 * 상태 점검 — 작업지시서 2026-10-13 "긴급: Vercel Blob 한도 초과" §3⑤. Cowork 이 주기적으로 부른다.
 * blob 은 읽기 1회(없는 경로의 get — Simple Operation 이고 null 이면 정상)로 한도·정지 오류를 감지하고, 우리가 센 이번 달 Advanced 사용량 추정치를 함께 낸다.
 * 비밀 값은 싣지 않는다.
 *
 * 작업지시서 2026-10-20 "v42가 적용되지 않습니다" A-2 — `ok`(와 HTTP 503)는 DB 기준이다. Blob 한도·오류는 `blob.status` 와 `warnings` 로만 알린다: 지금은 지도 계열을 Blob 에 쓰지 않고
 * (후기 사진 업로드만 put), 기존 이미지는 한도 중에도 열리는데 Blob 한 가지 때문에 서비스 전체 상태를 503 으로 보는 건 과하다.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 15;

type BlobHealth = { status: "ok" | "limit" | "error" | "unconfigured"; message?: string; advancedOpsEstimate: number | null; advancedOpsLimit: number };

async function checkBlob(): Promise<BlobHealth> {
  const base = { advancedOpsEstimate: await getBlobAdvancedOps(), advancedOpsLimit: BLOB_ADVANCED_MONTHLY_LIMIT };
  if (!process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID) return { status: "unconfigured", ...base };
  try {
    await get("health/probe.txt", { access: "private" }); // 없으면 null — 정상
    return { status: "ok", ...base };
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 200);
    return { status: isBlobLimitError(err) ? "limit" : "error", message, ...base };
  }
}

async function checkDb(): Promise<{ status: "ok" | "error"; message?: string }> {
  try {
    await pool.query("select 1");
    return { status: "ok" };
  } catch (err) {
    return { status: "error", message: (err instanceof Error ? err.message : String(err)).slice(0, 200) };
  }
}

export async function GET() {
  const [blob, db, maps, affiliateClicksBase, featureEventWrites, flights, displayNames, courseMapRenders, llm, courseBuildBase] = await Promise.all([checkBlob(), checkDb(), getMapsUsage(), getAffiliateClickStats(), getFeatureEventWrites(), getFlightsHealth(), getDisplayNameHealth(), getCourseMapRenderHealth(), getLlmHealth(), getCourseBuildStatus(
      COURSE_ALGO_VERSION,
      new Date(),
      undefined,
      INDEXED_COURSES.map((c) => ({ region: c.region, days: c.days, currentKey: briefCacheKey(resolveScope(c.region), c.region, c.days) })),
    )]);
  // 작업지시서 2026-12-08 "워밍 몫" — 색인 코스 1건당 워밍 text-pro · 12개 일일 필요량 · 오늘 워밍 몫(text-pro 상한 × WARM_SHARE_OF_DAILY).
  const courseBuild = { ...courseBuildBase, ...computeWarmBudgetFit(courseBuildBase.warmRuns, INDEXED_COURSES.length, maps["text-pro"].todayLimit) };
  const ok = db.status === "ok";
  const warnings: string[] = [];
  if (blob.status === "limit" || blob.status === "error") warnings.push(`blob ${blob.status}: ${blob.message ?? ""}`.trim());
  // 작업지시서 2026-12-05 §1① — 페이싱 SKU 가 오늘 몫을 다 썼으면(사용자에겐 사진 빈칸·검색 강등) 알린다. ok 는 DB 기준 그대로.
  for (const sku of PACED_SKUS) {
    const u = maps[sku];
    if (u.todayCount != null && u.todayLimit != null && u.todayCount >= u.todayLimit) warnings.push(`maps pacing: ${sku} ${u.todayCount}/${u.todayLimit}`);
  }
  // 작업지시서 2026-12-26 — 검색 하루 몫을 외부(cross-site·직접) 호출이 절반 넘게 썼으면 한 줄(계측만, ok·차단 없음). 두 SKU 중 먼저 걸리는 하나만.
  for (const sku of ["text-pro", "text-enterprise"] as const) {
    const w = externalSearchWarning(maps[sku].searchCallersToday);
    if (w) {
      warnings.push(w);
      break;
    }
  }
  // 작업지시서 2026-12-08 §1-3 — 색인 코스에 현재 버전·직전 버전 저장본이 없으면(=페이지가 일시 화면/5xx) 바로 보이게 올린다.
  const missingWarning = indexedMissingWarning(courseBuild.versionProgress?.missingList ?? []);
  if (missingWarning) warnings.push(missingWarning);
  const expiringWarning = expiringBeforeNextWarmWarning(courseBuild.indexedExpiringBeforeNextWarm);
  if (expiringWarning) warnings.push(expiringWarning);
  const warmWarning = warmBudgetWarning(courseBuild);
  if (warmWarning) warnings.push(warmWarning);
  // 작업지시서 2026-12-19 — 색인 코스 최신 기록에 사전 대표 명소가 0곳인 코스가 있으면 한 줄로 알린다(ok 는 그대로).
  const zeroLandmarks = zeroLandmarkWarning(courseBuild.landmarksByRegion);
  if (zeroLandmarks) warnings.push(zeroLandmarks);
  // 작업지시서 2026-12-20 — 사람 방문 대비 브라우저 확인 비율이 낮으면(수집기 의심) 한 줄.
  const humanJsWarning = humanJsConfirmedWarning(courseBuild.humanJsConfirmedToday);
  if (humanJsWarning) warnings.push(humanJsWarning);
  // 작업지시서 2026-12-21 — 사람 UA 가 색인 코스 대부분을 1~2번씩 훑으면(순회 수집기 의심) 한 줄. 판정은 바꾸지 않는다.
  const spreadWarning = crawlerSpreadWarning(courseBuild.humanUaCourseSpreadToday, courseBuild.indexed?.total);
  if (spreadWarning) warnings.push(spreadWarning);
  // 작업지시서 2026-12-19 — 이벤트 저장 실패·기록 멈춤(ok 는 그대로).
  warnings.push(...featureEventWriteWarnings(featureEventWrites, courseBuild.visitsHumanToday));
  // 작업지시서 2026-12-19 — 오늘 같은 400 거절이 2회 이상이면 한 줄 경고(ok 는 그대로).
  warnings.push(...llmRejectWarnings(llm?.errors, llm?.creditErrors));
  // affiliateClicks 조회가 실패(null)해도 featureEventWrites 는 보이게 한다.
  const affiliateClicks = { ...(affiliateClicksBase ?? {}), featureEventWrites };
  return NextResponse.json(
    {
      ok,
      warnings,
      db,
      blob,
      staticMapsKey: Boolean(process.env.GOOGLE_MAPS_SERVER_KEY),
      // 작업지시서 2026-10-14 "Places 호출 비용" §2① — SKU 별 이번 달 호출 수와 가드 상한(월 무료 한도의 90%). limit 에 닿으면 그 SKU 호출은 건너뛴다.
      maps,
      // 작업지시서 2026-10-21 "v44 재생성 멈춤" §2④⑤ — 코스 새 버전이 만들어지고 있는지(예약 → 시작 → 완료/실패)와 오늘 방문·직전 버전 서빙 수. 비밀 값 없음.
      courseBuild,
      // DIRECTION.md 백로그 — 제휴 링크 클릭(숙소·eSIM·입장권) 오늘(KST)·7일 합계, provider 별. 수익 판단 지표.
      affiliateClicks,
      // 작업지시서 2026-12-01 — 항공권 최저가(참고) API 상태. 토큰 값은 싣지 않는다(tokenSet 만). 경고 조건에는 넣지 않는다.
      flights,
      // 작업지시서 2026-12-19 — 장소 한글 표기 사유별 오늘(KST) 건수(저장분 재사용·새로 저장·거절·실패·live 아님)와 마지막으로 못 만든 이름 최대 10개. ok 는 그대로.
      displayNames: displayNames ? { ...displayNames, lastError: llm?.lastErrorBySource.displayNames ?? null } : displayNames,
      // 작업지시서 2026-12-19 — LLM(Anthropic) 호출 결과: 오늘(KST) 위치별 ok / http:{status} / timeout 건수, 오류 종류별 건수, 마지막 오류 1건(type·message 앞 120자). 키·요청 본문 없음.
      llm,
      // 작업지시서 2026-12-19 — 코스 지도 실제 렌더(Static Maps 호출) 수: 오늘(태평양 시간, maps.static.todayCount 와 같은 날짜)·7일·현재 배포의 첫 3시간.
      courseMapRenders,
      checkedAt: new Date().toISOString(),
    },
    { status: ok ? 200 : 503, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } },
  );
}
