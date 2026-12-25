import { describe, expect, it } from "vitest";
import { FEATURE_EVENT_NAMES } from "./featureEvents";
import { resolvePlanCopySource, planCopyProps, courseMeta, createSheetAbandonReporter, bindSheetAbandon } from "./planCopySource";
import { classifyBrowser } from "./browserKind";
import { shouldTrackLoginDismiss, loginProviderClickProps } from "../components/LoginModal";
import { courseCtaProps } from "../components/CourseCtaLink";
import { SAVE_FUNNEL_EVENTS, buildAffiliateByRegion, buildAffiliateClickRows, buildSaveFunnelBySource, buildLoginByReason, toSessionCount } from "./server/affiliateClickStats";
import { PLAN_ORIGIN_TTL_MS, copyOriginFromPlanCopySource, resolvePlanSaveSource } from "./planSaveSource";

describe("담아가기 중간 단계 이벤트 (2026-11-27)", () => {
  it("새 이벤트 이름이 서버 허용 목록(FEATURE_EVENT_NAMES)에 있다", () => {
    for (const name of ["plan_copy_choice", "plan_copy_login_shown", "login_provider_click"]) {
      expect(FEATURE_EVENT_NAMES).toContain(name);
    }
  });
  it("SAVE_FUNNEL_EVENTS 는 퍼널 순서대로이고 전부 허용된 이벤트다", () => {
    expect([...SAVE_FUNNEL_EVENTS]).toEqual([
      "course_page_cta_click",
      "course_plan_view",
      "plan_copy_click",
      "plan_copy_sheet_shown",
      "plan_copy_choice",
      "plan_copy_sheet_dismiss",
      "plan_copy_login_shown",
      "plan_copy_login_dismiss",
      "plan_copy_sheet_abandon",
      "login_provider_click",
      "plan_copy_login_return",
      "plan_copy_resume",
      "plan_copy_completed",
      "plan_save",
    ]);
    for (const e of SAVE_FUNNEL_EVENTS) expect(FEATURE_EVENT_NAMES).toContain(e);
  });
});

describe("담아가기 시트 닫힘 · 출처별 퍼널 (2026-11-28)", () => {
  it("plan_copy_sheet_dismiss 가 허용 목록에 있다", () => {
    expect(FEATURE_EVENT_NAMES).toContain("plan_copy_sheet_dismiss");
  });
  it("bySource 행 조립: 퍼널 순서 → 출처 이름순, source null 은 unknown, 퍼널 밖 이벤트 제외", () => {
    const rows = buildSaveFunnelBySource([
      { event: "plan_copy_choice", source: "itinerary", today: "0", last7d: "1" },
      { event: "plan_copy_click", source: null, today: 0, last7d: 1 },
      { event: "plan_copy_click", source: "trip_post", today: "1", last7d: "3" },
      { event: "plan_copy_click", source: "itinerary", today: "1", last7d: "4" },
      { event: "lodging_click", source: "x", today: "9", last7d: "9" },
    ]);
    expect(rows).toMatchObject([
      { event: "plan_copy_click", source: "itinerary", today: 1, last7d: 4 },
      { event: "plan_copy_click", source: "trip_post", today: 1, last7d: 3 },
      { event: "plan_copy_click", source: "unknown", today: 0, last7d: 1 },
      { event: "plan_copy_choice", source: "itinerary", today: 0, last7d: 1 },
    ]);
  });
});

describe("제휴 클릭 surface 집계 (2026-11-28)", () => {
  const raw = [
    { event: "esim_click", provider: "airalo", surface: "planner", today: "1", last7d: "1" },
    { event: "esim_click", provider: "yesim", surface: null, today: "0", last7d: "1" },
    { event: "lodging_click", provider: "trip", surface: "course", today: "0", last7d: "2" },
    { event: "lodging_click", provider: "klook-hotel", surface: "planner", today: "0", last7d: "1" },
  ];
  it("surface null 은 unknown 으로 매핑하고 기존 필드를 유지한다", () => {
    const { rows } = buildAffiliateClickRows(raw);
    expect(rows[1]).toMatchObject({ event: "esim_click", provider: "yesim", surface: "unknown", today: 0, last7d: 1 });
    expect(rows[0].provider).toBe("airalo");
  });
  it("bySurface 합계는 rows 전체 합계와 같다", () => {
    const { rows, bySurface } = buildAffiliateClickRows(raw);
    const sum = (k: "today" | "last7d", a: { today: number; last7d: number }[]) => a.reduce((s, x) => s + x[k], 0);
    expect(sum("last7d", bySurface)).toBe(sum("last7d", rows));
    expect(sum("today", bySurface)).toBe(sum("today", rows));
    expect(bySurface.find((x) => x.surface === "planner")).toEqual({ surface: "planner", today: 1, last7d: 2 });
  });
});

describe("로그인 창 닫힘 · 로그인 후 복귀 (2026-11-29)", () => {
  it("새 이벤트가 허용 목록에 있고 퍼널 순서(shown → dismiss → provider → resume → completed)를 지킨다", () => {
    expect(FEATURE_EVENT_NAMES).toContain("plan_copy_login_dismiss");
    expect(FEATURE_EVENT_NAMES).toContain("plan_copy_resume");
    const idx = (e: string) => (SAVE_FUNNEL_EVENTS as readonly string[]).indexOf(e);
    expect(idx("plan_copy_login_shown")).toBeLessThan(idx("plan_copy_login_dismiss"));
    expect(idx("plan_copy_login_dismiss")).toBeLessThan(idx("login_provider_click"));
    expect(idx("login_provider_click")).toBeLessThan(idx("plan_copy_resume"));
    expect(idx("plan_copy_resume")).toBeLessThan(idx("plan_copy_completed"));
  });
  it("bySource 에 새 이벤트 행이 순서대로 들어간다", () => {
    const rows = buildSaveFunnelBySource([
      { event: "plan_copy_resume", source: "itinerary", today: "0", last7d: "1" },
      { event: "plan_copy_login_dismiss", source: "trip_post", today: "0", last7d: "2" },
    ]);
    expect(rows.map((r) => r.event)).toEqual(["plan_copy_login_dismiss", "plan_copy_resume"]);
  });
});

describe("로그인 창 닫힘 판정", () => {
  it("담아가기 창을 제공자 클릭 없이 닫으면 센다", () => {
    expect(shouldTrackLoginDismiss("plan_copy", "itinerary", false)).toBe(true);
  });
  it("제공자 클릭 후 닫힘 · 담아가기 아닌 창은 세지 않는다", () => {
    expect(shouldTrackLoginDismiss("plan_copy", "itinerary", true)).toBe(false);
    expect(shouldTrackLoginDismiss(undefined, "itinerary", false)).toBe(false);
  });
});

describe("제휴 클릭 지역별 합계 byRegion (2026-11-29)", () => {
  it("region null → unknown 으로 합치고 7일 많은 순으로 정렬한다", () => {
    const out = buildAffiliateByRegion([
      { region: "도쿄", today: "1", last7d: "2" },
      { region: null, today: "0", last7d: "1" },
      { region: "unknown", today: "0", last7d: "1" },
      { region: "오사카", today: "0", last7d: "5" },
    ]);
    expect(out).toMatchObject([
      { region: "오사카", today: 0, last7d: 5 },
      { region: "도쿄", today: 1, last7d: 2 },
      { region: "unknown", today: 0, last7d: 2 },
    ].sort((a, b) => b.last7d - a.last7d || b.today - a.today));
    expect(out.reduce((s, x) => s + x.last7d, 0)).toBe(9);
  });
  it("상위 12개만 남긴다", () => {
    const raw = Array.from({ length: 15 }, (_, i) => ({ region: `r${i}`, today: 0, last7d: i + 1 }));
    const out = buildAffiliateByRegion(raw);
    expect(out).toHaveLength(12);
    expect(out[0].region).toBe("r14");
    expect(out[11].region).toBe("r3");
  });
});

describe("코스 계획 source · course_plan_view (2026-11-30)", () => {
  it("콘텐츠 계획 → course, 일반 → itinerary", () => {
    expect(resolvePlanCopySource(true)).toBe("course");
    expect(resolvePlanCopySource(false)).toBe("itinerary");
    expect(resolvePlanCopySource(undefined)).toBe("itinerary");
  });
  it("이어가기 저장값 우선, 없으면 기본 규칙", () => {
    expect(resolvePlanCopySource(undefined, "course")).toBe("course");
    expect(resolvePlanCopySource(true, "itinerary")).toBe("itinerary");
    expect(resolvePlanCopySource(undefined, null)).toBe("itinerary");
  });
  it("course 일 때만 region 을 남긴다", () => {
    expect(planCopyProps("course", "Tokyo", { ok: true })).toEqual({ source: "course", region: "Tokyo", ok: true });
    expect(planCopyProps("itinerary", "Tokyo")).toEqual({ source: "itinerary" });
  });
  it("buildSaveFunnelBySource 순서: course_plan_view 는 course_page_cta_click 다음", () => {
    const rows = buildSaveFunnelBySource([
      { event: "plan_copy_click", source: "course", today: 0, last7d: 1 },
      { event: "course_plan_view", source: "course", today: 0, last7d: 2 },
      { event: "course_page_cta_click", source: null, today: 0, last7d: 3 },
    ]);
    expect(rows.map((x) => x.event)).toEqual(["course_page_cta_click", "course_plan_view", "plan_copy_click"]);
    expect(FEATURE_EVENT_NAMES).toContain("course_plan_view");
  });
});

describe("관리자 기능 사용 표 라벨 (2026-12-01)", () => {
  it("모든 이벤트에 한글 라벨이 있다(영어 이름이 그대로 보이지 않게)", async () => {
    const { FEATURE_EVENT_LABELS } = await import("./featureEventLabels");
    for (const name of FEATURE_EVENT_NAMES) {
      expect(FEATURE_EVENT_LABELS[name], name).toBeTruthy();
      expect(FEATURE_EVENT_LABELS[name], name).not.toBe(name);
    }
  });
});

describe("고유 세션 집계 · plan_save source (2026-12-05)", () => {
  it("rows·bySurface 변환이 sessionsToday/sessions7d 를 숫자로 싣고 기존 필드를 유지한다", () => {
    const { rows } = buildAffiliateClickRows([
      { event: "lodging_click", provider: "trip", surface: "course", today: "9", last7d: "15", sessionsToday: "1", sessions7d: "2" },
      { event: "esim_click", provider: "x", surface: null, today: 0, last7d: 1 },
    ]);
    expect(rows[0]).toMatchObject({ today: 9, last7d: 15, sessionsToday: 1, sessions7d: 2 });
    expect(rows[1]).toMatchObject({ surface: "unknown", sessionsToday: 0, sessions7d: 0 });
  });
  it("byRegion 은 세션 수를 합치되 클릭 수를 넘지 않는다", () => {
    const out = buildAffiliateByRegion([
      { region: "오사카", today: "9", last7d: "15", sessionsToday: "1", sessions7d: "2" },
      { region: null, today: 1, last7d: 1, sessionsToday: 1, sessions7d: 1 },
      { region: "unknown", today: 0, last7d: 1, sessionsToday: 0, sessions7d: 1 },
    ]);
    expect(out[0]).toEqual({ region: "오사카", today: 9, last7d: 15, sessionsToday: 1, sessions7d: 2 });
    for (const r of out) expect(r.sessions7d).toBeLessThanOrEqual(r.last7d);
    expect(out.find((r) => r.region === "unknown")).toMatchObject({ last7d: 2, sessions7d: 2 });
  });
  it("saveFunnelBySource 행에도 세션 수가 실린다", () => {
    const rows = buildSaveFunnelBySource([{ event: "plan_save", source: "course", today: 1, last7d: 3, sessionsToday: "1", sessions7d: "2" }]);
    expect(rows[0]).toMatchObject({ sessionsToday: 1, sessions7d: 2 });
  });
  it("toSessionCount: null·NaN·음수 → 0", () => {
    expect(toSessionCount(null)).toBe(0);
    expect(toSessionCount("x")).toBe(0);
    expect(toSessionCount("3")).toBe(3);
  });
  it("plan_save source 판정: 복사 출처 · 없음/깨짐/만료 → scratch", () => {
    const now = 1_000_000_000_000;
    const mk = (source: string, at = now) => JSON.stringify({ source, at });
    expect(resolvePlanSaveSource(mk("course"), now)).toBe("course");
    expect(resolvePlanSaveSource(mk("shared"), now)).toBe("shared");
    expect(resolvePlanSaveSource(mk("trip-post"), now)).toBe("trip-post");
    expect(resolvePlanSaveSource(null, now)).toBe("scratch");
    expect(resolvePlanSaveSource("{broken", now)).toBe("scratch");
    expect(resolvePlanSaveSource(mk("other"), now)).toBe("scratch");
    expect(resolvePlanSaveSource(mk("course", now - PLAN_ORIGIN_TTL_MS - 1), now)).toBe("scratch");
  });
  it("복사 출처 매핑", () => {
    expect(copyOriginFromPlanCopySource("course")).toBe("course");
    expect(copyOriginFromPlanCopySource("itinerary")).toBe("shared");
    expect(copyOriginFromPlanCopySource("trip_post")).toBe("trip-post");
  });
});

describe("저장 흐름 출처 빈칸 (2026-12-09)", () => {
  it("course_page_cta_click props 에 source=course, 기존 필드 유지", () => {
    expect(courseCtaProps("오사카", 3, "top", false)).toEqual({ region: "오사카", days: 3, placement: "top", source: "course" });
    expect(courseCtaProps("오사카", 3, "bottom", true)).toEqual({ region: "오사카", days: 3, placement: "bottom", fromBlog: true, source: "course" });
    expect(courseCtaProps("오사카", 3, "sticky", false)).toEqual({ region: "오사카", days: 3, placement: "sticky", source: "course" });
  });
  it("담아가기 로그인 클릭은 source 포함, 일반 로그인은 미포함", () => {
    expect(loginProviderClickProps("google", "plan_copy", "course")).toEqual({ provider: "google", reason: "plan_copy", source: "course" });
    expect(loginProviderClickProps("kakao", undefined, "itinerary")).toEqual({ provider: "kakao", reason: "other" });
    expect(loginProviderClickProps("apple", "plan_copy", undefined)).toEqual({ provider: "apple", reason: "plan_copy" });
  });
  it("loginByReason 행: null/빈값 → other 합산, 이름순, 세션 수는 건수 이하", () => {
    const rows = buildLoginByReason([
      { reason: "plan_copy", today: "1", last7d: "2", sessionsToday: "1", sessions7d: "2" },
      { reason: null, today: 0, last7d: 3, sessionsToday: 0, sessions7d: 2 },
      { reason: "other", today: "1", last7d: "1", sessionsToday: "1", sessions7d: "5" },
    ]);
    expect(rows).toEqual([
      { reason: "other", today: 1, last7d: 4, sessionsToday: 1, sessions7d: 4 },
      { reason: "plan_copy", today: 1, last7d: 2, sessionsToday: 1, sessions7d: 2 },
    ]);
  });
});

describe("담아가기 시트 abandon · 코스 도시/일수 (2026-12-11)", () => {
  it("시트 열림 → 언마운트: abandon 1건(via=unmount)", () => {
    const sent: string[] = [];
    const r = createSheetAbandonReporter((v) => sent.push(v));
    r.fire("unmount");
    expect(sent).toEqual(["unmount"]);
  });
  it("선택·닫기 후 언마운트: 0건", () => {
    const sent: string[] = [];
    const r = createSheetAbandonReporter((v) => sent.push(v));
    r.settle();
    r.fire("unmount");
    r.fire("pagehide");
    expect(sent).toEqual([]);
  });
  it("pagehide 와 언마운트가 겹쳐도 1건", () => {
    const sent: string[] = [];
    const r = createSheetAbandonReporter((v) => sent.push(v));
    r.fire("pagehide");
    r.fire("unmount");
    expect(sent).toEqual(["pagehide"]);
  });
  it("courseMeta: 제목·날짜에서 도시·일수", () => {
    expect(courseMeta("도쿄 여행 코스", [{ date: "2026-12-12" }, { date: "2026-12-13" }, { date: "2026-12-14" }, { date: "2026-12-14" }])).toEqual({ courseRegion: "도쿄", courseDays: 3 });
    expect(courseMeta("내 계획", [])).toEqual({});
    expect(courseMeta(undefined, undefined)).toEqual({});
  });
  it("planCopyProps: course 면 courseRegion/courseDays 포함, region 은 그대로, itinerary 는 제외", () => {
    expect(planCopyProps("course", "international", { via: "unmount" }, { courseRegion: "도쿄", courseDays: 3 })).toEqual({
      source: "course", region: "international", courseRegion: "도쿄", courseDays: 3, via: "unmount",
    });
    expect(planCopyProps("itinerary", "international", {}, { courseRegion: "도쿄", courseDays: 3 })).toEqual({ source: "itinerary" });
    expect(planCopyProps("course", "domestic")).toEqual({ source: "course", region: "domestic" });
  });
});

describe("담아가기 날짜 창 계측 (2026-12-18)", () => {
  it("plan_copy_sheet_shown 이 허용 목록·저장 퍼널(plan_copy_click 바로 다음)에 있다", () => {
    expect(FEATURE_EVENT_NAMES).toContain("plan_copy_sheet_shown");
    const i = SAVE_FUNNEL_EVENTS.indexOf("plan_copy_click");
    expect(SAVE_FUNNEL_EVENTS[i + 1]).toBe("plan_copy_sheet_shown");
  });
  it("classifyBrowser: 대표 UA", () => {
    expect(classifyBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toBe("ios_safari");
    expect(classifyBrowser("Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36")).toBe("android_chrome");
    expect(classifyBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 300.0.0.0")).toBe("instagram_inapp");
    expect(classifyBrowser("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 KAKAOTALK 10.4.0")).toBe("kakao_inapp");
    expect(classifyBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1 NAVER(inapp; search; 1000; 12.0)")).toBe("naver_inapp");
    expect(classifyBrowser("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36")).toBe("desktop");
    expect(classifyBrowser("")).toBe("other");
  });
  it("pagehide + visibilitychange(hidden) 가 겹쳐도 abandon 1건, visible 은 무시", () => {
    const handlers: Record<string, () => void> = {};
    const mk = () => ({ addEventListener: (n: string, f: () => void) => { handlers[n] = f; }, removeEventListener: (n: string) => { delete handlers[n]; } });
    const doc = { ...mk(), visibilityState: "visible" };
    const sent: string[] = [];
    const unbind = bindSheetAbandon(createSheetAbandonReporter((v) => sent.push(v)), mk(), doc);
    handlers.visibilitychange();
    expect(sent).toEqual([]);
    doc.visibilityState = "hidden";
    handlers.visibilitychange();
    handlers.pagehide();
    handlers.visibilitychange();
    expect(sent).toEqual(["hidden"]);
    unbind();
    expect(Object.keys(handlers)).toEqual([]);
  });
});
