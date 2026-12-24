// 사이트 방문(site_visit)의 유입 경로·첫 화면 분류 — 분류 결과만 저장한다(referrer 원문·전체 URL·IP 는 저장하지 않는다).
// blog = maeilg.com, social = 아래에서 따로 세지 않는 SNS(인스타 프로필 링크 등).
export const VISIT_SOURCES = ["blog", "naver_blog", "instagram_dm", "threads", "search", "social", "direct", "other"] as const;
export type VisitSourceKind = (typeof VISIT_SOURCES)[number];
export const VISIT_LANDINGS = ["home", "course", "discover", "planner", "other"] as const;
export type VisitLanding = (typeof VISIT_LANDINGS)[number];

// 우리가 직접 붙이는 utm_source → 채널. 새 채널 링크를 만들 때 여기에 먼저 추가한다(모르는 utm 은 referrer 로 분류하고, 그것도 없으면 other).
const UTM_SOURCES: Readonly<Record<string, VisitSourceKind>> = { maeilg: "blog", naver_blog: "naver_blog", instagram_dm: "instagram_dm", threads: "threads" };
const NAVER_BLOG_HOSTS = ["blog.naver.com"]; // m.blog.naver.com 포함 — naver.com(검색)보다 먼저 본다
const THREADS_HOSTS = ["threads.com", "threads.net"];
const SEARCH_HOSTS = ["google.", "naver.com", "daum.net", "bing.com", "duckduckgo.com", "yahoo.", "baidu.com", "ecosia.org", "zum.com"];
const SOCIAL_HOSTS = ["instagram.com", "facebook.com", "fb.com", "x.com", "twitter.com", "t.co", "kakao.com", "kakaotalk", "youtube.com", "tiktok.com", "pinterest.", "reddit.com", "band.us"];

function hostMatches(host: string, list: string[]): boolean {
  return list.some((h) => (h.endsWith(".") ? host.includes(`.${h}`) || host.startsWith(h) : host === h || host.endsWith(`.${h}`)));
}

/**
 * utm_source 와 referrer 호스트로 유입 경로를 분류한다. 우리가 붙인 utm(UTM_SOURCES)이 referrer 보다 우선이다 —
 * 인스타 DM 은 referrer 가 프로필 링크와 같은 l.instagram.com 이거나 비어 있어 utm 으로만 구분된다.
 * ownHost 와 같은 referrer(사이트 안 이동·새로고침)는 referrer 가 없는 것(direct)으로 본다.
 */
export function classifyVisitSource(input: { utmSource?: string | null; referrerHost?: string | null; ownHost?: string | null }): VisitSourceKind {
  const utm = input.utmSource?.trim().toLowerCase();
  if (utm && Object.hasOwn(UTM_SOURCES, utm)) return UTM_SOURCES[utm];
  let host = input.referrerHost?.trim().toLowerCase().replace(/^www\./, "") || "";
  const own = input.ownHost?.trim().toLowerCase().replace(/^www\./, "");
  if (host && own && host === own) host = "";
  if (host === "maeilg.com" || host.endsWith(".maeilg.com")) return "blog";
  if (!host) return utm ? "other" : "direct";
  if (hostMatches(host, NAVER_BLOG_HOSTS)) return "naver_blog";
  if (hostMatches(host, THREADS_HOSTS)) return "threads";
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
