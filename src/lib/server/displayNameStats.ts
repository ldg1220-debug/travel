import { pool } from "./db";
import { kstDateString } from "./featureEventWrites";

/**
 * 장소 표시 이름(한글 표기) 사유별 카운터 + 같은 날 재호출 차단 — 작업지시서 2026-12-19 "course-page-english-names".
 * featureEventWrites 와 같은 방식(place_candidate_cache 의 날짜별 카운터 행, 새 테이블·컬럼 없음). 날짜는 KST.
 * 저장하는 것은 숫자·장소 이름·사유 코드뿐이다(Google 원문 리뷰·평점 없음). 모든 쓰기는 실패해도 화면을 막지 않는다.
 */

export type DisplayNameReason = "reused" | "saved" | "rejected" | "failed" | "notLive";
export const DISPLAY_NAME_REASONS: readonly DisplayNameReason[] = ["reused", "saved", "rejected", "failed", "notLive"];
/** 한글을 못 만든 사유 — 목록·재호출 차단 대상. */
export type DisplayNameMiss = "rejected" | "failed" | "notLive";

const MAX_RECENT = 10;

export function displayNameCounterKey(reason: DisplayNameReason, now = new Date()): string {
  return `display-name:${kstDateString(now)}:${reason}`;
}
export function displayNameRecentKey(now = new Date()): string {
  return `display-name:${kstDateString(now)}:recent`;
}
/** 호출 실패 하위 사유(http:{status} · timeout · parse · network)별 오늘 건수 행. */
export function displayNameFailedDetailKey(detail: string, now = new Date()): string {
  return `display-name:${kstDateString(now)}:failed:${detail}`;
}
/** 호출 실패(failed) 차단 — 이 시간 동안 같은 placeId 를 다시 부르지 않는다. 거절(rejected)은 그날(KST) 하루. */
export const FAILED_BLOCK_MS = 60 * 60 * 1000;
/** 호출 실패로 하루에 같은 placeId 를 다시 부를 수 있는 최대 횟수(첫 호출 포함). */
export const FAILED_MAX_PER_DAY = 3;

export function displayNameBlockKey(placeId: string, now = new Date()): string {
  return `display-name-block:${kstDateString(now)}:${placeId}`;
}

export async function bumpBy(key: string, n: number): Promise<void> {
  if (n <= 0) return;
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', $2::int))
       on conflict (cache_key) do update
         set payload = place_candidate_cache.payload
           || jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + $2::int),
         created_at = now()`,
      [key, n],
    );
  } catch (err) {
    console.error("[displayNameStats] counter failed:", err instanceof Error ? err.message : "unknown");
  }
}

export interface DisplayNameMissItem {
  placeId: string;
  name: string;
  reason: DisplayNameMiss;
  /** failed 의 하위 사유: http:{status} · timeout · parse · network. */
  detail?: string;
}

/** 호출 실패 하위 사유별 건수를 올린다. */
export async function recordDisplayNameFailedDetail(detail: string | undefined, n: number, now = new Date()): Promise<void> {
  if (!detail) return;
  await bumpBy(displayNameFailedDetailKey(detail, now), n);
}

/** 사유별 건수를 올린다. */
export async function recordDisplayNameCounts(counts: Partial<Record<DisplayNameReason, number>>, now = new Date()): Promise<void> {
  await Promise.all(DISPLAY_NAME_REASONS.map((r) => bumpBy(displayNameCounterKey(r, now), counts[r] ?? 0)));
}

/**
 * 한글을 못 만든 이름을 기록한다 — 최근 목록(최대 10개, 같은 이름은 최신 사유로 갱신)에 넣고,
 * 거절·실패(rejected·failed)는 그날 안에 같은 placeId 로 LLM 을 다시 부르지 않게 차단 행도 남긴다. 건너뜀(notLive)은 호출 대상이 아니라 차단하지 않는다.
 */
export async function recordDisplayNameMisses(items: DisplayNameMissItem[], now = new Date()): Promise<void> {
  await recordDisplayNameRecent(items, now);
  await recordDisplayNameBlocks(items, now);
}

/** 최근 못 만든 이름 목록 갱신(집계용 — 응답 뒤에 해도 된다). */
export async function recordDisplayNameRecent(items: DisplayNameMissItem[], now = new Date()): Promise<void> {
  if (items.length === 0) return;
  try {
    const recentKey = displayNameRecentKey(now);
    const cur = await pool.query<{ payload: { items?: { name?: unknown; reason?: unknown; detail?: unknown }[] } }>(`select payload from place_candidate_cache where cache_key = $1`, [recentKey]);
    const prev = (cur.rows[0]?.payload?.items ?? []).filter((x): x is { name: string; reason: string; detail?: string } => typeof x.name === "string" && typeof x.reason === "string");
    const fresh = items.map((i) => ({ name: i.name.slice(0, 120), reason: i.reason, ...(i.detail ? { detail: i.detail } : {}) }));
    const freshNames = new Set(fresh.map((f) => f.name));
    const merged = [...prev.filter((p) => !freshNames.has(p.name)), ...fresh].slice(-MAX_RECENT);
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, $2::jsonb)
       on conflict (cache_key) do update set payload = $2::jsonb, created_at = now()`,
      [recentKey, JSON.stringify({ items: merged })],
    );
  } catch (err) {
    console.error("[displayNameStats] recent failed:", err instanceof Error ? err.message : "unknown");
  }
}

/**
 * 거절·실패 차단 행 — 다음 요청이 바로 읽을 수 있게 응답 전에 쓴다.
 * rejected: 그날(KST) 하루 차단. failed: until(1시간 뒤)까지 차단하고 count(하루 호출 실패 횟수)를 누적해 FAILED_MAX_PER_DAY 에 닿으면 그날은 더 부르지 않는다.
 */
export async function recordDisplayNameBlocks(items: DisplayNameMissItem[], now = new Date()): Promise<void> {
  for (const i of items) {
    if (i.reason === "notLive") continue;
    try {
      const key = displayNameBlockKey(i.placeId, now);
      let payload: Record<string, unknown> = { reason: i.reason };
      if (i.reason === "failed") {
        const cur = await pool.query<{ payload: { count?: unknown } }>(`select payload from place_candidate_cache where cache_key = $1`, [key]);
        const prevCount = cur.rows[0]?.payload?.count;
        payload = { reason: "failed", count: (typeof prevCount === "number" ? prevCount : 0) + 1, until: now.getTime() + FAILED_BLOCK_MS, ...(i.detail ? { detail: i.detail } : {}) };
      }
      await pool.query(
        `insert into place_candidate_cache (cache_key, payload) values ($1, $2::jsonb)
         on conflict (cache_key) do update set payload = $2::jsonb, created_at = now()`,
        [key, JSON.stringify(payload)],
      );
    } catch (err) {
      console.error("[displayNameStats] block failed:", err instanceof Error ? err.message : "unknown");
    }
  }
}

/**
 * 지금 LLM 을 다시 부르면 안 되는 placeId 집합. rejected(또는 사유 없는 옛 행)는 그날 내내,
 * failed 는 until 전이거나 하루 횟수 상한에 닿았을 때만. until·count 없는 옛 failed 행은 막지 않는다. 읽기 실패면 빈 집합(= 차단 없음).
 */
export async function loadBlockedToday(placeIds: string[], now = new Date()): Promise<Set<string>> {
  const out = new Set<string>();
  if (placeIds.length === 0) return out;
  try {
    const keys = placeIds.map((id) => displayNameBlockKey(id, now));
    const r = await pool.query<{ cache_key: string; payload: { reason?: unknown; until?: unknown; count?: unknown } | null }>(`select cache_key, payload from place_candidate_cache where cache_key = any($1::text[])`, [keys]);
    const byKey = new Map(r.rows.map((x) => [x.cache_key, x.payload ?? {}]));
    for (const id of placeIds) {
      const p = byKey.get(displayNameBlockKey(id, now));
      if (!p) continue;
      if (p.reason !== "failed") { out.add(id); continue; }
      const count = typeof p.count === "number" ? p.count : 0;
      const until = typeof p.until === "number" ? p.until : 0;
      if (count >= FAILED_MAX_PER_DAY || now.getTime() < until) out.add(id);
    }
  } catch (err) {
    console.error("[displayNameStats] block read failed:", err instanceof Error ? err.message : "unknown");
  }
  return out;
}

export interface DisplayNameHealth {
  today: Record<DisplayNameReason, number>;
  /** 마지막으로 한글을 못 만든 이름(최대 10개, 오래된 것 → 최신). */
  recentMisses: { name: string; reason: string; detail?: string }[];
  /** 오늘 호출 실패(failed)의 하위 사유별 건수 — 예: {"http:529": 1, "timeout": 2}. */
  failedDetail: Record<string, number>;
}

export async function getDisplayNameHealth(now = new Date()): Promise<DisplayNameHealth | null> {
  try {
    const keys = [...DISPLAY_NAME_REASONS.map((r) => displayNameCounterKey(r, now)), displayNameRecentKey(now)];
    const r = await pool.query<{ cache_key: string; payload: Record<string, unknown> }>(`select cache_key, payload from place_candidate_cache where cache_key = any($1::text[])`, [keys]);
    const byKey = new Map(r.rows.map((x) => [x.cache_key, x.payload ?? {}]));
    const today = Object.fromEntries(
      DISPLAY_NAME_REASONS.map((reason) => {
        const c = byKey.get(displayNameCounterKey(reason, now))?.count;
        return [reason, typeof c === "number" ? c : 0];
      }),
    ) as Record<DisplayNameReason, number>;
    const rawItems = byKey.get(displayNameRecentKey(now))?.items;
    const recentMisses = (Array.isArray(rawItems) ? rawItems : [])
      .filter((x): x is { name: string; reason: string; detail?: unknown } => typeof x?.name === "string" && typeof x?.reason === "string")
      .slice(-MAX_RECENT)
      .map((x) => ({ name: x.name, reason: x.reason, ...(typeof x.detail === "string" ? { detail: x.detail } : {}) }));
    const failedDetail: Record<string, number> = {};
    const prefix = displayNameFailedDetailKey("", now);
    const fd = await pool.query<{ cache_key: string; payload: Record<string, unknown> }>(`select cache_key, payload from place_candidate_cache where cache_key like $1`, [`${prefix}%`]);
    for (const row of fd.rows) {
      const c = row.payload?.count;
      if (typeof c === "number") failedDetail[row.cache_key.slice(prefix.length)] = c;
    }
    return { today, recentMisses, failedDetail };
  } catch (err) {
    console.error("[displayNameStats] read failed:", err instanceof Error ? err.message : "unknown");
    return null;
  }
}
