/**
 * Trip.com 직접 제휴(Trip.com Affiliate Platform 가입분) 링크 — 작업지시서 2026-12-01.
 * Travelpayouts 의 Trip.com 은 심사 탈락이라 tp.media 로 감싸지 않고, 대상 kr.trip.com URL 에 제휴값을 직접 붙인다.
 * 세 값은 URL 에 그대로 노출되는 공개 값이라 코드 상수로 둔다(환경변수 불필요).
 */
export const TRIPCOM_ALLIANCE_ID = "9116976";
export const TRIPCOM_SID = "323041300";
export const TRIPCOM_SUB3 = "D21724929";

/** trip_sub1 정규화 — 영문 소문자·숫자·밑줄만, 64자 이하. */
export function normalizeTripSub1(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 64)
    .replace(/_$/, "");
}

/** 대상 URL 에 제휴값을 붙인다(기존 쿼리 보존, 같은 키는 덮어씀). */
export function tripComAffiliateUrl(target: string, sub1: string): string {
  const u = new URL(target);
  u.searchParams.set("Allianceid", TRIPCOM_ALLIANCE_ID);
  u.searchParams.set("SID", TRIPCOM_SID);
  u.searchParams.set("trip_sub1", normalizeTripSub1(sub1));
  u.searchParams.set("trip_sub3", TRIPCOM_SUB3);
  return u.toString();
}

/** 제휴 링크인지(클릭 집계 provider 판정용). */
export function isTripComAffiliateUrl(url: string): boolean {
  return url.includes("tp.media") ? false : url.includes("trip.com") && url.includes(`Allianceid=${TRIPCOM_ALLIANCE_ID}`);
}
