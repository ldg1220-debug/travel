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
});
