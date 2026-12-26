import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { getMapsUsage, releaseMapsOp, reserveMapsOp, runWithSearchCaller, searchCallerDayKey, searchDistinctDayKey, searchQueryDayKey } from "./mapsBudget";

// 인메모리 가짜 DB — mapsBudget.test.ts 의 fakeStore 에 검색어 표식(insert … do nothing / delete)을 더했다.
function fakeStore(initial: Record<string, number> = {}) {
  const store = new Map<string, number>(Object.entries(initial));
  queryMock.mockImplementation(async (sql: string, params: unknown[]) => {
    if (!params) return { rows: [] };
    const key = params[0] as string;
    if (/^\s*select/i.test(sql)) return store.has(key) ? { rows: [{ n: store.get(key) }] } : { rows: [] };
    if (/^\s*delete/i.test(sql)) {
      store.delete(key);
      return { rows: [] };
    }
    if (/do nothing/i.test(sql)) {
      if (store.has(key)) return { rows: [] };
      store.set(key, 0);
      return { rows: [{ cache_key: key }] };
    }
    if (/returning/i.test(sql)) {
      const limit = params[1] as number;
      const cur = store.get(key) ?? 0;
      if (cur >= limit) return { rows: [] };
      store.set(key, cur + 1);
      return { rows: [{ n: cur + 1 }] };
    }
    if (/greatest/i.test(sql)) {
      store.set(key, Math.max((store.get(key) ?? 0) + (params[1] as number), 0));
      return { rows: [] };
    }
    store.set(key, store.get(key) ?? 1);
    return { rows: [] };
  });
  return store;
}
const NOW = new Date("2026-10-15T15:00:00Z");
const HASH = "abcdef0123456789";

describe("검색 호출자 계측(작업지시서 2026-12-26, Codex #822 후속)", () => {
  beforeEach(() => queryMock.mockReset());

  it("예약 성공이면 호출자 칸과 서로 다른 검색어 수가 오른다", async () => {
    const store = fakeStore();
    await runWithSearchCaller({ caller: "none", queryHash: HASH }, async () => {
      expect((await reserveMapsOp("text-pro", NOW)).allowed).toBe(true);
    });
    expect(store.get(searchCallerDayKey("text-pro", "none", NOW))).toBe(1);
    expect(store.get(searchDistinctDayKey(NOW))).toBe(1);
    expect(store.has(searchQueryDayKey(HASH, NOW))).toBe(true);
  });

  it("같은 요청이 text-pro·text-enterprise 를 둘 다 불러도 검색어는 한 번만 센다", async () => {
    const store = fakeStore();
    await runWithSearchCaller({ caller: "same-origin", queryHash: HASH }, async () => {
      await reserveMapsOp("text-enterprise", NOW);
      await reserveMapsOp("text-pro", NOW);
    });
    expect(store.get(searchCallerDayKey("text-enterprise", "same-origin", NOW))).toBe(1);
    expect(store.get(searchCallerDayKey("text-pro", "same-origin", NOW))).toBe(1);
    expect(store.get(searchDistinctDayKey(NOW))).toBe(1);
  });

  it("다른 요청이 같은 검색어를 또 불러도 서로 다른 검색어 수는 그대로", async () => {
    const store = fakeStore();
    for (let i = 0; i < 2; i++) await runWithSearchCaller({ caller: "cross-site", queryHash: HASH }, () => reserveMapsOp("text-pro", NOW));
    expect(store.get(searchCallerDayKey("text-pro", "cross-site", NOW))).toBe(2);
    expect(store.get(searchDistinctDayKey(NOW))).toBe(1);
  });

  it("예약이 거절되면(한도) 아무 칸도 오르지 않는다", async () => {
    vi.stubEnv("MAPS_BUDGET_OVERRIDE", '{"text-pro":0}');
    const store = fakeStore();
    await runWithSearchCaller({ caller: "none", queryHash: HASH }, async () => {
      expect((await reserveMapsOp("text-pro", NOW)).allowed).toBe(false);
    });
    expect(store.get(searchCallerDayKey("text-pro", "none", NOW))).toBeUndefined();
    expect(store.get(searchDistinctDayKey(NOW))).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it("Google 실패로 되돌리면 호출자 칸·검색어 수·표식도 되돌린다", async () => {
    const store = fakeStore();
    await runWithSearchCaller({ caller: "none", queryHash: HASH }, async () => {
      await reserveMapsOp("text-pro", NOW);
      await releaseMapsOp("text-pro", NOW);
    });
    expect(store.get(searchCallerDayKey("text-pro", "none", NOW))).toBe(0);
    expect(store.get(searchDistinctDayKey(NOW))).toBe(0);
    expect(store.has(searchQueryDayKey(HASH, NOW))).toBe(false);
  });

  it("두 SKU 중 하나만 실패하면 검색어 수는 남긴다", async () => {
    const store = fakeStore();
    await runWithSearchCaller({ caller: "same-origin", queryHash: HASH }, async () => {
      await reserveMapsOp("text-enterprise", NOW);
      await reserveMapsOp("text-pro", NOW);
      await releaseMapsOp("text-enterprise", NOW);
    });
    expect(store.get(searchDistinctDayKey(NOW))).toBe(1);
    expect(store.has(searchQueryDayKey(HASH, NOW))).toBe(true);
  });

  it("다른 요청이 먼저 센 검색어는 이 요청이 실패해도 지우지 않는다", async () => {
    const store = fakeStore();
    await runWithSearchCaller({ caller: "same-origin", queryHash: HASH }, () => reserveMapsOp("text-pro", NOW));
    await runWithSearchCaller({ caller: "none", queryHash: HASH }, async () => {
      await reserveMapsOp("text-pro", NOW);
      await releaseMapsOp("text-pro", NOW);
    });
    expect(store.get(searchDistinctDayKey(NOW))).toBe(1);
    expect(store.has(searchQueryDayKey(HASH, NOW))).toBe(true);
  });

  it("검색 라우트 밖(문맥 없음) 호출은 호출자 칸을 쓰지 않는다", async () => {
    const store = fakeStore();
    await reserveMapsOp("text-pro", NOW);
    expect([...store.keys()].some((k) => k.startsWith("maps-ops-day-caller:") || k.startsWith("maps-search-"))).toBe(false);
  });

  it("health 용 getMapsUsage 가 세 칸과 서로 다른 검색어 수를 읽는다", async () => {
    fakeStore({ [searchCallerDayKey("text-pro", "same-origin", NOW)]: 3, [searchCallerDayKey("text-pro", "none", NOW)]: 5, [searchDistinctDayKey(NOW)]: 4 });
    const usage = await getMapsUsage(NOW);
    expect(usage["text-pro"].searchCallersToday).toMatchObject({ "same-origin": 3, none: 5 });
    expect(usage.searchDistinctQueriesToday).toBe(4);
  });
});
