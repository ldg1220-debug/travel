/**
 * 전체 공지 길이 — 2026-12-01 동근님 요청 "300자는 너무 작다" 로 2000자.
 * notifications.message 는 TEXT 라 DB 는 그대로. 화면(admin)·서버(announcements route)가 이 값 하나를 쓴다.
 */
export const ANNOUNCEMENT_MAX_LENGTH = 2000;

/** 설치앱 푸시 본문 길이 — 웹 푸시 페이로드(약 4KB) 안에 들도록 앞부분만 보내고, 전문은 알림 벨에서 본다. */
export const ANNOUNCEMENT_PUSH_PREVIEW_LENGTH = 120;

export function announcementPushBody(message: string): string {
  const oneLine = message.replace(/\s+/g, " ").trim();
  return oneLine.length > ANNOUNCEMENT_PUSH_PREVIEW_LENGTH ? `${oneLine.slice(0, ANNOUNCEMENT_PUSH_PREVIEW_LENGTH)}…` : oneLine;
}
