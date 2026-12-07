import { describe, expect, it, vi } from "vitest";
import { orderWarmTasks, usesFullDailyShare, warmTaskKey, withTransientRetry } from "./warmPlan";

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

describe("usesFullDailyShare — missing 색인 코스만 오늘 상한 100%", () => {
  it("missing 이면 true, 아니면 false", () => {
    const missing = new Set(["세부/4"]);
    expect(usesFullDailyShare(t("세부", 4), missing)).toBe(true);
    expect(usesFullDailyShare(t("도쿄", 3), missing)).toBe(false);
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
