import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 인기 코스 거르기 칩(전체·해외·국내)을 누르면 가로 스냅 줄이 맨 앞으로 돌아가는지 보는 컴포넌트 테스트(2026-12-26 후속).
 * 이 저장소의 vitest 는 node 환경이라 DOM·testing-library 가 없다 — react 훅(useState·useRef)만 최소 구현으로 바꿔 끼워,
 * PopularCourseGrid 가 돌려준 엘리먼트 트리에서 칩의 onClick 을 직접 부르고 ul ref 에 꽂은 가짜 컨테이너의 scrollLeft 를 본다.
 */
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], index: 0 }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const useState = (init: unknown) => {
    const i = hooks.index++;
    if (!(i in hooks.slots)) hooks.slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
    const set = (next: unknown) => {
      hooks.slots[i] = typeof next === "function" ? (next as (prev: unknown) => unknown)(hooks.slots[i]) : next;
    };
    return [hooks.slots[i], set];
  };
  const useRef = (init: unknown) => {
    const i = hooks.index++;
    if (!(i in hooks.slots)) hooks.slots[i] = { current: init };
    return hooks.slots[i];
  };
  return {
    ...actual,
    useState: useState as unknown as typeof actual.useState,
    useRef: useRef as unknown as typeof actual.useRef,
  };
});

import { PopularCourseGrid, type PopularCardItem } from "./PopularCourseCards";

type El = { type: unknown; props: Record<string, unknown> };
type GridProps = Parameters<typeof PopularCourseGrid>[0];

const item = (region: string, scope: PopularCardItem["scope"]): PopularCardItem => ({
  key: `${region}-2`,
  href: `/course/${region}/1박2일`,
  region,
  dayLabel: "1박2일",
  badgeDays: "1박2일",
  scope,
  reps: `${region} 명소`,
  meta: "5곳 · 이동 8.1km",
  cover: null,
});

// 해외 2 · 국내 1 (전체 3)
const ITEMS = [item("도쿄", "overseas"), item("오사카", "overseas"), item("제주", "domestic")];

/** 한 번의 렌더 — 훅 순서를 처음부터 다시 읽고, 칩 목록·ul·li 를 꺼낸다. */
function renderGrid(props: GridProps) {
  hooks.index = 0;
  const root = PopularCourseGrid(props) as unknown as { props: { children: El[] } };
  const [chipGroup, row] = root.props.children;
  const buttons = chipGroup.props.children as El[];
  const cells = row.props.children as El[];
  return {
    row,
    buttons,
    cells,
    button: (label: string) => {
      const found = buttons.find((b) => b.props.children === label);
      if (!found) throw new Error(`거르기 칩 없음: ${label}`);
      return found;
    },
  };
}

const click = (b: El) => (b.props.onClick as () => void)();
const isHidden = (li: El) => /\bhidden\b/.test(li.props.className as string);

const SURFACES: { name: string; props: Omit<GridProps, "items"> }[] = [
  { name: "홈(embedded)", props: { embedded: true } },
  { name: "/discover(mobileCarousel)", props: { embedded: false, mobileCarousel: true } },
  { name: "/course(기본 그리드)", props: { embedded: false } },
];

beforeEach(() => {
  hooks.slots.length = 0;
  hooks.index = 0;
});

describe("인기 코스 거르기 칩 — 가로 스크롤 줄 맨 앞으로 초기화", () => {
  it.each(SURFACES)("$name: 칩을 누르면 ul 의 scrollLeft 를 0 으로 되돌린다", ({ props }) => {
    const first = renderGrid({ items: ITEMS, ...props });
    const container = { scrollLeft: 640 };
    (first.row.props.ref as { current: unknown }).current = container;

    click(first.button("국내 1"));
    expect(container.scrollLeft).toBe(0);

    // 이어서 해외로 바꿔도 다시 맨 앞이다.
    const second = renderGrid({ items: ITEMS, ...props });
    container.scrollLeft = 212;
    click(second.button("해외 2"));
    expect(container.scrollLeft).toBe(0);

    // 이미 고른 칩을 다시 눌러도 맨 앞으로 돌아간다.
    const third = renderGrid({ items: ITEMS, ...props });
    container.scrollLeft = 88;
    click(third.button("해외 2"));
    expect(container.scrollLeft).toBe(0);
  });

  it.each(SURFACES)("$name: 처음 렌더·다른 조작만으로는 스크롤을 건드리지 않고, 거르기 표시만 바꾼다", ({ props }) => {
    const first = renderGrid({ items: ITEMS, ...props });
    const container = { scrollLeft: 640 };
    (first.row.props.ref as { current: unknown }).current = container;
    expect(container.scrollLeft).toBe(640);
    expect(first.buttons.map((b) => b.props.children)).toEqual(["전체 3", "해외 2", "국내 1"]);
    expect(first.buttons.map((b) => b.props.selected)).toEqual([true, false, false]);
    expect(first.cells.map(isHidden)).toEqual([false, false, false]);

    // 국내 → 국내 1장만 보이고, 링크 li 는 DOM 에 그대로 3장 남는다(hidden 클래스만 토글).
    click(first.button("국내 1"));
    const second = renderGrid({ items: ITEMS, ...props });
    expect(second.cells).toHaveLength(3);
    expect(second.cells.map(isHidden)).toEqual([true, true, false]);
    expect(second.buttons.map((b) => b.props.selected)).toEqual([false, false, true]);

    // 전체로 돌아오면 3장 모두 다시 보인다.
    click(second.button("전체 3"));
    const third = renderGrid({ items: ITEMS, ...props });
    expect(third.cells.map(isHidden)).toEqual([false, false, false]);
  });

  it("거르기 칩을 눌러도 클래스 배치(PC 그리드·휴대폰 가로 스냅)는 그대로다", () => {
    for (const { props } of SURFACES) {
      const before = renderGrid({ items: ITEMS, ...props });
      const clsBefore = before.row.props.className;
      click(before.button("국내 1"));
      const after = renderGrid({ items: ITEMS, ...props });
      expect(after.row.props.className).toBe(clsBefore);
    }
    // 홈·/discover 는 가로 스크롤 줄, /course 기본은 세로 그리드(가로 스크롤 없음).
    const home = renderGrid({ items: ITEMS, embedded: true });
    expect(home.row.props.className).toContain("overflow-x-auto");
    expect(home.row.props.className).toContain("sm:grid-flow-row sm:grid-cols-2");
    expect(home.row.props.className).toContain("sm:overflow-visible");
    expect(home.row.props.className).not.toContain("md:grid");
    const discover = renderGrid({ items: ITEMS, embedded: false, mobileCarousel: true });
    expect(discover.row.props.className).toContain("overflow-x-auto");
    expect(discover.row.props.className).toContain("md:grid md:grid-cols-2");
    expect(discover.row.props.className).toContain("md:overflow-visible");
    expect(discover.row.props.className).toContain("lg:grid-cols-3");
    const course = renderGrid({ items: ITEMS, embedded: false });
    expect(course.row.props.className).toContain("mt-4 lg:grid-cols-3 grid grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-6");
  });
});
