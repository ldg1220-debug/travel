import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CourseSummaryActions } from "./CourseSummaryActions";

describe("CourseSummaryActions", () => {
  it("공유 버튼만 있고 저장 버튼·로그인 유도·localStorage 를 쓰지 않는다", () => {
    const html = renderToStaticMarkup(createElement(CourseSummaryActions));
    expect(html).toContain("공유");
    expect(html).not.toContain("저장");
    const src = readFileSync(join(process.cwd(), "src/app/(app)/course/[region]/[days]/CourseSummaryActions.tsx"), "utf8");
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toContain("localStorage");
    expect(code).not.toContain("tradule_saved_courses");
    expect(code).not.toContain("LoginModal");
  });

  it("iconOnly — 제목 옆 아이콘 공유 버튼: aria-label=공유 · 44px 터치 영역 · 복사 안내(role=status) 유지, 글자·저장 없음", () => {
    const html = renderToStaticMarkup(createElement(CourseSummaryActions, { iconOnly: true }));
    const btn = html.match(/<button[^>]*aria-label="공유"[^>]*>/)?.[0] ?? "";
    expect(btn).toBeTruthy();
    expect(btn).toContain("h-11");
    expect(btn).toContain("w-11");
    expect(btn).toContain("min-h-11");
    expect(btn).not.toContain("type=\"submit\"");
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    // 아이콘 전용 — 버튼에 글자 없이 aria-label 로 이름을 준다.
    expect(html).not.toMatch(/>공유</);
    expect(html).not.toContain("저장");
    // 복사 안내 문구는 그대로 남아 있다.
    const src = readFileSync(join(process.cwd(), "src/app/(app)/course/[region]/[days]/CourseSummaryActions.tsx"), "utf8");
    expect(src).toContain("링크를 복사했어요");
  });
});
