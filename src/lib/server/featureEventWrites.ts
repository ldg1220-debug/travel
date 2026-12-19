import { pool } from "./db";
import { formatKst } from "./mapsBudget";

/**
 * feature_events 저장 성공/실패·건너뜀 카운터 — 작업지시서 2026-12-19 "feature-event-write-health".
 * logFeatureEvent 가 insert 오류를 console.error 로만 삼켜 health 로는 "저장 실패"와 "진짜 0건"을 구분할 수 없었다.
 * courseBuildStatus 와 같은 방식(place_candidate_cache 의 날짜별 카운터 행, 새 테이블 없음)으로 남긴다.
 * 날짜 기준은 KST(feature_events 집계와 같다). 저장하는 것은 숫자·시각·오류 코드/분류뿐 — 메시지 원문·값·세션 ID·props 는 싣지 않는다.
 * 모든 쓰기는 실패해도 이벤트 응답을 막지 않는다(조용히 로그만).
 */

export type FeatureEventSkipReason = "bot" | "internal" | "rateLimited" | "webVitalNotCourse" | "invalid";
export const FEATURE_EVENT_SKIP_REASONS: readonly FeatureEventSkipReason[] = ["bot", "internal", "rateLimited", "webVitalNotCourse", "invalid"];

const KST_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
export function kstDateString(now = new Date()): string {
  return KST_DATE.format(now);
}

export function featureEventWriteKey(kind: "ok" | "failed" | `skip-${FeatureEventSkipReason}`, now = new Date()): string {
  return `feature-event-write:${kstDateString(now)}:${kind}`;
}

/** 오류 → 코드·분류 문자열만. Postgres SQLSTATE(5자리, 예 42P01)·timeout·connection·other. 메시지 원문은 돌려주지 않는다. */
export function classifyInsertError(err: unknown): string {
  const e = err as { code?: unknown; name?: unknown; message?: unknown } | null | undefined;
  const code = typeof e?.code === "string" ? e.code : "";
  if (/^[0-9A-Z]{5}$/.test(code)) return code;
  const msg = typeof e?.message === "string" ? e.message : "";
  if (code === "ETIMEDOUT" || /timeout|timed out/i.test(msg)) return "timeout";
  if (/^E[A-Z]+$/.test(code) || /connection|terminated|ECONN/i.test(msg)) return "connection";
  return "other";
}

async function bump(key: string, extra?: { lastAt?: string; lastCode?: string }): Promise<void> {
  try {
    const patch = JSON.stringify(extra ?? {});
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, $2::jsonb || jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = place_candidate_cache.payload || $2::jsonb
           || jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1),
         created_at = now()`,
      [key, patch],
    );
  } catch (err) {
    console.error("[featureEventWrites] counter failed:", err instanceof Error ? err.message : "unknown");
  }
}

export async function recordFeatureEventOk(now = new Date()): Promise<void> {
  await bump(featureEventWriteKey("ok", now), { lastAt: now.toISOString() });
}

export async function recordFeatureEventFailed(err: unknown, now = new Date()): Promise<void> {
  await bump(featureEventWriteKey("failed", now), { lastAt: now.toISOString(), lastCode: classifyInsertError(err) });
}

export async function recordFeatureEventSkip(reason: FeatureEventSkipReason, now = new Date()): Promise<void> {
  await bump(featureEventWriteKey(`skip-${reason}`, now));
}

export interface FeatureEventWritesHealth {
  today: { ok: number; failed: number; skipped: Record<FeatureEventSkipReason, number> };
  lastOkAt: string | null;
  lastFailAt: string | null;
  lastFailCode: string | null;
  /** select max(created_at) from feature_events (7일 안) — 카운터와 별개로 실제 행이 들어오는지. 읽기 실패·없음이면 null. */
  lastRowAt: string | null;
}

export async function getFeatureEventWrites(now = new Date()): Promise<FeatureEventWritesHealth | null> {
  try {
    const kinds = ["ok", "failed", ...FEATURE_EVENT_SKIP_REASONS.map((r) => `skip-${r}` as const)] as const;
    const keys = kinds.map((k) => featureEventWriteKey(k, now));
    const r = await pool.query<{ cache_key: string; payload: Record<string, unknown> }>(`select cache_key, payload from place_candidate_cache where cache_key = any($1)`, [keys]);
    const byKey = new Map(r.rows.map((x) => [x.cache_key, x.payload ?? {}]));
    const n = (kind: (typeof kinds)[number]) => {
      const c = byKey.get(featureEventWriteKey(kind, now))?.count;
      return typeof c === "number" ? c : 0;
    };
    const str = (v: unknown) => (typeof v === "string" ? v : null);
    const okRow = byKey.get(featureEventWriteKey("ok", now));
    const failRow = byKey.get(featureEventWriteKey("failed", now));
    let lastRowAt: string | null = null;
    try {
      const m = await pool.query<{ last: string | Date | null }>(`select max(created_at) as last from feature_events where created_at >= now() - interval '7 days'`);
      const v = m.rows[0]?.last;
      lastRowAt = v ? new Date(v).toISOString() : null;
    } catch (err) {
      console.error("[featureEventWrites] last row failed:", err instanceof Error ? err.message : "unknown");
    }
    return {
      today: { ok: n("ok"), failed: n("failed"), skipped: Object.fromEntries(FEATURE_EVENT_SKIP_REASONS.map((s) => [s, n(`skip-${s}`)])) as Record<FeatureEventSkipReason, number> },
      lastOkAt: str(okRow?.lastAt),
      lastFailAt: str(failRow?.lastAt),
      lastFailCode: str(failRow?.lastCode),
      lastRowAt,
    };
  } catch (err) {
    console.error("[featureEventWrites] read failed:", err instanceof Error ? err.message : "unknown");
    return null;
  }
}

/** 이벤트 기록이 멈췄다고 보는 시간(마지막 행이 이보다 오래됨). */
export const FEATURE_EVENT_STALL_MS = 24 * 3600_000;
/** 멈춤 경고를 내는 오늘 사람 방문 수 하한(이상). */
export const FEATURE_EVENT_STALL_MIN_VISITS = 20;

/** 경고 문구 — 저장 실패(오늘 failed>0 이고 ok==0) 우선, 아니면 기록 멈춤(방문 ≥20 인데 마지막 행이 24시간보다 오래). 둘 다 아니면 빈 배열. */
export function featureEventWriteWarnings(w: FeatureEventWritesHealth | null, visitsHumanToday: number | null, now = new Date()): string[] {
  if (!w) return [];
  const out: string[] = [];
  if (w.today.failed > 0 && w.today.ok === 0) out.push(`이벤트 저장 실패: 오늘 ${w.today.failed}건 (코드 ${w.lastFailCode ?? "unknown"})`);
  if (visitsHumanToday != null && visitsHumanToday >= FEATURE_EVENT_STALL_MIN_VISITS) {
    const last = w.lastRowAt ? new Date(w.lastRowAt).getTime() : null;
    // 7일 안에 행이 하나도 없으면(null) 그것도 멈춤 — 시각은 알 수 없어 "없음(7일)"로 적는다.
    if (last == null) out.push("이벤트 기록 멈춤: 마지막 7일 안에 없음");
    else if (now.getTime() - last > FEATURE_EVENT_STALL_MS) out.push(`이벤트 기록 멈춤: 마지막 ${formatKst(new Date(last))}`);
  }
  return out;
}
