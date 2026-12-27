/**
 * 작업지시서 2026-12-13 "계획 화면 해외 검색" — /api/places/search 응답의 안내 문구(클라이언트·서버 공용).
 * `limited: true` = 하루 몫이 차서 Google 을 부르지 않고 빈 결과를 돌려줬다(결과 없음과 다르다).
 */
export const OVERSEAS_FOUND_NOTICE = "해외 장소로 찾았어요";

/** 리셋 시각(`quotaResetAt` ISO)을 KST 로 보고 "내일 오후 5시" 같은 말로 바꾼다. 알 수 없으면 "내일 오후 5시"(서머타임 종료 후 기준). */
export function limitedSearchMessage(quotaResetAt?: string, now: Date = new Date()): string {
  let when = "내일 오후 5시";
  const reset = quotaResetAt ? new Date(quotaResetAt) : null;
  if (reset && !Number.isNaN(reset.getTime())) {
    const kst = (d: Date) => new Date(d.getTime() + 9 * 3600_000);
    const r = kst(reset);
    const dayDiff = Math.round((Date.UTC(r.getUTCFullYear(), r.getUTCMonth(), r.getUTCDate()) - (() => { const n = kst(now); return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()); })()) / 86400_000);
    const h = r.getUTCHours();
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    when = `${dayDiff <= 0 ? "오늘" : "내일"} ${h < 12 ? "오전" : "오후"} ${hour12}시`;
  }
  return `오늘 해외 장소 검색이 많아 잠시 쉬고 있어요. ${when} 이후 다시 시도해 주세요.`;
}

/** Google 오류 등으로 서버가 예비 목록(`source: "mock"`)을 돌려줬을 때·네트워크 실패 때 "결과 없음" 대신 보이는 안내. */
export const SEARCH_RETRY_MESSAGE = "잠시 후 다시 검색해 주세요.";

/** `/api/places/search` 가 실제 검색이 아닌 예비 목록을 돌려줬는지 — 그러면 결과로 보이지 않고 다시 검색할 수 있게 한다. */
export function isFallbackSearchSource(source: unknown): boolean {
  return source === "mock";
}

/**
 * `/api/places/search` 응답 판정 — 두 검색창(계획 지도 · 후기 작성)이 같은 규칙을 쓴다.
 * - "limited": 하루 몫이 차서 빈 결과. 서버가 `source: "mock"` 과 함께 보내므로 mock 판정보다 먼저 본다(기존 리셋 시각 안내 유지).
 * - "failed": HTTP 오류 또는 Google 오류로 온 예비 목록(mock) — 결과로 보이지 않고 같은 검색어를 다시 제출할 수 있다.
 * - "ok": google·kakao 정상 응답(0건 포함) — 같은 검색어 재제출은 막는다.
 */
export type SearchResponseKind = "ok" | "limited" | "failed";
export function classifySearchResponse(r: { ok?: boolean; source?: unknown; limited?: boolean; places?: readonly unknown[] }): SearchResponseKind {
  if (Boolean(r.limited) && (r.places ?? []).length === 0) return "limited";
  if (r.ok === false || isFallbackSearchSource(r.source)) return "failed";
  return "ok";
}
