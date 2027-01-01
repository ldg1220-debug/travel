import { pool } from "./db";
import { bumpBy } from "./displayNameStats";
import { kstDateString } from "./featureEventWrites";

/**
 * Anthropic(LLM) 호출 결과 카운터 + 마지막 오류 — 작업지시서 2026-12-19 "llm-400-reason".
 * displayNameStats 와 같은 방식(place_candidate_cache 의 날짜(KST)별 카운터 행, 새 테이블·컬럼 없음).
 * 저장하는 것은 호출 위치·결과 코드·오류 type·message 앞 120자뿐이다(API 키·요청 본문은 기록하지 않는다). 모든 쓰기는 실패해도 호출 흐름을 막지 않는다.
 */

export type LlmSource = "displayNames" | "courseLlm" | "courseRecommendV2";
export const LLM_SOURCES: readonly LlmSource[] = ["displayNames", "courseLlm", "courseRecommendV2"];

export const LLM_ERROR_MESSAGE_MAX = 120;

export interface LlmErrorInfo {
  status: number;
  type: string;
  message: string;
}
/** capped = 하루 상한(courseRecommendGuard)에 닿아 AI 를 부르지 않고 규칙 기반으로 만든 건. */
export type LlmCallResult = { kind: "ok" } | { kind: "capped" } | { kind: "timeout" } | { kind: "other" } | ({ kind: "http" } & LlmErrorInfo);

export interface LlmLastError extends LlmErrorInfo {
  at: string;
  source?: LlmSource;
  /** 오류 message 로 알아낸 원인 — 지금은 "credit"(Anthropic 크레딧 부족)뿐. type 은 그대로(invalid_request_error). */
  reason?: "credit";
}

/** 오류 message 에 `credit balance` 가 있으면(대소문자 무시) 크레딧 부족. */
export function isCreditError(message: string | null | undefined): boolean {
  return /credit balance/i.test(message ?? "");
}

/** 오류 본문에서 비밀처럼 보이는 것(현재 키·sk-… 토큰)을 가린다. */
function scrub(s: string): string {
  let out = s.replace(/sk-[A-Za-z0-9_-]{8,}/g, "[redacted]");
  const key = process.env.LLM_API_KEY;
  if (key && key.length >= 8) out = out.split(key).join("[redacted]");
  return out;
}

/** Anthropic 오류 본문 → {type, message}. JSON 이 아니거나 필드가 없으면 type "unknown"·message "". type 은 키 이름에 쓰이므로 소문자·숫자·_ 만 남긴다. */
export function parseAnthropicError(body: string): { type: string; message: string } {
  try {
    const j = JSON.parse(body) as { error?: { type?: unknown; message?: unknown } } | null;
    const e = j && typeof j === "object" ? j.error : undefined;
    const type = typeof e?.type === "string" ? e.type.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 60) : "";
    const message = typeof e?.message === "string" ? scrub(e.message).slice(0, LLM_ERROR_MESSAGE_MAX) : "";
    return { type: type || "unknown", message };
  } catch {
    return { type: "unknown", message: "" };
  }
}

/** 응답(!ok)을 읽어 오류 정보로. 본문을 못 읽어도 status 는 남긴다. */
export async function readAnthropicError(res: { status: number; text: () => Promise<string> }): Promise<LlmErrorInfo> {
  let body = "";
  try {
    body = await res.text();
  } catch {
    // 본문을 못 읽어도 status 는 남긴다.
  }
  return { status: res.status, ...parseAnthropicError(body) };
}

export function isTimeoutError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  return name === "TimeoutError" || name === "AbortError";
}

export function llmCallKey(source: LlmSource, outcome: string, now = new Date()): string {
  return `llm:${kstDateString(now)}:${source}:${outcome}`;
}
export function llmErrorKey(status: number, type: string, now = new Date()): string {
  return `llm-error:${kstDateString(now)}:${status}:${type}`;
}
export function llmLastErrorKey(source: LlmSource, now = new Date()): string {
  return `llm-last-error:${kstDateString(now)}:${source}`;
}

/** 오늘(KST) 크레딧 부족 오류 건수 행. */
export function llmCreditKey(now = new Date()): string {
  return `llm-credit:${kstDateString(now)}`;
}
/** 오늘(KST) 코스 키(`지역/일수`)별 LLM 실패→휴리스틱 폴백 건수 행. */
export function llmFallbackKey(course: string, now = new Date()): string {
  return `llm-fallback:${kstDateString(now)}:${course}`;
}

/** 코스 생성에서 LLM 이 실패해 규칙 기반으로 폴백했음을 센다(코스 키 예: "제주/2박3일"). 절대 던지지 않는다. */
export async function recordLlmFallback(course: string, now = new Date()): Promise<void> {
  try {
    await bumpBy(llmFallbackKey(course.slice(0, 80), now), 1);
  } catch (err) {
    console.error("[llmStats] fallback record failed:", err instanceof Error ? err.message : "unknown");
  }
}

/** 오늘 코스 키별 LLM 폴백 건수 — 예: {"제주/2박3일": 1}. 읽기 실패면 null. */
export async function getLlmFallbackToday(now = new Date()): Promise<Record<string, number> | null> {
  try {
    const prefix = llmFallbackKey("", now);
    const r = await pool.query<{ cache_key: string; payload: Record<string, unknown> | null }>(`select cache_key, payload from place_candidate_cache where cache_key like $1`, [`${prefix}%`]);
    const out: Record<string, number> = {};
    for (const row of r.rows) {
      const c = row.payload?.count;
      if (typeof c === "number") out[row.cache_key.slice(prefix.length)] = c;
    }
    return out;
  } catch (err) {
    console.error("[llmStats] fallback read failed:", err instanceof Error ? err.message : "unknown");
    return null;
  }
}

export function llmOutcome(r: LlmCallResult): string {
  return r.kind === "http" ? `http:${r.status}` : r.kind;
}

/** 호출 결과 1건을 센다(오류면 마지막 오류도 남긴다). 절대 던지지 않는다. */
export async function recordLlmResult(source: LlmSource, r: LlmCallResult, now = new Date()): Promise<void> {
  try {
    await bumpBy(llmCallKey(source, llmOutcome(r), now), 1);
    if (r.kind !== "http") return;
    await bumpBy(llmErrorKey(r.status, r.type, now), 1);
    const credit = isCreditError(r.message);
    if (credit) await bumpBy(llmCreditKey(now), 1);
    const payload: LlmLastError = { status: r.status, type: r.type, message: r.message, at: now.toISOString(), ...(credit ? { reason: "credit" as const } : {}) };
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, $2::jsonb)
       on conflict (cache_key) do update set payload = $2::jsonb, created_at = now()`,
      [llmLastErrorKey(source, now), JSON.stringify(payload)],
    );
  } catch (err) {
    console.error("[llmStats] record failed:", err instanceof Error ? err.message : "unknown");
  }
}

export interface LlmHealth {
  /** 오늘(KST) 호출 위치별 결과 건수 — 예: {"courseLlm": {"ok": 3, "http:400": 2}}. */
  today: Partial<Record<LlmSource, Record<string, number>>>;
  /** 오늘 HTTP 오류 종류별 건수 — 키 "{status}:{type}". */
  errors: Record<string, number>;
  /** 오늘 가장 최근 오류 1건(모든 위치 중). */
  lastError: LlmLastError | null;
  /** 호출 위치별 마지막 오류. */
  lastErrorBySource: Partial<Record<LlmSource, LlmLastError>>;
  /** 오늘 크레딧 부족(reason "credit") 오류 건수 — 1 이상이면 warnings 에 "LLM 크레딧 부족". */
  creditErrors: number;
}

function toLastError(p: unknown, source?: LlmSource): LlmLastError | null {
  const o = p as { status?: unknown; type?: unknown; message?: unknown; at?: unknown; reason?: unknown } | null;
  if (!o || typeof o.status !== "number" || typeof o.type !== "string") return null;
  return { status: o.status, type: o.type, message: typeof o.message === "string" ? o.message : "", at: typeof o.at === "string" ? o.at : "", ...(source ? { source } : {}), ...(o.reason === "credit" ? { reason: "credit" as const } : {}) };
}

export async function getLlmHealth(now = new Date()): Promise<LlmHealth | null> {
  try {
    const date = kstDateString(now);
    const r = await pool.query<{ cache_key: string; payload: Record<string, unknown> | null }>(
      `select cache_key, payload from place_candidate_cache where cache_key like $1 or cache_key like $2 or cache_key like $3 or cache_key = $4`,
      [`llm:${date}:%`, `llm-error:${date}:%`, `llm-last-error:${date}:%`, llmCreditKey(now)],
    );
    const out: LlmHealth = { today: {}, errors: {}, lastError: null, lastErrorBySource: {}, creditErrors: 0 };
    const callPrefix = `llm:${date}:`;
    const errPrefix = `llm-error:${date}:`;
    const lastPrefix = `llm-last-error:${date}:`;
    for (const row of r.rows) {
      const k = row.cache_key;
      if (k === llmCreditKey(now)) {
        const c = row.payload?.count;
        if (typeof c === "number") out.creditErrors = c;
      } else if (k.startsWith(callPrefix)) {
        const rest = k.slice(callPrefix.length);
        const i = rest.indexOf(":");
        const source = rest.slice(0, i) as LlmSource;
        const c = row.payload?.count;
        if (i > 0 && LLM_SOURCES.includes(source) && typeof c === "number") (out.today[source] ??= {})[rest.slice(i + 1)] = c;
      } else if (k.startsWith(errPrefix)) {
        const c = row.payload?.count;
        if (typeof c === "number") out.errors[k.slice(errPrefix.length)] = c;
      } else if (k.startsWith(lastPrefix)) {
        const source = k.slice(lastPrefix.length) as LlmSource;
        const le = toLastError(row.payload, source);
        if (le && LLM_SOURCES.includes(source)) {
          out.lastErrorBySource[source] = le;
          if (!out.lastError || le.at > out.lastError.at) out.lastError = le;
        }
      }
    }
    return out;
  } catch (err) {
    console.error("[llmStats] read failed:", err instanceof Error ? err.message : "unknown");
    return null;
  }
}

export const LLM_CREDIT_WARNING = "LLM 크레딧 부족 — 장소 한글 표기·AI 코스 선별이 멈춤";

/**
 * 크레딧 부족이 오늘 1회라도 있으면 1줄 경고. 그 밖의 400 은 같은 type 이 2회 이상일 때만 한 줄(모델·요청 형식 등 계정/요청 문제) —
 * 크레딧 오류도 400:invalid_request_error 로 세어지므로 그 건수는 빼고 판단한다.
 */
export function llmRejectWarnings(errors: Record<string, number> | undefined, creditErrors = 0): string[] {
  const out: string[] = creditErrors > 0 ? [LLM_CREDIT_WARNING] : [];
  for (const [k, n] of Object.entries(errors ?? {})) {
    const [status, ...rest] = k.split(":");
    const type = rest.join(":") || "unknown";
    const other = status === "400" && type === "invalid_request_error" ? n - Math.max(creditErrors, 0) : n;
    if (status === "400" && other >= 2) out.push(`LLM 호출 거절(400): ${type}`);
  }
  return out;
}
