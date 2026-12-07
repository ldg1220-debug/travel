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
  /** 사람 방문(로봇 제외) — feature_events.site_visit. 날짜는 KST. 조회 실패 시 null. visitorTotals 는 방문자 조회만 실패하면 null. */
  humanVisits: {
    trend: { date: string; count: number; recorded: boolean; visitors: number; visitorsRecorded: boolean }[];
    totals: Windowed;
    /** 같은 사람은 1명으로 센 방문자 수 — 7일·30일은 기간 전체에서 distinct. */
    visitorTotals: Windowed | null;
  } | null;
  /** vid 가 처음 기록된 날(KST). 이 날짜 전의 방문자 수는 "기록 시작 전". 없거나 조회 실패면 null. */
  visitorRecordingStart: string | null;
  /** 맨 위 요약용 — 최근 7일 방문자 수(같은 사람 1명). 조회 실패면 null. */
  visitors7: number | null;
  /** site_visit 첫 기록일(KST, YYYY-MM-DD). 기록이 하나도 없거나 조회 실패면 null. */
  recordingStart: string | null;
  /** 기록 시작일부터 오늘까지 기록된 날 수(오늘 포함). */
  recordedDays: number;
  /** 맨 위 요약 3칸 — 최근 7일 vs 그 전 7일(KST 날짜 기준). comparable=false 면 이전 기간이 기록 시작 전. 조회 실패 칸은 null. */
  summary: Record<"humanVisits" | "planSaved" | "affiliate", { last7: number; prev7: number; change: number | null; comparable: boolean } | null>;
  visitSources: { source: string; last7: number; last30: number }[] | null;
  visitLandings: { landing: string; last7: number; last30: number }[] | null;
  affiliate: {
    totals: { key: string; today: number; last7: number; last30: number }[];
    providers: { key: string; provider: string; today: number; last7: number; last30: number }[];
  } | null;
  funnel: { last7: FunnelStep[]; last30: FunnelStep[] } | null;
  google: {
    items: { sku: string; count: number | null; freeLimit: number }[];
    /** 월 사용량이 리셋되는 다음 시각(태평양 시간 월 경계, KST 표기). */
    nextResetKst: string;
  } | null;
}

export interface AdminCoreResult {
  core: AdminCoreMetrics;
  /** 실패한 조각 "이름: 짧은 오류 메시지" — 비밀·SQL 전문 제외. */
  errors: string[];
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

/** 오류 메시지를 한 줄 120자로 줄인다(SQL 전문·연결 문자열이 새지 않게 첫 줄만). */
export function shortErrorMessage(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  return m.split("\n")[0].replace(/postgres(ql)?:\/\/\S+/gi, "[db]").slice(0, 120);
}

export const FUNNEL_UNION_SQL = FUNNEL_STEPS.map(
  (st) =>
    `select '${st.key}'::text as step,
                  count(distinct session_id) filter (where created_at >= now() - interval '7 days')::int as s7,
                  count(distinct session_id)::int as s30
             from feature_events
            where ${st.where} and created_at >= now() - interval '30 days'`,
).join(" union all ");

/** /admin 맨 위 "핵심 지표" 데이터 — 읽기 전용(Google 호출 없음: 카운터만 읽는다). 조각별로 독립 — 하나가 실패해도 나머지는 나온다. */
export async function getAdminCoreMetrics(now = new Date()): Promise<AdminCoreResult> {
  const days14 = recentKstDays(14, now);
  const errors: string[] = [];
  const settle = async <T>(name: string, p: Promise<T>): Promise<T | null> => {
    try {
      return await p;
    } catch (err) {
      console.error(`[admin/stats] core part failed: ${name}`, err);
      errors.push(`${name}: ${shortErrorMessage(err)}`);
      return null;
    }
  };
  const [visitDays, startRow, visitorDays, visitorWin, vidStartRow, sources, landings, aff, funnelRows, maps, cmp] = await Promise.all([
    settle("방문", pool.query<{ day: string; count: number }>(
      `select to_char(${KST_DAY_SQL}, 'YYYY-MM-DD') as day, count(*)::int as count
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '31 days'
        group by 1`,
    )),
    settle("방문 첫 기록일", pool.query<{ day: string | null }>(
      `select to_char((min(created_at) at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day
         from feature_events where event = 'site_visit'`,
    )),
    settle("일별 방문자", pool.query<{ day: string; count: number }>(
      `select to_char(${KST_DAY_SQL}, 'YYYY-MM-DD') as day,
              count(distinct coalesce("userId"::text, props->>'vid'))::int as count
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '31 days'
        group by 1`,
    )),
    settle("방문자 합계", pool.query<{ today: number; last7: number; last30: number }>(
      `select count(distinct coalesce("userId"::text, props->>'vid')) filter (where ${KST_DAY_SQL} = $1::date)::int as today,
              count(distinct coalesce("userId"::text, props->>'vid')) filter (where ${KST_DAY_SQL} >= $2::date)::int as last7,
              count(distinct coalesce("userId"::text, props->>'vid')) filter (where ${KST_DAY_SQL} >= $3::date)::int as last30
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '32 days'`,
      [kstDayKey(now), recentKstDays(7, now)[0], recentKstDays(30, now)[0]],
    )),
    settle("방문자 기록 시작일", pool.query<{ day: string | null }>(
      `select to_char((min(created_at) at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day
         from feature_events where event = 'site_visit' and props->>'vid' is not null`,
    )),
    settle("유입 경로", pool.query<{ source: string; last7: number; last30: number }>(
      `select coalesce(props->>'source', 'other') as source,
              count(*) filter (where created_at >= now() - interval '7 days')::int as last7,
              count(*)::int as last30
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '30 days'
        group by 1`,
    )),
    settle("첫 화면", pool.query<{ landing: string; last7: number; last30: number }>(
      `select coalesce(props->>'landing', 'other') as landing,
              count(*) filter (where created_at >= now() - interval '7 days')::int as last7,
              count(*)::int as last30
         from feature_events
        where event = 'site_visit' and created_at >= now() - interval '30 days'
        group by 1`,
    )),
    settle("제휴 클릭", pool.query<{ event: string; provider: string; today: number; last7: number; last30: number }>(
      `select event, coalesce(props->>'provider', 'unknown') as provider,
              count(*) filter (where ${KST_DAY_SQL} = ${KST_TODAY_SQL})::int as today,
              count(*) filter (where created_at >= now() - interval '7 days')::int as last7,
              count(*)::int as last30
         from feature_events
        where event = any($1) and created_at >= now() - interval '30 days'
        group by 1, 2
        order by 1, 2`,
      [[...AFFILIATE_CLICK_EVENTS]],
    )),
    settle("저장 퍼널", pool.query<{ step: string; s7: number; s30: number }>(FUNNEL_UNION_SQL)),
    settle("Google 사용량", getMapsUsage(now)),
    settle("지난주 비교", pool.query<{ plan7: number; planprev: number; aff7: number; affprev: number }>(
      `select
         count(*) filter (where event = 'plan_copy_completed' and ${KST_DAY_SQL} >= $2::date)::int as plan7,
         count(*) filter (where event = 'plan_copy_completed' and ${KST_DAY_SQL} < $2::date)::int as planprev,
         count(*) filter (where event = any($3) and ${KST_DAY_SQL} >= $2::date)::int as aff7,
         count(*) filter (where event = any($3) and ${KST_DAY_SQL} < $2::date)::int as affprev
         from feature_events
        where (event = any($3) or event = 'plan_copy_completed')
          and created_at >= now() - interval '16 days' and ${KST_DAY_SQL} >= $1::date`,
      [days14[0], days14[7], [...AFFILIATE_CLICK_EVENTS]],
    )),
  ]);

  const days = recentKstDays(31, now);
  const todayKey = kstDayKey(now);
  const recordingStart = startRow?.rows[0]?.day ?? null;
  const vidStart = vidStartRow?.rows[0]?.day ?? null;
  const byDay = new Map((visitDays?.rows ?? []).map((r) => [r.day, r.count]));
  const sumLast = (n: number) => days.slice(-n).reduce((a, d) => a + (byDay.get(d) ?? 0), 0);
  const visitorByDay = new Map((visitorDays?.rows ?? []).map((r) => [r.day, r.count]));
  const vw = visitorWin?.rows[0];
  // 이전 7일이 통째로 기록 시작 후여야 지난주와 비교할 수 있다.
  const comparable = recordingStart != null && recordingStart <= days14[0];
  const makeSummary = (last7: number, prev7: number) => ({ last7, prev7, comparable, change: comparable ? changePercent(last7, prev7) : null });
  const cmpRow = cmp?.rows[0];

  const fill = <K extends string>(keys: readonly string[], rows: Record<string, unknown>[], field: K) =>
    keys.map((k) => {
      const r = rows.find((x) => x[field] === k) as { last7?: number; last30?: number } | undefined;
      return { [field]: k, last7: r?.last7 ?? 0, last30: r?.last30 ?? 0 };
    });

  const stepRow = (k: string) => funnelRows?.rows.find((r) => r.step === k);
  const core: AdminCoreMetrics = {
    recordingStart,
    recordedDays: recordedDayCount(recordingStart, todayKey),
    summary: {
      humanVisits: visitDays && startRow ? makeSummary(sumLast(7), days.slice(-14, -7).reduce((a, d) => a + (byDay.get(d) ?? 0), 0)) : null,
      planSaved: cmp && startRow ? makeSummary(cmpRow?.plan7 ?? 0, cmpRow?.planprev ?? 0) : null,
      affiliate: cmp && startRow ? makeSummary(cmpRow?.aff7 ?? 0, cmpRow?.affprev ?? 0) : null,
    },
    visitorRecordingStart: vidStart,
    visitors7: visitorWin ? (vw?.last7 ?? 0) : null,
    humanVisits: visitDays
      ? {
          trend: days.slice(-HUMAN_TREND_DAYS).map((d) => ({
            date: d,
            count: byDay.get(d) ?? 0,
            recorded: recordingStart != null && d >= recordingStart,
            visitors: visitorByDay.get(d) ?? 0,
            visitorsRecorded: visitorDays != null && vidStart != null && d >= vidStart,
          })),
          totals: { today: byDay.get(todayKey) ?? 0, last7: sumLast(7), last30: sumLast(30) },
          visitorTotals: visitorWin && vidStartRow ? { today: vw?.today ?? 0, last7: vw?.last7 ?? 0, last30: vw?.last30 ?? 0 } : null,
        }
      : null,
    visitSources: sources ? (fill(VISIT_SOURCES, sources.rows, "source") as AdminCoreMetrics["visitSources"]) : null,
    visitLandings: landings ? (fill(VISIT_LANDINGS, landings.rows, "landing") as AdminCoreMetrics["visitLandings"]) : null,
    affiliate: aff
      ? {
          totals: AFFILIATE_CLICK_EVENTS.map((event) => {
            const rows = aff.rows.filter((r) => r.event === event);
            return {
              key: event,
              today: rows.reduce((a, r) => a + r.today, 0),
              last7: rows.reduce((a, r) => a + r.last7, 0),
              last30: rows.reduce((a, r) => a + r.last30, 0),
            };
          }),
          providers: aff.rows.map((r) => ({ key: r.event, provider: r.provider, today: r.today, last7: r.last7, last30: r.last30 })),
        }
      : null,
    funnel: funnelRows
      ? {
          last7: buildFunnel(FUNNEL_STEPS.map((s) => ({ key: s.key, sessions: stepRow(s.key)?.s7 ?? 0 }))),
          last30: buildFunnel(FUNNEL_STEPS.map((s) => ({ key: s.key, sessions: stepRow(s.key)?.s30 ?? 0 }))),
        }
      : null,
    google: maps
      ? {
          items: (Object.keys(maps) as string[])
            .filter((k) => typeof (maps as unknown as Record<string, { freeLimit?: unknown }>)[k]?.freeLimit === "number")
            .map((k) => {
              const u = maps[k as MapsSku];
              return { sku: k, count: u.count, freeLimit: u.freeLimit };
            }),
          nextResetKst: nextMonthlyResetKst(now),
        }
      : null,
  };
  return { core, errors };
}
