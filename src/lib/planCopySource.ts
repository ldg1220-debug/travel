// 담아가기 이벤트(plan_copy_*)의 source 를 정하는 단일 출처(작업지시서 2026-11-30).
// 콘텐츠 계획(코스 페이지 CTA 로 열린 계획)이면 "course", 일반 공유 계획이면 "itinerary".
// 로그인 후 이어가기는 sharedData 가 아직 없을 수 있어 저장해 둔 값을 우선한다.
export type PlanCopySource = "course" | "itinerary";

export function resolvePlanCopySource(isContentPlan: boolean | undefined | null, stored?: string | null): PlanCopySource {
  if (stored === "course" || stored === "itinerary") return stored;
  return isContentPlan === true ? "course" : "itinerary";
}

/** 이벤트 props — 콘텐츠 계획이면 region 도 함께 남긴다. */
export function planCopyProps(source: PlanCopySource, region?: string | null, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return source === "course" && region ? { source, region, ...extra } : { source, ...extra };
}
