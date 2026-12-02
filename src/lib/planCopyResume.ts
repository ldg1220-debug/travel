// 담아가기 → 로그인 → 이어가기 경로의 순수 로직(작업지시서 2026-12-02).
// PlannerBoard(이어가기 effect)와 PlanCopyLoginReturn(복귀 계측)이 같은 키·파싱을 쓴다.
export const PENDING_SHARED_COPY_KEY = "tradule:pendingSharedCopyToken";
/** 담아가기 때문에 로그인 버튼을 눌렀다는 표시(복귀 계측용, 1회성). */
export const COPY_LOGIN_MARK_KEY = "tradule:planCopyLoginMark";

export interface PendingSharedCopy {
  token: string;
  startDate?: string;
  undated?: boolean;
  source?: string;
}

/** 옛 형식(토큰 문자열만)과 새 형식(JSON)을 모두 받는다. 깨진 값은 null. */
export function parsePendingSharedCopy(raw: string | null): PendingSharedCopy | null {
  if (!raw) return null;
  try {
    const p: unknown = raw.startsWith("{") ? JSON.parse(raw) : { token: raw };
    if (typeof p !== "object" || p === null) return null;
    const o = p as Record<string, unknown>;
    if (typeof o.token !== "string" || !o.token) return null;
    return {
      token: o.token,
      startDate: typeof o.startDate === "string" ? o.startDate : undefined,
      undated: typeof o.undated === "boolean" ? o.undated : undefined,
      source: typeof o.source === "string" ? o.source : undefined,
    };
  } catch {
    return null;
  }
}

/** 지금 화면(shareToken)에서 이어서 담아야 하는가. */
export function shouldResumeSharedCopy(pending: PendingSharedCopy | null, shareToken: string | undefined, hasSession: boolean): boolean {
  return Boolean(pending && shareToken && hasSession && pending.token === shareToken);
}

/** "/planner/{token}" 경로에서 토큰을 뽑는다(쿼리 제외 경로 기준). */
export function shareTokenFromPath(path: string): string | null {
  const m = /^\/planner\/([^/]+)\/?$/.exec(path);
  return m ? decodeURIComponent(m[1]) : null;
}

export interface LoginReturnProps {
  pendingFound: boolean;
  tokenMatch: boolean;
  path: string;
}

export function buildLoginReturnProps(pending: PendingSharedCopy | null, path: string): LoginReturnProps {
  return { pendingFound: pending !== null, tokenMatch: pending !== null && shareTokenFromPath(path) === pending.token, path };
}
