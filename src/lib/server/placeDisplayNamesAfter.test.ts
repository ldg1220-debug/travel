import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
const afterCallbacks: (() => unknown)[] = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => { afterCallbacks.push(fn); } }));

import { resolveKoreanNames } from "./placeDisplayNames";

const PID_A = "ChIJ_aaaaaaaaaaaaaaaaaaaa";
const PID_B = "ChIJ_bbbbbbbbbbbbbbbbbbbb";
const fetchMock = vi.fn();
const sqls = () => queryMock.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  afterCallbacks.length = 0;
  queryMock.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("LLM_API_KEY", "test-key");
  vi.spyOn(console, "error").mockImplementation(() => {});
  queryMock.mockImplementation(async (sql: string) => {
    if (String(sql).includes("from place_display_names")) return { rows: [{ place_id: PID_B, name_ko: "저장분" }] };
    return { rows: [] };
  });
});

describe("resolveKoreanNames — 집계 쓰기는 응답 뒤(after)", () => {
  it("재사용만 있을 때: 화면 경로 DB 호출은 loadSaved 읽기 1번, 집계 쓰기는 after 콜백으로 넘어간다", async () => {
    const out = await resolveKoreanNames([{ placeId: PID_B, name: "Some Cafe" }]);
    expect(out.get(PID_B)).toBe("저장분");
    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(sqls()[0]).toContain("from place_display_names");
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(sqls().some((q) => q.includes("jsonb_build_object('count'"))).toBe(true);
  });
  it("못 만든 이름이 있어도 화면 경로에는 읽기(저장분·차단) + 차단 행 쓰기만, 건수·최근 목록은 after 에서", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ content: [{ text: JSON.stringify({ names: [{ i: 0, ko: "Still English" }] }) }] }) });
    await resolveKoreanNames([{ placeId: PID_A, name: "Other Cafe" }]);
    const before = sqls();
    expect(before.some((q) => q.includes("jsonb_build_object('count'"))).toBe(false);
    expect(before.some((q) => q.includes("select payload"))).toBe(false); // 최근 목록 갱신은 아직 안 함
    // 차단 행은 응답 전에 이미 써서, 다음 요청이 바로 읽는다(같은 날 재호출 없음)
    const blockWrites = queryMock.mock.calls.filter((c) => String(c[0]).includes("insert into place_candidate_cache") && String(c[1]?.[0]).startsWith("display-name-block:"));
    expect(blockWrites).toHaveLength(1);
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(sqls().some((q) => q.includes("jsonb_build_object('count'"))).toBe(true);
    expect(sqls().some((q) => q.includes("select payload"))).toBe(true);
  });
  it("집계 콜백을 실행하지 않아도 반환값은 이미 나와 있다(Map 계산이 집계를 기다리지 않음)", async () => {
    const out = await resolveKoreanNames([{ placeId: PID_B, name: "Some Cafe" }]);
    expect(out.size).toBe(1);
    expect(afterCallbacks).toHaveLength(1); // 아직 실행 전
    expect(sqls().filter((q) => q.includes("insert into")).length).toBe(0);
  });
});
