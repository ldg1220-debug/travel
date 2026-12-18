import { pool } from "./db";
import { PLAN_VIEW_VIAS, isPlanViewVia } from "@/lib/planViewVia";

/** 제휴 링크 클릭으로 세는 feature_events 이벤트 이름 — 수익 판단 지표(DIRECTION.md). */
export const AFFILIATE_CLICK_EVENTS = ["lodging_click", "esim_click", "ticket_click", "flight_click", "gear_click"] as const;

export interface AffiliateClickRow {
  event: string;
  provider: string;
  /** feature_events.surface (없으면 "unknown") — 코스 페이지 / 계획 화면 구분. */
  surface: string;
  today: number;
  last7d: number;
  /** 고유 세션 수(count distinct session_id) — 같은 사람 반복 클릭 구분용. 숫자만 노출한다. */
  sessionsToday: number;
  sessions7d: number;
}

export interface AffiliateSurfaceTotal {
  surface: string;
  today: number;
  last7d: number;
}

type Num = string | number | null | undefined;
/** count(distinct) 결과 → 숫자. 값이 없으면 0. */
export function toSessionCount(v: Num): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 쿼리 원본 행 → rows(surface null → "unknown") + bySurface 요약. 합계는 rows 와 항상 일치. */
export function buildAffiliateClickRows(
  raw: { event: string; provider: string | null; surface: string | null; today: string | number; last7d: string | number; sessionsToday?: Num; sessions7d?: Num }[],
): { rows: AffiliateClickRow[]; bySurface: AffiliateSurfaceTotal[] } {
  const rows = raw.map((x) => ({
    event: x.event,
    provider: x.provider ?? "unknown",
    surface: x.surface ?? "unknown",
    today: Number(x.today),
    last7d: Number(x.last7d),
    sessionsToday: toSessionCount(x.sessionsToday),
    sessions7d: toSessionCount(x.sessions7d),
  }));
  const map = new Map<string, AffiliateSurfaceTotal>();
  for (const x of rows) {
    const t = map.get(x.surface) ?? { surface: x.surface, today: 0, last7d: 0 };
    t.today += x.today;
    t.last7d += x.last7d;
    map.set(x.surface, t);
  }
  const bySurface = [...map.values()].sort((a, b) => a.surface.localeCompare(b.surface));
  return { rows, bySurface };
}

export interface AffiliateRegionTotal {
  region: string;
  today: number;
  last7d: number;
  sessionsToday: number;
  sessions7d: number;
}

/** byRegion 에 남기는 최대 지역 수. */
export const AFFILIATE_BY_REGION_LIMIT = 12;

/** 쿼리 원본 행 → region(null/빈값 → "unknown") 합산, 7일 많은 순(동률은 오늘 많은 순·이름순) 상위 12개. */
export function buildAffiliateByRegion(
  raw: { region: string | null; today: string | number; last7d: string | number; sessionsToday?: Num; sessions7d?: Num }[],
): AffiliateRegionTotal[] {
  const map = new Map<string, AffiliateRegionTotal>();
  for (const x of raw) {
    const region = x.region || "unknown";
    const t = map.get(region) ?? { region, today: 0, last7d: 0, sessionsToday: 0, sessions7d: 0 };
    t.today += Number(x.today);
    t.last7d += Number(x.last7d);
    // 같은 지역(null/빈값 → unknown)으로 합쳐지는 행끼리는 세션이 겹칠 수 있어 상한만 last7d 로 막는다.
    t.sessionsToday = Math.min(t.sessionsToday + toSessionCount(x.sessionsToday), t.today);
    t.sessions7d = Math.min(t.sessions7d + toSessionCount(x.sessions7d), t.last7d);
    map.set(region, t);
  }
  return [...map.values()]
    .sort((a, b) => b.last7d - a.last7d || b.today - a.today || a.region.localeCompare(b.region))
    .slice(0, AFFILIATE_BY_REGION_LIMIT);
}

export interface AffiliateClickStats {
  /** 이벤트·provider 별 오늘(KST)·최근 7일 클릭 수. */
  rows: AffiliateClickRow[];
  today: number;
  last7d: number;
  /** 전체 고유 세션 수(오늘·7일) — rows 합이 아니라 전체 distinct. 쿼리 실패 시 null. */
  sessionsToday: number | null;
  sessions7d: number | null;
  /** 화면(surface) 별 오늘·7일 제휴 클릭 합 — 코스 페이지 vs 계획 화면 비교용. */
  bySurface: AffiliateSurfaceTotal[];
  /** 지역(props.region, 없으면 "unknown") 별 오늘·7일 제휴 클릭 합 — 7일 많은 순 상위 12개. 실패 시 null. */
  byRegion: AffiliateRegionTotal[] | null;
  /** 코스 페이지 "내 일정 만들기" CTA(course_page_cta_click) placement(top/bottom) 별 오늘·7일 클릭 수 — 저장 흐름 진입 지표. */
  courseCta: { placement: string; today: number; last7d: number }[];
  /** course_page_cta_click 중 블로그 유입(props.fromBlog) 오늘·7일 클릭 수. */
  courseCtaFromBlog: { today: number; last7d: number };
  /** 저장 흐름 단계별(코스 CTA → 복사 클릭 → 복사 완료 → 계획 저장) 오늘·7일 이벤트 수 — 어디서 막히는지 보는 지표. */
  saveFunnel: { event: string; today: number; last7d: number; sessionsToday: number; sessions7d: number }[];
  /** 같은 퍼널 이벤트를 props.source(없으면 "unknown") 별로 나눈 오늘·7일 수 — 출처별 이탈 구간 확인용. 실패 시 null. */
  saveFunnelBySource: SaveFunnelSourceRow[] | null;
  /** login_provider_click 을 props.reason(plan_copy / other, 없으면 "other") 별로 나눈 오늘·7일 건수·세션 수 — 담아가기 로그인 클릭 실수. 실패 시 null. */
  loginByReason: LoginReasonRow[] | null;
  /** course_plan_view 를 props.via(course_page/blog/direct/other, 없는 옛 행은 "unknown") 별로 나눈 오늘·7일 건수. 실패 시 null. */
  coursePlanViewByVia: PlanViewViaRow[] | null;
}

export interface PlanViewViaRow {
  via: string;
  today: number;
  last7d: number;
}

/** 쿼리 원본 행 → via(null/허용 밖 → "unknown") 합산, 고정 순서 후 unknown. */
export function buildCoursePlanViewByVia(raw: { via: string | null; today: string | number; last7d: string | number }[]): PlanViewViaRow[] {
  const map = new Map<string, PlanViewViaRow>();
  for (const x of raw) {
    const via = isPlanViewVia(x.via) ? x.via : "unknown";
    const t = map.get(via) ?? { via, today: 0, last7d: 0 };
    t.today += Number(x.today);
    t.last7d += Number(x.last7d);
    map.set(via, t);
  }
  const order = [...PLAN_VIEW_VIAS, "unknown"] as string[];
  return [...map.values()].sort((a, b) => order.indexOf(a.via) - order.indexOf(b.via));
}

export interface LoginReasonRow {
  reason: string;
  today: number;
  last7d: number;
  sessionsToday: number;
  sessions7d: number;
}

/** 쿼리 원본 행 → reason(null/빈값 → "other") 합산, reason 이름순. 세션 수는 건수를 넘지 않게 막는다. */
export function buildLoginByReason(
  raw: { reason: string | null; today: string | number; last7d: string | number; sessionsToday?: Num; sessions7d?: Num }[],
): LoginReasonRow[] {
  const map = new Map<string, LoginReasonRow>();
  for (const x of raw) {
    const reason = x.reason || "other";
    const t = map.get(reason) ?? { reason, today: 0, last7d: 0, sessionsToday: 0, sessions7d: 0 };
    t.today += Number(x.today);
    t.last7d += Number(x.last7d);
    t.sessionsToday = Math.min(t.sessionsToday + toSessionCount(x.sessionsToday), t.today);
    t.sessions7d = Math.min(t.sessions7d + toSessionCount(x.sessions7d), t.last7d);
    map.set(reason, t);
  }
  return [...map.values()].sort((a, b) => a.reason.localeCompare(b.reason));
}

export interface SaveFunnelSourceRow {
  event: string;
  source: string;
  today: number;
  last7d: number;
  sessionsToday: number;
  sessions7d: number;
}

/** 쿼리 원본 행 → 퍼널 순서 · 출처 이름순 행(source null → "unknown"). 퍼널 밖 이벤트는 버린다. */
export function buildSaveFunnelBySource(
  raw: { event: string; source: string | null; today: string | number; last7d: string | number; sessionsToday?: Num; sessions7d?: Num }[],
): SaveFunnelSourceRow[] {
  const order = (e: string) => (SAVE_FUNNEL_EVENTS as readonly string[]).indexOf(e);
  return raw
    .filter((x) => order(x.event) >= 0)
    .map((x) => ({ event: x.event, source: x.source ?? "unknown", today: Number(x.today), last7d: Number(x.last7d), sessionsToday: toSessionCount(x.sessionsToday), sessions7d: toSessionCount(x.sessions7d) }))
    .sort((a, b) => order(a.event) - order(b.event) || a.source.localeCompare(b.source));
}

/** 저장 흐름 퍼널로 세는 feature_events 이벤트(순서 = 퍼널 순서). */
export const SAVE_FUNNEL_EVENTS = [
  "course_page_cta_click",
  "course_plan_view",
  "plan_copy_click",
  "plan_copy_sheet_shown",
  "plan_copy_choice",
  "plan_copy_sheet_dismiss",
  "plan_copy_login_shown",
  "plan_copy_login_dismiss",
  "plan_copy_sheet_abandon",
  "login_provider_click",
  "plan_copy_login_return",
  "plan_copy_resume",
  "plan_copy_completed",
  "plan_save",
] as const;

/** /api/health 용 — 읽기 전용 집계 1쿼리. 실패하면 null(health 자체는 막지 않는다). */
export async function getAffiliateClickStats(): Promise<AffiliateClickStats | null> {
  try {
    const r = await pool.query<{ event: string; provider: string | null; surface: string | null; today: string; last7d: string; sessionsToday: string; sessions7d: string }>(
      `select event,
              coalesce(props->>'provider', 'unknown') as provider,
              coalesce(surface, 'unknown') as surface,
              count(*) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as today,
              count(*) as last7d,
              count(distinct session_id) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as "sessionsToday",
              count(distinct session_id) as "sessions7d"
         from feature_events
        where event = any($1) and created_at >= now() - interval '7 days'
        group by 1, 2, 3
        order by 1, 2, 3`,
      [[...AFFILIATE_CLICK_EVENTS]],
    );
    const c = await pool.query<{ placement: string | null; today: string; last7d: string }>(
      `select coalesce(props->>'placement', 'top') as placement,
              count(*) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as today,
              count(*) as last7d
         from feature_events
        where event = 'course_page_cta_click' and created_at >= now() - interval '7 days'
        group by 1
        order by 1`,
    );
    const b = await pool.query<{ today: string; last7d: string }>(
      `select count(*) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as today,
              count(*) as last7d
         from feature_events
        where event = 'course_page_cta_click' and props->>'fromBlog' = 'true' and created_at >= now() - interval '7 days'`,
    );
    const courseCtaFromBlog = { today: Number(b.rows[0]?.today ?? 0), last7d: Number(b.rows[0]?.last7d ?? 0) };
    const f = await pool.query<{ event: string; today: string; last7d: string; sessionsToday: string; sessions7d: string }>(
      `select event,
              count(*) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as today,
              count(*) as last7d,
              count(distinct session_id) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as "sessionsToday",
              count(distinct session_id) as "sessions7d"
         from feature_events
        where event = any($1) and created_at >= now() - interval '7 days'
        group by 1`,
      [[...SAVE_FUNNEL_EVENTS]],
    );
    const saveFunnel = SAVE_FUNNEL_EVENTS.map((event) => {
      const x = f.rows.find((r2) => r2.event === event);
      return { event, today: Number(x?.today ?? 0), last7d: Number(x?.last7d ?? 0), sessionsToday: toSessionCount(x?.sessionsToday), sessions7d: toSessionCount(x?.sessions7d) };
    });
    let saveFunnelBySource: SaveFunnelSourceRow[] | null = null;
    try {
      const s = await pool.query<{ event: string; source: string | null; today: string; last7d: string; sessionsToday: string; sessions7d: string }>(
        `select event,
                coalesce(props->>'source', 'unknown') as source,
                count(*) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as today,
                count(*) as last7d,
                count(distinct session_id) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as "sessionsToday",
                count(distinct session_id) as "sessions7d"
           from feature_events
          where event = any($1) and created_at >= now() - interval '7 days'
          group by 1, 2`,
        [[...SAVE_FUNNEL_EVENTS]],
      );
      saveFunnelBySource = buildSaveFunnelBySource(s.rows);
    } catch (err) {
      console.error("[affiliateClickStats] saveFunnelBySource failed:", err);
    }
    let loginByReason: LoginReasonRow[] | null = null;
    try {
      const l = await pool.query<{ reason: string | null; today: string; last7d: string; sessionsToday: string; sessions7d: string }>(
        `select coalesce(props->>'reason', 'other') as reason,
                count(*) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as today,
                count(*) as last7d,
                count(distinct session_id) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as "sessionsToday",
                count(distinct session_id) as "sessions7d"
           from feature_events
          where event = 'login_provider_click' and created_at >= now() - interval '7 days'
          group by 1`,
      );
      loginByReason = buildLoginByReason(l.rows);
    } catch (err) {
      console.error("[affiliateClickStats] loginByReason failed:", err);
    }
    let coursePlanViewByVia: PlanViewViaRow[] | null = null;
    try {
      const v = await pool.query<{ via: string | null; today: string; last7d: string }>(
        `select coalesce(props->>'via', 'unknown') as via,
                count(*) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as today,
                count(*) as last7d
           from feature_events
          where event = 'course_plan_view' and created_at >= now() - interval '7 days'
          group by 1`,
      );
      coursePlanViewByVia = buildCoursePlanViewByVia(v.rows);
    } catch (err) {
      console.error("[affiliateClickStats] coursePlanViewByVia failed:", err);
    }
    let byRegion: AffiliateRegionTotal[] | null = null;
    try {
      const g = await pool.query<{ region: string | null; today: string; last7d: string; sessionsToday: string; sessions7d: string }>(
        `select coalesce(props->>'region', 'unknown') as region,
                count(*) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as today,
                count(*) as last7d,
                count(distinct session_id) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as "sessionsToday",
                count(distinct session_id) as "sessions7d"
           from feature_events
          where event = any($1) and created_at >= now() - interval '7 days'
          group by 1`,
        [[...AFFILIATE_CLICK_EVENTS]],
      );
      byRegion = buildAffiliateByRegion(g.rows);
    } catch (err) {
      console.error("[affiliateClickStats] byRegion failed:", err);
    }
    let sessionsToday: number | null = null;
    let sessions7d: number | null = null;
    try {
      const t = await pool.query<{ sessionsToday: string; sessions7d: string }>(
        `select count(distinct session_id) filter (where (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date) as "sessionsToday",
                count(distinct session_id) as "sessions7d"
           from feature_events
          where event = any($1) and created_at >= now() - interval '7 days'`,
        [[...AFFILIATE_CLICK_EVENTS]],
      );
      sessionsToday = toSessionCount(t.rows[0]?.sessionsToday);
      sessions7d = toSessionCount(t.rows[0]?.sessions7d);
    } catch (err) {
      console.error("[affiliateClickStats] sessions failed:", err);
    }
    const courseCta = c.rows.map((x) => ({ placement: x.placement ?? "top", today: Number(x.today), last7d: Number(x.last7d) }));
    const { rows, bySurface } = buildAffiliateClickRows(r.rows);
    return { rows, bySurface, byRegion, sessionsToday, sessions7d, today: rows.reduce((s, x) => s + x.today, 0), last7d: rows.reduce((s, x) => s + x.last7d, 0), courseCta, courseCtaFromBlog, saveFunnel, saveFunnelBySource, loginByReason, coursePlanViewByVia };
  } catch (err) {
    console.error("[affiliateClickStats] failed:", err);
    return null;
  }
}
