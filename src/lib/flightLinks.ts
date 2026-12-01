import { readTpEnv, type TpEnv } from "./lodgingAffiliate";
import { tripComAffiliateUrl } from "./tripComAffiliate";

/** true 면 항공권 버튼이 Trip.com 직접 제휴 링크로, false 면 예전처럼 Aviasales(또는 TP Trip.com 캠페인) 로 — 되돌리기용 상수. */
export const FLIGHT_USE_TRIPCOM_DIRECT = true;

/**
 * 항공권 검색 버튼 링크 — Trip.com 항공 검색 결과(출발·도착·날짜 채움)를 기존 tp.media 형식으로 감싼다.
 * Trip.com campaign_id 가 없으면 Aviasales 응답 `link`(상대경로)에 marker 를 붙인 파트너 링크로 대체한다.
 * ⚠️ Trip.com 항공 검색 URL 파라미터는 공개 문서가 없어 알려진 형식(`/flights/showfare`)을 썼다 — 배포 후 실측 필요.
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
    const q = new URLSearchParams({ dcity: i.originCode.toLowerCase(), acity: i.destCode.toLowerCase() });
    let target = "https://kr.trip.com/flights/";
    if (i.departDate) {
      q.set("ddate", i.departDate);
      q.set("triptype", i.returnDate ? "rt" : "ow");
      q.set("class", "y");
      q.set("quantity", "1");
      q.set("locale", "ko-KR");
      q.set("curr", "KRW");
      if (i.returnDate) q.set("rdate", i.returnDate);
      target = "https://kr.trip.com/flights/showfare";
    }
    return { url: tripComAffiliateUrl(`${target}?${q.toString()}`, sub1), provider: "trip" };
  }
  if (env.campaign.trip && !i.forceAviasales) {
    const q = new URLSearchParams({
      dcity: i.originCode.toLowerCase(),
      acity: i.destCode.toLowerCase(),
      ddate: i.departDate,
      triptype: i.returnDate ? "rt" : "ow",
      class: "y",
      quantity: "1",
      locale: "ko-KR",
      curr: "KRW",
    });
    if (i.returnDate) q.set("rdate", i.returnDate);
    const target = `https://kr.trip.com/flights/showfare?${q.toString()}`;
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
