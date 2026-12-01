import { isBotUserAgent, isInternalUserAgent } from "@/lib/botUserAgent";

/** 기존 로봇 판별(botUserAgent)에 더해, 지시서(2026-12-01)가 명시한 자동 브라우저 토큰. */
const EXTRA_ROBOT_PATTERN = /(HeadlessChrome|bot|crawler|spider|Lighthouse|Playwright|PageSpeed)/i;

/**
 * 사람 방문(site_visit) 집계에서 제외할 자동 브라우저·로봇인가 — 서버·클라이언트가 같이 쓰는 단일 판정.
 * UA 에 로봇 토큰이 있거나, 우리 쪽 내부 호출이거나, 클라이언트 `navigator.webdriver === true` 면 true.
 */
export function isRobotVisit(userAgent: string | null | undefined, webdriver?: boolean | null): boolean {
  if (webdriver === true) return true;
  if (!userAgent) return false;
  return isInternalUserAgent(userAgent) || isBotUserAgent(userAgent) || EXTRA_ROBOT_PATTERN.test(userAgent);
}
