// 익명 방문자 ID(vid) — 같은 브라우저를 알아보기 위한 무작위 UUID. 이름·이메일·IP·지문 정보는 넣지 않는다.
export const VISITOR_ID_KEY = "travel-visitor-id-v1";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** UUID 형식이면 소문자로 돌려주고, 아니면 null(서버가 버린다). */
export function sanitizeVisitorId(v: unknown): string | null {
  return typeof v === "string" && UUID_RE.test(v) ? v.toLowerCase() : null;
}

/** localStorage 의 방문자 ID(없으면 새로 만든다). localStorage 불가·생성 실패면 null — vid 없이 보낸다. */
export function getOrCreateVisitorId(): string | null {
  try {
    const existing = sanitizeVisitorId(window.localStorage.getItem(VISITOR_ID_KEY));
    if (existing) return existing;
    const id = sanitizeVisitorId(crypto.randomUUID());
    if (!id) return null;
    window.localStorage.setItem(VISITOR_ID_KEY, id);
    return id;
  } catch {
    return null;
  }
}
