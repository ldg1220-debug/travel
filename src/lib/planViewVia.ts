// course_plan_view 진입 경로(via) — 분류값 4개만 저장한다(URL·referrer 원문은 저장하지 않는다).
export const PLAN_VIEW_VIAS = ["course_page", "blog", "direct", "other"] as const;
export type PlanViewVia = (typeof PLAN_VIEW_VIAS)[number];

export function isPlanViewVia(v: unknown): v is PlanViewVia {
  return typeof v === "string" && (PLAN_VIEW_VIAS as readonly string[]).includes(v);
}

function parseUrl(raw: string | null | undefined, base?: string): URL | null {
  if (!raw) return null;
  try {
    return new URL(raw, base);
  } catch {
    return null;
  }
}

const stripWww = (h: string) => h.toLowerCase().replace(/^www\./, "");
const isMaeilgHost = (h: string) => h === "maeilg.com" || h.endsWith(".maeilg.com");
const hasMaeilgUtm = (u: URL | null) => u?.searchParams.get("utm_source")?.trim().toLowerCase() === "maeilg";

/**
 * 일정 화면 도착 경로 판정(순수 함수).
 * course_page: referrer 가 같은 사이트의 /course/ 경로 · blog: referrer 호스트가 maeilg.com 계열이거나 현재 URL/referrer 에 utm_source=maeilg
 * direct: referrer 없음 · other: 그 외.
 */
export function classifyPlanViewVia(input: { referrer?: string | null; currentUrl?: string | null }): PlanViewVia {
  const cur = parseUrl(input.currentUrl);
  const ref = parseUrl(input.referrer?.trim() || null);
  if (ref && cur && stripWww(ref.host) === stripWww(cur.host) && (ref.pathname === "/course" || ref.pathname.startsWith("/course/"))) {
    return "course_page";
  }
  if (hasMaeilgUtm(cur) || hasMaeilgUtm(ref) || (ref && isMaeilgHost(stripWww(ref.hostname)))) return "blog";
  if (!ref) return "direct";
  return "other";
}

/** 서버용 — 허용된 via 만 남긴 props(허용 밖 값은 빼고 저장). */
export function sanitizePlanViewProps(props: Record<string, unknown>): Record<string, unknown> {
  const { via, ...rest } = props;
  return isPlanViewVia(via) ? { ...rest, via } : rest;
}
