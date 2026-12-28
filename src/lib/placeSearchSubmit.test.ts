import { describe, expect, it, vi } from "vitest";
import { SEARCH_BUTTON_CLASS, SEARCH_INPUT_TEXT_CLASS, searchHint, isSubmitKey, isSubmittableQuery, SearchSubmitGate, submitKey, suggestPlaceSearches } from "./placeSearchSubmit";
import { liveSearchReady } from "./liveSearchReady";

// 작업지시서 2026-12-27 — 검색은 제출할 때만.
describe("제출 규칙", () => {
  it("엔터만 제출 — 조합 중 엔터와 다른 키는 제출이 아니다", () => {
    expect(isSubmitKey({ key: "Enter", nativeEvent: { isComposing: false } })).toBe(true);
    expect(isSubmitKey({ key: "Enter", nativeEvent: { isComposing: true } })).toBe(false);
    expect(isSubmitKey({ key: "a", nativeEvent: { isComposing: false } })).toBe(false);
  });

  it("두 글자 미만은 제출하지 않는다", () => {
    expect(isSubmittableQuery("오")).toBe(false);
    expect(isSubmittableQuery(" 오 ")).toBe(false);
    expect(isSubmittableQuery("오사")).toBe(true);
  });

  it("글자를 치기만 하면 요청 0회, 제출하면 1회", async () => {
    const run = vi.fn(async () => ({ value: 1, outcome: "done" as const }));
    // 타이핑 = gate 를 부르지 않음 → 요청 없음
    expect(run).toHaveBeenCalledTimes(0);
    const gate = new SearchSubmitGate();
    const r = await gate.submit(submitKey("international", "오사카 유니버설"), run);
    expect(r.status).toBe("ok");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("같은 검색어·지역 연속 제출은 1회 — 검색 중에도 같다", async () => {
    const gate = new SearchSubmitGate();
    let finish!: () => void;
    const run = vi.fn(() => new Promise<{ value: number; outcome: "done" }>((res) => (finish = () => res({ value: 1, outcome: "done" }))));
    const k = submitKey("international", "오사카  유니버설");
    const first = gate.submit(k, run);
    expect((await gate.submit(submitKey("international", "오사카 유니버설 "), run)).status).toBe("skipped"); // 검색 중
    finish();
    await first;
    expect((await gate.submit(k, run)).status).toBe("skipped"); // 끝난 뒤
    expect(run).toHaveBeenCalledTimes(1);
    // 지역이 다르면 다른 검색
    await gate.submit(submitKey("domestic", "오사카 유니버설"), async () => ({ value: 2, outcome: "done" }));
  });

  it("한도로 막히거나 실패한 검색은 다시 시도할 수 있다", async () => {
    const gate = new SearchSubmitGate();
    const run = vi.fn(async () => ({ value: null, outcome: "retry" as const }));
    await gate.submit("k", run);
    await gate.submit("k", run);
    expect(run).toHaveBeenCalledTimes(2);
    await expect(gate.submit("k2", async () => { throw new Error("x"); })).rejects.toThrow();
    const ok = vi.fn(async () => ({ value: 1, outcome: "done" as const }));
    await gate.submit("k2", ok);
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it("늦게 온 이전 응답은 stale — 새 결과를 덮지 못한다", async () => {
    const gate = new SearchSubmitGate();
    let finishOld!: () => void;
    const old = gate.submit<string>("old", () => new Promise<{ value: string; outcome: "done" }>((res) => (finishOld = () => res({ value: "old", outcome: "done" as const }))));
    const fresh = await gate.submit("new", async () => ({ value: "new", outcome: "done" as const }));
    finishOld();
    expect((await old).status).toBe("stale");
    expect(fresh.status).toBe("ok");
  });

  it("장소를 골라 reset 하면 같은 검색을 다시 할 수 있다", async () => {
    const gate = new SearchSubmitGate();
    const run = vi.fn(async () => ({ value: 1, outcome: "done" as const }));
    await gate.submit("k", run);
    gate.reset();
    await gate.submit("k", run);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("무료 제안", () => {
  it("최근 검색어 → 명소 사전 순, 최대 5개, 입력과 같은 건 제외", () => {
    const out = suggestPlaceSearches("오사카", "international", ["오사카 라멘", "도쿄 맛집"]);
    expect(out[0]).toMatchObject({ kind: "recent", searchText: "오사카 라멘" });
    expect(out.some((s) => s.searchText === "오사카 도톤보리")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(5);
    expect(suggestPlaceSearches("오사카 도톤보리", "international", []).some((s) => s.searchText === "오사카 도톤보리")).toBe(false);
  });
  it("명소는 도시 이름을 붙여 제출하고, 국내·해외 지역을 가른다", () => {
    expect(suggestPlaceSearches("센소", "international", [])[0].searchText).toBe("도쿄 센소지");
    expect(suggestPlaceSearches("센소", "domestic", [])).toEqual([]);
    expect(suggestPlaceSearches("불국", "domestic", [])[0].searchText).toBe("경주 불국사");
    expect(suggestPlaceSearches("", "international", ["x"])).toEqual([]);
  });
});

describe("탐색 실시간 검색 시점", () => {
  it("첫 응답으로 종류가 정해지기 전에는 안 부르고, 정해진 뒤·이용자가 고른 뒤·첫 응답 실패 시 부른다", () => {
    expect(liveSearchReady(false, false, false)).toBe(false);
    expect(liveSearchReady(true, false, false)).toBe(true);
    expect(liveSearchReady(false, true, false)).toBe(true);
    expect(liveSearchReady(false, false, true)).toBe(true);
  });
});

// 작업지시서 2026-12-27 후속 — Google 오류로 온 예비 목록(source: "mock")은 다시 검색할 수 있어야 한다.
import { classifySearchResponse, limitedSearchMessage, SEARCH_RETRY_MESSAGE } from "./placeSearchNotice";

const outcomeOf = (r: { ok?: boolean; source?: string; places?: unknown[]; limited?: boolean }) =>
  classifySearchResponse(r) === "ok" ? ("done" as const) : ("retry" as const);

describe("예비 목록(mock) 뒤 재검색", () => {
  it("mock 응답 뒤 같은 검색어 재제출은 요청이 나간다", async () => {
    const gate = new SearchSubmitGate();
    const run = vi.fn(async () => ({ value: null, outcome: outcomeOf({ source: "mock", places: [] }) }));
    const k = submitKey("international", "오사카");
    await gate.submit(k, run);
    await gate.submit(k, run);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("google·kakao 정상 0건 뒤 같은 검색어 재제출은 나가지 않는다", async () => {
    for (const source of ["google", "kakao"]) {
      const gate = new SearchSubmitGate();
      const run = vi.fn(async () => ({ value: [], outcome: outcomeOf({ source, places: [] }) }));
      await gate.submit("k", run);
      expect((await gate.submit("k", run)).status).toBe("skipped");
      expect(run).toHaveBeenCalledTimes(1);
    }
  });

  it("한도 안내는 그대로 retry + 기존 문구", async () => {
    expect(outcomeOf({ source: "google", places: [], limited: true })).toBe("retry");
    expect(limitedSearchMessage("2026-12-28T08:00:00Z")).toContain("잠시 쉬고 있어요");
    expect(SEARCH_RETRY_MESSAGE).toContain("다시 검색");
  });
});

describe("검색 응답 판정", () => {
  it("한도로 막힌 빈 결과는 서버가 source: mock 으로 보내도 한도 안내(limited)로 본다", () => {
    expect(classifySearchResponse({ source: "mock", places: [], limited: true })).toBe("limited");
  });
  it("Google 오류 예비 목록·HTTP 오류는 failed", () => {
    expect(classifySearchResponse({ source: "mock", places: [{ id: "x" }] })).toBe("failed");
    expect(classifySearchResponse({ ok: false, source: "google", places: [] })).toBe("failed");
  });
  it("google·kakao 정상 응답은 0건이어도 ok", () => {
    expect(classifySearchResponse({ ok: true, source: "google", places: [] })).toBe("ok");
    expect(classifySearchResponse({ source: "kakao", places: [{ id: "y" }] })).toBe("ok");
  });
});

// 2026-12-28 — 검색 버튼·안내가 처음 온 사람에게 보이게(Muse 검토).
describe("검색 버튼과 안내", () => {
  it("안내는 제안이 떠 있어도 나오고, 빈 입력에는 없다", () => {
    expect(searchHint("  ", false)).toBeNull();
    expect(searchHint("후", true)).toBe("두 글자 이상 쓰면 검색할 수 있어요.");
    expect(searchHint("후쿠", true)).toBe("찾는 곳이 없으면 검색을 누르세요.");
    expect(searchHint("이치란", false)).toBe("검색 버튼을 눌러 찾아보세요.");
  });

  it("버튼은 배경색이 있는 44px, 입력 글자는 휴대폰에서 16px", () => {
    expect(SEARCH_BUTTON_CLASS).toContain("bg-gh-plum");
    expect(SEARCH_BUTTON_CLASS).toContain("h-11");
    expect(SEARCH_INPUT_TEXT_CLASS).toContain("text-[16px]");
  });
});
