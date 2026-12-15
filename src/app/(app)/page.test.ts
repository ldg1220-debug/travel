import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

// 홈 페이지는 여권 스탬프 숫자를 서버에서 센다(coursePageIndex → DB). 이 테스트는 그 값을 가짜 목록으로 바꿔 본다.
const captured = vi.hoisted(() => ({ props: undefined as { courseCount?: number } | undefined }));
const confirmedMock = vi.hoisted(() => ({ fn: vi.fn(async () => [] as { region: string; days: number }[]) }));

vi.mock("./HomeClient", () => ({
  HomePage: (props: { courseCount?: number }) => {
    captured.props = props;
    return null;
  },
}));
vi.mock("@/components/PopularCoursesSection", () => ({ PopularCoursesSection: () => null })); // 서버 컴포넌트(DB) — 이 테스트는 Drive 범위만 본다
vi.mock("@/lib/server/coursePageIndex", () => ({ fetchConfirmedCoursePages: confirmedMock.fn }));

import Page from "./page";

// 작업지시서 2026-10-08 "#300 검증" §2 — Travelpayouts Drive: 홈(/)에 로드, 공유 토큰이 URL에 있는 페이지에는 로드하지 않는다.
describe("Travelpayouts Drive 범위", () => {
  it("홈 HTML에 사용자 제공 스니펫 src가 정확히 한 번 들어간다", async () => {
    const html = renderToStaticMarkup(await Page());
    expect(html.match(/emrldtp\.com\/NTYzMDg1\.js\?t=563085/g)).toHaveLength(1);
  });

  it("공유 토큰이 URL에 있는 페이지(/planner/[shareToken]·/trip/[id])의 서버 컴포넌트는 정적 Drive 스크립트를 넣지 않는다", () => {
    for (const rel of ["planner/[shareToken]/page.tsx", "trip/[id]/page.tsx", "planner/page.tsx"]) {
      let source = "";
      try {
        source = readFileSync(join(__dirname, rel), "utf-8");
      } catch {
        continue; // 파일 구조가 달라도 이 가드는 "있으면 검사"다
      }
      expect(source, rel).not.toContain("TravelpayoutsDriveScript");
    }
  });
});

// 2026-12-15 — 홈 여권 스탬프가 색인 목록 수(13)를 그대로 써서 인기 코스 버튼(확인된 코스 12)과 어긋났다.
describe("홈 여권 스탬프 숫자", () => {
  it("서버가 센 '지금 열리는 코스'의 도시 수를 내려준다 — 같은 도시의 다른 일수는 한 번만 센다", async () => {
    confirmedMock.fn.mockResolvedValue([
      { region: "오사카", days: 3 },
      { region: "오사카", days: 4 },
      { region: "도쿄", days: 3 },
    ]);
    renderToStaticMarkup(await Page());
    expect(captured.props?.courseCount).toBe(2);
  });
});
