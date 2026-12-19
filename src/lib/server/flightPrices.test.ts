import { describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ pool: { query: vi.fn().mockRejectedValue(new Error("no db")) } }));

import { getFlightCard, getLowestFare, parseFare, pickLowestFare, pickSpecialOffers, scrubToken } from "./flightPrices";
import { courseCanonicalPath } from "../coursePages";
import type { CourseDays } from "./courseBrief";
import { INDEXED_COURSES } from "../indexedCourses";
import { FLIGHT_CITIES, cityByFlightCode, flightCityFor } from "../flightCodes";
import { buildFlightLink, TRIP_FLIGHT_RESULTS_URL, TRIP_FLIGHT_SEARCH_URL } from "../flightLinks";
import { flightDatesForPlan, parseFlightDates, planFlightDates } from "../flightDates";
import { isTripComAffiliateUrl, normalizeTripSub1, tripComAffiliateUrl } from "../tripComAffiliate";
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
    expect(r[0].courseHref).toBe("/course/%EC%98%A4%EC%82%AC%EC%B9%B4/2%EB%B0%953%EC%9D%BC");
  });
  it("특가 courseHref 는 courseCanonicalPath 와 같은 정규 주소(리다이렉트 주소 아님)", () => {
    const r = pickSpecialOffers({ data: [{ destination: "TYO", price: 150000, departure_at: "2027-01-10" }] }, NOW);
    const c = INDEXED_COURSES.find((x) => x.region === "도쿄")!;
    expect(r[0].courseHref).toBe(courseCanonicalPath("도쿄", c.days as CourseDays));
    expect(r[0].courseHref).toBe("/course/%EB%8F%84%EC%BF%84/2%EB%B0%953%EC%9D%BC");
  });
});

describe("도시 코드 표", () => {
  it("경주는 없고 국내는 김포 출발", () => {
    expect(FLIGHT_CITIES["경주"]).toBeUndefined();
    expect(flightCityFor("경주")).toBeNull();
    expect(flightCityFor("제주")?.domestic).toBe(true);
    expect(flightCityFor("오사카")?.code).toBe("OSA");
  });
  it("색인 코스 지역은 전부 항공 도시표에 있거나 '공항 없음' 목록에 명시돼 있다 — 새 지역을 색인에 넣으면 여기서 걸린다", () => {
    const NO_AIRPORT = ["경주"];
    const missing = [...new Set(INDEXED_COURSES.map((c) => c.region))].filter((r) => !flightCityFor(r) && !NO_AIRPORT.includes(r));
    expect(missing).toEqual([]);
    for (const r of NO_AIRPORT) expect(flightCityFor(r)).toBeNull();
  });
  it("삿포로는 SPK(도시)·CTS(공항) 로 판정되고 인천 출발", () => {
    expect(flightCityFor("삿포로")).toMatchObject({ code: "SPK", domestic: false });
    expect(cityByFlightCode("CTS")).toBe("삿포로");
    expect(cityByFlightCode("SPK")).toBe("삿포로");
  });
});

describe("링크", () => {
  const env = { marker: "765548", trs: "563085", campaign: { agoda: "", trip: "8626", booking: "", rakuten: "", klook: "" }, program: { agoda: "", trip: "", booking: "", rakuten: "", klook: "" } };
  const input = { originCode: "ICN", destCode: "OSA", departDate: "2027-01-14", returnDate: "2027-01-16", aviasalesLink: "search/X", subId: "s" };
  it("기본은 Trip.com 직접 제휴 링크(날짜 있으면 showfarefirst) — 제휴값 4개, 날짜·도시 쿼리 유지", () => {
    const l = buildFlightLink({ ...input, subId: "tradule_flight_course_오사카" }, env);
    expect(l.provider).toBe("trip");
    const u = new URL(l.url);
    expect(u.origin + u.pathname).toBe(TRIP_FLIGHT_RESULTS_URL);
    expect(TRIP_FLIGHT_RESULTS_URL).toBe("https://kr.trip.com/flights/showfarefirst");
    expect(TRIP_FLIGHT_SEARCH_URL).toBe("https://kr.trip.com/flights/");
    expect(u.pathname).not.toBe("/flights/showfare");
    expect(u.searchParams.get("triptype")).toBe("rt");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ dcity: "sel", acity: "osa", ddate: "2027-01-14", rdate: "2027-01-16", Allianceid: "9116976", SID: "323041300", trip_sub3: "D21724929", trip_sub1: "flight_course_osa" });
  });
  it("삿포로 항공 링크도 다른 도시와 같은 규칙 — acity=spk, trip_sub1=flight_course_spk", () => {
    const l = buildFlightLink({ ...input, destCode: "SPK", subId: "tradule_flight_course_삿포로" }, env);
    const u = new URL(l.url);
    expect(u.searchParams.get("dcity")).toBe("sel");
    expect(u.searchParams.get("acity")).toBe("spk");
    expect(u.searchParams.get("trip_sub1")).toBe("flight_course_spk");
  });
  it("날짜가 없으면 /flights/ 에 dcity·acity 만", () => {
    const l = buildFlightLink({ ...input, departDate: "", returnDate: null, subId: "tradule_flight_special_오사카" }, env);
    const u = new URL(l.url);
    expect(u.pathname).toBe("/flights/");
    expect(u.searchParams.get("dcity")).toBe("sel");
    expect(u.searchParams.has("ddate")).toBe(false);
    expect(u.searchParams.get("trip_sub1")).toBe("flight_special_osa");
  });
  it("김포 출발도 dcity=sel, 도시 코드 그대로 쓰는 출발지는 소문자", () => {
    expect(new URL(buildFlightLink({ ...input, originCode: "GMP" }, env).url).searchParams.get("dcity")).toBe("sel");
    expect(new URL(buildFlightLink({ ...input, originCode: "PUS" }, env).url).searchParams.get("dcity")).toBe("pus");
  });
  it("편도면 rdate 없이 triptype=ow, 제휴값 유지", () => {
    const u = new URL(buildFlightLink({ ...input, returnDate: null }, env).url);
    expect(u.searchParams.get("triptype")).toBe("ow");
    expect(u.searchParams.get("Allianceid")).toBe("9116976");
    expect(u.searchParams.get("SID")).toBe("323041300");
    expect(u.searchParams.has("rdate")).toBe(false);
    expect(u.pathname).toBe("/flights/showfarefirst");
  });
  it("forceAviasales 면 Aviasales 링크에 marker", () => {
    const l = buildFlightLink({ ...input, forceAviasales: true }, { ...env, campaign: { ...env.campaign, trip: "" } });
    expect(l.provider).toBe("aviasales");
    expect(l.url).toContain("aviasales.com/search/X");
    expect(l.url).toContain("marker=765548");
  });
});

describe("trip_sub1 정규화", () => {
  it("영문 소문자·숫자·밑줄만, 64자 이하", () => {
    expect(normalizeTripSub1("Flight Course-오사카!!OSA")).toBe("flight_course_osa");
    expect(normalizeTripSub1("a".repeat(100)).length).toBe(64);
  });
  it("기존 쿼리 보존, 같은 키는 덮어씀", () => {
    const u = new URL(tripComAffiliateUrl("https://kr.trip.com/flights/?x=1&Allianceid=1", "Hotel_X"));
    expect(u.searchParams.get("x")).toBe("1");
    expect(u.searchParams.get("Allianceid")).toBe("9116976");
    expect(u.searchParams.get("trip_sub1")).toBe("hotel_x");
  });
  it("클릭 집계 provider 판정 — Trip.com 제휴 URL 은 trip", () => {
    expect(isTripComAffiliateUrl(tripComAffiliateUrl("https://kr.trip.com/flights/", "a"))).toBe(true);
    expect(isTripComAffiliateUrl("https://www.aviasales.com/x")).toBe(false);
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

describe("날짜 파라미터 검증", () => {
  const today = "2026-12-01";
  it("날짜 없음은 ok(날짜 없음)", () => expect(parseFlightDates(null, null, today)).toEqual({ ok: true, depart: null, ret: null }));
  it("정상 날짜", () => expect(parseFlightDates("2027-01-14", "2027-01-16", today)).toEqual({ ok: true, depart: "2027-01-14", ret: "2027-01-16" }));
  it("편도(오는 날 없음)", () => expect(parseFlightDates("2027-01-14", "", today)).toEqual({ ok: true, depart: "2027-01-14", ret: null }));
  it("형식 오류·없는 날짜·지난 날짜·1년 초과·역순은 거부", () => {
    for (const [d, r] of [["2027/01/14", null], ["2027-02-30", null], ["2026-11-30", null], ["2028-01-01", null], ["2027-01-16", "2027-01-14"], [null, "2027-01-14"], ["2027-01-14", "x"]] as const) {
      expect(parseFlightDates(d, r, today).ok).toBe(false);
    }
  });
  it("오늘과 1년 뒤 당일은 허용", () => {
    expect(parseFlightDates("2026-12-01", null, today).ok).toBe(true);
    expect(parseFlightDates("2027-12-01", null, today).ok).toBe(true);
  });
});

describe("기본 날짜(계획 날짜)", () => {
  const today = "2026-12-01";
  it("계획 항목의 첫날~마지막날", () => {
    expect(planFlightDates([{ date: "2027-04-29" }, { date: "2027-05-01" }, { date: "2027-04-30" }], today)).toEqual({ depart: "2027-04-29", ret: "2027-05-01" });
  });
  it("날짜 미정(dayNumber)·빈 계획·지난 계획은 null", () => {
    expect(planFlightDates([{ date: "2027-04-29", dayNumber: 1 }], today)).toBeNull();
    expect(planFlightDates([], today)).toBeNull();
    expect(planFlightDates([{ date: "2026-11-01" }], today)).toBeNull();
  });
  it("시작일이 이미 지났으면 오늘로 당긴다", () => {
    expect(planFlightDates([{ date: "2026-11-30" }, { date: "2026-12-03" }], today)).toEqual({ depart: "2026-12-01", ret: "2026-12-03" });
  });
});

describe("flightDatesForPlan", () => {
  const today = "2026-12-07";
  const placeholder = [{ date: "2026-12-06" }, { date: "2026-12-08" }];
  it("시스템 코스 계획 · 비소유자 → null", () => {
    expect(flightDatesForPlan(placeholder, today, { isContentPlan: true, isOwner: false })).toBeNull();
    expect(flightDatesForPlan(placeholder, today, { isContentPlan: true })).toBeNull();
  });
  it("일반 계획 → planFlightDates 그대로", () => {
    const items = [{ date: "2027-04-29" }, { date: "2027-05-01" }];
    expect(flightDatesForPlan(items, today, { isContentPlan: false, isOwner: true })).toEqual(planFlightDates(items, today));
    expect(flightDatesForPlan(items, today)).toEqual({ depart: "2027-04-29", ret: "2027-05-01" });
  });
  it("날짜 미정 계획 → null", () => {
    expect(flightDatesForPlan([{ date: "2027-04-29", dayNumber: 1 }], today, { isOwner: true })).toBeNull();
  });
});
