// plan_save 이벤트의 source 를 정하는 단일 출처(작업지시서 2026-12-05).
// 저장된 계획 데이터(DB·SavedPlan)에는 출처 표시가 없으므로, 담아가기(복사) 성공 시 이 탭의
// sessionStorage 에 출처를 잠깐 남기고 "계획 저장" 때 읽는다. 저장 구조는 바꾸지 않는다.
export type PlanSaveSource = "course" | "shared" | "trip-post" | "scratch";

export const PLAN_ORIGIN_KEY = "tradule:planOrigin";
/** 담아간 뒤 이 시간 안의 첫 저장만 그 출처로 센다. */
export const PLAN_ORIGIN_TTL_MS = 6 * 60 * 60 * 1000;

const COPIED_SOURCES: readonly string[] = ["course", "shared", "trip-post"];

/** 저장해 둔 문자열 → plan_save source. 없음·깨짐·만료 → scratch. */
export function resolvePlanSaveSource(raw: string | null | undefined, now: number = Date.now()): PlanSaveSource {
  if (!raw) return "scratch";
  try {
    const v = JSON.parse(raw) as { source?: unknown; at?: unknown };
    if (typeof v.source !== "string" || !COPIED_SOURCES.includes(v.source)) return "scratch";
    if (typeof v.at !== "number" || now - v.at > PLAN_ORIGIN_TTL_MS || v.at > now + 60_000) return "scratch";
    return v.source as PlanSaveSource;
  } catch {
    return "scratch";
  }
}

/** planCopy 의 source("course"|"itinerary"|"trip_post") → 복사 출처. */
export function copyOriginFromPlanCopySource(source: string): Exclude<PlanSaveSource, "scratch"> {
  if (source === "course") return "course";
  if (source === "trip_post" || source === "trip-post") return "trip-post";
  return "shared";
}

/** 담아가기 성공 시 호출 — 저장소를 못 쓰면 조용히 무시한다. */
export function markPlanOrigin(source: Exclude<PlanSaveSource, "scratch">): void {
  try {
    sessionStorage.setItem(PLAN_ORIGIN_KEY, JSON.stringify({ source, at: Date.now() }));
  } catch {
    /* 프라이빗 모드 등 */
  }
}

/** 계획 저장 시 호출 — source 를 정하고 표시를 지운다(다음 저장이 잘못 이어받지 않게). */
export function consumePlanSaveSource(): PlanSaveSource {
  try {
    const source = resolvePlanSaveSource(sessionStorage.getItem(PLAN_ORIGIN_KEY));
    sessionStorage.removeItem(PLAN_ORIGIN_KEY);
    return source;
  } catch {
    return "scratch";
  }
}
