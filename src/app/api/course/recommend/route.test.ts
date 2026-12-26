import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { checkRateLimit, generateCourseV2 } = vi.hoisted(() => ({ checkRateLimit: vi.fn(), generateCourseV2: vi.fn() }));
vi.mock("@/lib/server/rateLimit", () => ({ checkRateLimit }));
vi.mock("@/lib/server/llmStats", async (orig) => ({ ...(await orig<object>()), recordLlmResult: vi.fn() }));
vi.mock("@/lib/server/courseRecommendV2", () => ({ generateCourseV2 }));
vi.mock("@/lib/server/placeDisplayNames", () => ({ applyDisplayNamesToStops: vi.fn(async (s: unknown) => s) }));

import { fetchRecommendedCourse } from "@/lib/api";
import { RECOMMEND_RATE_LIMITED_NOTICE } from "@/lib/server/courseRecommendGuard";
import { GET } from "./route";

const call = () => GET(new NextRequest("https://www.tradule.co.kr/api/course/recommend?scope=domestic&city=부산", { headers: { "x-forwarded-for": "203.0.113.7" } }));

beforeEach(() => {
  vi.stubEnv("COURSE_PIPELINE", "v2");
  vi.stubEnv("LLM_API_KEY", "test");
  checkRateLimit.mockReset().mockResolvedValue(true);
  generateCourseV2.mockReset().mockResolvedValue({ course: [], source: "deterministic-v2", courseId: "c" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("요청 수 상한을 넘으면 코스를 만들지 않고 429, 화면에는 안내 문구가 간다", async () => {
  checkRateLimit.mockResolvedValue(false);
  const res = await call();
  expect(res.status).toBe(429);
  expect(generateCourseV2).not.toHaveBeenCalled();
  vi.stubGlobal("fetch", vi.fn(async () => res));
  expect(await fetchRecommendedCourse("domestic", "부산")).toMatchObject({ stops: [], notice: RECOMMEND_RATE_LIMITED_NOTICE });
});

it("AI 몫이 남아 있으면 AI 로, 끝나면 AI 없이 만든다", async () => {
  await call();
  expect(generateCourseV2.mock.calls[0][4]).toMatchObject({ skipLlm: false });
  checkRateLimit.mockImplementation(async (key: string) => key !== "course-llm:all");
  const res = await call();
  expect(res.status).toBe(200);
  expect(generateCourseV2.mock.calls[1][4]).toMatchObject({ skipLlm: true });
});
