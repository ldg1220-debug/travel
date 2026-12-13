import { describe, expect, it } from "vitest";
import { pickOpeningDate, pickScheduleDefaultDate } from "./plannerDefaultDate";

const today = "2026-12-13";
const it1 = (date: string, dayNumber?: number) => ({ date, dayNumber });

describe("pickScheduleDefaultDate", () => {
  it("2월 장소만 있는 계획 → 2월", () => {
    expect(pickScheduleDefaultDate({ items: [it1("2027-02-05"), it1("2027-02-07")], activeDate: today, today })).toBe("2027-02-05");
  });
  it("마지막으로 넣은 날짜를 기억", () => {
    expect(pickScheduleDefaultDate({ items: [it1("2027-02-05")], activeDate: today, today, lastAddedDate: "2027-02-06" })).toBe("2027-02-06");
  });
  it("보고 있는 날에 일정이 있으면 그 날", () => {
    expect(pickScheduleDefaultDate({ items: [it1("2027-02-05"), it1("2027-02-07")], activeDate: "2027-02-07", today })).toBe("2027-02-07");
  });
  it("장소 없는 새 계획은 activeDate(오늘)", () => {
    expect(pickScheduleDefaultDate({ items: [], activeDate: today, today })).toBe(today);
  });
  it("날짜 미정 계획은 기존 동작", () => {
    expect(pickScheduleDefaultDate({ items: [it1("2027-02-05", 1)], activeDate: today, today, lastAddedDate: "2027-02-06" })).toBe(today);
  });
  it("지난 날짜만 있으면 마지막 장소 날짜", () => {
    expect(pickScheduleDefaultDate({ items: [it1("2026-11-01"), it1("2026-11-03")], activeDate: today, today })).toBe("2026-11-03");
  });
});

describe("pickOpeningDate", () => {
  it("오늘 일정 없고 미래 장소 있으면 가장 이른 장소 날짜", () => {
    expect(pickOpeningDate({ items: [it1("2027-02-05")], activeDate: "2026-12-01", today })).toBe("2027-02-05");
    expect(pickOpeningDate({ items: [it1("2027-02-05")], activeDate: today, today })).toBe("2027-02-05");
  });
  it("오늘 일정이 있으면 오늘", () => {
    expect(pickOpeningDate({ items: [it1(today), it1("2027-02-05")], activeDate: "2026-12-01", today })).toBe(today);
  });
  it("장소 없으면 과거 activeDate 만 오늘로", () => {
    expect(pickOpeningDate({ items: [], activeDate: "2026-12-01", today })).toBe(today);
    expect(pickOpeningDate({ items: [], activeDate: today, today })).toBeNull();
  });
  it("미래 activeDate 는 그대로", () => {
    expect(pickOpeningDate({ items: [it1("2027-02-05")], activeDate: "2027-02-06", today })).toBeNull();
  });
  it("날짜 미정 계획은 기존 동작", () => {
    expect(pickOpeningDate({ items: [it1("2027-02-05", 1)], activeDate: "2026-12-01", today })).toBe(today);
  });
});
