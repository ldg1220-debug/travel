/**
 * 워밍 크론의 순서·재시도 규칙(순수 함수) — 작업지시서 2026-12-08 "색인 코스 500" §1-1.
 * DB·Google 에 닿지 않아 단위 테스트가 쉽다. 실제 호출은 api/cron/warm-course-brief/route.ts.
 */

export interface PlanTask {
  region: string;
  days: number;
}

export function warmTaskKey(t: PlanTask): string {
  return `${t.region}/${t.days}`;
}

/** 계절 코스 — 이 달(1~12)에 워밍을 앞세울 색인 코스. 겨울 성수기 삿포로(12~2월). 색인 목록(indexedCourses.json)은 건드리지 않고 순서에만 쓴다. */
export const SEASONAL_WARM_COURSES: ReadonlyArray<{ region: string; months: readonly number[] }> = [{ region: "삿포로", months: [12, 1, 2] }];

/** now(한국 시각 기준 월)에 계절 코스인 작업의 키 집합. */
export function seasonalWarmKeys<T extends PlanTask>(tasks: readonly T[], nowMs: number): Set<string> {
  const month = new Date(nowMs + 9 * 3600_000).getUTCMonth() + 1;
  const regions = new Set(SEASONAL_WARM_COURSES.filter((c) => c.months.includes(month)).map((c) => c.region));
  return new Set(tasks.filter((t) => regions.has(t.region)).map(warmTaskKey));
}

/** 워밍 크론 시각(vercel.json `0 8 * * *`) — 다음 워밍 예정 시각 계산용. 크론 시각을 바꾸면 여기도 같이 바꾼다. */
export const WARM_CRON_HOUR_UTC = 8;

/** now 이후(엄밀히 뒤) 처음 오는 워밍 예정 시각(ms). */
export function nextWarmAt(nowMs: number): number {
  const d = new Date(nowMs);
  const today = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), WARM_CRON_HOUR_UTC);
  return today > nowMs ? today : today + 24 * 3600_000;
}

/**
 * 저장본(createdAt)이 지금 읽을 수 있고(나이 ≤ TTL), 다음 워밍 예정 시각 전에(createdAt + TTL ≤ 다음 워밍) 만료되면 true.
 * 이미 만료된 것(missing)은 false — 그쪽은 missing 묶음이다. 경계값(= TTL)은 만료 임박으로 본다.
 */
export function expiresBeforeNextWarm(createdAtMs: number, nowMs: number, ttlMs: number): boolean {
  if (!Number.isFinite(createdAtMs)) return false;
  if (nowMs - createdAtMs > ttlMs) return false;
  return createdAtMs + ttlMs <= nextWarmAt(nowMs);
}

/**
 * 처리 순서: ① 저장본이 없는(missing) 색인 코스 → ①-2 저장본의 사전 대표 명소가 모자란 코스(degradedKeys, 2026-12-21) → ② 이번에 갱신 안 하면 다음 워밍 전에 만료되는 색인 코스(expiringSoonKeys) → ③ 지금 계절 코스(seasonalKeys, 예: 12~2월 삿포로) → ④ 나머지 색인 코스 → ⑤ 색인 밖.
 * 몫이 모자라 13개를 다 못 돌 때 밀리는 것은 뒤쪽(④)이다. 밀린 코스는 새 오류 없이 저장본 stale 서빙(#680)으로 200 을 유지한다.
 * 입력(expiring)은 이미 "오래된 순"(pickStaleTasks)이라 각 묶음 안의 순서는 입력 순서를 따른다.
 * indexedKeys 에 없는 것은 ④로 간다(지금은 색인 대상만 워밍하므로 사실상 빈 묶음).
 */
export function orderWarmTasks<T extends PlanTask>(expiring: readonly T[], missingKeys: ReadonlySet<string>, indexedKeys?: ReadonlySet<string>, expiringSoonKeys?: ReadonlySet<string>, seasonalKeys?: ReadonlySet<string>, frontKeys?: ReadonlySet<string>, degradedKeys?: ReadonlySet<string>): T[] {
  const rank = (t: T): number => {
    const k = warmTaskKey(t);
    if (indexedKeys && !indexedKeys.has(k)) return 5;
    if (missingKeys.has(k)) return 0;
    if (degradedKeys?.has(k)) return 1; // 작업지시서 2026-12-21 — 저장은 돼 있지만 사전 대표 명소가 모자란 코스: missing 바로 다음
    if (expiringSoonKeys?.has(k)) return 2;
    return seasonalKeys?.has(k) ? 3 : 4;
  };
  // frontKeys(작업지시서 2026-12-19): 같은 순위 안에서만 앞으로 — 순위(rank)는 건드리지 않는다.
  const front = (t: T): number => (frontKeys?.has(warmTaskKey(t)) ? 0 : 1);
  return expiring
    .map((t, i) => ({ t, i, r: rank(t), f: front(t) }))
    .sort((a, b) => a.r - b.r || a.f - b.f || a.i - b.i)
    .map((x) => x.t);
}

/** 대표 명소 풀 기록 중 순서 판단에 쓰는 부분(courseBuildStatus.LandmarkRegionRecord 의 일부). */
export interface LandmarkOutcome {
  fetchFailed?: boolean;
  dictSize?: number;
  placedDict?: readonly string[];
}

/**
 * 같은 순위 안에서 앞당길 코스 키 — 작업지시서 2026-12-19 warm-landmark-failed-first.
 * ① 지난 빌드에서 명소 풀 조회가 실패(fetchFailed)했거나 사전이 있는데 대표 명소가 0곳이라 저장을 건너뛴 코스,
 * ② 지난 워밍에서 대상(lastTargets)이었는데 처리 목록(lastProcessed)에 못 든 코스(몫·시간 때문에 밀림).
 * lastTargets 기록이 없으면(배포 직후) ②는 비운다. 워밍 몫·대상 수는 바꾸지 않는다 — 순서만.
 */
export function warmFrontKeys(
  targets: readonly PlanTask[],
  landmarks: Readonly<Record<string, LandmarkOutcome>> | null | undefined,
  labelOf: (days: number) => string,
  lastRun?: { targets?: readonly string[]; processed: readonly string[] } | null,
): Set<string> {
  const front = new Set<string>();
  const processed = new Set(lastRun?.processed ?? []);
  const lastTargets = new Set(lastRun?.targets ?? []);
  for (const t of targets) {
    const k = warmTaskKey(t);
    const lm = landmarks?.[`${t.region}/${labelOf(t.days)}`];
    if (lm && (lm.fetchFailed === true || ((lm.dictSize ?? 0) > 0 && (lm.placedDict?.length ?? 0) === 0))) front.add(k);
    if (lastTargets.has(k) && !processed.has(k)) front.add(k);
  }
  return front;
}

/**
 * 워밍 몫(오늘 상한의 일부)이 다 쓰여도 ① 저장본이 없는 색인 코스, ② 다음 워밍 전에 만료되는 색인 코스는 오늘 상한 100%까지 쓸 수 있다.
 * 오늘 상한 자체와 월 한도 가드는 이 예외와 무관하게 그대로다(mapsBudget).
 */
export function usesFullDailyShare(task: PlanTask, missingKeys: ReadonlySet<string>, expiringSoonKeys?: ReadonlySet<string>): boolean {
  const k = warmTaskKey(task);
  return missingKeys.has(k) || (expiringSoonKeys?.has(k) ?? false);
}

/** 전체 몫을 쓴 이유 — missing 이 우선. */
export function fullShareKind(task: PlanTask, missingKeys: ReadonlySet<string>, expiringSoonKeys?: ReadonlySet<string>): "missing" | "expiring" | null {
  const k = warmTaskKey(task);
  if (missingKeys.has(k)) return "missing";
  return expiringSoonKeys?.has(k) ? "expiring" : null;
}

/** lastWarmResult 용 — ` · 전체 몫 사용 3건(missing 1 · 만료 임박 2)`. 갱신에 성공한 건만 센다. 없으면 빈 문자열. */
export function fullShareSummary(warmed: ReadonlyArray<{ ok: boolean; share?: "missing" | "expiring" | null }>): string {
  const ok = warmed.filter((w) => w.ok && w.share);
  if (ok.length === 0) return "";
  const missing = ok.filter((w) => w.share === "missing").length;
  return ` · 전체 몫 사용 ${ok.length}건(missing ${missing} · 만료 임박 ${ok.length - missing})`;
}

/** lastWarmResult 용 — ` · 미저장 다낭4일(landmark), …`(최대 3건). 성공했는데 저장 안 된 코스(saved === false)만. 없으면 빈 문자열. */
export function unsavedSummary(warmed: ReadonlyArray<{ region: string; days: number; ok: boolean; saved?: boolean; unsavedReason?: string }>): string {
  const unsaved = warmed.filter((w) => w.ok && w.saved === false);
  if (unsaved.length === 0) return "";
  return ` · 미저장 ${unsaved.slice(0, 3).map((w) => `${w.region}${w.days}일(${w.unsavedReason ?? "unknown"})`).join(", ")}`;
}

/** 지역 상한에 밀려 처리 안 된 색인 코스 — ` · 상한 밀림 경주3일, …`(최대 3건). ordered 중 처리 목록(processed)에 없는 것. 없으면 빈 문자열. */
export function cappedSummary(ordered: readonly PlanTask[], processed: readonly PlanTask[]): string {
  const done = new Set(processed.map(warmTaskKey));
  const capped = ordered.filter((t) => !done.has(warmTaskKey(t)));
  if (capped.length === 0) return "";
  return ` · 상한 밀림 ${capped.slice(0, 3).map((t) => `${t.region}${t.days}일`).join(", ")}`;
}

/**
 * 일시 실패(transient)면 같은 실행 안에서 1회만 다시 시도한다. canRetry 가 false 면(시간 예산 소진 · 하루 몫 소진 등) 바로 실패로 둔다.
 */
export async function withTransientRetry<T>(attempt: () => Promise<T>, opts: { isTransient: (err: unknown) => boolean; canRetry: () => boolean | Promise<boolean>; onRetry?: (err: unknown) => void }): Promise<{ value: T; retried: boolean }> {
  try {
    return { value: await attempt(), retried: false };
  } catch (err) {
    if (!opts.isTransient(err) || !(await opts.canRetry())) throw err;
    opts.onRetry?.(err);
    return { value: await attempt(), retried: true };
  }
}

/** 해외 색인 코스를 워밍할지 보는 최근 사람 방문 창 — 작업지시서 2026-12-13 warm-diet-user-search §1-1. course-visit 행은 7일간 보관된다(placesRetention). */
export const WARM_HUMAN_VISIT_WINDOW_MS = 7 * 24 * 3600_000;

/**
 * 워밍 대상 고르기 — 국내 색인 코스는 항상, 해외 색인 코스는 최근 7일 안에 사람 방문(visitedKeys, 봇 제외로 기록된 것)이 있을 때만.
 * 빠진 해외 코스는 만료된 채 두고 사람이 처음 열 때 만든다. 순수 함수 — DB·Google 에 닿지 않는다.
 */
export function selectWarmTargets<T extends PlanTask>(indexed: readonly T[], visitedKeys: ReadonlySet<string>, isOverseas: (region: string) => boolean): T[] {
  return indexed.filter((t) => !isOverseas(t.region) || visitedKeys.has(warmTaskKey(t)));
}
