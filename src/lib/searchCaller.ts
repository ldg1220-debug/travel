import { createHash } from "node:crypto";

/**
 * /api/places/search 호출자 종류 — 작업지시서 2026-12-26 "검색 하루 몫 호출자 구분".
 *  same-origin = 우리 화면에서 부른 요청 · cross-site = 다른 사이트/도메인에서 부른 요청 · none = Sec-Fetch-Site·Referer 가 둘 다 없음(직접 호출 의심).
 * 계측 전용이다 — 이 값으로 요청을 막거나 한도를 바꾸지 않는다.
 */
export type SearchCaller = "same-origin" | "cross-site" | "none";
export const SEARCH_CALLERS: readonly SearchCaller[] = ["same-origin", "cross-site", "none"];

const OWN_HOSTS = new Set(["tradule.co.kr", "www.tradule.co.kr"]);

/** 호스트가 우리 도메인(tradule.co.kr · www · Vercel 미리보기)인가. 포트는 무시하고 대소문자는 구분하지 않는다. */
export function isOwnHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (OWN_HOSTS.has(h)) return true;
  // Vercel 미리보기: 프로젝트-해시-팀.vercel.app. 우리 프로젝트 접두어("travel")로 시작하는 것만 인정한다.
  return /^travel[a-z0-9-]*\.vercel\.app$/.test(h);
}

export function classifySearchCaller(secFetchSite: string | null | undefined, referer: string | null | undefined): SearchCaller {
  const sfs = (secFetchSite ?? "").trim().toLowerCase();
  if (sfs === "same-origin") return "same-origin";
  if (sfs === "cross-site" || sfs === "same-site") return "cross-site";
  const ref = (referer ?? "").trim();
  if (ref) {
    try {
      return isOwnHost(new URL(ref).hostname) ? "same-origin" : "cross-site";
    } catch {
      return "cross-site"; // 해석할 수 없는 Referer 도 우리 화면이 보낸 값은 아니다
    }
  }
  // Sec-Fetch-Site 가 "none"(주소창 직접 입력)이거나 비어 있고 Referer 도 없으면 직접 호출로 본다.
  return "none";
}

/** 검색어 원문을 저장하지 않고 "서로 다른 검색어 수"만 세기 위한 짧은 해시(대소문자·공백 정규화). */
export function searchQueryHash(query: string): string {
  const norm = query.trim().toLowerCase().replace(/\s+/g, " ");
  return createHash("sha256").update(norm).digest("hex").slice(0, 16);
}

/** none+cross-site 가 오늘 호출의 절반을 넘으면 경고 한 줄(표본이 너무 적으면 내지 않는다). 없으면 null. */
export function externalSearchWarning(callers: Record<SearchCaller, number | null> | undefined, minTotal = 10): string | null {
  if (!callers) return null;
  const s = callers["same-origin"] ?? 0;
  const c = callers["cross-site"] ?? 0;
  const n = callers.none ?? 0;
  const total = s + c + n;
  if (total < minTotal) return null;
  const external = c + n;
  return external * 2 > total ? `검색 하루 몫을 외부 직접 호출이 사용 중(${external}/${total})` : null;
}
