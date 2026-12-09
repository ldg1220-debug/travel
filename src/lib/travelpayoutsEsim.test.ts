import { describe, it, expect } from "vitest";
import { courseEsimSubId, esimAffiliateLinks, esimCountryOf } from "./travelpayoutsEsim";

describe("esimAffiliateLinks", () => {
  it("builds both provider links with the shared marker/trs and per-provider campaign_id/p (작업지시서 2026-08-26 실측값)", () => {
    const links = esimAffiliateLinks("course_esim");
    expect(links).toHaveLength(2);

    const airalo = links.find((l) => l.key === "airalo")!;
    expect(airalo.url).toBe(
      "https://tp.media/r?campaign_id=541&marker=765548&p=8310&sub_id=course_esim&trs=563085&u=https%3A%2F%2Fwww.airalo.com%2F",
    );

    const yesim = links.find((l) => l.key === "yesim")!;
    // yesim.app이 아니라 yesim.tech/ko/ — 작업지시서(2026-08-26, "지역
    // 페이지 본체 설계") 1항의 end-to-end 검증: 제휴 등록 도메인은
    // yesim.tech, /ko/ 경로라야 한국어로 열림.
    expect(yesim.url).toBe(
      "https://tp.media/r?campaign_id=224&marker=765548&p=5998&sub_id=course_esim&trs=563085&u=https%3A%2F%2Fyesim.tech%2Fko%2F",
    );
  });

  it("URL-encodes the sub_id so a placement string with special characters can't break the query string", () => {
    const links = esimAffiliateLinks("a&b=c");
    for (const l of links) expect(l.url).toContain("sub_id=a%26b%3Dc");
  });
});

describe("courseEsimSubId", () => {
  it("코스 페이지 eSIM sub_id 는 tradule_{지역}_esim (URL 인코딩 포함)", () => {
    expect(courseEsimSubId("도쿄")).toBe("tradule_도쿄_esim");
    for (const l of esimAffiliateLinks(courseEsimSubId("도쿄"))) {
      expect(l.url).toContain("sub_id=tradule_%EB%8F%84%EC%BF%84_esim&");
      expect(l.url).not.toContain("course_page_esim");
    }
  });
});

describe("나라별 eSIM 목적지", () => {
  const dest = (url: string) => decodeURIComponent(new URL(url).searchParams.get("u")!);
  const by = (region: string | null, key: "airalo" | "yesim") =>
    esimAffiliateLinks(courseEsimSubId(region ?? "x"), region).find((l) => l.key === key)!;

  it("코스 지역 → 나라", () => {
    expect(esimCountryOf("도쿄")).toBe("일본");
    expect(esimCountryOf("다낭")).toBe("베트남");
    expect(esimCountryOf("방콕")).toBe("태국");
    expect(esimCountryOf("홍콩")).toBe("홍콩");
    expect(esimCountryOf("타이베이")).toBe("대만");
    expect(esimCountryOf("세부")).toBe("필리핀");
    expect(esimCountryOf("일본")).toBe("일본");
  });

  it("Yesim 은 6개국 모두 yesim.tech/ko/country/ 나라 페이지", () => {
    expect(dest(by("도쿄", "yesim").url)).toBe("https://yesim.tech/ko/country/japan/");
    expect(dest(by("방콕", "yesim").url)).toBe("https://yesim.tech/ko/country/thailand/");
    expect(dest(by("세부", "yesim").url)).toBe("https://yesim.tech/ko/country/philippines/");
  });

  it("Airalo 는 확인된 일본만 나라 페이지, 나머지는 첫 화면 폴백", () => {
    expect(dest(by("오사카", "airalo").url)).toBe("https://www.airalo.com/japan-esim");
    expect(dest(by("방콕", "airalo").url)).toBe("https://www.airalo.com/");
  });

  it("표에 없는 나라·미지정·국내는 첫 화면 폴백", () => {
    for (const r of ["파리", "제주", null]) {
      expect(dest(by(r, "airalo").url)).toBe("https://www.airalo.com/");
      expect(dest(by(r, "yesim").url)).toBe("https://yesim.tech/ko/");
    }
  });

  it("추적 파라미터 유지", () => {
    const u = new URL(by("방콕", "yesim").url);
    expect(u.searchParams.get("marker")).toBe("765548");
    expect(u.searchParams.get("trs")).toBe("563085");
    expect(u.searchParams.get("campaign_id")).toBe("224");
    expect(u.searchParams.get("p")).toBe("5998");
    expect(u.searchParams.get("sub_id")).toBe("tradule_방콕_esim");
  });
});
