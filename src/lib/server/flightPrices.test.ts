import { describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ pool: { query: vi.fn().mockRejectedValue(new Error("no db")) } }));

import { getFlightCard, getLowestFare, parseFare, pickLowestFare, pickSpecialOffers, scrubToken } from "./flightPrices";
import { FLIGHT_CITIES, flightCityFor } from "../flightCodes";
import { buildFlightLink } from "../flightLinks";
import { activePromoCodes, PROMO_CODES } from "../promoCodes";

const NOW = new Date("2026-12-01T00:00:00Z");
const fare = (o: Record<string, unknown> = {}) => ({ price: 250000, departure_at: "2027-01-14T09:00:00+09:00", return_at: "2027-01-16T09:00:00+09:00", transfers: 0, airline: "KE", expires_at: "2026-12-02T00:00:00Z", link: "/search/ICN1401OSA16011", ...o });

describe("항공권 최저가 파싱", () => {
  it("유효한 운임은 KRW 로 돌려준다", () => {
    const f = parseFare(fare(), NOW)!;
    expect(f.currency).toBe("KRW");
    expect(f.price).toBe(250000);
    expect(f.departDate).toBe("2027-01-14");
    expect(f.link).toBe("https://www.aviasales.com/search/ICN1401OSA16011");
  });
  it("만료·0원·이상값·지난 날짜는 제외", () => {
    expect(parseFare(fare({ expires_at: "2026-11-30T00:00:00Z" }), NOW)).toBeNull();
    expect(parseFare(fare({ price: 0 }), NOW)).toBeNull();
    expect(parseFare(fare({ price: 99_999_999 }), NOW)).toBeNull();
    expect(parseFare(fare({ departure_at: "2026-11-01T00:00:00Z" }), NOW)).toBeNull();
  });
  it("가장 싼 유효 운임을 고르고 데이터가 없으면 null", () => {
    expect(pickLowestFare({ data: [fare({ price: 300000 }), fare({ price: 200000 }), fare({ price: 100000, expires_at: "2026-01-01T00:00:00Z" })] }, NOW)?.price).toBe(200000);
    expect(pickLowestFare({ data: [] }, NOW)).toBeNull();
    expect(pickLowestFare(null, NOW)).toBeNull();
  });
  it("특가는 색인 코스 도시만 남긴다", () => {
    const r = pickSpecialOffers({ data: [{ destination: "KIX", price: 150000, departure_at: "2027-01-10" }, { destination: "JFK", price: 100000, departure_at: "2027-01-10" }] }, NOW);
    expect(r.map((x) => x.city)).toEqual(["오사카"]);
    expect(r[0].courseHref).toBe("/course/%EC%98%A4%EC%82%AC%EC%B9%B4/3");
  });
});

describe("도시 코드 표", () => {
  it("경주는 없고 국내는 김포 출발", () => {
    expect(FLIGHT_CITIES["경주"]).toBeUndefined();
    expect(flightCityFor("경주")).toBeNull();
    expect(flightCityFor("제주")?.domestic).toBe(true);
    expect(flightCityFor("오사카")?.code).toBe("OSA");
  });
});

describe("링크", () => {
  const env = { marker: "765548", trs: "563085", campaign: { agoda: "", trip: "8626", booking: "", rakuten: "", klook: "" }, program: { agoda: "", trip: "", booking: "", rakuten: "", klook: "" } };
  const input = { originCode: "ICN", destCode: "OSA", departDate: "2027-01-14", returnDate: "2027-01-16", aviasalesLink: "search/X", subId: "s" };
  it("Trip.com 캠페인이 있으면 tp.media 링크에 marker 포함", () => {
    const l = buildFlightLink(input, env);
    expect(l.provider).toBe("trip");
    expect(l.url).toContain("marker=765548");
    expect(l.url.startsWith("https://tp.media/r?")).toBe(true);
  });
  it("캠페인이 없으면 Aviasales 링크에 marker", () => {
    const l = buildFlightLink(input, { ...env, campaign: { ...env.campaign, trip: "" } });
    expect(l.provider).toBe("aviasales");
    expect(l.url).toContain("aviasales.com/search/X");
    expect(l.url).toContain("marker=765548");
  });
});

describe("토큰 보호 · 데이터 없음", () => {
  it("토큰이 에러 문자열에 남지 않는다", () => {
    expect(scrubToken("fail abc123secret here", "abc123secret")).not.toContain("abc123secret");
  });
  it("토큰이 없으면 null(칸 숨김)", async () => {
    vi.stubEnv("TP_API_TOKEN", "");
    expect(await getLowestFare("오사카")).toBeNull();
    expect(await getFlightCard("오사카")).toBeNull();
    vi.unstubAllEnvs();
  });
  it("응답이 이상하면 null 이고 토큰이 새지 않는다", async () => {
    vi.stubEnv("TP_API_TOKEN", "tok_SECRET_9");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("boom tok_SECRET_9")));
    const r = await getLowestFare("도쿄");
    expect(r).toBeNull();
    const { getFlightsHealth } = await import("./flightPrices");
    const h = await getFlightsHealth();
    expect(JSON.stringify(h)).not.toContain("tok_SECRET_9");
    expect(h.tokenSet).toBe(true);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
});

describe("프로모 코드", () => {
  const p = { brand: "B", code: "C", description: "d", url: "https://x", startsAt: "2026-11-01T00:00:00Z", expiresAt: "2026-12-15T00:00:00Z", source: "tp" };
  it("기본은 빈 배열", () => expect(PROMO_CODES).toEqual([]));
  it("기간 안이면 보이고 만료되면 숨김", () => {
    expect(activePromoCodes([p], NOW)).toHaveLength(1);
    expect(activePromoCodes([p], new Date("2026-12-16T00:00:00Z"))).toHaveLength(0);
    expect(activePromoCodes([p], new Date("2026-10-01T00:00:00Z"))).toHaveLength(0);
  });
});
