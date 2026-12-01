import { pool } from "./db";
import { AFFILIATE_CLICK_EVENTS } from "./affiliateClickStats";
import { formatKst, getMapsUsage, nextQuotaResetAt, ptDateString, type MapsSku } from "./mapsBudget";
import { buildFunnel, changePercent, kstDayKey, recentKstDays, recordedDayCount, type FunnelStep } from "@/lib/adminMetrics";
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
  humanVisits: {
    trend: { date: string; count: number; recorded: boolean; visitors: number; visitorsRecorded: boolean }[];
    totals: Windowed;
    /** 같은 사람은 1명으로 센 방문자 수 — 7일·30일은 기간 전체에서 distinct. */
    visitorTotals: Windowed;
  };
  /** vid 가 처음 기록된 날(KST). 이 날짜 전의 방문자 수는 "기록 시작 전". 없으면 null. */
  visitorRecordingStart: string | null;
  /** 맨 위 요약용 — 최근 7일 방문자 수(같은 사람 1명). */
  visitors7: number;
  /** site_visit 첫 기록일(KST, YYYY-MM-DD). 기록이 하나도 없으면 null. 이 날짜 전은 "기록 시작 전"(0이 아님). */
  recordingStart: string | null;
  /** 기록 시작일부터 오늘까지 기록된 날 수(오늘 포함). */
  recordedDays: number;
  /** 맨 위 요약 3칸 — 최근 7일 vs 그 전 7일(KST 날짜 기준). comparable=false 면 이전 기간이 기록 시작 전. */
  summary: Record<"humanVisits" | "planSaved" | "affiliate", { last7: number; prev7: number; change: number | null; comparable: boolean }>;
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
  const days14 = recentKstDays(14, now);
  const [visitDays, startRow, visitorDays, visitorWin, vidStartRow, sources, landings, aff, funnelRows, maps, cmp] = await Promise.all([
    pool.query<{ day: string; count: number }>(
      `select to_char(${KST_DAY_SQL}, 'YYYY-MM-DD') as day, count(*)::int as count
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '31 days'
        group by 1`,
    ),
    pool.query<{ day: string | null }>(
      `select to_char((min(created_at) at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day
         from feature_events where event = 'site_visit'`,
    ),
    pool.query<{ day: string; count: number }>(
      `select to_char(${KST_DAY_SQL}, 'YYYY-MM-DD') as day,
              count(distinct coalesce(user_id::text, props->>'vid'))::int as count
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '31 days'
        group by 1`,
    ),
    pool.query<{ today: number; last7: number; last30: number }>(
      `select count(distinct coalesce(user_id::text, props->>'vid')) filter (where ${KST_DAY_SQL} = $1::date)::int as today,
              count(distinct coalesce(user_id::text, props->>'vid')) filter (where ${KST_DAY_SQL} >= $2::date)::int as last7,
              count(distinct coalesce(user_id::text, props->>'vid')) filter (where ${KST_DAY_SQL} >= $3::date)::int as last30
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '32 days'`,
      [kstDayKey(now), recentKstDays(7, now)[0], recentKstDays(30, now)[0]],
    ),
    pool.query<{ day: string | null }>(
      `select to_char((min(created_at) at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day
         from feature_events where event = 'site_visit' and props->>'vid' is not null`,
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
    pool.query<{ plan7: number; planprev: number; aff7: number; affprev: number }>(
      `select
         count(*) filter (where event = 'plan_copy_completed' and ${KST_DAY_SQL} >= $2::date)::int as plan7,
         count(*) filter (where event = 'plan_copy_completed' and ${KST_DAY_SQL} < $2::date)::int as planprev,
         count(*) filter (where event = any($3) and ${KST_DAY_SQL} >= $2::date)::int as aff7,
         count(*) filter (where event = any($3) and ${KST_DAY_SQL} < $2::date)::int as affprev
         from feature_events
        where (event = any($3) or event = 'plan_copy_completed')
          and created_at >= now() - interval '16 days' and ${KST_DAY_SQL} >= $1::date`,
      [days14[0], days14[7], [...AFFILIATE_CLICK_EVENTS]],
    ),
  ]);

  const byDay = new Map(visitDays.rows.map((r) => [r.day, r.count]));
  const days = recentKstDays(31, now);
  const todayKey = kstDayKey(now);
  const sumLast = (n: number) => days.slice(-n).reduce((a, d) => a + (byDay.get(d) ?? 0), 0);
  const recordingStart = startRow.rows[0]?.day ?? null;
  const visitorByDay = new Map(visitorDays.rows.map((r) => [r.day, r.count]));
  const vidStart = vidStartRow.rows[0]?.day ?? null;
  const trend = days.slice(-HUMAN_TREND_DAYS).map((d) => ({
    date: d,
    count: byDay.get(d) ?? 0,
    recorded: recordingStart != null && d >= recordingStart,
    visitors: visitorByDay.get(d) ?? 0,
    visitorsRecorded: vidStart != null && d >= vidStart,
  }));
  const vw = visitorWin.rows[0];
  // 이전 7일이 통째로 기록 시작 후여야 지난주와 비교할 수 있다.
  const comparable = recordingStart != null && recordingStart <= days14[0];
  const makeSummary = (last7: number, prev7: number) => ({ last7, prev7, comparable, change: comparable ? changePercent(last7, prev7) : null });
  const cmpRow = cmp.rows[0];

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
    recordingStart,
    recordedDays: recordedDayCount(recordingStart, todayKey),
    summary: {
      humanVisits: makeSummary(sumLast(7), days.slice(-14, -7).reduce((a, d) => a + (byDay.get(d) ?? 0), 0)),
      planSaved: makeSummary(cmpRow?.plan7 ?? 0, cmpRow?.planprev ?? 0),
      affiliate: makeSummary(cmpRow?.aff7 ?? 0, cmpRow?.affprev ?? 0),
    },
    visitorRecordingStart: vidStart,
    visitors7: vw?.last7 ?? 0,
    humanVisits: {
      trend,
      totals: { today: byDay.get(todayKey) ?? 0, last7: sumLast(7), last30: sumLast(30) },
      visitorTotals: { today: vw?.today ?? 0, last7: vw?.last7 ?? 0, last30: vw?.last30 ?? 0 },
    },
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
