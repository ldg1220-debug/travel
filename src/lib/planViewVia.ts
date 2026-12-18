// course_plan_view 진입 경로(via) 분류 — 작업지시서 2026-12-19. URL·referrer 원문은 저장하지 않고 아래 4개 값만 남긴다.
export const PLAN_VIEW_VIA_VALUES = ["course_page", "blog", "direct", "other"] as const;
export type PlanViewVia = (typeof PLAN_VIEW_VIA_VALUES)[number];

const BLOG_HOST = /(^|\.)maeilg\.com$/i;

function parse(url: string | null | undefined): URL | null {
  if (!url) return null;
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** referrer·현재 URL·사이트 호스트로 진입 경로 판정(순수 함수). 블로그 표시(utm_source=maeilg 또는 maeilg.com referrer)가 우선. */
export function classifyPlanViewVia(input: { referrer?: string | null; currentUrl?: string | null; siteHost?: string | null }): PlanViewVia {
  const ref = parse(input.referrer);
  const cur = parse(input.currentUrl);
  const utm = (u: URL | null) => u?.searchParams.get("utm_source")?.toLowerCase() === "maeilg";
  if (utm(cur) || utm(ref) || (ref && BLOG_HOST.test(ref.hostname))) return "blog";
  if (!input.referrer) return "direct";
  if (!ref) return "other";
  const siteHost = (input.siteHost ?? cur?.hostname ?? "").toLowerCase();
  if (siteHost && ref.hostname.toLowerCase() === siteHost && (ref.pathname === "/course" || ref.pathname.startsWith("/course/"))) return "course_page";
  return "other";
}

export function isPlanViewVia(v: unknown): v is PlanViewVia {
  return typeof v === "string" && (PLAN_VIEW_VIA_VALUES as readonly string[]).includes(v);
}

/** 서버 정제 — via 가 허용 4개 값이 아니면 빼고 나머지 props 는 그대로. */
export function sanitizePlanViewProps(props: Record<string, unknown>): Record<string, unknown> {
  const { via, ...rest } = props;
  return isPlanViewVia(via) ? { ...rest, via } : rest;
}

/** 현재 브라우저 기준 via(브라우저 밖에서는 "direct"). */
export function currentPlanViewVia(): PlanViewVia {
  if (typeof window === "undefined") return "direct";
  return classifyPlanViewVia({ referrer: document.referrer, currentUrl: window.location.href, siteHost: window.location.hostname });
}
