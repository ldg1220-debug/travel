import { purgeExpiredPlacesCache } from "@/lib/server/placesRetention";
import { fetchRecentlyVisitedTasks, groupTasksByRegion } from "@/lib/server/courseVisits";
import { INDEXED_COURSES } from "@/lib/indexedCourses";
import { daysToLabel } from "@/lib/coursePages";
import { purgeOldUserAgents, readWarmCarryover, recordWarmRun, recordWarmUsage, type WarmCourseUsage, warmErrorLabel, warmSourceFrom } from "@/lib/server/courseBuildStatus";
import { isMapsThrottled, runWithFullWarmShare, runWithMapsSource, runWithTextProTally, throttledSkus, type TextProTally } from "@/lib/server/mapsBudget";
import { cappedSummary, fullShareKind, fullShareSummary, orderWarmTasks, seasonalWarmKeys, selectWarmTargets, unsavedSummary, usesFullDailyShare, warmFrontKeys, warmTaskKey, WARM_HUMAN_VISIT_WINDOW_MS, withTransientRetry } from "@/lib/server/warmPlan";
import { NextRequest, NextResponse } from "next/server";
import { withApiErrorHandling } from "@/lib/server/apiHandler";
import { checkWarmSaved, getCourseBrief, isFreshBriefPayload, mapWithConcurrency, pickDegradedStoredTasks, pickStaleTasks, resolveScope, TransientApiFailureError, type CourseDays, type WarmTask } from "@/lib/server/courseBrief";

/**
 * Vercel Cron(vercel.json, 하루 1회) — 블로그 파이프라인이 실제로 쓸
 * 지역들의 course-brief 응답을 미리 만들어 캐시를 채워둔다.
 *
 * 작업지시서 2026-09-02 "워밍 재설계" §A: 이전 설계(전체 58개 지역을
 * 지역당 30초 예산으로 한 번에 순회)는 최대 29분이 걸릴 수 있어 Vercel
 * 서버리스 함수 시간 안에 절대 완주할 수 없었다 — 실측(Run 버튼 수동
 * 실행)으로도 캐시가 전혀 안 쌓였다. "완주 실패 → 아무것도 안 남음"
 * 구조라 예산을 아무리 조정해도 근본적으로 고쳐지지 않는 문제였다.
 *
 * 대신 매 실행마다 작은 배치(BATCH_SIZE)만 처리해 반드시 완주하는
 * 쪽으로 바꿨다: 캐시가 없거나 가장 오래된 (지역, 일수) 조합부터
 * 순서대로 채운다(pickStaleTasks). 필요하면 Vercel Cron Jobs 화면의
 * Run 버튼으로 수동으로도 여러 번 돌려 더 빨리 채울 수 있다(매번 다른
 * 배치를 고르므로).
 *
 * 작업지시서 2026-09-06 "정정 및 실측" §4-4: 대상 지역을
 * /api/content/regions와 같은 소스(discoverData.ts의 flatRegions)로
 * 통일한다 — 이전엔 DOMESTIC_CITY_SEEDS/allSpots에서 뽑은 좁은
 * 목록(58곳)만 워밍했는데, AutoPipeline에 "쓸 수 있다"고 알려주는
 * regions API는 198곳을 돌려주고 있어 둘이 어긋나 있었다.
 *
 * 일수는 국내 1일 · 해외 2일·3일로 워밍한다 — AutoPipeline의 상식
 * 게이트(REGION_PROFILES)상 해외는 minDays>=2가 하드 규칙이라 해외 1일
 * 코스는 애초에 블로그에서 쓰이지 않는다. days=3은 작업지시서
 * 2026-09-06 "승격 후 실측" §7-4에서 실측(오사카 20.5초, skipLlm 적용
 * 후)으로 안전성이 확인된 뒤 추가했다.
 */

export const dynamic = "force-dynamic";
// 코스 생성(LLM+DP, 우리가 직접 제어 못 함) 자체가 가끔 느릴 수 있어
// 안전망으로 크게 잡아둔다. 정상 실행이라면 이 값에 근접할 일이 없어야
// 한다.
export const maxDuration = 90;

// 지시서 2026-09-06 §4-3이 BATCH_SIZE=20을 "실측(5개=20.39초) 기준 90초
// 예산 안에서 여유(약 70초)"라 봤지만, 그 실측은 days=2(당시 skipLlm
// 없이 day1·day2 모두 LLM 호출)였다 — 동시성 3에서 20개를 처리하면
// worst case(전부 cold) ceil(20/3)=7 그룹 × 지역당 최대 십수 초로
// 90초에 바짝 붙는다. 여기에 이번에 새로 추가하는 overseas days=3
// 태스크는 배포 직후 전부 캐시가 없어(pickStaleTasks가 "캐시 없음"을
// 가장 오래된 것으로 취급) 첫 며칠간 배치를 통째로 차지할 수 있다 —
// "배치가 완주 못 하면 아무것도 안 남는다"(작업지시서 2026-09-02
// "워밍 재설계")는 교훈을 다시 어기지 않도록 보수적으로 낮춘다.
// 한 번에 후보로 뽑는 최대 건수 — 실제로 처리하는 건수는 시간 예산(WARM_START_DEADLINE_MS)이 정한다.
const WARM_START_DEADLINE_MS = 55_000; // 이후엔 새 조합을 시작하지 않는다(진행 중인 것이 최대 ~21초 → maxDuration 90초 안)
const PER_REGION_ENRICH_BUDGET_MS = 8000; // 지시서 §A-3 권장값
const WARM_CONCURRENCY = 3; // 지시서 §A-3 권장값

// 작업지시서 2026-10-14 "긴급: #319 이후 Places 호출 비용" §2③ — 매일 20지역 일괄 재조회는 Places 무료 한도(Enterprise 월 1,000회)를 넘는다.
// 최근 26시간 안에 방문(코스 페이지 · course-brief 요청)된 조합만, 그중 캐시가 곧 만료되는(20시간 이상 묵은) 것부터 갱신한다.
// 작업지시서 2026-10-15 "긴급: 평점 검색(Enterprise) 하루 만에 243/900" §2④ — 후보 풀이 지역 단위로 공유되므로 단위를 "조합 5개"에서 "지역 2개"로 바꿨다:
// WARM_DAILY_MAX = 하루에 갱신할 지역 수(기본 2) — 그 지역의 방문된(만료 임박) 일수는 전부 같은 풀로 만든다. 워밍은 Places 호출을 오늘 상한의 WARM_SHARE_OF_DAILY(50%)까지만 쓴다(mapsBudget).
// 방문 없는 조합은 만료된 채로 두고 다음 첫 요청 때 만든다(월 예산 가드 안에서). 환경 변수 WARM_DAILY_MAX 로 조정한다.
const WARM_DAILY_MAX_DEFAULT = 12; // 2026-10-23 "#338 검증" §2② — 2 → 10. 사이트맵 코스 절반이 비어 있어 하루 2지역으로는 줄지 않았다(워밍 몫 = 오늘 상한의 50% 안에서만 돈다)
// 캐시 TTL 26시간, 크론은 하루 1회(24h 간격) — 22h 기준이면 크론 직후 2시간 뒤에 생긴 캐시가 건너뛰어져 만료→missing 이 반복됐다(#357 A안, 동근님 승인).
// 2시간 미만으로 막 갱신된 것만 건너뛰고 나머지는 매 크론 갱신한다.
// 2026-12-07: 크론이 구글 하루 몫 리셋 직후(08:00 UTC = 17:00 KST) 실행이라 워밍이 그날 몫을 먼저 쓴다(예전 05:00 UTC 는 몫이 거의 소진된 뒤라 pacing 실패 반복).
const WARM_MIN_AGE_MS = 2 * 60 * 60 * 1000;
function warmDailyMax(): number {
  const n = Number(process.env.WARM_DAILY_MAX);
  return Number.isInteger(n) && n >= 0 ? n : WARM_DAILY_MAX_DEFAULT;
}

function warmFailureSummary(warmed: Array<{ region: string; days: number; ok: boolean; error?: string }>): string {
  const failed = warmed.filter((w) => !w.ok);
  if (failed.length === 0) return "";
  return ` · 실패 ${failed.slice(0, 3).map((w) => `${w.region}${w.days}일(${w.error ?? "?"})`).join(", ")}`;
}

/** 저장 확인 시 DB now() 와 서버 시계 차이로 방금 저장한 행을 놓치지 않게 두는 여유(직전 저장은 ~24h 전이라 1분 여유는 판정에 영향 없음). */
const WARM_SAVED_CLOCK_SKEW_MS = 60_000;

export const GET = withApiErrorHandling(async (request: NextRequest) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET이 설정되지 않았어요" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 작업지시서 2026-10-28 "사람이 열 때만" — 워밍 대상은 색인 대상 코스(src/data/indexedCourses.json)뿐이고, 2시간 이상 묵은 것은 매 크론 갱신한다(#357).
  // 방문 기반 선정·빈 조합 미리 채우기·미뤄진 조합 우선은 폐지했다 — 나머지 코스는 사람이 열 때 만든다.
  const indexedTasks: WarmTask[] = INDEXED_COURSES.map((c) => ({ region: c.region, days: c.days as CourseDays }));
  // 작업지시서 2026-12-13 warm-diet-user-search §1-1 — 국내는 매일, 해외는 최근 7일 안에 사람이 연 코스만 워밍한다(방문 기록은 사람 방문만 남긴다). 방문 없는 해외 코스는 만료된 채 두고 사람이 처음 열 때 만든다.
  // 방문 기록을 못 읽으면(빈 목록) 해외는 이번엔 건너뛴다 — 하루 몫을 방문 없는 코스에 쓰지 않는다.
  const visitedKeys = new Set((await fetchRecentlyVisitedTasks(WARM_HUMAN_VISIT_WINDOW_MS)).map(warmTaskKey));
  const warmTargets = selectWarmTargets(indexedTasks, visitedKeys, (region) => resolveScope(region) === "overseas");
  const expiring = await pickStaleTasks(warmTargets, warmTargets.length, { minAgeMs: WARM_MIN_AGE_MS, tieSeed: Math.floor((Date.now() + 9 * 3600_000) / 86_400_000) }); // 오래된 순(캐시 없음·지난 워밍 실패 포함) · 동률은 날짜로 돌린다
  // 작업지시서 2026-12-08 §1-1 — 저장본이 없는(missing) 색인 코스를 맨 앞에: 하루만 워밍이 빠져도 그 페이지는 500/일시 화면이 된다. 그 코스는 워밍 몫이 다 쓰여도 오늘 상한 100%까지 쓸 수 있다.
  const missingTasks = await pickStaleTasks(warmTargets, warmTargets.length, { missingOnly: true }).catch(() => [] as WarmTask[]);
  const missingKeys = new Set(missingTasks.map(warmTaskKey));
  // 작업지시서 2026-12-09 — 이번에 갱신하지 않으면 다음 워밍 전에 TTL 이 끝나는 색인 코스도 missing 처럼 오늘 상한 100%까지 쓴다(순서는 missing → 만료 임박 → 나머지). 오늘 상한·월 한도 가드는 그대로.
  const expiringSoonTasks = await pickStaleTasks(warmTargets, warmTargets.length, { expiringBeforeNextWarmOnly: true }).catch(() => [] as WarmTask[]);
  const expiringSoonKeys = new Set(expiringSoonTasks.map(warmTaskKey));
  const indexedKeys = new Set(indexedTasks.map(warmTaskKey));
  // 작업지시서 2026-12-19 — 같은 순위 안에서 ① 지난 빌드의 명소 풀 조회 실패·대표 명소 0곳 코스 ② 지난 워밍에서 밀린 코스를 앞으로(순위·몫·대상 수는 그대로).
  const carry = await readWarmCarryover();
  const frontKeys = warmFrontKeys(warmTargets, carry.landmarks, (d) => daysToLabel(d as CourseDays), carry.lastRun);
  // 작업지시서 2026-12-21 degraded-brief-guard §5 — 저장본의 사전 대표 명소가 min(일수, 사전 수)곳에 못 미치는 코스(부실본)를 missing 바로 다음으로. 읽기 1회, 새 Google 호출 없음.
  const degradedKeys = new Set((await pickDegradedStoredTasks(warmTargets).catch(() => [] as WarmTask[])).map(warmTaskKey));
  const orderedTasks = orderWarmTasks(expiring, missingKeys, indexedKeys, expiringSoonKeys, seasonalWarmKeys(indexedTasks, Date.now()), frontKeys, degradedKeys);
  const regionGroups = groupTasksByRegion(orderedTasks, warmDailyMax());
  const batch = regionGroups.flat();

  const startedAt = Date.now();
  let skipped = 0;
  const usage: WarmCourseUsage[] = []; // 코스별 text-pro 사용량(작업지시서 2026-12-08 "워밍 몫") — 새 호출 없이 예약 경로의 메모리 tally 만 읽는다
  // 지역끼리는 병렬(WARM_CONCURRENCY), 한 지역의 일수는 순서대로 — 같은 후보 풀을 동시에 두 번 만들지 않는다. 워밍 호출은 mapsBudget 에서 "warm" 출처로 센다.
  const results = await runWithMapsSource("warm", () =>
    mapWithConcurrency(regionGroups, WARM_CONCURRENCY, async (group) => {
      const out: Array<{ region: string; days: CourseDays; ok: boolean; spots?: number; rated?: number; cacheable?: boolean; saved?: boolean; unsavedReason?: string; error?: string; share?: "missing" | "expiring" | null }> = [];
      for (const { region, days } of group) {
        if (Date.now() - startedAt > WARM_START_DEADLINE_MS) {
          skipped++;
          continue;
        }
        const full = usesFullDailyShare({ region, days }, missingKeys, expiringSoonKeys);
        const share = fullShareKind({ region, days }, missingKeys, expiringSoonKeys);
        const tally: TextProTally = { textPro: 0 };
        const courseStartedAt = Date.now();
        const build = () => runWithTextProTally(tally, () => getCourseBrief(region, days, PER_REGION_ENRICH_BUDGET_MS, { refresh: true })); // refresh 없이 부르면 캐시 히트로 created_at 이 안 바뀌어 26h 뒤 만료 → 색인 missing (2026-11-16)
        try {
          // transient 실패는 같은 실행 안에서 1회만 다시 시도한다(시간 예산 안 · 오늘 몫이 막혀 있지 않을 때만).
          const { value: brief } = await withTransientRetry(() => (full ? runWithFullWarmShare(build) : build()), {
            isTransient: (e) => e instanceof TransientApiFailureError,
            canRetry: async () => Date.now() - startedAt < WARM_START_DEADLINE_MS && !(await (full ? runWithFullWarmShare(() => isMapsThrottled("text-pro")) : isMapsThrottled("text-pro"))),
            onRetry: (e) => console.warn(`[warm-course-brief] ${region}(${days}일) transient → 1회 재시도:`, e instanceof Error ? e.message : e),
          });
          // 작업지시서 2026-12-20 warm-unsaved-course — 이번 실행에서 실제로 저장됐는지(created_at ≥ 이 코스 시작) 확인한다. 읽기 1회, 실패해도 워밍 결과엔 영향 없다(측정 전용).
          const check = await checkWarmSaved(region, days, brief, courseStartedAt - WARM_SAVED_CLOCK_SKEW_MS).catch((e) => {
            console.error(`[warm-course-brief] ${region}(${days}일) 저장 확인 실패:`, e);
            return null;
          });
          usage.push({ region, days, textPro: tally.textPro, ok: true, ...(check ? { saved: check.saved, ...(check.unsavedReason ? { unsavedReason: check.unsavedReason } : {}) } : {}) });
          out.push({ region, days, ok: true, spots: brief.spots.length, cacheable: isFreshBriefPayload(brief), share, ...(check ?? {}) }); // cacheable=false 면 캐시에 저장되지 않아 색인 missing 으로 남는다
        } catch (err) {
          console.error(`[warm-course-brief] ${region}(${days}일) 실패:`, err);
          usage.push({ region, days, textPro: tally.textPro, ok: false });
          const transient = err instanceof TransientApiFailureError;
          const throttled = transient ? await (full ? runWithFullWarmShare(() => isMapsThrottled("text-pro")) : isMapsThrottled("text-pro")) : false; // 워밍 출처 안이라 워밍 몫까지 본다
          const skus = throttled ? await throttledSkus() : []; // 어느 SKU 가 막혔는지(진단)
          out.push({ region, days, ok: false, share, error: warmErrorLabel(err instanceof Error ? err.message : String(err), { transient, spotCount: transient ? err.spotCount : -1, throttled, skus }) }); // health lastWarmResult 로 실패 원인을 노출
        }
      }
      return out;
    }),
  );
  const warmed = results.flat();

  // Vercel 로그 패널이 응답 본문을 보여주지 않아, 실행 결과를 로그로도
  // 남긴다 — 지시서 §5 "크론 응답에 요약 로그를 남기시면 다음부터
  // 확인이 쉬워집니다".
  console.log(
    `[warm-course-brief] ${warmed.length}건 처리:`,
    warmed.map((w) => `${w.region}(${w.days}일)${w.ok ? `✓ rated=${w.rated}/${w.spots}` : "✗"}`).join(", "),
  );

  await recordWarmUsage(usage, new Date(), warmTargets.map(warmTaskKey)); // health courseBuild.warmRuns / warmTextProPerCourse
  await purgeOldUserAgents(); // 이틀 넘은 User-Agent 카운터 정리
  const source = warmSourceFrom(request.headers.get("user-agent"), request.headers.get("x-warm-source"));
  await recordWarmRun(`처리 ${warmed.length}건(성공 ${warmed.filter((w) => w.ok).length} · 저장대상 ${warmed.filter((w) => w.saved === true).length}) · 색인 대상 ${indexedTasks.length} · 워밍 대상 ${warmTargets.length} · 갱신 대상 ${expiring.length} · 지역 ${regionGroups.length}${fullShareSummary(warmed)}${warmFailureSummary(warmed)}${unsavedSummary(warmed)}${cappedSummary(orderedTasks, batch)}`, new Date(), source); // health courseBuild.lastWarm*

  // 작업지시서 2026-10-14 "Google Places 데이터 보관 기간 점검" §2 — 보관 기간이 지난 Places 유래 캐시 행(이름·평점 26h+2h · 좌표 30일)을 지운다.
  const purged = await purgeExpiredPlacesCache().catch((err) => {
    console.error("[warm-course-brief] places cache purge failed:", err);
    return null;
  });
  if (purged) console.log(`[warm-course-brief] places cache purge: content=${purged.content} latLng=${purged.latLng}`);

  return NextResponse.json({ ok: true, purged, indexed: indexedTasks.length, warmTargets: warmTargets.length, expiring: expiring.length, dailyMaxRegions: warmDailyMax(), regions: regionGroups.length, batchSize: batch.length, processed: warmed.length, skippedByDeadline: skipped, elapsedMs: Date.now() - startedAt, warmed });
});
