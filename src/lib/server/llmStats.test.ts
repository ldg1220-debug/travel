import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { getLlmFallbackToday, getLlmHealth, isCreditError, llmFallbackKey, LLM_CREDIT_WARNING, llmRejectWarnings, recordLlmFallback, parseAnthropicError, readAnthropicError, recordLlmResult } from "./llmStats";

let cache: Map<string, Record<string, unknown>>;
beforeEach(() => {
  cache = new Map();
  queryMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("LLM_API_KEY", "sk-ant-secret-key-1234567890");
  queryMock.mockImplementation(async (sql: string, params: unknown[]) => {
    const q = String(sql);
    if (q.includes("jsonb_build_object('count'")) {
      const key = params[0] as string;
      cache.set(key, { count: Number((cache.get(key)?.count as number | undefined) ?? 0) + Number(params[1]) });
      return { rows: [] };
    }
    if (q.includes("insert into place_candidate_cache")) { cache.set(params[0] as string, JSON.parse(params[1] as string)); return { rows: [] }; }
    if (q.includes("like")) {
      const prefixes = (params as string[]).map((p) => p.replace(/%$/, ""));
      return { rows: [...cache].filter(([k]) => prefixes.some((p) => k.startsWith(p))).map(([cache_key, payload]) => ({ cache_key, payload })) };
    }
    return { rows: [] };
  });
});

describe("parseAnthropicError", () => {
  it("error.type·message 를 읽고 message 는 120자까지", () => {
    const r = parseAnthropicError(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "x".repeat(300) } }));
    expect(r.type).toBe("invalid_request_error");
    expect(r.message).toHaveLength(120);
  });
  it("JSON 이 아니면 unknown", () => {
    expect(parseAnthropicError("<html>Bad Gateway</html>")).toEqual({ type: "unknown", message: "" });
    expect(parseAnthropicError("")).toEqual({ type: "unknown", message: "" });
  });
  it("필드가 없으면 unknown", () => {
    expect(parseAnthropicError("{}")).toEqual({ type: "unknown", message: "" });
    expect(parseAnthropicError('{"error":"x"}')).toEqual({ type: "unknown", message: "" });
    expect(parseAnthropicError('{"error":{"type":5,"message":null}}')).toEqual({ type: "unknown", message: "" });
  });
  it("메시지에 키가 섞여 있으면 가린다", () => {
    const r = parseAnthropicError(JSON.stringify({ error: { type: "authentication_error", message: "bad key sk-ant-secret-key-1234567890 given" } }));
    expect(r.message).not.toContain("secret-key");
  });
  it("본문을 못 읽어도 status 는 남긴다", async () => {
    expect(await readAnthropicError({ status: 400, text: async () => { throw new Error("x"); } })).toEqual({ status: 400, type: "unknown", message: "" });
  });
});

describe("recordLlmResult / getLlmHealth", () => {
  it("결과 건수와 마지막 오류를 센다", async () => {
    await recordLlmResult("courseLlm", { kind: "ok" });
    await recordLlmResult("courseLlm", { kind: "http", status: 400, type: "invalid_request_error", message: "credit balance is too low" });
    await recordLlmResult("courseRecommendV2", { kind: "timeout" });
    const h = await getLlmHealth();
    expect(h?.today.courseLlm).toEqual({ ok: 1, "http:400": 1 });
    expect(h?.today.courseRecommendV2).toEqual({ timeout: 1 });
    expect(h?.errors).toEqual({ "400:invalid_request_error": 1 });
    expect(h?.lastError).toMatchObject({ status: 400, type: "invalid_request_error", message: "credit balance is too low", source: "courseLlm" });
  });
  it("키·요청 본문은 어떤 저장 행에도 없다", async () => {
    await recordLlmResult("displayNames", { kind: "http", status: 401, type: "authentication_error", message: "invalid x-api-key" });
    expect(JSON.stringify([...cache])).not.toContain("secret-key");
    expect(JSON.stringify(queryMock.mock.calls)).not.toContain("secret-key");
  });
  it("DB 가 실패해도 던지지 않는다", async () => {
    queryMock.mockRejectedValue(new Error("db down"));
    await expect(recordLlmResult("courseLlm", { kind: "ok" })).resolves.toBeUndefined();
  });
});

describe("llmRejectWarnings", () => {
  it("400 이 1회면 경고 없음, 2회 이상이면 한 줄", () => {
    expect(llmRejectWarnings({ "400:invalid_request_error": 1 })).toEqual([]);
    expect(llmRejectWarnings({ "400:invalid_request_error": 2 })).toEqual(["LLM 호출 거절(400): invalid_request_error"]);
  });
  it("400 이 아닌 오류는 경고하지 않는다", () => {
    expect(llmRejectWarnings({ "529:overloaded_error": 5 })).toEqual([]);
    expect(llmRejectWarnings(undefined)).toEqual([]);
  });
});

describe("크레딧 부족 분류·경고", () => {
  const credit = { kind: "http" as const, status: 400, type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." };
  it("message 의 credit balance(대소문자 무시)를 credit 으로 분류 — type 은 그대로", async () => {
    expect(isCreditError("Your Credit Balance is too low")).toBe(true);
    expect(isCreditError("max_tokens too large")).toBe(false);
    await recordLlmResult("displayNames", credit);
    const h = await getLlmHealth();
    expect(h?.creditErrors).toBe(1);
    expect(h?.lastError).toMatchObject({ type: "invalid_request_error", reason: "credit" });
  });
  it("credit 1회 → 경고, 일반 invalid_request_error 1회 → 없음, 2회 → 기존 경고", () => {
    expect(llmRejectWarnings({ "400:invalid_request_error": 1 }, 1)).toEqual([LLM_CREDIT_WARNING]);
    expect(llmRejectWarnings({ "400:invalid_request_error": 1 }, 0)).toEqual([]);
    expect(llmRejectWarnings({ "400:invalid_request_error": 2 }, 0)).toEqual(["LLM 호출 거절(400): invalid_request_error"]);
    // credit 1 + 일반 1 = 일반은 1회라 기존 경고 없음, credit 1 + 일반 2 = 기존 경고도 함께.
    expect(llmRejectWarnings({ "400:invalid_request_error": 2 }, 1)).toEqual([LLM_CREDIT_WARNING]);
    expect(llmRejectWarnings({ "400:invalid_request_error": 3 }, 1)).toEqual([LLM_CREDIT_WARNING, "LLM 호출 거절(400): invalid_request_error"]);
  });
  it("일반 400 은 credit 으로 세지 않는다", async () => {
    await recordLlmResult("courseLlm", { kind: "http", status: 400, type: "invalid_request_error", message: "max_tokens: too large" });
    const h = await getLlmHealth();
    expect(h?.creditErrors).toBe(0);
    expect(h?.lastError?.reason).toBeUndefined();
  });
});

describe("LLM 폴백 카운트", () => {
  it("키 형식은 llm-fallback:{KST날짜}:{지역/일수} 이고 코스 키별로 센다", async () => {
    const now = new Date("2026-12-19T16:00:00Z"); // KST 12-20 01:00
    expect(llmFallbackKey("제주/2박3일", now)).toBe("llm-fallback:2026-12-20:제주/2박3일");
    await recordLlmFallback("제주/2박3일", now);
    await recordLlmFallback("제주/2박3일", now);
    await recordLlmFallback("오사카/3박4일", now);
    expect(cache.get("llm-fallback:2026-12-20:제주/2박3일")?.count).toBe(2);
    expect(await getLlmFallbackToday(now)).toEqual({ "제주/2박3일": 2, "오사카/3박4일": 1 });
  });
});
