import { describe, expect, it } from "vitest";
import { COURSE_VIEWER_BANNER_TEXT, viewerBannerKind, viewerSaveButtonAction } from "./planCopySource";

describe("viewer banner wording", () => {
  it("콘텐츠 계획이면 코스 문구", () => {
    expect(viewerBannerKind(true)).toBe("course");
    expect(COURSE_VIEWER_BANNER_TEXT).toContain("트레쥴 추천 코스예요");
  });
  it("일반 공유 계획이면 기존 '○○님의 계획이에요'", () => {
    expect(viewerBannerKind(false)).toBe("author");
    expect(viewerBannerKind(undefined)).toBe("author");
  });
});

describe("viewer save button", () => {
  it("보기 전용이면 담아가기 시트 + from: save_button", () => {
    expect(viewerSaveButtonAction(true)).toEqual({ openCopySheet: true, extra: { from: "save_button" } });
  });
  it("내 계획이면 기존 저장 모달", () => {
    expect(viewerSaveButtonAction(false).openCopySheet).toBe(false);
  });
});
