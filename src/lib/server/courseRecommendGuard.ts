import type { NextRequest } from "next/server";
import { recordLlmResult, type LlmSource } from "./llmStats";
import { checkRateLimit } from "./rateLimit";

/**
 * "AI 추천 동선"(/api/course/recommend)의 남용·비용 가드 — 로그인 없이 열린 주소라 상한이 없으면 유료 AI(Anthropic)와 장소 검색이 무제한으로 불릴 수 있다.
 *
 * 두 단계로 막는다.
 *  1. 요청 수(IP당): 넘으면 429 + 안내 문구. 다일정은 날짜마다 1회(최대 7회) 부르므로 7일 코스를 연달아 8번 만들 수 있는 값이다.
 *  2. AI 호출 수(IP당·전체, 24시간): 넘으면 막지 않고 AI 없이 규칙 기반으로 코스를 만든다(LLM 실패 시 폴백과 같은 경로).
 */
export const RECOMMEND_IP_LIMIT = 60;
export const RECOMMEND_IP_WINDOW_SECONDS = 10 * 60;

export const COURSE_LLM_DAILY_LIMIT = 100;
export const COURSE_LLM_IP_DAILY_LIMIT = 20;
const DAY_SECONDS = 24 * 60 * 60;

export const RECOMMEND_RATE_LIMITED_NOTICE = "짧은 시간에 요청이 많았어요. 10분쯤 뒤에 다시 시도해 주세요.";

function clientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

/** IP당 요청 수 확인. DB 장애 때는 막지 않는다(사용자 기능 우선 — 비용은 reserveCourseLlmCall 이 막는다). */
export async function isRecommendAllowed(request: NextRequest): Promise<boolean> {
  return checkRateLimit(`course-recommend:${clientIp(request)}`, RECOMMEND_IP_LIMIT, RECOMMEND_IP_WINDOW_SECONDS).catch(() => true);
}

/**
 * AI 호출 1회를 예약한다. false 면 AI 없이 만들어야 한다.
 * IP 몫을 먼저 본다 — 한 사람이 자기 몫을 넘겨 계속 불러도 전체 몫은 줄지 않는다.
 * 비용이 걸린 확인이라 DB 장애 때는 쓰지 않는 쪽(false)으로 둔다.
 */
export async function reserveCourseLlmCall(request: NextRequest, source: LlmSource): Promise<boolean> {
  if (!process.env.LLM_API_KEY) return false;
  try {
    const allowed =
      (await checkRateLimit(`course-llm:${clientIp(request)}`, COURSE_LLM_IP_DAILY_LIMIT, DAY_SECONDS)) &&
      (await checkRateLimit("course-llm:all", COURSE_LLM_DAILY_LIMIT, DAY_SECONDS));
    if (!allowed) await recordLlmResult(source, { kind: "capped" });
    return allowed;
  } catch (err) {
    console.error("[courseRecommendGuard] LLM reserve failed:", err instanceof Error ? err.message : "unknown");
    return false;
  }
}
