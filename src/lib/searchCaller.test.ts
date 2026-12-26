import { describe, expect, it } from "vitest";
import { classifySearchCaller, externalSearchWarning, isOwnHost, searchQueryHash } from "./searchCaller";

describe("classifySearchCaller", () => {
  it("same-origin: Sec-Fetch-Site 또는 우리 도메인 Referer", () => {
    expect(classifySearchCaller("same-origin", null)).toBe("same-origin");
    expect(classifySearchCaller("Same-Origin", "https://evil.com/")).toBe("same-origin");
    expect(classifySearchCaller(null, "https://www.tradule.co.kr/planner")).toBe("same-origin");
    expect(classifySearchCaller(null, "https://TRADULE.co.kr:443/planner?x=1")).toBe("same-origin");
    expect(classifySearchCaller(null, "http://localhost:3000/")).toBe("cross-site");
  });
  it("미리보기 도메인은 우리 것, 닮은 도메인은 아님", () => {
    expect(classifySearchCaller(null, "https://travel-git-abc-team.vercel.app/planner")).toBe("same-origin");
    expect(isOwnHost("other-app.vercel.app")).toBe(false);
    expect(isOwnHost("tradule.co.kr.evil.com")).toBe(false);
  });
  it("cross-site: Sec-Fetch-Site cross-site/same-site 또는 다른 도메인 Referer", () => {
    expect(classifySearchCaller("cross-site", null)).toBe("cross-site");
    expect(classifySearchCaller("same-site", null)).toBe("cross-site");
    expect(classifySearchCaller(null, "https://example.com/page")).toBe("cross-site");
    expect(classifySearchCaller("", "not a url")).toBe("cross-site");
  });
  it("none: 둘 다 없음", () => {
    expect(classifySearchCaller(null, null)).toBe("none");
    expect(classifySearchCaller("", "  ")).toBe("none");
    expect(classifySearchCaller("none", undefined)).toBe("none");
  });
});

describe("searchQueryHash", () => {
  it("대소문자·공백이 달라도 같고 원문은 담지 않는다", () => {
    expect(searchQueryHash(" Osaka  Food ")).toBe(searchQueryHash("osaka food"));
    expect(searchQueryHash("osaka food")).not.toContain("osaka");
    expect(searchQueryHash("a")).not.toBe(searchQueryHash("b"));
  });
});

describe("externalSearchWarning", () => {
  it("외부가 절반을 넘으면 한 줄", () => {
    expect(externalSearchWarning({ "same-origin": 4, "cross-site": 2, none: 6 })).toBe("검색 하루 몫을 외부 직접 호출이 사용 중(8/12)");
  });
  it("절반 이하·표본 부족·없음은 null", () => {
    expect(externalSearchWarning({ "same-origin": 6, "cross-site": 0, none: 6 })).toBeNull();
    expect(externalSearchWarning({ "same-origin": 0, "cross-site": 0, none: 3 })).toBeNull();
    expect(externalSearchWarning(undefined)).toBeNull();
  });
});
