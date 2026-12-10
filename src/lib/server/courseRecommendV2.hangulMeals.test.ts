import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Place } from "@/lib/types";

const pools = new Map<string, Place[]>();
vi.mock("@/lib/server/db", () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock("./courseRecommend", async () => {
  const actual = await vi.importActual<typeof import("./courseRecommend")>("./courseRecommend");
  return { ...actual, fetchSlotCandidates: vi.fn(async (_s: string, _c: string, slot: { key: string }) => pools.get(slot.key) ?? []) };
});

import { generateCourseV2 } from "./courseRecommendV2";

const food = (id: string, name: string, lat: number, lng: number, rank: number, nativeName?: string): Place => ({
  id, placeId: id, name, nativeName, category: "restaurant", color: "#000", icon: "pin", lat, lng, searchRank: rank, rating: 4.5, reviewCount: 500,
} as Place);

describe("generateCourseV2 — 해외 식사 첫 고르기 한글 우선(작업지시서 2026-12-11)", () => {
  beforeEach(() => pools.clear());
  const run = async (prefer: boolean) => {
    const lunch = [
      food("en", "Olive Kitchen - Khaosan", 13.7600, 100.4970, 0), // 가장 가깝고 인기 높은 영문
      food("han", "吟鮮熱炒食堂", 13.7601, 100.4971, 1), // 한자만
      food("ko1", "쏨땀 누아", 13.7650, 100.4990, 2),
      food("ko2", "팟타이 티피", 13.7660, 100.4995, 3),
    ];
    pools.set("lunch", lunch);
    pools.set("dinner", lunch);
    const r = await generateCourseV2("overseas", "방콕", "balanced", 30, { skipLlm: true, ...(prefer ? { preferHangulMeals: { region: "방콕" } } : {}) });
    return r.course.filter((s) => s.meal).map((s) => s.name);
  };

  it("한글 후보가 있으면 영문·한자만 이름은 식사로 뽑히지 않는다", async () => {
    const names = await run(true);
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((n) => /[가-힣]/.test(n))).toBe(true);
  });

  it("한글 후보가 하나도 없어도 식사 칸은 비지 않는다(영문·한자 후보 사용)", async () => {
    pools.set("lunch", [food("en", "Olive Kitchen", 13.76, 100.497, 0), food("han", "吟鮮熱炒食堂", 13.7601, 100.4971, 1)]);
    pools.set("dinner", pools.get("lunch")!);
    const r = await generateCourseV2("overseas", "방콕", "balanced", 30, { skipLlm: true, preferHangulMeals: { region: "방콕" } });
    expect(r.course.some((s) => s.meal)).toBe(true);
  });
});
