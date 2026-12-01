import { readTpEnv, type TpEnv } from "./lodgingAffiliate";
import { tripComAffiliateUrl } from "./tripComAffiliate";

/** true 면 항공권 버튼이 Trip.com 직접 제휴 링크로, false 면 예전처럼 Aviasales(또는 TP Trip.com 캠페인) 로 — 되돌리기용 상수. */
export const FLIGHT_USE_TRIPCOM_DIRECT = true;

/**
 * Trip.com 항공 대상 경로 — 한 곳에서만 정한다.
 * - 날짜가 없을 때: 항공권 첫 화면 `/flights/`(동근님이 제휴 플랫폼에서 만든 링크로 열리는 것 확인).
 * - 날짜가 있을 때: 검색 결과 `/flights/showfarefirst` — 2026-12-01 동근님 실기 확인: 서울→오사카·왕복·두 날짜가 채워진다.
 *   (`/flights/` 에 날짜를 붙이면 출발지·왕복이 무시돼 편도로 열렸고, `/flights/showfare` 는 404 였다.)
 */
export const TRIP_FLIGHT_SEARCH_URL = "https://kr.trip.com/flights/";
export const TRIP_FLIGHT_RESULTS_URL = "https://kr.trip.com/flights/showfarefirst";

/** Trip.com 왕복/편도 전달 값 — 검색 결과(`showfarefirst`)는 `triptype` 을 읽는다(2026-12-01 실기 확인). */
export const TRIP_TRIPTYPE_PARAMS = ["triptype"] as const;
export const TRIP_ROUNDTRIP_VALUE = "rt";
export const TRIP_ONEWAY_VALUE = "ow";

/** Trip.com `dcity` 는 공항 코드가 아닌 도시 코드를 기대한다 — 서울 공항(ICN·GMP) → sel. 그 밖은 코드 그대로. */
const TRIP_ORIGIN_CITY: Readonly<Record<string, string>> = { ICN: "sel", GMP: "sel" };
export function tripOriginCity(code: string): string {
  return TRIP_ORIGIN_CITY[code.toUpperCase()] ?? code.toLowerCase();
}

function setTripType(q: URLSearchParams, roundTrip: boolean) {
  for (const k of TRIP_TRIPTYPE_PARAMS) q.set(k, roundTrip ? TRIP_ROUNDTRIP_VALUE : TRIP_ONEWAY_VALUE);
}

/**
 * 항공권 검색 버튼 링크 — Trip.com 항공 검색 결과(출발·도착·날짜 채움)를 기존 tp.media 형식으로 감싼다.
 * Trip.com campaign_id 가 없으면 Aviasales 응답 `link`(상대경로)에 marker 를 붙인 파트너 링크로 대체한다.
 * `showfare` 경로는 404 였다(2026-12-01 실측). 날짜가 있으면 `showfarefirst`, 없으면 `/flights/`.
 */
export interface FlightLinkInput {
  originCode: string;
  destCode: string;
  departDate: string;
  returnDate: string | null;
  /** Aviasales 응답 link(상대경로). */
  aviasalesLink?: string | null;
  subId: string;
  /** true 면 Trip.com 대신 Aviasales 파트너 링크. */
  forceAviasales?: boolean;
}

export function buildFlightLink(i: FlightLinkInput, env: TpEnv = readTpEnv()): { url: string; provider: "trip" | "aviasales" } {
  if (FLIGHT_USE_TRIPCOM_DIRECT && !i.forceAviasales) {
    const sub1 = `${i.subId.replace(/^tradule_/, "").replace(/_[^_]*$/, "")}_${i.destCode}`;
    const q = new URLSearchParams({ dcity: tripOriginCity(i.originCode), acity: i.destCode.toLowerCase() });
    if (i.departDate) {
      q.set("ddate", i.departDate);
      setTripType(q, !!i.returnDate);
      q.set("class", "y");
      q.set("quantity", "1");
      q.set("locale", "ko-KR");
      q.set("curr", "KRW");
      if (i.returnDate) q.set("rdate", i.returnDate);
    }
    const base = i.departDate ? TRIP_FLIGHT_RESULTS_URL : TRIP_FLIGHT_SEARCH_URL;
    return { url: tripComAffiliateUrl(`${base}?${q.toString()}`, sub1), provider: "trip" };
  }
  if (env.campaign.trip && !i.forceAviasales) {
    const q = new URLSearchParams({
      dcity: tripOriginCity(i.originCode),
      acity: i.destCode.toLowerCase(),
      ddate: i.departDate,
      class: "y",
      quantity: "1",
      locale: "ko-KR",
      curr: "KRW",
    });
    setTripType(q, !!i.returnDate);
    if (i.returnDate) q.set("rdate", i.returnDate);
    const target = `${i.departDate ? TRIP_FLIGHT_RESULTS_URL : TRIP_FLIGHT_SEARCH_URL}?${q.toString()}`;
    const p = new URLSearchParams({ marker: env.marker, trs: env.trs, campaign_id: env.campaign.trip });
    if (env.program.trip) p.set("p", env.program.trip);
    p.set("sub_id", i.subId);
    p.set("u", target);
    return { url: `https://tp.media/r?${p.toString()}`, provider: "trip" };
  }
  const base = i.aviasalesLink ? new URL(i.aviasalesLink.replace(/^\//, ""), "https://www.aviasales.com/") : new URL("https://www.aviasales.com/");
  base.searchParams.set("marker", env.marker);
  base.searchParams.set("sub_id", i.subId);
  return { url: base.toString(), provider: "aviasales" };
}
