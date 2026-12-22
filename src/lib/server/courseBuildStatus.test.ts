import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { visitsHumanAdjusted, crawlerSpreadSuspectList, recordHumanOutcome, courseMissingKey, missingReasonCode, humanOutcomeKey, bumpHumanEntry, humanEntryKey, blogLandingCourseKey, recordBlogLandingCourse, bumpCourseCounter, coursePageVisitKey, courseCounterKey, getCourseBuildStatus, getVersionProgress, recordUserAgent, userAgentKey, humanUserAgentKey, humanJsConfirmed, humanJsConfirmedWarning, humanUaCourseKey, aggregateUaCourseSpread, crawlerSpreadSuspects, crawlerSpreadWarning, warmSourceFrom, recordAnchorReport, recordRebuildEvent, recordWarmRun, warmErrorLabel, WARM_PACING_LABEL, SYNC_BUILD_SHARE_OF_DAILY, SEARCH_MIN_RESERVE, SYNC_BUILD_LOCK_MS, syncBuildDailyCap, acquireSyncBuildLock, releaseSyncBuildLock, syncDoneKey, syncLockKey, SYNC_BUILD_FAIL_COOLDOWN_MS, decideSyncBuildSkip, checkSyncBuildSkip, recordSyncBuildResult, aggregateSyncBuilds, syncFailKey } from "./courseBuildStatus";

const NOW = new Date("2026-10-21T12:00:00Z"); // 태평양 10/21

// 작업지시서 2026-10-21 "v44 재생성 멈춤" §2④⑤ — /api/health courseBuild
describe("courseBuildStatus", () => {
  beforeEach(() => queryMock.mockReset());

  it("카운터 키는 종류·태평양 날짜", () => {
    expect(courseCounterKey("human", NOW)).toBe("course-build-day:human:2026-10-21");
    expect(courseCounterKey("bot", new Date("2026-10-21T03:00:00Z"))).toBe("course-build-day:bot:2026-10-20"); // 태평양 아직 10/20
  });

  it("bumpCourseCounter 는 upsert 로 1 올리고, DB 오류는 삼킨다", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    await bumpCourseCounter("stale", NOW);
    expect(queryMock.mock.calls[0][0]).toContain("on conflict (cache_key) do update");
    expect(queryMock.mock.calls[0][1]).toEqual(["course-build-day:stale:2026-10-21"]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryMock.mockRejectedValueOnce(new Error("db down"));
    await expect(bumpCourseCounter("human", NOW)).resolves.toBeUndefined();
  });

  it("recordRebuildEvent: 상태 행에 합치고(jsonb ||), started 는 시작 시각, ok 는 완료 시각을 함께 남긴다", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await recordRebuildEvent({ key: "content-brief:overseas:오사카:3:v44", result: "started" }, NOW);
    await recordRebuildEvent({ key: "content-brief:overseas:오사카:3:v44", result: "ok", detail: "spots=15" }, NOW);
    await recordRebuildEvent({ key: "k", result: "fail", detail: "boom" }, NOW);
    const patches = queryMock.mock.calls.map((c) => JSON.parse(c[1][1]));
    expect(queryMock.mock.calls[0][0]).toContain("place_candidate_cache.payload || excluded.payload");
    expect(patches[0]).toMatchObject({ lastRebuildResult: "started", lastRebuildStartedAt: NOW.toISOString(), lastRebuildKey: "content-brief:overseas:오사카:3:v44" });
    expect(patches[1]).toMatchObject({ lastRebuildResult: "ok: spots=15", lastRebuildOkAt: NOW.toISOString() });
    expect(patches[2]).toMatchObject({ lastRebuildResult: "fail: boom" });
    expect(patches[2]).not.toHaveProperty("lastRebuildOkAt");
  });

  it("recordWarmRun 은 lastWarm* 를 남긴다", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await recordWarmRun("처리 4건", NOW);
    expect(JSON.parse(queryMock.mock.calls[0][1][1])).toEqual({ lastWarmAt: NOW.toISOString(), lastWarmResult: "처리 4건", lastWarmSource: "manual" });
  });

  it("getCourseBuildStatus: 상태 행과 오늘 카운터를 합쳐 돌려준다(없으면 0 · 조회 실패면 null)", async () => {
    queryMock.mockImplementation(async (_sql: string, params: string[]) => {
      if (params[0] === "course-build:status") return { rows: [{ payload: { lastRebuildAt: "2026-10-21T11:00:00.000Z", lastRebuildKey: "k", lastRebuildResult: "ok: spots=15", lastWarmAt: "2026-10-21T05:00:00.000Z", lastWarmSource: "vercel-cron" } }] };
      if (params[0].startsWith("course-build-day:stale")) return { rows: [{ payload: { count: 7 } }] };
      if (params[0].startsWith("course-build-day:human")) return { rows: [{ payload: { count: 3 } }] };
      return { rows: [] }; // bot — 아직 행 없음
    });
    const s = await getCourseBuildStatus(44, NOW);
    expect(s).toMatchObject({ currentVersion: 44, lastRebuildResult: "ok: spots=15", lastRebuildKey: "k", lastWarmAt: "2026-10-21T05:00:00.000Z", lastWarmSource: "vercel-cron", staleServedToday: 7, visitsHumanToday: 3, visitsBotToday: 0 });
    expect(s.lastRebuildStartedAt).toBeNull();
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryMock.mockReset();
    for (let i = 0; i < 4; i++) queryMock.mockRejectedValueOnce(new Error("db down"));
    const down = await getCourseBuildStatus(44, NOW);
    expect(down.staleServedToday).toBeNull();
    expect(down.lastRebuildAt).toBeNull();
  });

  // 작업지시서 2026-10-22 "#336 검증" §2④⑤ — 버전 전환 진행률 · 로봇 재생성 카운터
  it("versionProgress: 색인 대상 중 현재 버전 / 직전 버전만 / 없음을 센다", async () => {
    queryMock.mockImplementation(async () => ({
      rows: ["content-brief:overseas:오사카:3:v45", "content-brief:overseas:오사카:3:v44", "content-brief:overseas:홍콩:3:v44", "content-brief:overseas:도쿄:3:v45"].map((cache_key) => ({ cache_key })),
    }));
    const key = (scope: string, region: string, days: number) => ({ region, days, currentKey: `content-brief:${scope}:${region}:${days}:v45` });
    const indexed = [key("overseas", "오사카", 3), key("overseas", "홍콩", 3), key("overseas", "나고야", 4), key("overseas", "방콕", 4)];
    expect(await getVersionProgress(1000, indexed)).toEqual({
      total: 4,
      onCurrent: 1,
      onPrevious: 1,
      missing: 2,
      missingList: [
        { region: "나고야", days: 4 },
        { region: "방콕", days: 4 },
      ],
    });
  });

  it("봇 재생성·동기 빌드 카운터를 courseBuild 에 싣는다", async () => {
    queryMock.mockImplementation(async (_sql: string, params?: string[]) => {
      if (params?.[0]?.startsWith("course-build-day:sync")) return { rows: [{ payload: { count: 9 } }] };
      return { rows: [] };
    });
    const s = await getCourseBuildStatus(45, NOW);
    expect(s.syncBuildsToday).toBe(9);
    expect(s.rebuildTriggeredByBotToday).toBe(0);
    expect(s.versionProgress).toEqual({ total: 0, onCurrent: 0, onPrevious: 0, missing: 0, missingList: [] });
    expect(s.indexed).toEqual({ total: 0, fresh: 0, missing: 0 });
  });

  // 작업지시서 2026-10-27 "사람 방문 218" §2⑤ — 출처별 방문 · 상위 User-Agent
  it("userAgentKey: 오늘 날짜 + UA 앞 120자, recordUserAgent 는 upsert 로 센다", async () => {
    const long = "Mozilla/5.0 " + "x".repeat(200);
    expect(userAgentKey(long, NOW)).toBe(`course-ua:2026-10-21:${long.slice(0, 120)}`);
    expect(userAgentKey(null, NOW)).toBe("course-ua:2026-10-21:(none)");
    queryMock.mockResolvedValueOnce({ rows: [] });
    await recordUserAgent("curl/8.4", NOW);
    expect(queryMock.mock.calls[0][1]).toEqual(["course-ua:2026-10-21:curl/8.4"]);
  });

  it("visitsBySource · topUserAgents 를 courseBuild 에 싣는다", async () => {
    queryMock.mockImplementation(async (rawSql: unknown, params?: unknown[]) => {
      const sql = String(rawSql);
      const key = String(params?.[0] ?? "");
      if (key === "course-build-day:human:2026-10-21") return { rows: [{ payload: { count: 12 } }] };
      if (key === "course-build-day:bot:2026-10-21") return { rows: [{ payload: { count: 400 } }] };
      if (key === "course-build-day:internal:2026-10-21") return { rows: [{ payload: { count: 30 } }] };
      if (key === "course-build-day:api:2026-10-21") return { rows: [{ payload: { count: 150 } }] };
      if (key === "course-build-day:blogLanding:2026-10-21") return { rows: [{ payload: { count: 3 } }] };
      if (sql.includes("left(cache_key")) return { rows: [{ cache_key: "course-ua:2026-10-21:python-requests/2.31", n: 90 }] };
      return { rows: [] };
    });
    const s = await getCourseBuildStatus(45, NOW);
    expect(s.visitsBySource).toEqual({ human: 12, bot: 400, internal: 30, api: 150 });
    expect(s.blogLandingToday).toBe(3);
    expect(s.topUserAgents).toEqual([{ userAgent: "python-requests/2.31", count: 90 }]);
  });

  it("코스 페이지별 사람 방문 키·집계(topCoursePagesToday)", async () => {
    expect(coursePageVisitKey("도쿄/3", NOW)).toBe("course-page:2026-10-21:도쿄/3");
    queryMock.mockImplementation(async (rawSql: unknown) => {
      if (String(rawSql).includes("like $1")) return { rows: [{ cache_key: "course-page:2026-10-21:도쿄/3", n: 5 }] };
      return { rows: [] };
    });
    const s = await getCourseBuildStatus(45, NOW);
    expect(s.topCoursePagesToday).toEqual([{ path: "도쿄/3", count: 5 }]);
  });

  // 작업지시서 2026-11-27 "블로그 유입 코스별·7일" — blogLanding7d · blogLandingByCourseToday · blogLandingSyncBuildToday
  it("블로그 유입: 7일 합계 · 코스별(정렬·indexed·kind) · 동기 빌드 수", async () => {
    expect(blogLandingCourseKey("나고야/4", NOW)).toBe("course-blog-page:2026-10-21:나고야/4");
    queryMock.mockImplementation(async (rawSql: unknown, params?: unknown[]) => {
      const key = String(params?.[0] ?? "");
      if (key === "course-build-day:blogLanding:2026-10-21") return { rows: [{ payload: { count: 4 } }] };
      if (key === "course-build-day:blogLanding:2026-10-18") return { rows: [{ payload: { count: 6 } }] };
      if (key === "course-build-day:blogLanding:2026-10-14") return { rows: [{ payload: { count: 99 } }] }; // 7일 밖
      if (key === "course-build-day:blogLandingSync:2026-10-21") return { rows: [{ payload: { count: 2 } }] };
      if (String(rawSql).includes("like $1") && key.startsWith("course-blog-page:"))
        return { rows: [{ cache_key: "course-blog-page:2026-10-21:나고야/4", n: 3 }, { cache_key: "course-blog-page:2026-10-21:도쿄/3", n: 1 }] };
      return { rows: [] };
    });
    const s = await getCourseBuildStatus(45, NOW, undefined, [{ region: "도쿄", days: 3, currentKey: "k" }]);
    expect(s.blogLanding7d).toBe(10);
    expect(s.blogLandingSyncBuildToday).toBe(2);
    expect(s.blogLandingByCourseToday).toEqual([
      { course: "나고야/3박4일", count: 3, indexed: false, kind: "preparing" },
      { course: "도쿄/2박3일", count: 1, indexed: true, kind: "ok" },
    ]);
  });

  it("블로그 유입 기록은 코스별 키로 upsert 한다", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    await recordBlogLandingCourse("청주/2", NOW);
    expect(queryMock.mock.calls[0][1]).toEqual(["course-blog-page:2026-10-21:청주/2"]);
  });

  // 작업지시서 2026-10-27 "워밍 하루 2회" §1② — 워밍 호출 출처
  it("warmSourceFrom: vercel-cron UA → vercel-cron, X-Warm-Source: gh-actions → gh-actions, 그 밖은 manual", () => {
    expect(warmSourceFrom("vercel-cron/1.0", null)).toBe("vercel-cron");
    expect(warmSourceFrom("curl/8.5.0", "gh-actions")).toBe("gh-actions");
    expect(warmSourceFrom("curl/8.5.0", null)).toBe("manual");
    expect(warmSourceFrom(null, "other")).toBe("manual");
  });

  // 작업지시서 2026-10-30 §3④ — lastAnchorReport
  it("recordAnchorReport 는 상태 행에 합치고, getCourseBuildStatus 가 lastAnchorReport 로 돌려준다", async () => {
    const report = { region: "경주", days: 3, accepted: ["불국사", "동궁과 월지"], placed: ["불국사"], dropped: [{ name: "동궁과 월지", stage: "day-rules", reason: "compactness" }] };
    queryMock.mockResolvedValue({ rows: [] });
    await recordAnchorReport(report);
    expect(JSON.parse(queryMock.mock.calls[0][1][1])).toEqual({ lastAnchorReport: report });
    queryMock.mockReset();
    queryMock.mockImplementation(async (_sql: unknown, params?: unknown[]) => (params?.[0] === "course-build:status" ? { rows: [{ payload: { lastAnchorReport: report } }] } : { rows: [] }));
    expect((await getCourseBuildStatus(50, NOW)).lastAnchorReport).toEqual(report);
  });

  // 작업지시서 2026-11-29 §1·§6 — 들어온 경로별 사람 방문, 합 = human 합계
  it("humanByEntryToday: 경로별 키로 세고, 합이 visitsHumanToday 와 같다", async () => {
    expect(humanEntryKey("page", NOW)).toBe("course-human-entry:2026-10-21:page");
    queryMock.mockResolvedValueOnce({ rows: [] });
    await bumpHumanEntry("course-map", NOW);
    expect(queryMock.mock.calls[0][1]).toEqual(["course-human-entry:2026-10-21:course-map"]);
    queryMock.mockReset();
    const counts: Record<string, number> = { page: 5, "course-open": 3, "course-map": 1, other: 2 };
    queryMock.mockImplementation(async (_sql: unknown, params?: unknown[]) => {
      const key = String(params?.[0] ?? "");
      if (key === "course-build-day:human:2026-10-21") return { rows: [{ payload: { count: 11 } }] };
      const m = key.match(/^course-human-entry:2026-10-21:(.+)$/);
      if (m) return { rows: [{ payload: { count: counts[m[1]] } }] };
      return { rows: [] };
    });
    const s = await getCourseBuildStatus(52, NOW);
    expect(s.humanByEntryToday).toEqual([
      { entry: "page", count: 5 },
      { entry: "course-open", count: 3 },
      { entry: "course-map", count: 1 },
      { entry: "other", count: 2 },
    ]);
    expect(s.humanByEntryToday!.reduce((a, e) => a + e.count, 0)).toBe(s.visitsHumanToday);
  });

  // 작업지시서 2026-11-30 — 사람 방문 결과(ok·preparing·missing)와 missing 주소·사유
  it("missing 키 형식·사유 자르기", async () => {
    expect(missingReasonCode("thin pool=cache:3/google:0 candidates=9")).toBe("thin");
    expect(missingReasonCode("brief-threw")).toBe("brief-threw");
    expect(missingReasonCode("a|b" + "x".repeat(60))).toHaveLength(40);
    expect(missingReasonCode("  ")).toBe("unknown");
    expect(courseMissingKey("도쿄/2박3일", "no-beach pool=x", NOW)).toBe("course-missing:2026-10-21:도쿄/2박3일|no-beach");
    expect(humanOutcomeKey("missing", NOW)).toBe("course-human-outcome:2026-10-21:missing");
    queryMock.mockResolvedValue({ rows: [] });
    await recordHumanOutcome("missing", { path: "도쿄/2박3일", reason: "thin pool=a" }, NOW);
    expect(queryMock.mock.calls.map((c) => c[1])).toEqual([["course-human-outcome:2026-10-21:missing"], ["course-missing:2026-10-21:도쿄/2박3일|thin"]]);
    queryMock.mockClear();
    await recordHumanOutcome("ok", { path: "도쿄/2박3일", reason: "x" }, NOW);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it("humanByOutcomeToday · missingCoursePagesToday 집계(정렬 쿼리·상위 10·파싱)", async () => {
    queryMock.mockImplementation(async (rawSql: unknown, params?: unknown[]) => {
      const key = String(params?.[0] ?? "");
      if (key === "course-human-outcome:2026-10-21:ok") return { rows: [{ payload: { count: 4 } }] };
      if (key === "course-human-outcome:2026-10-21:missing") return { rows: [{ payload: { count: 14 } }] };
      if (String(rawSql).includes("like $1") && key.startsWith("course-missing:"))
        return { rows: [{ cache_key: "course-missing:2026-10-21:도쿄/2박3일|thin", n: 9 }, { cache_key: "course-missing:2026-10-21:a/b|c|brief-threw", n: 5 }] };
      return { rows: [] };
    });
    const s = await getCourseBuildStatus(53, NOW);
    expect(s.humanByOutcomeToday).toEqual([{ outcome: "ok", count: 4 }, { outcome: "preparing", count: 0 }, { outcome: "missing", count: 14 }]);
    expect(s.missingCoursePagesToday).toEqual([{ path: "도쿄/2박3일", reason: "thin", count: 9 }, { path: "a/b|c", reason: "brief-threw", count: 5 }]);
    const missingSql = queryMock.mock.calls.find((c) => String(c[1]?.[0]).startsWith("course-missing:"))![0] as string;
    expect(missingSql).toContain("order by n desc");
    expect(missingSql).toContain("limit 10");
  });

  it("outcome·missing 읽기 실패는 null(나머지는 영향 없음)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryMock.mockImplementation(async (rawSql: unknown, params?: unknown[]) => {
      const key = String(params?.[0] ?? "");
      if (key.startsWith("course-human-outcome:") || key.startsWith("course-missing:")) throw new Error("db down");
      if (key === "course-build-day:human:2026-10-21") return { rows: [{ payload: { count: 3 } }] };
      return { rows: [] };
    });
    const s = await getCourseBuildStatus(53, NOW);
    expect(s.humanByOutcomeToday).toBeNull();
    expect(s.missingCoursePagesToday).toBeNull();
    expect(s.visitsHumanToday).toBe(3);
  });
});

// 작업지시서 2026-12-02 warm-budget-skip §1③
describe("warmErrorLabel", () => {
  it("한도(pacing)로 후보 0개면 '워밍 몫 소진(pacing)', 그 외엔 원래 메시지", () => {
    expect(warmErrorLabel("transient API failure while building course for 도쿄 (0 spots)", { transient: true, spotCount: 0, throttled: true })).toBe(WARM_PACING_LABEL);
    expect(WARM_PACING_LABEL).toContain("pacing");
    expect(warmErrorLabel("x", { transient: true, spotCount: 0, throttled: true, skus: ["text-enterprise", "photos"] })).toBe(`${WARM_PACING_LABEL}:text-enterprise+photos`);
    expect(warmErrorLabel("transient API failure while building course for 도쿄 (0 spots)", { transient: true, spotCount: 0, throttled: false })).toContain("transient API failure");
    expect(warmErrorLabel("transient API failure x (2 spots)", { transient: true, spotCount: 2, throttled: true })).toContain("transient");
    expect(warmErrorLabel("boom", { transient: false, spotCount: -1, throttled: true })).toBe("boom");
  });
});

// 작업지시서 2026-12-06 #611 — 동기 빌드 쿨다운·몫 상한·진단
describe("sync build guard", () => {
  beforeEach(() => queryMock.mockReset());

  it("몫 상한은 text-pro 오늘 상한의 40% 로 고정", () => {
    expect(SYNC_BUILD_SHARE_OF_DAILY).toBe(0.4);
    expect(SYNC_BUILD_FAIL_COOLDOWN_MS).toBe(60 * 60 * 1000);
  });

  it("쿨다운 중이면 cooldown", () => {
    expect(decideSyncBuildSkip({ cooldownActive: true, syncUsedToday: 0, textProLimit: 147 })).toBe("cooldown");
  });

  it("몫 계산: 상한 152 · 워밍 몫 76 → course-sync 최대 46(검색 30 보장), 상한 147 → 44", () => {
    expect(SEARCH_MIN_RESERVE).toBe(30);
    expect(syncBuildDailyCap(152)).toBe(46);
    expect(syncBuildDailyCap(147)).toBe(44);
    expect(syncBuildDailyCap(100)).toBe(20);
    expect(syncBuildDailyCap(40)).toBe(0);
    expect(syncBuildDailyCap(300)).toBe(120); // 0.4 × 300 = 120, 사용자 몫 150 − 30 = 120
    expect(syncBuildDailyCap(400)).toBe(160); // 0.4 × 400 = 160 < 170
  });

  it("몫 상한(147 → 44) 이상이면 quota, 미만이면 기존 동작(null)", () => {
    expect(decideSyncBuildSkip({ cooldownActive: false, syncUsedToday: 44, textProLimit: 147 })).toBe("quota");
    expect(decideSyncBuildSkip({ cooldownActive: false, syncUsedToday: 101, textProLimit: 147 })).toBe("quota");
    expect(decideSyncBuildSkip({ cooldownActive: false, syncUsedToday: 43, textProLimit: 147 })).toBeNull();
    expect(decideSyncBuildSkip({ cooldownActive: false, syncUsedToday: 0, textProLimit: 147 })).toBeNull();
  });

  it("값을 못 읽으면 기존 동작 유지", () => {
    expect(decideSyncBuildSkip({ cooldownActive: false, syncUsedToday: null, textProLimit: 147 })).toBeNull();
    expect(decideSyncBuildSkip({ cooldownActive: false, syncUsedToday: 99, textProLimit: null })).toBeNull();
  });

  it("실패를 기록하면 쿨다운 행을 쓰고, 그 행이 있으면 checkSyncBuildSkip 이 cooldown", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await recordSyncBuildResult({ course: "도쿄/2박3일", cacheKey: "content-brief:overseas:도쿄:3:v1", visit: "human", ok: false, reason: "transient" }, NOW);
    const keys = queryMock.mock.calls.map((c) => c[1][0]);
    expect(keys).toContain("course-sync-by:2026-10-21:도쿄/2박3일|human|failed");
    expect(keys).toContain(syncFailKey("content-brief:overseas:도쿄:3:v1"));
    queryMock.mockReset();
    queryMock.mockResolvedValueOnce({ rows: [{ "?column?": 1 }] });
    expect(await checkSyncBuildSkip("content-brief:overseas:도쿄:3:v1", NOW)).toBe("cooldown");
    expect(queryMock).toHaveBeenCalledTimes(1); // 쿨다운이면 카운터·상한 조회도 하지 않는다
  });

  it("성공은 쿨다운 행 대신 오늘 완료 행(PT 날짜)을 쓴다", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await recordSyncBuildResult({ course: "도쿄/2박3일", cacheKey: "k", visit: "human", ok: true }, NOW);
    expect(queryMock.mock.calls.map((c) => c[1][0])).toEqual(["course-sync-by:2026-10-21:도쿄/2박3일|human|ok", syncDoneKey("k")]);
    expect(JSON.parse(queryMock.mock.calls[1][1][1])).toEqual({ day: "2026-10-21" });
  });

  it("같은 날 성공 뒤엔 repeat, 다음 PT 날짜엔 허용", async () => {
    const done = { rows: [{ payload: { day: "2026-10-21" } }] };
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce(done);
    expect(await checkSyncBuildSkip("k", NOW)).toBe("repeat");
    queryMock.mockReset();
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce(done).mockResolvedValue({ rows: [] });
    expect(await checkSyncBuildSkip("k", new Date("2026-10-22T12:00:00Z"))).toBeNull(); // 태평양 10/22
  });

  it("빌드 잠금: 3분 지난 행만 덮어쓰며 원자적으로 잡고, 못 잡으면 false, 해제는 행 삭제", async () => {
    expect(SYNC_BUILD_LOCK_MS).toBe(3 * 60 * 1000);
    queryMock.mockResolvedValueOnce({ rowCount: 1, rows: [{ cache_key: "x" }] });
    expect(await acquireSyncBuildLock("k")).toBe(true);
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain("on conflict (cache_key) do update");
    expect(sql).toContain("created_at < now() -");
    expect(params).toEqual([syncLockKey("k"), "180000"]);
    expect(syncLockKey("k")).toBe("course-build-lock:k");
    queryMock.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // 3분 안의 잠금이 있어 갱신 안 됨
    expect(await acquireSyncBuildLock("k")).toBe(false);
    queryMock.mockResolvedValueOnce({ rows: [] });
    await releaseSyncBuildLock("k");
    expect(queryMock.mock.calls[2][0]).toContain("delete from place_candidate_cache");
    expect(queryMock.mock.calls[2][1]).toEqual(["course-build-lock:k"]);
  });

  it("잠금 조회가 실패하면 기존 동작(빌드)을 유지한다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryMock.mockRejectedValueOnce(new Error("db down"));
    expect(await acquireSyncBuildLock("k")).toBe(true);
  });

  it("aggregateSyncBuilds: 조합별 ok/failed 합산, 총 횟수 순 최대 10개", () => {
    const rows = [
      { key: "도쿄/2박3일|human|failed", n: 4 },
      { key: "도쿄/2박3일|human|ok", n: 1 },
      { key: "다낭/3박4일|internal|ok", n: 2 },
      ...Array.from({ length: 12 }, (_, i) => ({ key: `c${i}|human|ok`, n: 1 })),
    ];
    const out = aggregateSyncBuilds(rows);
    expect(out).toHaveLength(10);
    expect(out[0]).toEqual({ course: "도쿄/2박3일", visit: "human", ok: 1, failed: 4 });
    expect(out[1]).toEqual({ course: "다낭/3박4일", visit: "internal", ok: 2, failed: 0 });
  });

  it("courseBuild 에 syncBuildsTodayBy · syncBuildSkippedToday 필드가 항상 있다", async () => {
    queryMock.mockImplementation(async () => ({ rows: [] }));
    const s = await getCourseBuildStatus(45, NOW);
    expect(s.syncBuildsTodayBy).toEqual([]);
    expect(s.syncBuildSkippedToday).toBe(0);
    expect(s.syncBuildLockedToday).toBe(0);
    expect(s.syncBuildRepeatBlockedToday).toBe(0);
    expect(s.landmarkGuardSkippedToday).toEqual([]);
  });
});

// 작업지시서 2026-12-08 "워밍 몫" — 코스별 text-pro 사용량 집계와 health 필드·경고
import { appendWarmRun, computeWarmBudgetFit, warmBudgetWarning, recordWarmUsage, WARM_RUN_HISTORY } from "./courseBuildStatus";

describe("warm budget fit", () => {
  const run = (n: number, textPros: Array<[number, boolean]>) => ({ at: `2026-12-0${n}T08:00:00Z`, courses: textPros.map(([textPro, ok], i) => ({ region: `r${i}`, days: 3, textPro, ok })) });

  it("appendWarmRun: 최근 7회만 남기고, 빈 실행은 기록하지 않는다", () => {
    let list: ReturnType<typeof appendWarmRun> = [];
    for (let i = 1; i <= 9; i++) list = appendWarmRun(list, run(i % 9 || 1, [[10, true]]));
    expect(list).toHaveLength(WARM_RUN_HISTORY);
    expect(appendWarmRun(list, { at: "x", courses: [] })).toHaveLength(WARM_RUN_HISTORY);
    expect(appendWarmRun(undefined, { at: "x", courses: [] })).toEqual([]);
    expect(appendWarmRun("bad", run(1, [[1, true]]))).toHaveLength(1);
  });

  it("computeWarmBudgetFit: 성공·사용량>0 빌드만 평균 → ×색인 수, 몫 = floor(상한×0.5)", () => {
    const fit = computeWarmBudgetFit([run(1, [[10, true], [12, true], [3, false], [0, true]]), run(2, [[11, true]])], 12, 152);
    expect(fit).toEqual({ warmTextProPerCourse: 11, warmDailyNeed: 132, warmDailyShare: 76, warmSampleRuns: 2, warmSampleBuilds: 3 });
    expect(warmBudgetWarning(fit)).toBe("워밍 몫 부족: 필요 약 132 / 몫 76");
  });

  it("기록이 없으면 null(경고 없음), 필요량 ≤ 몫이면 경고 없음", () => {
    const none = computeWarmBudgetFit([], 12, 152);
    expect(none).toMatchObject({ warmTextProPerCourse: null, warmDailyNeed: null, warmDailyShare: 76 });
    expect(warmBudgetWarning(none)).toBeNull();
    expect(warmBudgetWarning(computeWarmBudgetFit([run(1, [[9, true]])], 8, 152))).toBeNull(); // 72 ≤ 76
    expect(computeWarmBudgetFit([run(1, [[9, true]])], 12, null).warmDailyShare).toBeNull();
  });

  it("recordWarmUsage: 기존 warmRuns 에 이어 붙여 상태 행에 합치고, DB 오류는 삼킨다", async () => {
    queryMock.mockReset();
    queryMock.mockResolvedValueOnce({ rows: [{ payload: { warmRuns: [run(1, [[10, true]])] } }] }).mockResolvedValueOnce({ rows: [] });
    await recordWarmUsage([{ region: "오사카", days: 3, textPro: 11, ok: true }], NOW);
    const patch = JSON.parse(queryMock.mock.calls[1][1][1]);
    expect(patch.warmRuns).toHaveLength(2);
    expect(patch.warmRuns[1]).toEqual({ at: NOW.toISOString(), courses: [{ region: "오사카", days: 3, textPro: 11, ok: true }] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryMock.mockRejectedValueOnce(new Error("db down"));
    await expect(recordWarmUsage([], NOW)).resolves.toBeUndefined();
  });
});

// 작업지시서 2026-12-09 warm-share-expiring-courses — health indexedExpiringBeforeNextWarm
describe("getIndexedExpiringBeforeNextWarm · 경고 문구", () => {
  it("다음 워밍 전 만료되는 색인 코스만 센다(없는 것·방금 만든 것 제외)", async () => {
    const { getIndexedExpiringBeforeNextWarm, expiringBeforeNextWarmWarning } = await import("./courseBuildStatus");
    const now = new Date("2026-12-09T09:00:00Z");
    const ago = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
    queryMock.mockReset();
    queryMock.mockResolvedValue({ rows: [{ cache_key: "a", created_at: ago(24) }, { cache_key: "b", created_at: ago(24.4) }, { cache_key: "c", created_at: ago(0.4) }] });
    const key = (region: string, k: string) => ({ region, days: 3, currentKey: k });
    const r = await getIndexedExpiringBeforeNextWarm(26 * 3600_000, [key("후쿠오카", "a"), key("홍콩", "b"), key("도쿄", "c"), key("오사카", "d")], now);
    expect(r).toEqual({ count: 2, list: [{ region: "후쿠오카", days: 3 }, { region: "홍콩", days: 3 }] });
    expect(expiringBeforeNextWarmWarning(r)).toBe("다음 워밍 전 만료 예정 2개: 후쿠오카/3, 홍콩/3");
    expect(expiringBeforeNextWarmWarning({ count: 0, list: [] })).toBeNull();
    expect(expiringBeforeNextWarmWarning(null)).toBeNull();
  });
});

// 작업지시서 2026-12-20 "human-visit-ua"
describe("humanJsConfirmed · 경고", () => {
  it("human UA 키는 course-ua-human:날짜:UA(120자)", () => {
    expect(humanUserAgentKey("Mozilla/5.0 X".padEnd(200, "a"), NOW)).toBe(`course-ua-human:2026-10-21:${"Mozilla/5.0 X".padEnd(120, "a")}`);
    expect(humanUserAgentKey(null, NOW)).toBe("course-ua-human:2026-10-21:(none)");
  });
  it("비율: 소수 둘째 자리 · humanVisits 0 이면 null", () => {
    expect(humanJsConfirmed(77, { direct: 0, soft: 0 })).toEqual({ humanVisits: 77, pageLoads: 0, ratio: 0 });
    expect(humanJsConfirmed(30, { direct: 2, soft: 1 })).toEqual({ humanVisits: 30, pageLoads: 3, ratio: 0.1 });
    expect(humanJsConfirmed(0, { direct: 1, soft: 1 }).ratio).toBeNull();
    expect(humanJsConfirmed(10, null).ratio).toBeNull();
  });
  it("경고 경계: 29 → 없음, 30 · 비율 0.09 → 있음, 비율 0.1 → 없음", () => {
    expect(humanJsConfirmedWarning({ humanVisits: 29, pageLoads: 0, ratio: 0 })).toBeNull();
    expect(humanJsConfirmedWarning({ humanVisits: 30, pageLoads: 0, ratio: 0 })).toContain("수집기 의심");
    expect(humanJsConfirmedWarning({ humanVisits: 100, pageLoads: 9, ratio: 0.09 })).toContain("수집기 의심");
    expect(humanJsConfirmedWarning({ humanVisits: 100, pageLoads: 10, ratio: 0.1 })).toBeNull();
    expect(humanJsConfirmedWarning({ humanVisits: 0, pageLoads: 0, ratio: null })).toBeNull();
    expect(humanJsConfirmedWarning(null)).toBeNull();
  });

  // 작업지시서 2026-12-21 "human-ua-course-spread"
  it("UA×코스 키: 태평양 날짜·UA 120자·경로 80자·구분자 제거", () => {
    const k = humanUaCourseKey("x".repeat(200), "경주/3", NOW);
    expect(k).toBe(`course-ua-course:2026-10-21:경주/3|${"x".repeat(120)}`);
    expect(humanUaCourseKey("a|b", "p|q/2", NOW)).toBe("course-ua-course:2026-10-21:pq/2|ab");
    expect(humanUaCourseKey(null, "a/1", NOW)).toBe("course-ua-course:2026-10-21:a/1|(none)");
  });
  it("UA 별 visits·distinctCourses 집계", () => {
    const r = aggregateUaCourseSpread([
      { key: "a/1|UA1", n: 2 }, { key: "b/1|UA1", n: 1 }, { key: "a/1|UA2", n: 5 },
    ]);
    expect(r).toEqual([{ userAgent: "UA2", visits: 5, distinctCourses: 1 }, { userAgent: "UA1", visits: 3, distinctCourses: 2 }]);
  });
  it("수집기 의심 경계: 7/8 코스, 2배, 색인 수 × 0.6", () => {
    expect(crawlerSpreadSuspects([{ userAgent: "u", visits: 7, distinctCourses: 7 }], 13)).toBe(0); // 8 미만
    expect(crawlerSpreadSuspects([{ userAgent: "u", visits: 8, distinctCourses: 8 }], 13)).toBe(1); // 13×0.6=7.8 → 8
    expect(crawlerSpreadSuspects([{ userAgent: "u", visits: 16, distinctCourses: 8 }], 13)).toBe(1); // 2배 포함
    expect(crawlerSpreadSuspects([{ userAgent: "u", visits: 17, distinctCourses: 8 }], 13)).toBe(0); // 2배 초과
    expect(crawlerSpreadSuspects([{ userAgent: "u", visits: 26, distinctCourses: 13 }], 13)).toBe(1); // 2026-12-22 실측
    expect(crawlerSpreadSuspects([{ userAgent: "u", visits: 12, distinctCourses: 12 }], 20)).toBe(1); // 20×0.6=12
    expect(crawlerSpreadSuspects([{ userAgent: "u", visits: 11, distinctCourses: 11 }], 20)).toBe(0);
    expect(crawlerSpreadSuspects(null, 13)).toBe(0);
    expect(crawlerSpreadWarning([{ userAgent: "u", visits: 13, distinctCourses: 13 }, { userAgent: "v", visits: 13, distinctCourses: 13 }], 13)).toBe("사람 UA 중 코스 순회 수집기 의심 2개");
    expect(crawlerSpreadWarning([], 13)).toBeNull();
  });
  it("visitsHumanAdjusted: 의심 UA 방문 합을 뺀다", () => {
    const ua = { userAgent: "Chrome/149", visits: 26, distinctCourses: 13 };
    expect(visitsHumanAdjusted(28, [])).toBe(28);
    expect(visitsHumanAdjusted(28, crawlerSpreadSuspectList([ua, { userAgent: "x", visits: 1, distinctCourses: 1 }], 13))).toBe(2);
    expect(visitsHumanAdjusted(10, [ua])).toBe(0);
    expect(visitsHumanAdjusted(null, [ua])).toBeNull();
    expect(visitsHumanAdjusted(5, null)).toBe(5);
  });
});
