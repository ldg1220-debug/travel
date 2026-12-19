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
export function displayNameBlockKey(placeId: string, now = new Date()): string {
  return `display-name-block:${kstDateString(now)}:${placeId}`;
}

async function bumpBy(key: string, n: number): Promise<void> {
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
    const cur = await pool.query<{ payload: { items?: { name?: unknown; reason?: unknown }[] } }>(`select payload from place_candidate_cache where cache_key = $1`, [recentKey]);
    const prev = (cur.rows[0]?.payload?.items ?? []).filter((x): x is { name: string; reason: string } => typeof x.name === "string" && typeof x.reason === "string");
    const fresh = items.map((i) => ({ name: i.name.slice(0, 120), reason: i.reason }));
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

/** 거절·실패 차단 행 — 같은 날 재호출을 막으므로 다음 요청이 바로 읽을 수 있게 응답 전에 쓴다. */
export async function recordDisplayNameBlocks(items: DisplayNameMissItem[], now = new Date()): Promise<void> {
  for (const i of items) {
    if (i.reason === "notLive") continue;
    try {
      await pool.query(
        `insert into place_candidate_cache (cache_key, payload) values ($1, $2::jsonb)
         on conflict (cache_key) do update set payload = $2::jsonb, created_at = now()`,
        [displayNameBlockKey(i.placeId, now), JSON.stringify({ reason: i.reason })],
      );
    } catch (err) {
      console.error("[displayNameStats] block failed:", err instanceof Error ? err.message : "unknown");
    }
  }
}

/** 오늘(KST) 거절·실패로 차단된 placeId 집합. 읽기 실패면 빈 집합(= 차단 없음, 예전 동작). */
export async function loadBlockedToday(placeIds: string[], now = new Date()): Promise<Set<string>> {
  const out = new Set<string>();
  if (placeIds.length === 0) return out;
  try {
    const keys = placeIds.map((id) => displayNameBlockKey(id, now));
    const r = await pool.query<{ cache_key: string }>(`select cache_key from place_candidate_cache where cache_key = any($1::text[])`, [keys]);
    const found = new Set(r.rows.map((x) => x.cache_key));
    for (const id of placeIds) if (found.has(displayNameBlockKey(id, now))) out.add(id);
  } catch (err) {
    console.error("[displayNameStats] block read failed:", err instanceof Error ? err.message : "unknown");
  }
  return out;
}

export interface DisplayNameHealth {
  today: Record<DisplayNameReason, number>;
  /** 마지막으로 한글을 못 만든 이름(최대 10개, 오래된 것 → 최신). */
  recentMisses: { name: string; reason: string }[];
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
      .filter((x): x is { name: string; reason: string } => typeof x?.name === "string" && typeof x?.reason === "string")
      .slice(-MAX_RECENT)
      .map((x) => ({ name: x.name, reason: x.reason }));
    return { today, recentMisses };
  } catch (err) {
    console.error("[displayNameStats] read failed:", err instanceof Error ? err.message : "unknown");
    return null;
  }
}
