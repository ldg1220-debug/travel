import { pool } from "./db";
import { AFFILIATE_CLICK_EVENTS } from "./affiliateClickStats";
import { formatKst, getMapsUsage, nextQuotaResetAt, ptDateString, type MapsSku } from "./mapsBudget";
import { buildFunnel, kstDayKey, recentKstDays, type FunnelStep } from "@/lib/adminMetrics";
import { VISIT_LANDINGS, VISIT_SOURCES } from "@/lib/visitSource";

export const HUMAN_TREND_DAYS = 14;
const KST_DAY_SQL = `(created_at at time zone 'Asia/Seoul')::date`;
const KST_TODAY_SQL = `(now() at time zone 'Asia/Seoul')::date`;

export interface Windowed {
  today: number;
  last7: number;
  last30: number;
}

export interface AdminCoreMetrics {
  /** 사람 방문(로봇 제외) — feature_events.site_visit. 날짜는 KST. */
  humanVisits: { trend: { date: string; count: number }[]; totals: Windowed };
  visitSources: { source: string; last7: number; last30: number }[];
  visitLandings: { landing: string; last7: number; last30: number }[];
  affiliate: {
    totals: { key: string; today: number; last7: number; last30: number }[];
    providers: { key: string; provider: string; today: number; last7: number; last30: number }[];
  };
  funnel: { last7: FunnelStep[]; last30: FunnelStep[] };
  google: {
    items: { sku: string; count: number | null; freeLimit: number }[];
    /** 월 사용량이 리셋되는 다음 시각(태평양 시간 월 경계, KST 표기). */
    nextResetKst: string;
  };
}

/** 다음 월 사용량 리셋(태평양 시간 매월 1일 0시) — KST 표기. */
export function nextMonthlyResetKst(now = new Date()): string {
  const month = ptDateString(now).slice(0, 7);
  let t = nextQuotaResetAt(now);
  for (let i = 0; i < 32 && ptDateString(t).slice(0, 7) === month; i++) t = nextQuotaResetAt(t);
  return formatKst(t);
}

const FUNNEL_STEPS: { key: string; where: string }[] = [
  { key: "course_visit", where: `event = 'site_visit' and props->>'landing' = 'course'` },
  { key: "course_page_cta_click", where: `event = 'course_page_cta_click'` },
  { key: "course_plan_view", where: `event = 'course_plan_view'` },
  { key: "plan_copy_click", where: `event = 'plan_copy_click'` },
  { key: "plan_copy_completed", where: `event = 'plan_copy_completed'` },
];

/** /admin 맨 위 "핵심 지표" 데이터 — 읽기 전용(Google 호출 없음: 카운터만 읽는다). */
export async function getAdminCoreMetrics(now = new Date()): Promise<AdminCoreMetrics> {
  const [visitDays, sources, landings, aff, funnelRows, maps] = await Promise.all([
    pool.query<{ day: string; count: number }>(
      `select to_char(${KST_DAY_SQL}, 'YYYY-MM-DD') as day, count(*)::int as count
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '31 days'
        group by 1`,
    ),
    pool.query<{ source: string; last7: number; last30: number }>(
      `select coalesce(props->>'source', 'other') as source,
              count(*) filter (where created_at >= now() - interval '7 days')::int as last7,
              count(*)::int as last30
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '30 days'
        group by 1`,
    ),
    pool.query<{ landing: string; last7: number; last30: number }>(
      `select coalesce(props->>'landing', 'other') as landing,
              count(*) filter (where created_at >= now() - interval '7 days')::int as last7,
              count(*)::int as last30
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '30 days'
        group by 1`,
    ),
    pool.query<{ event: string; provider: string; today: number; last7: number; last30: number }>(
      `select event, coalesce(props->>'provider', 'unknown') as provider,
              count(*) filter (where ${KST_DAY_SQL} = ${KST_TODAY_SQL})::int as today,
              count(*) filter (where created_at >= now() - interval '7 days')::int as last7,
              count(*)::int as last30
         from feature_events
        where event = any($1) and created_at >= now() - interval '30 days'
        group by 1, 2
        order by 1, 2`,
      [[...AFFILIATE_CLICK_EVENTS]],
    ),
    pool.query<{ step: string; s7: number; s30: number }>(
      FUNNEL_STEPS.map(
        (st) =>
          `select '${st.key}' as step,
                  count(distinct session_id) filter (where created_at >= now() - interval '7 days')::int as s7,
                  count(distinct session_id)::int as s30
             from feature_events
            where ${st.where} and created_at >= now() - interval '30 days'`,
      ).join(" union all "),
    ),
    getMapsUsage(now),
  ]);

  const byDay = new Map(visitDays.rows.map((r) => [r.day, r.count]));
  const days = recentKstDays(31, now);
  const todayKey = kstDayKey(now);
  const sumLast = (n: number) => days.slice(-n).reduce((a, d) => a + (byDay.get(d) ?? 0), 0);
  const trend = days.slice(-HUMAN_TREND_DAYS).map((d) => ({ date: d, count: byDay.get(d) ?? 0 }));

  const fill = <K extends string>(keys: readonly string[], rows: Record<string, unknown>[], field: K) =>
    keys.map((k) => {
      const r = rows.find((x) => x[field] === k) as { last7?: number; last30?: number } | undefined;
      return { [field]: k, last7: r?.last7 ?? 0, last30: r?.last30 ?? 0 };
    });

  const totals = AFFILIATE_CLICK_EVENTS.map((event) => {
    const rows = aff.rows.filter((r) => r.event === event);
    return {
      key: event,
      today: rows.reduce((a, r) => a + r.today, 0),
      last7: rows.reduce((a, r) => a + r.last7, 0),
      last30: rows.reduce((a, r) => a + r.last30, 0),
    };
  });

  const stepRow = (k: string) => funnelRows.rows.find((r) => r.step === k);
  return {
    humanVisits: { trend, totals: { today: byDay.get(todayKey) ?? 0, last7: sumLast(7), last30: sumLast(30) } },
    visitSources: fill(VISIT_SOURCES, sources.rows, "source") as AdminCoreMetrics["visitSources"],
    visitLandings: fill(VISIT_LANDINGS, landings.rows, "landing") as AdminCoreMetrics["visitLandings"],
    affiliate: {
      totals,
      providers: aff.rows.map((r) => ({ key: r.event, provider: r.provider, today: r.today, last7: r.last7, last30: r.last30 })),
    },
    funnel: {
      last7: buildFunnel(FUNNEL_STEPS.map((s) => ({ key: s.key, sessions: stepRow(s.key)?.s7 ?? 0 }))),
      last30: buildFunnel(FUNNEL_STEPS.map((s) => ({ key: s.key, sessions: stepRow(s.key)?.s30 ?? 0 }))),
    },
    google: {
      items: (Object.keys(maps) as string[])
        .filter((k) => typeof (maps as Record<string, { freeLimit?: unknown }>)[k]?.freeLimit === "number")
        .map((k) => {
          const u = maps[k as MapsSku];
          return { sku: k, count: u.count, freeLimit: u.freeLimit };
        }),
      nextResetKst: nextMonthlyResetKst(now),
    },
  };
}
