import { describe, expect, it } from "vitest";
import { buildLoginReturnProps, parsePendingSharedCopy, shareTokenFromPath, shouldResumeSharedCopy } from "./planCopyResume";

describe("담아가기 이어가기 경로", () => {
  const raw = JSON.stringify({ token: "abc123", startDate: "2026-12-20", source: "course" });

  it("비로그인 → 날짜 고름 → 로그인 → 같은 /planner/{token} 으로 돌아오면 이어서 담는다", () => {
    const pending = parsePendingSharedCopy(raw);
    expect(pending).toEqual({ token: "abc123", startDate: "2026-12-20", undated: undefined, source: "course" });
    const shareToken = shareTokenFromPath("/planner/abc123") ?? undefined;
    expect(shouldResumeSharedCopy(pending, shareToken, true)).toBe(true);
  });

  it("세션 로딩 전에는 이어가지 않고(키는 남는다), 세션이 잡히면 이어간다", () => {
    const pending = parsePendingSharedCopy(raw);
    expect(shouldResumeSharedCopy(pending, "abc123", false)).toBe(false);
    expect(shouldResumeSharedCopy(parsePendingSharedCopy(raw), "abc123", true)).toBe(true);
  });

  it("다른 공유 링크로 돌아오면 이어가지 않는다", () => {
    expect(shouldResumeSharedCopy(parsePendingSharedCopy(raw), "zzz", true)).toBe(false);
  });

  it("옛 형식(토큰 문자열)과 깨진 값을 처리한다", () => {
    expect(parsePendingSharedCopy("tok")?.token).toBe("tok");
    expect(parsePendingSharedCopy("{broken")).toBeNull();
    expect(parsePendingSharedCopy(null)).toBeNull();
  });

  it("복귀 props — 쿼리 제외 경로, 토큰 일치 여부, 키 유무", () => {
    const pending = parsePendingSharedCopy(raw);
    expect(buildLoginReturnProps(pending, "/planner/abc123")).toEqual({ pendingFound: true, tokenMatch: true, path: "/planner/abc123" });
    expect(buildLoginReturnProps(pending, "/")).toEqual({ pendingFound: true, tokenMatch: false, path: "/" });
    expect(buildLoginReturnProps(null, "/my")).toEqual({ pendingFound: false, tokenMatch: false, path: "/my" });
  });
});
