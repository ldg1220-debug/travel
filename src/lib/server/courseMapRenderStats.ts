import { after } from "next/server";
import { pool } from "./db";
import { ptDateString } from "./mapsBudget";

/**
 * 코스 지도 실제 렌더(= Static Maps 유료 호출 성공) 횟수 — 작업지시서 2026-12-19 "course-map-cache-after-deploy" §1-3.
 * 같은 날짜 기준(태평양 시간)이라 `maps.static.todayCount` 와 직접 비교된다(static 은 planMapImage 등 다른 호출도 센다 → 렌더 수 ≤ static).
 * 배포 직후 렌더(캐시 MISS)를 따로 보려고 배포 id(VERCEL_GIT_COMMIT_SHA 앞 7자)별·UTC 시(時)별로도 센다.
 * place_candidate_cache 의 카운터 행만 쓰고 새 테이블은 없다. 쓰기는 응답 뒤(after)에 하고, 실패해도 화면을 막지 않는다.
 */

export function courseMapRenderDayKey(now = new Date()): string {
  return `course-map-render:${ptDateString(now)}`;
}
const DEPLOY_PREFIX = "course-map-render-dep:";
/** 배포·UTC 시 단위 키 — `course-map-render-dep:{sha}:{YYYY-MM-DDTHH}` */
export function courseMapRenderDeployKey(deploy: string, now = new Date()): string {
  return `${DEPLOY_PREFIX}${deploy}:${now.toISOString().slice(0, 13)}`;
}
export function currentDeployId(): string {
  return (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.VERCEL_DEPLOYMENT_ID ?? "local").slice(0, 7);
}

async function bump(key: string): Promise<void> {
  await pool.query(
    `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
     on conflict (cache_key) do update
       set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()`,
    [key],
  );
}

/** 렌더 1회를 센다(실패는 삼킨다). */
export async function recordCourseMapRender(now = new Date()): Promise<void> {
  try {
    await Promise.all([bump(courseMapRenderDayKey(now)), bump(courseMapRenderDeployKey(currentDeployId(), now))]);
  } catch (err) {
    console.error("[courseMapRenderStats] counter failed:", err instanceof Error ? err.message : "unknown");
  }
}

/** 응답 뒤에 센다 — 요청 스코프 밖(테스트·크론)이면 바로 센다. */
export async function recordCourseMapRenderAfter(now = new Date()): Promise<void> {
  try {
    after(() => recordCourseMapRender(now));
  } catch {
    await recordCourseMapRender(now);
  }
}

export interface CourseMapRenderHealth {
  todayCount: number | null;
  last7Days: number | null;
  /** 지금 배포(앞 7자)가 처음 렌더한 시(UTC)부터 3시간 안의 렌더 수 — 배포 직후 캐시 MISS 근거. 아직 렌더가 없으면 0. */
  currentDeploy: { id: string; firstHourUtc: string | null; firstThreeHours: number | null; total: number | null };
}

export async function getCourseMapRenderHealth(now = new Date()): Promise<CourseMapRenderHealth | null> {
  const id = currentDeployId();
  try {
    const dayKeys = Array.from({ length: 7 }, (_, i) => courseMapRenderDayKey(new Date(now.getTime() - i * 86_400_000)));
    const [days, deps] = await Promise.all([
      pool.query<{ cache_key: string; n: number | null }>(`select cache_key, (payload->>'count')::int as n from place_candidate_cache where cache_key = any($1::text[])`, [dayKeys]),
      pool.query<{ cache_key: string; n: number | null }>(`select cache_key, (payload->>'count')::int as n from place_candidate_cache where cache_key like $1 order by cache_key`, [`${DEPLOY_PREFIX}${id}:%`]),
    ]);
    const byDay = new Map(days.rows.map((r) => [r.cache_key, r.n ?? 0]));
    const hours = deps.rows.map((r) => ({ hour: r.cache_key.slice(`${DEPLOY_PREFIX}${id}:`.length), n: r.n ?? 0 }));
    const first = hours[0]?.hour ?? null;
    const startMs = first ? Date.parse(`${first}:00:00Z`) : null;
    const firstThree = startMs == null ? 0 : hours.filter((h) => Date.parse(`${h.hour}:00:00Z`) < startMs + 3 * 3_600_000).reduce((s, h) => s + h.n, 0);
    return {
      todayCount: byDay.get(courseMapRenderDayKey(now)) ?? 0,
      last7Days: dayKeys.reduce((s, k) => s + (byDay.get(k) ?? 0), 0),
      currentDeploy: { id, firstHourUtc: first, firstThreeHours: firstThree, total: hours.reduce((s, h) => s + h.n, 0) },
    };
  } catch (err) {
    console.error("[courseMapRenderStats] read failed:", err instanceof Error ? err.message : "unknown");
    return null;
  }
}
