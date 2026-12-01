// 사이트 방문(site_visit)의 유입 경로·첫 화면 분류 — 분류 결과만 저장한다(referrer 원문·전체 URL·IP 는 저장하지 않는다).
export const VISIT_SOURCES = ["blog", "search", "social", "direct", "other"] as const;
export type VisitSourceKind = (typeof VISIT_SOURCES)[number];
export const VISIT_LANDINGS = ["home", "course", "discover", "planner", "other"] as const;
export type VisitLanding = (typeof VISIT_LANDINGS)[number];

const SEARCH_HOSTS = ["google.", "naver.com", "daum.net", "bing.com", "duckduckgo.com", "yahoo.", "baidu.com", "ecosia.org", "zum.com"];
const SOCIAL_HOSTS = ["instagram.com", "facebook.com", "fb.com", "x.com", "twitter.com", "t.co", "kakao.com", "kakaotalk", "threads.net", "youtube.com", "tiktok.com", "pinterest.", "reddit.com", "band.us"];

function hostMatches(host: string, list: string[]): boolean {
  return list.some((h) => (h.endsWith(".") ? host.includes(`.${h}`) || host.startsWith(h) : host === h || host.endsWith(`.${h}`)));
}

/**
 * utm_source 와 referrer 호스트로 유입 경로를 분류한다. utm 이 maeilg 이거나 referrer 가 maeilg.com 이면 blog(utm 이 우선).
 * ownHost 와 같은 referrer(사이트 안 이동·새로고침)는 referrer 가 없는 것(direct)으로 본다.
 */
export function classifyVisitSource(input: { utmSource?: string | null; referrerHost?: string | null; ownHost?: string | null }): VisitSourceKind {
  const utm = input.utmSource?.trim().toLowerCase();
  if (utm === "maeilg") return "blog";
  let host = input.referrerHost?.trim().toLowerCase().replace(/^www\./, "") || "";
  const own = input.ownHost?.trim().toLowerCase().replace(/^www\./, "");
  if (host && own && host === own) host = "";
  if (host === "maeilg.com" || host.endsWith(".maeilg.com")) return "blog";
  if (!host) return utm ? "other" : "direct";
  if (hostMatches(host, SEARCH_HOSTS)) return "search";
  if (hostMatches(host, SOCIAL_HOSTS)) return "social";
  return "other";
}

/** 들어온 첫 화면 경로 → 종류. */
export function classifyLanding(pathname: string | null | undefined): VisitLanding {
  const p = pathname ?? "/";
  if (p === "/" || p === "") return "home";
  if (p === "/course" || p.startsWith("/course/")) return "course";
  if (p === "/discover" || p.startsWith("/discover/")) return "discover";
  if (p === "/planner" || p.startsWith("/planner/")) return "planner";
  return "other";
}

export function isVisitSource(v: unknown): v is VisitSourceKind {
  return typeof v === "string" && (VISIT_SOURCES as readonly string[]).includes(v);
}
export function isVisitLanding(v: unknown): v is VisitLanding {
  return typeof v === "string" && (VISIT_LANDINGS as readonly string[]).includes(v);
}
