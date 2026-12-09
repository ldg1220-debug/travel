import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let mockPath = "/";
vi.mock("next/navigation", () => ({ usePathname: () => mockPath }));

import { SplashScreen, isSplashSkipPath } from "./SplashScreen";

const render = (path: string) => {
  mockPath = path;
  return renderToStaticMarkup(createElement(SplashScreen));
};

describe("SplashScreen", () => {
  it("/course/** 에서는 덮개를 렌더하지 않는다", () => {
    for (const p of ["/course", "/course/all", "/course/부산", "/course/도쿄/2박3일"]) {
      expect(render(p)).toBe("");
    }
  });
  it("/ 와 그 외 경로에서는 덮개를 렌더한다", () => {
    for (const p of ["/", "/discover", "/plan"]) {
      expect(render(p)).toContain("fixed inset-0 z-[100]");
    }
  });
  it("덮개 마크업에 JS 와 무관한 자동 사라짐 애니메이션(1.2s forwards)·클릭 통과가 들어 있다", () => {
    const html = render("/");
    expect(html).toContain("animation:splashAutoHide 1.2s linear forwards");
    expect(html).toContain("@keyframes splashAutoHide");
    expect(html).toContain("visibility:hidden");
    expect(html).toContain("pointer-events-none");
  });
  it("경로 판별", () => {
    expect(isSplashSkipPath("/courses-x")).toBe(false);
    expect(isSplashSkipPath(null)).toBe(false);
  });
  it("로고 preload 는 레이아웃이 아니라 스플래시 <img fetchPriority=high> 에서만 나온다 — 코스 경로엔 없다", async () => {
    const { readFileSync } = await import("node:fs");
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    expect(layout).not.toMatch(/<link[^>]*tradule-logo/);
    expect(render("/")).toContain('fetchPriority="high"');
    expect(render("/course/도쿄/2박3일")).not.toContain("tradule-logo");
  });
});
