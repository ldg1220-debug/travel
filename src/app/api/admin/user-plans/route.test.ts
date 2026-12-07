import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ email: "other@example.com" as string | null, query: vi.fn() }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { email: state.email } }) }));
vi.mock("@/lib/server/db", () => ({ pool: { query: state.query } }));

import { GET, USER_PLANS_SQL } from "./route";

const row = {
  userId: 7, joinedAt: new Date("2026-10-03T00:00:00Z"), origin: "copy", sourceReviewId: 3, sourceItineraryId: null, sourceIsContent: false,
  hasLinkedReview: false, region: "domestic", createdAt: new Date("2026-12-01T00:00:00Z"), updatedAt: new Date("2026-12-02T00:00:00Z"),
  placeCount: 4, datedCount: 4, dayNumberCount: 0, distinctDates: 2, maxDayNumber: 0, lastDate: "2027-01-02",
};

beforeEach(() => {
  state.query.mockReset();
  state.query.mockImplementation(async (sql: string) => (sql.includes("count(*)::int as n from users") ? { rows: [{ n: 3 }] } : { rows: [row] }));
});

describe("GET /api/admin/user-plans", () => {
  it("루트 관리자가 아니면 403 이고 DB 를 건드리지 않는다", async () => {
    const res = await GET();
    expect(res.status).toBe(403);
    expect(state.query).not.toHaveBeenCalled();
  });

  it("루트 관리자는 회원번호·숫자만 받는다(닉네임·이메일·제목·장소 이름 없음)", async () => {
    state.email = "ldg1220@naver.com";
    const res = await GET();
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    expect(text).toContain('"userId":7');
    for (const k of ["nickname", "email", "title", "name", "image"]) expect(text.toLowerCase()).not.toContain(`"${k}"`);
  });

  it("SQL 은 읽기 전용이고 개인 식별·내용 컬럼을 읽지 않는다", () => {
    expect(USER_PLANS_SQL.trim().toLowerCase().startsWith("select")).toBe(true);
    expect(USER_PLANS_SQL).not.toMatch(/\b(insert|update|delete|alter|drop)\b/i);
    expect(USER_PLANS_SQL).not.toMatch(/\b(nickname|email|title)\b/i);
    expect(USER_PLANS_SQL).not.toContain("displayName");
  });
});
