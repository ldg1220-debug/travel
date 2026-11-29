import { describe, expect, it, vi } from "vitest";

// 같은 컴포넌트 인스턴스를 흉내내는 최소 훅 하니스 (jsdom 없이): useState 는 호출 순서대로 슬롯을 유지한다.
const slots: unknown[] = [];
let idx = 0;
const effects: Array<() => void> = [];
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState: (init: unknown) => {
      const i = idx++;
      if (!(i in slots)) slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
      return [slots[i], (v: unknown) => void (slots[i] = v)];
    },
    useEffect: (fn: () => void) => void effects.push(fn),
  };
});
let mockPath = "/";
vi.mock("next/navigation", () => ({ usePathname: () => mockPath }));

import { SplashScreen } from "./SplashScreen";

const rerender = (path: string) => {
  mockPath = path;
  idx = 0;
  return (SplashScreen as unknown as () => unknown)();
};

describe("SplashScreen 경로 이동", () => {
  it("/course/** 로 마운트한 뒤 / 로 이동해도 덮개를 그리지 않는다", () => {
    expect(rerender("/course/도쿄/2박3일")).toBeNull();
    expect(rerender("/")).toBeNull();
    expect(rerender("/discover")).toBeNull();
  });
});
