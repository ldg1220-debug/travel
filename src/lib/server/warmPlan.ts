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

/**
 * 처리 순서: ① 저장본이 없는(missing) 색인 코스 → ② 저장본이 오래된 색인 코스 → ③ 나머지.
 * 입력(expiring)은 이미 "오래된 순"(pickStaleTasks)이라 ②는 그 순서를 따르고, missing 은 앞으로 뽑아낸다(각 묶음 안의 순서는 유지).
 * indexedKeys 에 없는 것은 ③으로 간다(지금은 색인 대상만 워밍하므로 사실상 빈 묶음).
 */
export function orderWarmTasks<T extends PlanTask>(expiring: readonly T[], missingKeys: ReadonlySet<string>, indexedKeys?: ReadonlySet<string>): T[] {
  const rank = (t: T): number => {
    const k = warmTaskKey(t);
    if (indexedKeys && !indexedKeys.has(k)) return 2;
    return missingKeys.has(k) ? 0 : 1;
  };
  return expiring
    .map((t, i) => ({ t, i, r: rank(t) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.t);
}

/**
 * 워밍 몫(오늘 상한의 일부)이 다 쓰여도 저장본이 없는 색인 코스는 오늘 상한 100%까지 쓸 수 있다.
 * 월 한도 가드는 이 예외와 무관하게 그대로다(mapsBudget).
 */
export function usesFullDailyShare(task: PlanTask, missingKeys: ReadonlySet<string>): boolean {
  return missingKeys.has(warmTaskKey(task));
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
