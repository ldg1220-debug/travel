import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CourseBuildingNotice } from "./CourseBuildingNotice";

describe("CourseBuildingNotice", () => {
  it("Golden Hour 토큰과 본문 폭(max-w-6xl px-4 sm:px-6)을 쓰고 구형 색·좁은 폭이 남지 않는다", () => {
    const html = renderToStaticMarkup(createElement(CourseBuildingNotice));
    expect(html).toContain("max-w-6xl px-4");
    expect(html).toContain("sm:px-6");
    expect(html).toContain("border-gh-line");
    expect(html).toContain("border-t-gh-plum");
    expect(html).toContain("text-gh-ink");
    expect(html).toContain("text-gh-ink-2");
    expect(html).not.toContain("max-w-2xl");
    expect(html).not.toContain("border-slate-300");
    expect(html).not.toContain("brand-700");
    expect(html).not.toContain("text-slate-900");
    expect(html).not.toContain("text-slate-600");
  });
});
