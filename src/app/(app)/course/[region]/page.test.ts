import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CourseBrief } from "@/lib/server/courseBrief";

// 지시서 2026-12-22 region-hub-content — 지역 허브: 저장본 일자별 요약 / 사전 대표 명소 / 해외 eSIM / 읽기 실패 시에도 렌더.
const peekBriefMock = vi.fn<() => Promise<CourseBrief | null>>();
const peekStaleBriefMock = vi.fn<() => Promise<CourseBrief | null>>();
vi.mock("@/lib/server/courseBrief", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/courseBrief")>();
  return { ...actual, peekBrief: () => peekBriefMock(), peekStaleBrief: () => peekStaleBriefMock() };
});
vi.mock("@/lib/server/placeDisplayNames", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/placeDisplayNames")>();
  return { ...actual, applyDisplayNamesStale: async <T,>(b: T) => b };
});
const pagesFor = (region: string, days: number) => [{ region, days, lastModified: new Date(), info: { spotCount: 12, totalDistanceKm: 10, imageUrl: null, reps: [] } }];
const confirmedMock = vi.fn();
vi.mock("@/lib/server/coursePageIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/coursePageIndex")>();
  return { ...actual, fetchConfirmedCoursePages: () => confirmedMock() };
});

import RegionHubPage from "./page";

const spot = (name: string, day: number, order: number) => ({ name, day, order, category: "관광지", lat: 35, lng: 139, rating: null, reviewCount: null }) as unknown as CourseBrief["spots"][number];
const brief = (region: string, days: number): CourseBrief =>
  ({
    region,
    days,
    spots: [
      ...["센소지", "스카이트리", "우에노 공원", "아메요코", "메이지 신궁"].map((n, i) => spot(n, 1, i + 1)),
      ...["시부야 스카이", "하라주쿠", "오모테산도", "신주쿠 교엔"].map((n, i) => spot(n, 2, i + 1)),
      ...["오다이바", "팀랩", "츠키지 시장", "하마리큐"].map((n, i) => spot(n, 3, i + 1)),
    ],
  }) as unknown as CourseBrief;

async function render(region: string) {
  return renderToStaticMarkup(await RegionHubPage({ params: Promise.resolve({ region }) }));
}

describe("지역 허브 본문 보강", () => {
  beforeEach(() => {
    peekBriefMock.mockReset().mockResolvedValue(null);
    peekStaleBriefMock.mockReset().mockResolvedValue(null);
    confirmedMock.mockReset();
  });

  it("저장본이 있으면 일자별 장소 이름을 보여 주고, 해외라 eSIM·표지가 있다", async () => {
    confirmedMock.mockResolvedValue(pagesFor("도쿄", 3));
    peekBriefMock.mockResolvedValue(brief("도쿄", 3));
    const html = await render("도쿄");
    expect(html).toContain("1일차");
    expect(html).toContain("2일차");
    expect(html).toContain("3일차");
    expect(html).toContain("센소지 → 스카이트리");
    expect(html).toContain("tp.media"); // eSIM 제휴 링크
    expect(html).toContain("사진:"); // 표지 출처 표시
    expect(html).toContain("장소 정보 제공:"); // 저장된 Google 장소 이름을 보여 주므로 출처 표시
  });

  it("저장본이 없으면 사전 대표 명소 한 줄(5xx 없음)", async () => {
    confirmedMock.mockResolvedValue(pagesFor("다낭", 4));
    const html = await render("다낭");
    expect(html).toContain("대표 명소: 미케 해변 · 린응사 · 다낭 대성당");
    expect(html).not.toContain("1일차");
    expect(html).not.toContain("Google Maps"); // 우리 사전 이름만 있을 때는 Google 출처 아님
  });

  it("국내(경주)는 eSIM 이 없다", async () => {
    confirmedMock.mockResolvedValue(pagesFor("경주", 2));
    const html = await render("경주");
    expect(html).not.toContain("esim");
    expect(html).not.toContain("eSIM");
  });

  it("저장본 읽기가 실패해도 렌더된다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    confirmedMock.mockResolvedValue(pagesFor("도쿄", 3));
    peekBriefMock.mockRejectedValue(new Error("db down"));
    peekStaleBriefMock.mockRejectedValue(new Error("db down"));
    const html = await render("도쿄");
    expect(html).toContain("도쿄 여행 코스");
    expect(html).toContain("대표 명소:");
  });

  it("코스가 하나도 없으면 eSIM·요약 없이 렌더", async () => {
    confirmedMock.mockResolvedValue([]);
    const html = await render("도쿄");
    expect(html).not.toContain("tp.media");
    expect(html).not.toContain("대표 명소:");
  });
});
