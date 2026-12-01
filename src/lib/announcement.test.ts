import { describe, expect, it } from "vitest";
import { ANNOUNCEMENT_MAX_LENGTH, ANNOUNCEMENT_PUSH_PREVIEW_LENGTH, announcementPushBody } from "./announcement";

describe("announcement", () => {
  it("공지 최대 길이는 2000자", () => {
    expect(ANNOUNCEMENT_MAX_LENGTH).toBe(2000);
  });

  it("짧은 공지는 푸시 본문 그대로(줄바꿈은 공백으로)", () => {
    expect(announcementPushBody("첫 줄\n둘째 줄")).toBe("첫 줄 둘째 줄");
  });

  it("긴 공지는 푸시 본문을 앞부분만 자르고 … 을 붙인다", () => {
    const body = announcementPushBody("가".repeat(ANNOUNCEMENT_MAX_LENGTH));
    expect(body).toHaveLength(ANNOUNCEMENT_PUSH_PREVIEW_LENGTH + 1);
    expect(body.endsWith("…")).toBe(true);
    // 한글 3바이트 기준으로도 웹 푸시 페이로드(약 4KB) 안
    expect(new TextEncoder().encode(body).length).toBeLessThan(1000);
  });
});
