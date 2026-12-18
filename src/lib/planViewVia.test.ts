import { describe, expect, it } from "vitest";
import { classifyPlanViewVia, sanitizePlanViewProps } from "./planViewVia";
import { buildCoursePlanViewByVia } from "./server/affiliateClickStats";

const site = "www.tradule.co.kr";
describe("classifyPlanViewVia", () => {
  it("같은 사이트 /course/ referrer → course_page", () => {
    expect(classifyPlanViewVia({ referrer: "https://www.tradule.co.kr/course/도쿄/2박3일", currentUrl: "https://www.tradule.co.kr/planner/x", siteHost: site })).toBe("course_page");
  });
  it("maeilg.com referrer 또는 utm_source=maeilg → blog", () => {
    expect(classifyPlanViewVia({ referrer: "https://maeilg.com/post", siteHost: site })).toBe("blog");
    expect(classifyPlanViewVia({ referrer: "", currentUrl: "https://www.tradule.co.kr/planner/x?utm_source=maeilg", siteHost: site })).toBe("blog");
    expect(classifyPlanViewVia({ referrer: "https://www.tradule.co.kr/course/a?utm_source=maeilg", siteHost: site })).toBe("blog");
  });
  it("referrer 없음 → direct, 그 외 → other", () => {
    expect(classifyPlanViewVia({ referrer: "", siteHost: site })).toBe("direct");
    expect(classifyPlanViewVia({ referrer: "https://www.google.com/", siteHost: site })).toBe("other");
    expect(classifyPlanViewVia({ referrer: "https://www.tradule.co.kr/discover", siteHost: site })).toBe("other");
    expect(classifyPlanViewVia({ referrer: "not a url", siteHost: site })).toBe("other");
  });
});

describe("sanitizePlanViewProps", () => {
  it("허용 밖 via 는 버리고 다른 props 는 유지", () => {
    expect(sanitizePlanViewProps({ source: "course", via: "https://evil" })).toEqual({ source: "course" });
    expect(sanitizePlanViewProps({ source: "course", via: "blog" })).toEqual({ source: "course", via: "blog" });
  });
});

describe("buildCoursePlanViewByVia", () => {
  it("via 없는 옛 행은 unknown", () => {
    expect(buildCoursePlanViewByVia([{ via: null, today: "0", last7d: "5" }, { via: "blog", today: 1, last7d: 2 }, { via: "weird", today: 1, last7d: 1 }])).toEqual([
      { via: "blog", today: 1, last7d: 2 },
      { via: "unknown", today: 1, last7d: 6 },
    ]);
  });
});
