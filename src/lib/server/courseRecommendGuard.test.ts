import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { checkRateLimit, recordLlmResult } = vi.hoisted(() => ({ checkRateLimit: vi.fn(), recordLlmResult: vi.fn() }));
vi.mock("./rateLimit", () => ({ checkRateLimit }));
vi.mock("./llmStats", () => ({ recordLlmResult }));

import { COURSE_LLM_DAILY_LIMIT, COURSE_LLM_IP_DAILY_LIMIT, isRecommendAllowed, RECOMMEND_IP_LIMIT, reserveCourseLlmCall } from "./courseRecommendGuard";

const req = () => new NextRequest("https://www.tradule.co.kr/api/course/recommend?city=x", { headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" } });

beforeEach(() => {
  checkRateLimit.mockReset().mockResolvedValue(true);
  recordLlmResult.mockReset().mockResolvedValue(undefined);
  vi.stubEnv("LLM_API_KEY", "test");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("isRecommendAllowed", () => {
  it("첫 번째 x-forwarded-for IP 로 10분 창을 센다", async () => {
    expect(await isRecommendAllowed(req())).toBe(true);
    expect(checkRateLimit).toHaveBeenCalledWith("course-recommend:203.0.113.7", RECOMMEND_IP_LIMIT, 600);
  });
  it("넘으면 false, DB 장애면 막지 않는다", async () => {
    checkRateLimit.mockResolvedValueOnce(false);
    expect(await isRecommendAllowed(req())).toBe(false);
    checkRateLimit.mockRejectedValueOnce(new Error("db"));
    expect(await isRecommendAllowed(req())).toBe(true);
  });
});

describe("reserveCourseLlmCall", () => {
  it("IP 몫과 전체 몫이 남아 있으면 true", async () => {
    expect(await reserveCourseLlmCall(req(), "courseRecommendV2")).toBe(true);
    expect(checkRateLimit.mock.calls).toEqual([
      ["course-llm:203.0.113.7", COURSE_LLM_IP_DAILY_LIMIT, 86400],
      ["course-llm:all", COURSE_LLM_DAILY_LIMIT, 86400],
    ]);
    expect(recordLlmResult).not.toHaveBeenCalled();
  });
  it("IP 몫이 끝나면 전체 몫을 쓰지 않고 capped 로 센다", async () => {
    checkRateLimit.mockResolvedValueOnce(false);
    expect(await reserveCourseLlmCall(req(), "courseRecommendV2")).toBe(false);
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
    expect(recordLlmResult).toHaveBeenCalledWith("courseRecommendV2", { kind: "capped" });
  });
  it("전체 몫이 끝나면 false", async () => {
    checkRateLimit.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await reserveCourseLlmCall(req(), "courseLlm")).toBe(false);
  });
  it("DB 장애면 AI 를 쓰지 않는다", async () => {
    checkRateLimit.mockRejectedValueOnce(new Error("db"));
    expect(await reserveCourseLlmCall(req(), "courseLlm")).toBe(false);
  });
  it("키가 없으면 세지 않고 false", async () => {
    vi.stubEnv("LLM_API_KEY", "");
    expect(await reserveCourseLlmCall(req(), "courseLlm")).toBe(false);
    expect(checkRateLimit).not.toHaveBeenCalled();
  });
});
