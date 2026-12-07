import { describe, expect, it } from "vitest";
import { buildDistribution, buildUserPlansResponse, classifyOrigin, classifyPurpose, dominantPurpose, hasFixedDates, planDays, type PlanFacts } from "./adminUserPlans";

const TODAY = "2026-12-07";
const base: PlanFacts = {
  origin: null, sourceReviewId: null, sourceItineraryId: null, sourceIsContent: false, hasLinkedReview: false,
  region: "domestic", placeCount: 3, datedCount: 0, dayNumberCount: 3, distinctDates: 0, maxDayNumber: 2, lastDate: null,
  createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-05T00:00:00.000Z",
};
const plan = (o: Partial<PlanFacts>): PlanFacts => ({ ...base, ...o });

describe("classifyOrigin — 만든 방식 4종", () => {
  it("후기 담기", () => expect(classifyOrigin(plan({ origin: "copy", sourceReviewId: 1 }))).toBe("review"));
  it("코스 담기", () => expect(classifyOrigin(plan({ origin: "copy", sourceItineraryId: 2, sourceIsContent: true }))).toBe("course"));
  it("공유 링크 담기(원본이 코스가 아님·원본 없음)", () => {
    expect(classifyOrigin(plan({ origin: "copy", sourceItineraryId: 2, sourceIsContent: false }))).toBe("link");
    expect(classifyOrigin(plan({ origin: "copy" }))).toBe("link");
  });
  it("직접 만듦 또는 기록 전", () => expect(classifyOrigin(plan({ origin: null }))).toBe("own"));
});

describe("hasFixedDates · planDays", () => {
  it("모든 항목에 date, dayNumber 없음 → 날짜 정함", () => expect(hasFixedDates(plan({ datedCount: 3, dayNumberCount: 0 }))).toBe(true));
  it("dayNumber 가 있거나 date 가 빠진 항목이 있으면 아님", () => {
    expect(hasFixedDates(plan({ datedCount: 3, dayNumberCount: 1 }))).toBe(false);
    expect(hasFixedDates(plan({ datedCount: 2, dayNumberCount: 0 }))).toBe(false);
    expect(hasFixedDates(plan({ placeCount: 0, datedCount: 0, dayNumberCount: 0 }))).toBe(false);
  });
  it("일수: 날짜 계획은 서로 다른 날짜 수, 아니면 dayNumber 최대값", () => {
    expect(planDays(plan({ datedCount: 3, dayNumberCount: 0, distinctDates: 2 }))).toBe(2);
    expect(planDays(plan({ maxDayNumber: 4 }))).toBe(4);
  });
});

describe("classifyPurpose — 용도 추정 4종", () => {
  it("실제 여행 준비: 날짜 정함", () => expect(classifyPurpose(plan({ datedCount: 3, dayNumberCount: 0, lastDate: "2027-01-10" }), TODAY)).toBe("prep"));
  it("실제 여행 준비: 직접 만들고 5곳 이상", () => expect(classifyPurpose(plan({ placeCount: 5 }), TODAY)).toBe("prep"));
  it("직접 만들었어도 4곳이면 분류 없음", () => expect(classifyPurpose(plan({ placeCount: 4 }), TODAY)).toBeNull());
  it("구경·보관: 담기 + 10분 이내", () => {
    const p = plan({ origin: "copy", sourceItineraryId: 2, sourceIsContent: true, createdAt: "2026-12-05T00:00:00.000Z", updatedAt: "2026-12-05T00:09:00.000Z" });
    expect(classifyPurpose(p, TODAY)).toBe("browse");
    expect(classifyPurpose({ ...p, updatedAt: "2026-12-05T00:11:00.000Z" }, TODAY)).toBeNull();
  });
  it("함께 계획: 공유 링크 담기", () => expect(classifyPurpose(plan({ origin: "copy" }), TODAY)).toBe("together"));
  it("기록용: 지난 날짜 + 후기 담기 / 연결된 후기", () => {
    const past = { datedCount: 3, dayNumberCount: 0, lastDate: "2026-11-01" };
    expect(classifyPurpose(plan({ ...past, origin: "copy", sourceReviewId: 1 }), TODAY)).toBe("record");
    expect(classifyPurpose(plan({ ...past, hasLinkedReview: true }), TODAY)).toBe("record");
    expect(classifyPurpose(plan({ ...past }), TODAY)).toBe("prep"); // 후기 없으면 기록용 생략
  });
  it("대표 용도 = 가장 많은 분류, 없으면 null", () => {
    const a = plan({ placeCount: 5 });
    expect(dominantPurpose([a, a, plan({ origin: "copy" })], TODAY)).toBe("prep");
    expect(dominantPurpose([plan({ placeCount: 2 })], TODAY)).toBeNull();
  });
});

describe("분포 · 응답", () => {
  it("0개 사용자 포함 분포", () => expect(buildDistribution([0, 0, 1, 2, 3, 4, 9])).toEqual({ zero: 2, one: 1, twoToThree: 2, fourPlus: 2 }));
  it("가입자 중 계획 없는 사람은 0개로 센다", () => {
    const now = new Date("2026-12-07T00:00:00Z");
    const r = buildUserPlansResponse([{ userId: 7, joinedAt: "2026-10-03T00:00:00.000Z", plan: plan({}) }], 5, TODAY, now);
    expect(r.summary).toMatchObject({ usersWithPlans: 1, totalUsers: 5, avgPlansPerOwner: 1, editedLast30Days: 1 });
    expect(r.summary.distribution).toEqual({ zero: 4, one: 1, twoToThree: 0, fourPlus: 0 });
    expect(r.users[0].joinedMonth).toBe("2026-10");
  });
});
