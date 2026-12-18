import { describe, expect, it } from "vitest";
import { classifyPlanViewVia, sanitizePlanViewProps } from "./planViewVia";
import { buildCoursePlanViewByVia } from "./server/affiliateClickStats";

const CUR = "https://www.tradule.co.kr/planner/abc";

describe("classifyPlanViewVia", () => {
  it("같은 사이트 /course/ referrer → course_page", () => {
    expect(classifyPlanViewVia({ referrer: "https://www.tradule.co.kr/course/tokyo/3", currentUrl: CUR })).toBe("course_page");
  });
  it("maeilg 호스트 referrer 또는 utm_source=maeilg → blog", () => {
    expect(classifyPlanViewVia({ referrer: "https://maeilg.com/post/1", currentUrl: CUR })).toBe("blog");
    expect(classifyPlanViewVia({ referrer: "", currentUrl: `${CUR}?utm_source=maeilg` })).toBe("blog");
    expect(classifyPlanViewVia({ referrer: "https://x.com/?utm_source=maeilg", currentUrl: CUR })).toBe("blog");
  });
  it("referrer 없음 → direct", () => {
    expect(classifyPlanViewVia({ referrer: "", currentUrl: CUR })).toBe("direct");
  });
  it("그 외 → other (같은 사이트의 /course 밖 경로 포함)", () => {
    expect(classifyPlanViewVia({ referrer: "https://www.google.com/", currentUrl: CUR })).toBe("other");
    expect(classifyPlanViewVia({ referrer: "https://www.tradule.co.kr/discover", currentUrl: CUR })).toBe("other");
  });
});

describe("sanitizePlanViewProps", () => {
  it("허용 밖 via 는 버리고 나머지 props 는 유지", () => {
    expect(sanitizePlanViewProps({ region: "tokyo", via: "https://evil.example/?a=1" })).toEqual({ region: "tokyo" });
    expect(sanitizePlanViewProps({ region: "tokyo", via: 3 })).toEqual({ region: "tokyo" });
    expect(sanitizePlanViewProps({ region: "tokyo", via: "blog" })).toEqual({ region: "tokyo", via: "blog" });
  });
});

describe("buildCoursePlanViewByVia", () => {
  it("via 없는 옛 행은 unknown 으로 잡힌다", () => {
    const rows = buildCoursePlanViewByVia([
      { via: "unknown", today: "0", last7d: "5" },
      { via: null, today: 0, last7d: 1 },
      { via: "blog", today: "1", last7d: "2" },
    ]);
    expect(rows).toEqual([
      { via: "blog", today: 1, last7d: 2 },
      { via: "unknown", today: 0, last7d: 6 },
    ]);
  });
});
