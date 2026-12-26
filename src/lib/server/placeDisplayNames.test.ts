import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { resolveKoreanNames, displaySpot, applyDisplayNamesStale } from "./placeDisplayNames";
import { displayNameBlockKey, displayNameCounterKey, displayNameFailedDetailKey, getDisplayNameHealth } from "./displayNameStats";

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
    if (q.includes("from place_candidate_cache") && q.includes(" like ")) {
      const prefix = String(params[0]).replace(/%$/, "");
      return { rows: [...cache.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({ cache_key: k, payload: cache.get(k) })) };
    }
    if (q.includes("from place_candidate_cache")) {
      const keys = Array.isArray(params[0]) ? (params[0] as string[]) : [params[0] as string];
      return { rows: keys.filter((k) => cache.has(k)).map((k) => ({ cache_key: k, payload: cache.get(k) })) };
    }
    return { rows: [] };
  });
});

const detailCount = (d: string) => Number(cache.get(displayNameFailedDetailKey(d))?.count ?? 0);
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
    fetchMock.mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(count("failed")).toBe(1);
    expect(detailCount("timeout")).toBe(1);
  });
  it("그 밖의 네트워크 오류 → failed/network", async () => {
    fetchMock.mockRejectedValueOnce(new Error("boom"));
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(detailCount("network")).toBe(1);
  });
  it("응답 해석 실패 → failed/parse", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ content: [{ text: "no json here" }] }) });
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(count("failed")).toBe(1);
    expect(detailCount("parse")).toBe(1);
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => { throw new SyntaxError("bad"); } });
    await resolveKoreanNames([{ placeId: PID_B, name: "Other Cafe" }]);
    expect(detailCount("parse")).toBe(2);
  });
  it("HTTP 오류 → failed", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 529 });
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(count("failed")).toBe(1);
    expect(detailCount("http:529:unknown")).toBe(1);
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
  it("실패한 placeId 는 1시간 안에는 재호출 안 함", async () => {
    fetchMock.mockRejectedValueOnce(new Error("boom"));
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    await resolveKoreanNames([{ placeId: PID_A, name: "Some Cafe" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  describe("실패는 1시간 뒤 재호출 · 하루 3번 상한", () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-19T00:00:00Z")); }); // 09:00 KST
    afterEach(() => vi.useRealTimers());
    const item = [{ placeId: PID_A, name: "Koren bbq bar MYEONDAN" }];
    it("1시간 뒤 다시 불러 한글로 저장", async () => {
      fetchMock.mockResolvedValueOnce({ ok: false, status: 529 });
      await resolveKoreanNames(item);
      vi.setSystemTime(new Date("2026-12-19T00:59:00Z"));
      await resolveKoreanNames(item);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.setSystemTime(new Date("2026-12-19T01:01:00Z"));
      fetchMock.mockResolvedValueOnce(llm([{ i: 0, ko: "코렌 바비큐 바 면단" }]));
      const out = await resolveKoreanNames(item);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(out.get(PID_A)).toBe("코렌 바비큐 바 면단");
      expect(saved.get(PID_A)).toBe("코렌 바비큐 바 면단");
    });
    it("하루 3번까지만 — 4번째는 시간이 지나도 부르지 않음", async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 500 });
      for (let h = 0; h < 5; h++) {
        vi.setSystemTime(new Date(Date.UTC(2026, 11, 19, 0, h * 61)));
        await resolveKoreanNames(item);
      }
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
    it("다음 날에는 횟수가 다시 시작", async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 500 });
      for (let h = 0; h < 3; h++) {
        vi.setSystemTime(new Date(Date.UTC(2026, 11, 19, 0, h * 61)));
        await resolveKoreanNames(item);
      }
      vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
      await resolveKoreanNames(item);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });
    it("거절(rejected)은 시간이 지나도 그날은 재호출 없음", async () => {
      fetchMock.mockResolvedValueOnce(llm([{ i: 0, ko: "Koren bbq bar MYEONDAN" }]));
      await resolveKoreanNames(item);
      vi.setSystemTime(new Date("2026-12-19T05:00:00Z"));
      await resolveKoreanNames(item);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    it("until·count 없는 옛 failed 차단 행은 바로 다시 부른다", async () => {
      cache.set(displayNameBlockKey(PID_A), { reason: "failed" });
      fetchMock.mockResolvedValueOnce(llm([{ i: 0, ko: "코렌 바비큐 바 면단" }]));
      await resolveKoreanNames(item);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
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
    expect(h?.failedDetail).toEqual({});
  });
  it("failed 는 하위 사유 건수와 최근 목록 detail 에 나온다", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 529 });
    await resolveKoreanNames([{ placeId: PID_A, name: "Koren bbq bar MYEONDAN" }]);
    const h = await getDisplayNameHealth();
    expect(h?.failedDetail).toEqual({ "http:529:unknown": 1 });
    expect(h?.recentMisses).toEqual([{ name: "Koren bbq bar MYEONDAN", reason: "failed", detail: "http:529:unknown" }]);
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

describe("displaySpot — 저장된 한글 표기에도 음역 바로잡기(지시서 2026-12-27)", () => {
  it("영문 원래 이름 + 저장된 ko 가 잘못된 음역이면 바로잡고 원문은 originalName", () => {
    const s = displaySpot({ name: "Koren bbq bar MYEONDAN", originalName: undefined }, "코렌 비비큐 바 명단");
    expect(s.name).toBe("명단 바베큐바");
    expect(s.originalName).toBe("Koren bbq bar MYEONDAN");
  });
});

describe("applyDisplayNamesStale — 지시서 2026-12-20 #751 (TTL 지난 저장본 표시)", () => {
  const spot = (name: string, placeId = PID_A) => ({ name, placeId }) as unknown as import("./courseBrief").CourseBriefSpot;

  it("저장본(stale)으로 보여줄 때도 사전 별칭 영문 이름을 한글 대표 이름으로 바꾸고 원문은 originalName 에 둔다(LLM 호출 없음)", async () => {
    const out = await applyDisplayNamesStale({ region: "다낭", spots: [spot("Dragon Bridge"), spot("린응사", PID_B)] });
    expect(out.spots[0]).toMatchObject({ name: "드래곤 브리지", originalName: "Dragon Bridge", placeId: PID_A });
    expect(out.spots[1].name).toBe("린응사");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("다른 지역에서는 바꾸지 않는다", async () => {
    const out = await applyDisplayNamesStale({ region: "도쿄", spots: [spot("Dragon Bridge")] });
    expect(out.spots[0].name).toBe("Dragon Bridge");
  });

  it("저장분 조회가 실패해도 사전 한글 이름은 적용한다", async () => {
    queryMock.mockImplementation(async () => { throw new Error("db down"); });
    const out = await applyDisplayNamesStale({ region: "다낭", spots: [spot("Dragon Bridge")] });
    expect(out.spots[0].name).toBe("드래곤 브리지");
  });

  it("예전에 저장된 음역이 있어도 확인 표기 사전이 우선이다 — 코스 상세와 같은 이름 (2026-12-22 #776)", async () => {
    saved.set(PID_A, "퍼 삭 하노이");
    saved.set(PID_B, "인성원");
    const out = await applyDisplayNamesStale({ region: "하노이", spots: [spot("Phố Sách Hà Nội"), spot("鄰聖苑", PID_B)] });
    expect(out.spots[0].name).toBe("하노이 책거리");
    expect(out.spots[1].name).toBe("인성원");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
