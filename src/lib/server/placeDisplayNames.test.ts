import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { resolveKoreanNames, displaySpot } from "./placeDisplayNames";
import { displayNameBlockKey, displayNameCounterKey, getDisplayNameHealth } from "./displayNameStats";

const PID_A = "ChIJ_aaaaaaaaaaaaaaaaaaaa";
const PID_B = "ChIJ_bbbbbbbbbbbbbbbbbbbb";
const fetchMock = vi.fn();
const llm = (names: { i: number; ko: string }[]) => ({ ok: true, json: async () => ({ content: [{ text: JSON.stringify({ names }) }] }) });

/** place_candidate_cache 를 흉내 내는 메모리 저장소 + place_display_names. */
let cache: Map<string, Record<string, unknown>>;
let saved: Map<string, string>;
beforeEach(() => {
  cache = new Map();
  saved = new Map();
  queryMock.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("LLM_API_KEY", "test-key");
  vi.spyOn(console, "error").mockImplementation(() => {});
  queryMock.mockImplementation(async (sql: string, params: unknown[]) => {
    const q = String(sql);
    if (q.includes("from place_display_names")) {
      const ids = params[0] as string[];
      return { rows: ids.filter((i) => saved.has(i)).map((i) => ({ place_id: i, name_ko: saved.get(i) })) };
    }
    if (q.includes("insert into place_display_names")) { saved.set(params[0] as string, params[1] as string); return { rows: [] }; }
    if (q.includes("jsonb_build_object('count'")) {
      const key = params[0] as string;
      const cur = Number((cache.get(key)?.count as number | undefined) ?? 0);
      cache.set(key, { count: cur + Number(params[1]) });
      return { rows: [] };
    }
    if (q.includes("insert into place_candidate_cache")) { cache.set(params[0] as string, JSON.parse(params[1] as string)); return { rows: [] }; }
    if (q.includes("from place_candidate_cache")) {
      const keys = Array.isArray(params[0]) ? (params[0] as string[]) : [params[0] as string];
      return { rows: keys.filter((k) => cache.has(k)).map((k) => ({ cache_key: k, payload: cache.get(k) })) };
    }
    return { rows: [] };
  });
});

const count = (r: "reused" | "saved" | "rejected" | "failed" | "notLive") => Number(cache.get(displayNameCounterKey(r))?.count ?? 0);

describe("resolveKoreanNames — 사유별 카운트", () => {
  it("새로 저장 · 저장분 재사용", async () => {
    fetchMock.mockResolvedValueOnce(llm([{ i: 0, ko: "호앙스 레스토랑" }]));
    await resolveKoreanNames([{ placeId: PID_A, name: "Hoang's Restaurant" }]);
    expect(count("saved")).toBe(1);
    expect(saved.get(PID_A)).toBe("호앙스 레스토랑");
    const again = await resolveKoreanNames([{ placeId: PID_A, name: "Hoang's Restaurant" }]);
    expect(again.get(PID_A)).toBe("호앙스 레스토랑");
    expect(count("reused")).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("모델이 한글 없는 값 반환 → rejected, 저장 안 함", async () => {
    fetchMock.mockResolvedValueOnce(llm([{ i: 0, ko: "Some Cafe" }]));
    const out = await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(out.has(PID_A)).toBe(false);
    expect(count("rejected")).toBe(1);
    expect(saved.size).toBe(0);
  });
  it("호출 실패·시간초과 → failed", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(count("failed")).toBe(1);
  });
  it("HTTP 오류 → failed", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 529 });
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(count("failed")).toBe(1);
  });
  it("live placeId 아님 → notLive(호출 없음)", async () => {
    await resolveKoreanNames([{ placeId: "local-1", name: "Some Cafe" }]);
    expect(count("notLive")).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("사전 이름은 호출하지 않는다", async () => {
    await resolveKoreanNames([{ placeId: PID_A, name: "Tanukikoji Shopping Street" }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("같은 날 재호출 차단", () => {
  it("거절된 placeId 는 같은 날 다시 LLM 을 부르지 않는다(다른 placeId 는 부른다)", async () => {
    fetchMock.mockResolvedValueOnce(llm([{ i: 0, ko: "Some Cafe" }]));
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(cache.has(displayNameBlockKey(PID_A))).toBe(true);
    fetchMock.mockResolvedValueOnce(llm([{ i: 0, ko: "다른 카페" }]));
    const out = await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }, { placeId: PID_B, name: "Other Cafe" }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = JSON.parse((fetchMock.mock.calls[1][1] as { body: string }).body).messages[0].content as string;
    expect(body).toContain("Other Cafe");
    expect(body).not.toContain("0: Some Cafe");
    expect(out.has(PID_A)).toBe(false);
    expect(out.get(PID_B)).toBe("다른 카페");
  });
  it("실패한 placeId 도 같은 날 재호출 안 함", async () => {
    fetchMock.mockRejectedValueOnce(new Error("boom"));
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("다음 날(KST)에는 다시 부른다", async () => {
    const tomorrow = new Date(Date.now() + 36 * 3600_000);
    expect(displayNameBlockKey(PID_A, tomorrow)).not.toBe(displayNameBlockKey(PID_A));
  });
});

describe("health — 오늘 건수 + 못 만든 이름", () => {
  it("사유별 건수와 최근 못 만든 이름(최대 10개)", async () => {
    fetchMock.mockResolvedValueOnce(llm([{ i: 0, ko: "Some Cafe" }]));
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }, { placeId: "local-1", name: "Local Place" }]);
    const h = await getDisplayNameHealth();
    expect(h?.today).toEqual({ reused: 0, saved: 0, rejected: 1, failed: 0, notLive: 1 });
    expect(h?.recentMisses).toEqual(expect.arrayContaining([{ name: "Some Cafe", reason: "rejected" }, { name: "Local Place", reason: "notLive" }]));
  });
  it("최대 10개만 남긴다", async () => {
    const items = Array.from({ length: 14 }, (_, i) => ({ placeId: `local-${i}`, name: `Place ${String.fromCharCode(65 + i)}` }));
    await resolveKoreanNames(items);
    const h = await getDisplayNameHealth();
    expect(h?.recentMisses).toHaveLength(10);
  });
});

describe("색인 코스 4곳 표시 결과", () => {
  const cases: [string, string][] = [
    ["Tanukikoji Shopping Street", "타누키코지 상점가"],
    ["WHITE DRAGON Cafe & Bistro (All Day Breakfast)", "화이트 드래곤 카페 & 비스트로"],
    ["Dream Beans Coffee Roastery", "드림 빈스 커피 로스터리"],
    ["Bacha Coffee Taipei 101", "바샤 커피 타이베이 101"],
  ];
  it.each(cases)("%s → 한글 표시 + 원문은 originalName", (en, ko) => {
    const s = displaySpot({ name: en, originalName: undefined }, undefined);
    expect(s.name).toBe(ko);
    expect(s.originalName).toBe(en);
  });
});
