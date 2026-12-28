import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ConfirmedCoursePage } from "@/lib/server/coursePageIndex";

const confirmedMock = vi.fn<() => Promise<ConfirmedCoursePage[]>>();
vi.mock("@/lib/server/coursePageIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/coursePageIndex")>();
  return { ...actual, fetchConfirmedCoursePages: () => confirmedMock() };
});
vi.mock("@/lib/server/db", () => ({ pool: { query: vi.fn() } }));

import { PopularCoursesSection } from "@/components/PopularCoursesSection";
import { regionTypicalDays } from "@/lib/regionTypicalDays";
import CourseHubPage, { generateMetadata as hubMetadata } from "./(app)/course/all/page";
import { metadata as discoverMetadata } from "./(app)/discover/page";
import RegionHubPage, { generateMetadata as regionMetadata } from "./(app)/course/[region]/page";

// 작업지시서 2026-10-12 "코스 페이지가 고아입니다" §2 — 코스 허브·지역 허브·인기 코스 섹션.

const page = (region: string, days: number, extra: Partial<ConfirmedCoursePage> = {}): ConfirmedCoursePage => ({
  region,
  days: days as 1,
  lastModified: new Date("2026-10-12T00:00:00Z"),
  info: { spotCount: 12, totalDistanceKm: 22.9, imageUrl: `https://www.tradule.co.kr/api/blob/course-maps/${region}.png`, reps: [`${region} 명소1`, `${region} 명소2`] },
  ...extra,
});
const SAMPLE = [page("오사카", 2), page("오사카", 3), page("도쿄", 3), page("방콕", 4), page("서울", 2), page("경주", 2), page("후쿠오카", 3), page("교토", 3), page("삿포로", 3), page("다낭", 4), page("제주", 3), page("부산", 2)];

const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => decodeURIComponent(m[1]));
const titleOf = (m: { title?: unknown }) => (typeof m.title === "string" ? m.title : String((m.title as { absolute?: string })?.absolute ?? ""));

beforeEach(() => confirmedMock.mockReset());

describe("코스 허브 /course/all", () => {
  it("확인된 코스 조합마다 정적 링크 1개 — 사이트맵과 같은 수, 비공개 경로(/planner·/trip·course-open) 링크 없음", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    const html = renderToStaticMarkup(await CourseHubPage());
    const courseLinks = hrefs(html).filter((h) => /^\/course\/[^/]+\/[^/]+$/.test(h));
    expect(courseLinks).toHaveLength(SAMPLE.length);
    expect(new Set(courseLinks).size).toBe(SAMPLE.length);
    expect(hrefs(html).some((h) => h.startsWith("/planner") || h.startsWith("/trip/") || h.includes("course-open"))).toBe(false);
    expect(html).toContain("오사카"); // 지역 카드
    expect(html).toContain("오사카 명소1 · 오사카 명소2"); // 대표 명소 2곳
    expect(html).toContain("/api/blob/course-maps/"); // 지도 썸네일
    expect(html).toContain("emrldtp.com"); // Drive 로드
    expect(hrefs(html)).toContain("/course/오사카"); // 지역 허브 링크
  });

  it("title: '여행 코스 모음 — {N}개 도시 · 일자별 동선 | 트레쥴', canonical /course/all", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    const meta = await hubMetadata();
    expect(titleOf(meta)).toBe("여행 코스 모음 — 11개 도시 · 일자별 동선 | 트레쥴");
    expect(meta.alternates?.canonical).toBe("/course/all");
  });

  it("JSON-LD: CollectionPage ItemList(코스 URL 전부) + BreadcrumbList", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    const html = renderToStaticMarkup(await CourseHubPage());
    expect(html).toContain("CollectionPage");
    expect(html).toContain("BreadcrumbList");
    expect(html.match(/ListItem/g)!.length).toBeGreaterThanOrEqual(SAMPLE.length);
  });

  it("국내 → 해외 순서로 묶는다", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    const html = renderToStaticMarkup(await CourseHubPage());
    expect(html.indexOf("국내")).toBeLessThan(html.indexOf("해외"));
  });
});

describe("인기 여행 코스 섹션 (홈·/discover·/course)", () => {
  it("8~12개 링크 + '전체 보기 → 허브', 지역당 1개", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    const html = renderToStaticMarkup(await PopularCoursesSection({}));
    const links = hrefs(html);
    const courseLinks = links.filter((h) => /^\/course\/[^/]+\/[^/]+$/.test(h));
    expect(courseLinks.length).toBeGreaterThanOrEqual(8);
    expect(courseLinks.length).toBeLessThanOrEqual(12);
    expect(new Set(courseLinks.map((h) => h.split("/")[2])).size).toBe(courseLinks.length); // 지역당 1개
    expect(links).toContain("/course/all");
    expect(courseLinks).toContain("/course/오사카/2박3일"); // 대표 1순위 일수 카드
  });

  it("카드 사진은 next/image 최적화 경로(srcset·sizes)를 쓰고 원본 1600px 을 직접 쓰지 않는다", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    const html = renderToStaticMarkup(await PopularCoursesSection({}));
    const imgs = html.match(/<img[^>]*>/g) ?? [];
    expect(imgs.length).toBeGreaterThan(0);
    for (const img of imgs) {
      expect(img).toContain("sizes=");
      expect(img).toContain("srcSet=");
      expect(img).toMatch(/src="\/_next\/image\?/);
      expect(img).not.toContain("aspect-video");
    }
  });

  it("선정된 카드 모두 대표 명소 줄·사진 출처 줄이 있고, 섹션 아래 출처 목록·거르기 개수·전체 N개 버튼이 실제 데이터로 나온다", async () => {
    // info(reps) 없는 12개 — 표지 사진 spot 으로 대표 명소 줄을 채운다
    const names = ["도쿄", "오사카", "후쿠오카", "방콕", "다낭", "하노이", "타이베이", "부산", "제주", "홍콩", "경주"];
    confirmedMock.mockResolvedValue(names.flatMap((n) => ([1, 2, 3] as const).map((d) => ({ region: n, days: d, lastModified: new Date("2026-12-01T00:00:00Z") }))));
    const html = renderToStaticMarkup(await PopularCoursesSection({ embedded: true }));
    expect(hrefs(html).filter((h) => /^\/course\/[^/]+\/[^/]+$/.test(h))).toHaveLength(11);
    expect(html.match(/ 등 대표 명소/g)).toHaveLength(11);
    expect(html.match(/사진 [^<]+ · (CC0 \/ Public domain|CC BY[^<]*)/g)).toHaveLength(11);
    expect(html).not.toContain("bg-black/45"); // 홈 카드는 사진 위에 출처를 겹치지 않고 맨 아래에 모은다
    expect(html).toContain("사진 출처</summary>");
    expect(html.match(/<img[^>]*fetchPriority="high"/g)).toHaveLength(1); // 첫 카드만 우선 로딩
    expect(html).not.toContain("backdrop-blur-sm");
    expect(html).toContain("전체 33개 코스 보기");
    expect(html).toContain("해외 8");
    expect(html).toContain("국내 3");
  });

  it("머리말·버튼 숫자는 확인된 코스에서 한 번에 센다 — 홈 제목와 어긋나지 않는다(2026-12-15)", async () => {
    // 11개 도시 × 일수 3종 = 코스 33개 / 도시 11개. 색인 목록에는 있어도 확인된 코스가 없는 도시(삿포로)는 안 센다.
    const names = ["도쿄", "오사카", "후쿠오카", "방콕", "다낭", "하노이", "타이베이", "부산", "제주", "홍콩", "경주"];
    confirmedMock.mockResolvedValue(names.flatMap((n) => ([1, 2, 3] as const).map((d) => ({ region: n, days: d, lastModified: new Date("2026-12-01T00:00:00Z") }))));
    const plain = renderToStaticMarkup(await PopularCoursesSection({}));
    const embedded = renderToStaticMarkup(await PopularCoursesSection({ embedded: true }));
    expect(plain).toContain("11개 도시 · 일자별 동선"); // 카드에 보이는 지역 수가 아니라 확인된 코스 전체 — 홈 제목와 같은 "도시" 명칭
    expect(plain).not.toContain("개 지역 · 일자별 동선");
    expect(plain).toContain("전체 33개 코스 보기");
    expect(embedded).toContain("전체 33개 코스 보기");
  });

  it("P1-2(#698): 카드·칩·머리말이 Golden Hour 토큰 — 선택 칩은 FilterChip 색, 출처는 사진 위 오버레이, 하단은 실질 메타", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    const html = renderToStaticMarkup(await PopularCoursesSection({}));
    // 카드 표면 · 텍스트 토큰, 구 브랜드 색 없음.
    expect(html).toContain("border-gh-line");
    expect(html).toContain("shadow-[var(--gh-shadow-card)]");
    expect(html).not.toContain("border-slate-200");
    expect(html).not.toContain("brand-700");
    expect(html).not.toContain("bg-brand-700");
    expect(html).toContain("text-gh-plum");
    // 선택 칩은 FilterChip 과 같은 색·aria-pressed 유지, 미선택 칩은 gh-line.
    const selectedChip = html.match(/<button[^>]*aria-pressed="true"[^>]*>/)?.[0] ?? "";
    expect(selectedChip).toContain("bg-[#fde6da]");
    expect(selectedChip).toContain("border-[#f3cdb9]");
    expect(html.match(/aria-pressed="false"/g)?.length).toBe(2);
    // 사진 출처는 사진 위 오버레이(black/45)로 이동, 하단 줄은 실질 메타(곳 수·이동 km). SAMPLE 11개 지역 중 표지 사진이 있는 9개.
    expect(html.match(/bg-black\/45/g)).toHaveLength(9);
    expect(html).toContain("12곳 · 이동 22.9km");
    expect(html).not.toContain("text-[11.5px]");
  });

  it("C1 /discover(mobileCarousel): md 미만은 가로 스냅 한 줄, md 이상은 그리드 그대로, 13개 링크 모두 초기 HTML 유지 — /course·홈은 그대로", async () => {
    // 실제 /discover 인기 코스 13개 도시
    const regions = ["도쿄", "다낭", "방콕", "경주", "홍콩", "타이베이", "세부", "삿포로", "하노이", "부산", "오사카", "제주", "후쿠오카"];
    confirmedMock.mockResolvedValue(regions.map((region) => page(region, regionTypicalDays(region)[0])));
    const discover = renderToStaticMarkup(await PopularCoursesSection({ mobileCarousel: true }));
    const course = renderToStaticMarkup(await PopularCoursesSection({}));
    const home = renderToStaticMarkup(await PopularCoursesSection({ embedded: true }));
    const courseLinkCount = (html: string) => hrefs(html).filter((h) => /^\/course\/[^/]+\/[^/]+$/.test(h)).length;
    const firstUl = (html: string) => html.match(/<ul[^>]*class="[^"]*"[^>]*>/)?.[0] ?? "";

    // 13개 코스 링크가 초기 SSR HTML 에 그대로 있다(조건부 숨김·제거 없음)
    expect(courseLinkCount(discover)).toBe(13);
    expect(courseLinkCount(course)).toBe(13);
    expect(courseLinkCount(home)).toBe(13);
    expect(discover.match(/<li /g)).toHaveLength(13);
    expect(discover).not.toMatch(/<li class="[^"]*\bhidden\b/);

    // /discover: md 미만 가로 스냅 한 줄 → md 이상 기존 그리드(2열 → lg 3열)
    const discUl = firstUl(discover);
    expect(discUl).toContain("flex");
    expect(discUl).toContain("snap-x");
    expect(discUl).toContain("snap-mandatory");
    expect(discUl).toContain("overflow-x-auto");
    expect(discUl).toContain("md:grid");
    expect(discUl).toContain("md:grid-cols-2");
    expect(discUl).toContain("md:overflow-visible");
    expect(discUl).toContain("lg:grid-cols-3");
    expect(discover.match(/w-\[272px\] shrink-0 snap-start md:w-auto/g)).toHaveLength(13);

    // /course 기본: 세로 1열 → sm 2열 → lg 3열 그리드 그대로, 가로 스크롤 없음
    const courseUl = firstUl(course);
    expect(courseUl).toContain("grid grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-6");
    expect(courseUl).not.toContain("snap-x");
    expect(courseUl).not.toContain("overflow-x-auto");
    expect(courseUl).not.toContain("md:grid");
    expect(course).not.toContain("w-[272px]");

    // 홈 embedded(A안 2026-12-29): 휴대폰 두 줄 가로 스냅 → sm 2열 → lg 4열, md 전환은 없다
    const homeUl = firstUl(home);
    expect(homeUl).toContain("grid-flow-col grid-rows-2");
    expect(homeUl).toContain("sm:grid-flow-row sm:grid-cols-2");
    expect(homeUl).toContain("lg:grid-cols-4");
    expect(homeUl).toContain("sm:overflow-visible");
    expect(homeUl).not.toContain("md:grid");
  });

  it("homeFeature 기본(enabled:false)이면 시안 B 문구가 나오지 않는다", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    expect(renderToStaticMarkup(await PopularCoursesSection({ embedded: true }))).not.toContain("이 코스로 일정 만들기");
  });

  it("확인된 조합이 없으면 아무것도 그리지 않는다", async () => {
    confirmedMock.mockResolvedValue([]);
    expect(await PopularCoursesSection({})).toBeNull();
  });
});

describe("지역 허브 /course/{지역}", () => {
  const render = async (region: string) => renderToStaticMarkup(await RegionHubPage({ params: Promise.resolve({ region }) }));

  it("그 지역의 모든 일수 링크 + 곳 수·km + 브레드크럼(홈 > 허브 > 지역)", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    const html = await render("오사카");
    const links = hrefs(html);
    expect(links).toContain("/course/오사카/1박2일");
    expect(links).toContain("/course/오사카/2박3일");
    // 관련 코스 <nav> 를 기준으로 분리: 카드 목록(바깥)에는 다른 지역 코스가 없고, nav 안에는 있다.
    const navStart = html.indexOf('<nav aria-label="관련 코스"');
    expect(navStart).toBeGreaterThan(-1);
    const navEnd = html.indexOf("</nav>", navStart);
    const outside = hrefs(html.slice(0, navStart) + html.slice(navEnd));
    const inside = hrefs(html.slice(navStart, navEnd));
    expect(outside).not.toContain("/course/도쿄/2박3일");
    expect(inside).toContain("/course/도쿄/2박3일");
    expect(html).toContain("12곳 · 이동 22.9km");
    expect(links).toContain("/course/all");
    expect(titleOf(await regionMetadata({ params: Promise.resolve({ region: "오사카" }) }))).toBe("오사카 여행 코스 — 1박2일~2박3일 일자별 동선 | 트레쥴");
  });

  it("확인된 조합이 없으면 200 빈 페이지 + noindex, 미지원 지역은 404, 별칭은 정본으로 리다이렉트", async () => {
    confirmedMock.mockResolvedValue([]);
    expect(await render("세부")).toContain("앱에서 이 지역 코스 만들기");
    const meta = await regionMetadata({ params: Promise.resolve({ region: "세부" }) });
    expect(meta.robots).toMatchObject({ index: false });
    await expect(render("아틀란티스")).rejects.toThrow();
    const alias = await render("발리").catch((e) => e as { digest?: string });
    expect(String((alias as { digest?: string }).digest)).toContain(encodeURIComponent("우붓"));
  });
});

// 작업지시서 2026-11-29 "허브 og:image 누락" — openGraph 정의가 layout 의 openGraph 를 교체하므로 images 를 직접 명시해야 한다.
describe("허브 공유 미리보기 이미지(og:image)", () => {
  const ogUrls = (m: { openGraph?: unknown }) => {
    const imgs = (m.openGraph as { images?: unknown } | undefined)?.images;
    return (Array.isArray(imgs) ? imgs : []).map((i) => (typeof i === "string" ? i : (i as { url: string }).url));
  };

  it("/course/all: 기본 /opengraph-image, locale ko_KR", async () => {
    confirmedMock.mockResolvedValue(SAMPLE);
    const meta = await hubMetadata();
    expect(ogUrls(meta)).toEqual(["/opengraph-image"]);
    expect((meta.openGraph as { locale?: string }).locale).toBe("ko_KR");
  });

  it("/course/{지역}: 대표 일수 코스의 지도 URL(상세 og:image 와 같은 값), twitter 도 동일", async () => {
    const url = "https://www.tradule.co.kr/api/content/course-map?region=오사카&days=3&v=abc";
    confirmedMock.mockResolvedValue([page("오사카", 2, { info: { spotCount: 8, totalDistanceKm: 10, imageUrl: "https://www.tradule.co.kr/api/content/course-map?region=오사카&days=2&v=zzz", reps: [] } }), page("오사카", 3, { info: { spotCount: 12, totalDistanceKm: 20, imageUrl: url, reps: [] } })]);
    const meta = await regionMetadata({ params: Promise.resolve({ region: "오사카" }) });
    expect(ogUrls(meta)).toEqual([url]);
    expect((meta.twitter as { images?: string[] }).images).toEqual([url]);
  });

  it("/course/{지역}: 지도가 없으면 /opengraph-image 폴백", async () => {
    confirmedMock.mockResolvedValue([page("오사카", 3, { info: undefined })]);
    const meta = await regionMetadata({ params: Promise.resolve({ region: "오사카" }) });
    expect(ogUrls(meta)).toEqual(["/opengraph-image"]);
    expect((meta.twitter as { images?: string[] }).images).toEqual(["/opengraph-image"]);
  });

  it("/discover: og:url=/discover + images 비어 있지 않음", () => {
    expect((discoverMetadata.openGraph as { url?: string }).url).toBe("/discover");
    expect(ogUrls(discoverMetadata).length).toBeGreaterThan(0);
  });
});
