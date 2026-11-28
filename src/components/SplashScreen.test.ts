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
  it("경로 판별", () => {
    expect(isSplashSkipPath("/courses-x")).toBe(false);
    expect(isSplashSkipPath(null)).toBe(false);
  });
});
