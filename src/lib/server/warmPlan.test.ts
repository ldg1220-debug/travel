import { describe, expect, it, vi } from "vitest";
import { cappedSummary, unsavedSummary, expiresBeforeNextWarm, fullShareKind, fullShareSummary, nextWarmAt, orderWarmTasks, seasonalWarmKeys, selectWarmTargets, usesFullDailyShare, warmFrontKeys, warmTaskKey, withTransientRetry } from "./warmPlan";

// 작업지시서 2026-12-08 "색인 코스 500" §1-1.
const t = (region: string, days: number) => ({ region, days });
const indexed = new Set(["오사카/3", "세부/4", "타이베이/3", "도쿄/3"].map((k) => k));

describe("orderWarmTasks — missing 먼저", () => {
  it("저장본 없는 색인 코스 → 오래된 색인 코스 → 나머지 순(각 묶음 안은 입력 순서)", () => {
    const expiring = [t("오사카", 3), t("도쿄", 3), t("세부", 4), t("타이베이", 3), t("제주", 2)];
    const missing = new Set(["세부/4", "타이베이/3"]);
    expect(orderWarmTasks(expiring, missing, indexed).map(warmTaskKey)).toEqual(["세부/4", "타이베이/3", "오사카/3", "도쿄/3", "제주/2"]);
  });
  it("missing 이 없으면 순서 그대로", () => {
    const expiring = [t("도쿄", 3), t("오사카", 3)];
    expect(orderWarmTasks(expiring, new Set(), indexed).map(warmTaskKey)).toEqual(["도쿄/3", "오사카/3"]);
  });
});

describe("계절 코스 — 12~2월 삿포로는 만료 임박 다음, 나머지 앞", () => {
  const idx = new Set(["오사카/3", "삿포로/4", "도쿄/3", "제주/2"]);
  const input = [t("오사카", 3), t("제주", 2), t("삿포로", 4), t("도쿄", 3)];
  it("seasonalWarmKeys: 겨울(KST)에만 삿포로", () => {
    expect([...seasonalWarmKeys(input, Date.parse("2026-12-14T00:00:00Z"))]).toEqual(["삿포로/4"]);
    expect([...seasonalWarmKeys(input, Date.parse("2026-12-31T16:00:00Z"))]).toEqual(["삿포로/4"]); // KST 1월
    expect(seasonalWarmKeys(input, Date.parse("2026-06-14T00:00:00Z")).size).toBe(0);
    expect(seasonalWarmKeys(input, Date.parse("2026-02-28T16:00:00Z")).size).toBe(0); // KST 3월 1일
  });
  it("missing → 만료 임박 → 계절 → 나머지 → 색인 밖", () => {
    const order = orderWarmTasks([...input, t("부산", 2)], new Set(["도쿄/3"]), idx, new Set(["제주/2"]), new Set(["삿포로/4"]));
    expect(order.map(warmTaskKey)).toEqual(["도쿄/3", "제주/2", "삿포로/4", "오사카/3", "부산/2"]);
  });
  it("계절 키가 없으면 기존 순서", () => {
    expect(orderWarmTasks(input, new Set(), idx).map(warmTaskKey)).toEqual(["오사카/3", "제주/2", "삿포로/4", "도쿄/3"]);
  });
});

describe("usesFullDailyShare — missing 색인 코스만 오늘 상한 100%", () => {
  it("missing 이면 true, 아니면 false", () => {
    const missing = new Set(["세부/4"]);
    expect(usesFullDailyShare(t("세부", 4), missing)).toBe(true);
    expect(usesFullDailyShare(t("도쿄", 3), missing)).toBe(false);
  });
});

// 작업지시서 2026-12-09 warm-share-expiring-courses
const H = 3600_000;
const TTL = 26 * H;
describe("nextWarmAt / expiresBeforeNextWarm — 경계값", () => {
  const at = (iso: string) => Date.parse(iso);
  it("다음 워밍 = now 뒤 처음 오는 08:00 UTC", () => {
    expect(nextWarmAt(at("2026-12-09T07:59:59Z"))).toBe(at("2026-12-09T08:00:00Z"));
    expect(nextWarmAt(at("2026-12-09T08:00:00Z"))).toBe(at("2026-12-10T08:00:00Z"));
    expect(nextWarmAt(at("2026-12-09T09:00:00Z"))).toBe(at("2026-12-10T08:00:00Z"));
  });
  it("저장본 + TTL 이 다음 워밍과 같거나 이르면 만료 임박(경계 포함), 늦으면 아님", () => {
    const now = at("2026-12-09T09:00:00Z"); // 다음 워밍 12-10 08:00Z → 저장본이 12-09 06:00Z 이전이면 임박
    expect(expiresBeforeNextWarm(now - 3 * H, now, TTL)).toBe(true); // 06:00Z, 만료 12-10 08:00Z = 다음 워밍(경계)
    expect(expiresBeforeNextWarm(now - 3 * H + 1, now, TTL)).toBe(false);
    expect(expiresBeforeNextWarm(now - 10 * H, now, TTL)).toBe(true);
  });
  it("이미 만료된 저장본(missing)·시각 없음은 임박이 아니다", () => {
    const now = at("2026-12-09T09:00:00Z");
    expect(expiresBeforeNextWarm(now - TTL, now, TTL)).toBe(true); // 나이 = TTL 이면 아직 읽힘
    expect(expiresBeforeNextWarm(now - TTL - 1, now, TTL)).toBe(false);
    expect(expiresBeforeNextWarm(NaN, now, TTL)).toBe(false);
  });
  it("방금 워밍한 저장본(08:36Z 생성)은 다음 날 08:00Z 전에 만료되지 않는다", () => {
    const now = at("2026-12-09T09:00:00Z");
    expect(expiresBeforeNextWarm(at("2026-12-09T08:36:00Z"), now, TTL)).toBe(false);
  });
});

describe("만료 임박 — 순서 · 전체 몫 대상 · 요약", () => {
  const idx = new Set(["오사카/3", "세부/4", "타이베이/3", "도쿄/3"]);
  it("missing → 만료 임박 → 나머지 → 색인 밖", () => {
    const input = [t("제주", 2), t("오사카", 3), t("도쿄", 3), t("세부", 4), t("타이베이", 3)];
    const order = orderWarmTasks(input, new Set(["타이베이/3"]), idx, new Set(["도쿄/3", "타이베이/3"]));
    expect(order.map(warmTaskKey)).toEqual(["타이베이/3", "도쿄/3", "오사카/3", "세부/4", "제주/2"]);
  });
  it("전체 몫: missing·만료 임박만 true", () => {
    const m = new Set(["세부/4"]);
    const e = new Set(["도쿄/3"]);
    expect(usesFullDailyShare(t("세부", 4), m, e)).toBe(true);
    expect(usesFullDailyShare(t("도쿄", 3), m, e)).toBe(true);
    expect(usesFullDailyShare(t("오사카", 3), m, e)).toBe(false);
    expect(fullShareKind(t("세부", 4), m, new Set(["세부/4"]))).toBe("missing");
    expect(fullShareKind(t("도쿄", 3), m, e)).toBe("expiring");
    expect(fullShareKind(t("오사카", 3), m, e)).toBeNull();
  });
  it("fullShareSummary: 성공한 건만 센다", () => {
    expect(fullShareSummary([{ ok: true, share: "missing" }, { ok: true, share: "expiring" }, { ok: true, share: "expiring" }, { ok: false, share: "expiring" }, { ok: true, share: null }])).toBe(" · 전체 몫 사용 3건(missing 1 · 만료 임박 2)");
    expect(fullShareSummary([{ ok: true }])).toBe("");
  });
});

describe("withTransientRetry — transient 는 1회만 재시도", () => {
  const isTransient = (e: unknown) => e instanceof Error && e.message === "transient";
  it("첫 시도 성공이면 재시도 없음", async () => {
    const attempt = vi.fn().mockResolvedValue("ok");
    expect(await withTransientRetry(attempt, { isTransient, canRetry: () => true })).toEqual({ value: "ok", retried: false });
    expect(attempt).toHaveBeenCalledTimes(1);
  });
  it("transient 실패 후 성공하면 retried", async () => {
    const attempt = vi.fn().mockRejectedValueOnce(new Error("transient")).mockResolvedValue("ok");
    expect(await withTransientRetry(attempt, { isTransient, canRetry: () => true })).toEqual({ value: "ok", retried: true });
    expect(attempt).toHaveBeenCalledTimes(2);
  });
  it("두 번째도 실패하면 세 번째는 없다", async () => {
    const attempt = vi.fn().mockRejectedValue(new Error("transient"));
    await expect(withTransientRetry(attempt, { isTransient, canRetry: () => true })).rejects.toThrow("transient");
    expect(attempt).toHaveBeenCalledTimes(2);
  });
  it("transient 가 아니면 재시도하지 않는다", async () => {
    const attempt = vi.fn().mockRejectedValue(new Error("other"));
    await expect(withTransientRetry(attempt, { isTransient, canRetry: () => true })).rejects.toThrow("other");
    expect(attempt).toHaveBeenCalledTimes(1);
  });
  it("시간 예산·몫이 없으면(canRetry false) 재시도하지 않는다", async () => {
    const attempt = vi.fn().mockRejectedValue(new Error("transient"));
    await expect(withTransientRetry(attempt, { isTransient, canRetry: async () => false })).rejects.toThrow("transient");
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});

// 작업지시서 2026-12-13 warm-diet-user-search §1-1 · §1-5
describe("selectWarmTargets — 해외는 최근 사람 방문이 있을 때만", () => {
  const all = [t("오사카", 3), t("제주", 3), t("경주", 3), t("도쿄", 3)];
  const overseas = (r: string) => r === "오사카" || r === "도쿄";
  it("방문 기록이 없으면 해외 코스는 빠지고 국내는 항상 포함", () => {
    expect(selectWarmTargets(all, new Set(), overseas).map(warmTaskKey)).toEqual(["제주/3", "경주/3"]);
  });
  it("7일 안 사람 방문이 있는 해외 코스는 포함", () => {
    expect(selectWarmTargets(all, new Set(["오사카/3"]), overseas).map(warmTaskKey)).toEqual(["오사카/3", "제주/3", "경주/3"]);
  });
  it("봇 방문은 방문 기록에 남지 않으므로(visitedKeys 에 없음) 해외 코스는 제외", () => {
    // 봇은 recordCourseVisit 을 부르지 않는다(page.tsx classifyVisit === "human" 일 때만) — 기록이 없는 것과 같다.
    expect(selectWarmTargets([t("도쿄", 3)], new Set(), overseas)).toEqual([]);
  });
  it("방문 기록이 있어도 색인 목록에 없는 코스는 만들지 않는다", () => {
    expect(selectWarmTargets(all, new Set(["다낭/4"]), overseas).map(warmTaskKey)).toEqual(["제주/3", "경주/3"]);
  });
});

// 작업지시서 2026-12-19 warm-landmark-failed-first §4.
describe("orderWarmTasks — frontKeys 는 같은 순위 안에서만 앞으로", () => {
  const idx = new Set(["오사카/3", "도쿄/3", "세부/4", "경주/3", "부산/2"]);
  const input = [t("오사카", 3), t("도쿄", 3), t("세부", 4), t("경주", 3), t("부산", 2)];
  it("같은 순위(만료 임박)에서 front 코스가 다른 코스보다 앞", () => {
    const soon = new Set(["오사카/3", "도쿄/3", "경주/3", "부산/2"]);
    const order = orderWarmTasks(input, new Set(), idx, soon, undefined, new Set(["경주/3", "부산/2"]));
    expect(order.map(warmTaskKey)).toEqual(["경주/3", "부산/2", "오사카/3", "도쿄/3", "세부/4"]);
  });
  it("missing 은 여전히 맨 앞 — front 라도 순위를 넘지 못한다", () => {
    const order = orderWarmTasks(input, new Set(["세부/4"]), idx, new Set(["오사카/3", "경주/3"]), undefined, new Set(["경주/3", "부산/2"]));
    expect(order.map(warmTaskKey)).toEqual(["세부/4", "경주/3", "오사카/3", "부산/2", "도쿄/3"]);
  });
  it("front 가 없으면 기존 순서", () => {
    expect(orderWarmTasks(input, new Set(), idx).map(warmTaskKey)).toEqual(input.map(warmTaskKey));
  });
});

describe("warmFrontKeys", () => {
  const label = (d: number) => `${d - 1}박${d}일`;
  const targets = [t("경주", 3), t("제주", 3), t("부산", 2), t("오사카", 3)];
  const lm = {
    "경주/2박3일": { fetchFailed: true, dictSize: 6, placedDict: [] as string[] },
    "제주/2박3일": { fetchFailed: false, dictSize: 6, placedDict: ["성산일출봉"] },
    "부산/1박2일": { fetchFailed: false, dictSize: 5, placedDict: [] as string[] }, // 가드로 저장 건너뜀
    "오사카/2박3일": { fetchFailed: false, dictSize: 0, placedDict: [] as string[] }, // 사전 없는 지역은 해당 없음
  };
  it("① 조회 실패·대표 명소 0곳 코스", () => {
    expect([...warmFrontKeys(targets, lm, label)].sort()).toEqual(["경주/3", "부산/2"]);
  });
  it("② 지난 워밍 대상이었는데 처리 목록에 없던 코스", () => {
    const keys = warmFrontKeys(targets, null, label, { targets: ["경주/3", "제주/3", "오사카/3"], processed: ["오사카/3"] });
    expect([...keys].sort()).toEqual(["경주/3", "제주/3"]);
  });
  it("지난 대상 기록이 없으면 ② 는 비움(배포 직후)", () => {
    expect(warmFrontKeys(targets, null, label, { processed: ["오사카/3"] }).size).toBe(0);
    expect(warmFrontKeys(targets, null, label, null).size).toBe(0);
  });
});

describe("selectWarmTargets — 변경 없음", () => {
  it("국내는 항상, 해외는 방문 있을 때만", () => {
    const all = [t("경주", 3), t("오사카", 3), t("도쿄", 3)];
    const out = selectWarmTargets(all, new Set(["도쿄/3"]), (r) => r !== "경주");
    expect(out.map(warmTaskKey)).toEqual(["경주/3", "도쿄/3"]);
  });
});

describe("unsavedSummary · cappedSummary — 저장 안 된 코스·상한 밀림 이름 (2026-12-20)", () => {
  it("저장됨이면 붙지 않는다", () => {
    expect(unsavedSummary([{ region: "다낭", days: 4, ok: true, saved: true }])).toBe("");
    expect(unsavedSummary([{ region: "세부", days: 4, ok: false }, { region: "다낭", days: 4, ok: true }])).toBe("");
  });
  it("미저장은 이름과 이유, 최대 3건", () => {
    expect(unsavedSummary([{ region: "다낭", days: 4, ok: true, saved: false, unsavedReason: "landmark" }])).toBe(" · 미저장 다낭4일(landmark)");
    const four = ["a", "b", "c", "d"].map((region) => ({ region, days: 2, ok: true, saved: false, unsavedReason: "beach" }));
    expect(unsavedSummary(four)).toBe(" · 미저장 a2일(beach), b2일(beach), c2일(beach)");
    expect(unsavedSummary([{ region: "x", days: 1, ok: true, saved: false }])).toBe(" · 미저장 x1일(unknown)");
  });
  it("상한 밀림은 처리 안 된 색인 코스 이름만", () => {
    const ordered = [{ region: "다낭", days: 4 }, { region: "경주", days: 3 }];
    expect(cappedSummary(ordered, [{ region: "다낭", days: 4 }])).toBe(" · 상한 밀림 경주3일");
    expect(cappedSummary(ordered, ordered)).toBe("");
  });
});

describe("orderWarmTasks — 저장된 부실본(degradedKeys)은 missing 바로 다음", () => {
  const idx = new Set(["오사카/3", "삿포로/4", "도쿄/3", "제주/3", "세부/4"]);
  it("missing → 부실본 → 만료 임박 → 계절 → 나머지", () => {
    const input = [t("오사카", 3), t("제주", 3), t("삿포로", 4), t("도쿄", 3), t("세부", 4)];
    const order = orderWarmTasks(input, new Set(["세부/4"]), idx, new Set(["도쿄/3"]), new Set(["삿포로/4"]), undefined, new Set(["제주/3"]));
    expect(order.map(warmTaskKey)).toEqual(["세부/4", "제주/3", "도쿄/3", "삿포로/4", "오사카/3"]);
  });
  it("degradedKeys 가 없으면 기존 순서", () => {
    const input = [t("오사카", 3), t("제주", 3)];
    expect(orderWarmTasks(input, new Set(), idx).map(warmTaskKey)).toEqual(["오사카/3", "제주/3"]);
  });
  it("가장 최근에 저장돼 맨 뒤로 밀리던 제주가 부실본이면 앞으로 온다", () => {
    const input = [t("오사카", 3), t("도쿄", 3), t("제주", 3)];
    expect(orderWarmTasks(input, new Set(), idx, undefined, undefined, undefined, new Set(["제주/3"])).map(warmTaskKey)).toEqual(["제주/3", "오사카/3", "도쿄/3"]);
  });
});
