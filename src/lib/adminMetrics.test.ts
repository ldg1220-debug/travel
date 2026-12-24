import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { countDistinctVisitors, visitorKey, buildFunnel, kstDayKey, recentKstDays, stepPercent, usageLevel } from "./adminMetrics";
import { sanitizeVisitorId } from "./visitorId";
import { isRobotVisit } from "./robotVisit";
import { classifyLanding, classifyVisitSource, VISIT_SOURCES } from "./visitSource";
import { FEATURE_EVENT_NAMES } from "./featureEvents";

const CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1";

describe("로봇 판정 isRobotVisit", () => {
  it("사람 브라우저는 로봇이 아니다", () => {
    expect(isRobotVisit(CHROME, false)).toBe(false);
    expect(isRobotVisit(CHROME)).toBe(false);
  });
  it.each(["HeadlessChrome/120", "Googlebot/2.1", "SomeCrawler", "spider", "Chrome-Lighthouse", "Playwright", "PageSpeed Insights"])("UA %s 는 로봇", (t) => {
    expect(isRobotVisit(`Mozilla/5.0 ${t}`)).toBe(true);
  });
  it("navigator.webdriver 면 로봇", () => {
    expect(isRobotVisit(CHROME, true)).toBe(true);
  });
  it("내부 호출(TraduleAutoPipeline)도 제외", () => {
    expect(isRobotVisit("TraduleAutoPipeline/1.0")).toBe(true);
  });
});

describe("유입 경로 분류", () => {
  it("utm_source=maeilg 는 blog(referrer 보다 우선)", () => {
    expect(classifyVisitSource({ utmSource: "maeilg", referrerHost: "google.com" })).toBe("blog");
  });
  it("referrer maeilg.com 은 blog", () => {
    expect(classifyVisitSource({ referrerHost: "www.maeilg.com" })).toBe("blog");
  });
  it("검색·SNS·기타·직접", () => {
    expect(classifyVisitSource({ referrerHost: "www.google.co.kr" })).toBe("search");
    expect(classifyVisitSource({ referrerHost: "search.naver.com" })).toBe("search");
    expect(classifyVisitSource({ referrerHost: "l.instagram.com" })).toBe("social");
    expect(classifyVisitSource({ referrerHost: "example.org" })).toBe("other");
    expect(classifyVisitSource({})).toBe("direct");
    expect(classifyVisitSource({ referrerHost: "" })).toBe("direct");
  });
  it("우리가 붙인 utm 은 채널별로 센다 — 인스타 DM 은 referrer 가 인스타여도 DM", () => {
    expect(classifyVisitSource({ utmSource: "instagram_dm", referrerHost: "l.instagram.com" })).toBe("instagram_dm");
    expect(classifyVisitSource({ utmSource: " Instagram_DM " })).toBe("instagram_dm");
    expect(classifyVisitSource({ utmSource: "naver_blog" })).toBe("naver_blog");
    expect(classifyVisitSource({ utmSource: "threads" })).toBe("threads");
  });
  it("네이버 블로그·스레드 referrer 는 검색·SNS 와 따로 센다", () => {
    expect(classifyVisitSource({ referrerHost: "blog.naver.com" })).toBe("naver_blog");
    expect(classifyVisitSource({ referrerHost: "m.blog.naver.com" })).toBe("naver_blog");
    expect(classifyVisitSource({ referrerHost: "m.search.naver.com" })).toBe("search");
    expect(classifyVisitSource({ referrerHost: "l.threads.com" })).toBe("threads");
    expect(classifyVisitSource({ referrerHost: "www.threads.net" })).toBe("threads");
  });
  it("모르는 utm 은 referrer 로 분류한다", () => {
    expect(classifyVisitSource({ utmSource: "newsletter", referrerHost: "www.google.com" })).toBe("search");
    expect(classifyVisitSource({ utmSource: "constructor" })).toBe("other");
  });
  it("관리자 화면에 모든 유입 경로의 한글 이름이 있다", () => {
    const page = readFileSync("src/app/(app)/admin/page.tsx", "utf8");
    const labels = page.match(/const SOURCE_LABELS[^=]*= \{([^}]*)\}/)?.[1] ?? "";
    for (const s of VISIT_SOURCES) expect(labels, s).toContain(`${s}: "`);
  });
  it("자기 사이트 referrer 는 direct, 다른 utm 만 있으면 other", () => {
    expect(classifyVisitSource({ referrerHost: "travel.app", ownHost: "travel.app" })).toBe("direct");
    expect(classifyVisitSource({ utmSource: "newsletter" })).toBe("other");
  });
  it("첫 화면 분류", () => {
    expect(classifyLanding("/")).toBe("home");
    expect(classifyLanding("/course/jeju/3")).toBe("course");
    expect(classifyLanding("/discover")).toBe("discover");
    expect(classifyLanding("/planner/abc")).toBe("planner");
    expect(classifyLanding("/mypage")).toBe("other");
  });
});

describe("퍼널 비율", () => {
  it("앞 단계 대비 %, 0 나누기는 null", () => {
    expect(stepPercent(5, 20)).toBe(25);
    expect(stepPercent(3, 0)).toBeNull();
    const f = buildFunnel([
      { key: "a", sessions: 20 },
      { key: "b", sessions: 5 },
      { key: "c", sessions: 0 },
      { key: "d", sessions: 0 },
    ]);
    expect(f.map((x) => x.percentOfPrev)).toEqual([null, 25, 0, null]);
  });
});

describe("사용량 색 기준", () => {
  it("50% 미만 ok · 50% 이상 warn · 80% 이상 danger", () => {
    expect(usageLevel(499, 1000)).toBe("ok");
    expect(usageLevel(500, 1000)).toBe("warn");
    expect(usageLevel(799, 1000)).toBe("warn");
    expect(usageLevel(800, 1000)).toBe("danger");
    expect(usageLevel(null, 1000)).toBe("ok");
    expect(usageLevel(10, 0)).toBe("ok");
  });
});

describe("KST 날짜·이벤트 등록", () => {
  it("KST 자정 경계", () => {
    expect(kstDayKey(new Date("2026-12-01T14:59:59Z"))).toBe("2026-12-01");
    expect(kstDayKey(new Date("2026-12-01T15:00:00Z"))).toBe("2026-12-02");
    expect(recentKstDays(3, new Date("2026-12-01T00:00:00Z"))).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
  });
  it("site_visit 이 허용 이벤트다", () => {
    expect(FEATURE_EVENT_NAMES).toContain("site_visit");
  });
});

describe("읽기 쉬운 대시보드 도우미 (2026-12-01)", () => {
  it("changePercent: 이전 0 이면 null, 아니면 반올림 %", async () => {
    const { changePercent } = await import("./adminMetrics");
    expect(changePercent(5, 0)).toBeNull();
    expect(changePercent(15, 10)).toBe(50);
    expect(changePercent(5, 10)).toBe(-50);
  });
  it("recordedDayCount: 시작일~오늘(포함), 없으면 0", async () => {
    const { recordedDayCount } = await import("./adminMetrics");
    expect(recordedDayCount(null, "2026-12-01")).toBe(0);
    expect(recordedDayCount("2026-12-01", "2026-12-01")).toBe(1);
    expect(recordedDayCount("2026-11-28", "2026-12-01")).toBe(4);
  });
});

describe("방문자 ID vid (2026-12-01)", () => {
  it("UUID 형식만 저장하고 이상값은 버린다", () => {
    expect(sanitizeVisitorId("123E4567-E89B-42D3-A456-426614174000")).toBe("123e4567-e89b-42d3-a456-426614174000");
    for (const bad of ["abc", "", "<script>", "123e4567e89b42d3a456426614174000", 123, null, undefined, "x".repeat(500)]) {
      expect(sanitizeVisitorId(bad)).toBeNull();
    }
  });
  it("같은 vid 여러 번 → 1명", () => {
    const vid = "123e4567-e89b-42d3-a456-426614174000";
    expect(countDistinctVisitors([{ vid }, { vid }, { vid }])).toBe(1);
  });
  it("로그인 user_id 가 vid 보다 우선 — 기기가 달라도 1명", () => {
    expect(visitorKey({ userId: 7, vid: "a" })).toBe("7");
    expect(countDistinctVisitors([{ userId: 7, vid: "a" }, { userId: 7, vid: "b" }, { vid: "c" }])).toBe(2);
  });
  it("vid·user_id 둘 다 없는 옛 기록은 방문자 수에서 뺀다", () => {
    expect(countDistinctVisitors([{}, { vid: null }, { userId: null, vid: "" }])).toBe(0);
  });
});
