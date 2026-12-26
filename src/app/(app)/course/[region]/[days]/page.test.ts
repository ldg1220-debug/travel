import { beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CourseBrief, CourseBriefSpot } from "@/lib/server/courseBrief";

// 작업지시서 2026-09-22 "sitemap에 올린 코스 페이지 20개가 전부
// 404입니다" §2 — 기존 단위 테스트(coursePages.test.ts)는 게이트
// 함수(isCoursePageEnabled/isCourseBriefThin 등)를 직접 불렀을 뿐, 실제
// 라우트(generateMetadata + 페이지 컴포넌트)를 부르지 않아 "메타데이터는
// 성공하고 본문만 notFound()를 던진다"는 회귀를 못 잡았다. 이 테스트는
// 실제 page.tsx 모듈(generateMetadata + 기본 export)을 그대로 불러 두
// 곳이 같은 입력에 대해 항상 같은 결론을 내는지 확인한다 —
// getCourseBrief를 모킹해 결정적인 입력을 준다(courseBrief.ts는
// Postgres pool을 끌고 오므로 이 저장소의 다른 테스트들처럼 순수 함수만
// 테스트하는 대신, 여기선 불가피하게 vi.mock을 쓴다 — page.tsx가 실제로
// 부르는 모듈 경계 자체가 회귀의 원인이라 우회할 수 없다).
//
// 두 호출부가 실제로 결과를 공유하는지(React cache()가 통하는지)는 이
// 테스트로 검증할 수 없다 — 모킹된 getCourseBrief는 항상 같은 값을
// 돌려주므로 애초에 같은 값만 관찰된다. 그 dedup 자체은
// courseBrief.test.ts의 dedupeInFlight 테스트가 검증한다.

const getCourseBriefMock = vi.fn<(region: string, days: 1 | 2 | 3) => Promise<CourseBrief>>();
const lastOptions: { value?: { requestSource?: string; humanEntry?: string } } = {};
const peekBriefMock = vi.fn<() => Promise<CourseBrief | null>>();
// 2026-12-14 — 워밍 몫 부족으로 오늘 갱신을 못 한 색인 코스의 지난 저장본(TTL 밖) 읽기.
const peekStaleBriefMock = vi.fn<() => Promise<CourseBrief | null>>().mockResolvedValue(null);

vi.mock("@/lib/server/courseBrief", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/courseBrief")>();
  return {
    ...actual,
    peekBrief: () => peekBriefMock(),
    peekStaleBrief: () => peekStaleBriefMock(),
    getCourseBrief: (region: string, days: 1 | 2 | 3, _budget?: number, options?: { requestSource?: string; humanEntry?: string }) => {
      lastOptions.value = options;
      return getCourseBriefMock(region, days);
    },
  };
});

vi.mock("@/lib/server/coursePageIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/coursePageIndex")>();
  return { ...actual, fetchConfirmedCoursePages: vi.fn().mockResolvedValue([]) };
});

const bumpCounterMock = vi.fn();
const recordPageVisitMock = vi.fn();
const recordOutcomeMock = vi.fn();
vi.mock("@/lib/server/courseBuildStatus", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/courseBuildStatus")>();
  return { ...actual, recordCoursePageVisit: (...a: unknown[]) => recordPageVisitMock(...a), bumpCourseCounter: (...a: unknown[]) => bumpCounterMock(...a), recordBlogLandingCourse: vi.fn(), recordHumanOutcome: (...a: unknown[]) => recordOutcomeMock(...a) };
});

const readSkeletonMock = vi.fn().mockResolvedValue(null);
vi.mock("@/lib/server/courseSkeleton", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/courseSkeleton")>();
  return { ...actual, readCourseSkeleton: (...x: unknown[]) => readSkeletonMock(...x) };
});

const recordVisitMock = vi.fn();
vi.mock("@/lib/server/courseVisits", () => ({ recordCourseVisit: (...a: unknown[]) => recordVisitMock(...a) }));
const trackEventMock = vi.fn();
vi.mock("@/lib/trackFeatureEvent", () => ({ trackFeatureEvent: (...a: unknown[]) => trackEventMock(...a) }));
// 기본은 사람(브라우저 UA + Accept-Language) — 색인 대상이 아닌 코스도 사람이 열면 그 자리에서 만든다(2026-10-28).
const HUMAN_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const uaRef = { value: HUMAN_UA as string | null };
const preloadMock = vi.fn();
vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), preload: (...a: unknown[]) => preloadMock(...a) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(uaRef.value ? { "user-agent": uaRef.value, "accept-language": "ko-KR,ko;q=0.9" } : {}) }));

vi.mock("@/lib/server/coursePageLinks", () => ({
  fetchRelatedTripPosts: vi.fn().mockResolvedValue([]),
}));

/** generateMetadata의 title은 {absolute}(layout 템플릿 우회) 또는 문자열 — 어느 쪽이든 문자열로 꺼낸다. */
function titleOf(metadata: { title?: unknown }): string {
  const t = metadata.title;
  if (typeof t === "string") return t;
  if (t && typeof t === "object" && "absolute" in t) return String((t as { absolute: string }).absolute);
  return "";
}

function spot(overrides: Partial<CourseBriefSpot> = {}): CourseBriefSpot {
  return {
    name: "황리단길",
    category: "상권",
    lat: 35.83,
    lng: 129.21,
    order: 1,
    day: 1,
    toNextMinutes: 12,
    toNextMode: "walk",
    ...overrides,
  };
}

function thickBrief(overrides: Partial<CourseBrief> = {}): CourseBrief {
  return {
    region: "경주",
    days: 3,
    totalDistanceKm: 19.8,
    spots: Array.from({ length: 12 }, (_, i) => spot({ order: i + 1, day: ((i % 3) + 1) as 1 | 2 | 3 })),
    imageUrl: null,
    appUrl: "https://www.tradule.co.kr/api/content/course-open?region=%EA%B2%BD%EC%A3%BC&days=3",
    ratingPolicy: "on-click",
    distanceSource: "route",
    dayTotals: [],
    dayImageUrls: [],
    ...overrides,
  };
}

// 2026-12-21 course-loading-shell — 기본은 "저장본 있음"(대기 화면 없이 본문). 저장본 없음은 아래 전용 블록에서 peekBrief 를 null 로 바꿔 확인한다.
beforeEach(() => {
  peekBriefMock.mockReset();
  peekBriefMock.mockResolvedValue(thickBrief());
});

describe("코스 페이지 대기 화면(loading.tsx) 제거 — 2026-12-21 course-loading-shell", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
    getCourseBriefMock.mockResolvedValue(thickBrief());
    uaRef.value = HUMAN_UA;
  });

  it("loading.tsx 가 다시 생기면 실패한다 (코스 페이지 전체를 감싸 상태 코드를 200 으로 굳힌다)", () => {
    expect(existsSync(join(__dirname, "loading.tsx"))).toBe(false);
  });

  it("저장본 있음 → 대기 화면 없이 본문이 그대로 나오고 h1 은 1개", async () => {
    const { default: CoursePage } = await import("./page");
    const html = renderToStaticMarkup(await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) }));
    expect(html).not.toContain("코스를 만드는 중이에요");
    // 공유 버튼의 알림 영역(role=status)은 본문에 있다 — 대기 껍데기(스피너)가 없는지로 본다.
    expect(html).not.toContain("animate-spin");
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toContain("경주 2박3일 코스");
  });

  it("저장본 없음 + 사람 → Suspense 로 대기 안내(<p>, role=status)를 보이고 <h1> 은 쓰지 않는다", async () => {
    peekBriefMock.mockResolvedValue(null);
    const { default: CoursePage } = await import("./page");
    const el = (await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) })) as { props: { fallback: unknown } };
    const html = renderToStaticMarkup(el.props.fallback as ReactElement);
    expect(html).toContain('role="status"');
    expect(html).toContain("코스를 만드는 중이에요");
    expect(html).toContain("최대 약 20초");
    expect(html).not.toContain("<h1");
    expect(getCourseBriefMock).not.toHaveBeenCalled(); // 대기 안내를 고르는 판단만으로는 만들기·방문 집계가 돌지 않는다
  });

  it("저장본 없음이어도 봇은 만들지 않으므로 대기 껍데기 없이 곧바로 본문 처리", async () => {
    peekBriefMock.mockResolvedValue(null);
    uaRef.value = "Mozilla/5.0 (compatible; Googlebot/2.1)";
    const { default: CoursePage } = await import("./page");
    const html = renderToStaticMarkup(await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) }));
    expect(html).not.toContain("코스를 만드는 중이에요");
  });

  it("주소 거절은 저장본 없음·사람이어도 Suspense 밖에서 곧바로 notFound", async () => {
    peekBriefMock.mockResolvedValue(null);
    const { default: CoursePage } = await import("./page");
    await expect(CoursePage({ params: Promise.resolve({ region: "없는도시", days: "2박3일" }) })).rejects.toThrow();
    expect(getCourseBriefMock).not.toHaveBeenCalled();
  });

  it("숫자 일수는 저장본 없음이어도 Suspense 밖에서 곧바로 permanentRedirect(정본 주소·utm 유지)", async () => {
    peekBriefMock.mockResolvedValue(null);
    const { default: CoursePage } = await import("./page");
    await expect(CoursePage({ params: Promise.resolve({ region: "경주", days: "3" }), searchParams: Promise.resolve({ utm_source: "maeilg" }) })).rejects.toMatchObject({
      digest: expect.stringMatching(/NEXT_REDIRECT;replace;.*2%EB%B0%953%EC%9D%BC|NEXT_REDIRECT;replace;.*2박3일/),
    });
    expect(getCourseBriefMock).not.toHaveBeenCalled();
  });
});

describe("generateMetadata와 CoursePage가 같은 입력에 대해 항상 일치한다 (§2 회귀 방지)", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
  });

  it("실제 코스가 있으면 메타데이터가 실제 제목을 쓰고, 본문도 notFound()를 던지지 않는다", async () => {
    getCourseBriefMock.mockResolvedValue(thickBrief());
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "경주", days: "2박3일" });

    const metadata = await generateMetadata({ params });
    expect(titleOf(metadata)).toContain("경주 2박3일 코스 — 12곳");
    expect(titleOf(metadata)).toContain("| 트레쥴");

    await expect(CoursePage({ params })).resolves.toBeTruthy();
  });

  // 작업지시서 2026-09-23 "404 원인 확정: params가 디코딩되지 않습니다" —
  // Vercel 런타임 로그로 확정된 진짜 원인: params.region/days가
  // 퍼센트 인코딩된 채로("%EA%B2%BD%EC%A3%BC") 들어오는 경우가
  // 있었는데, 그동안의 테스트는 항상 디코딩된 문자열("경주")을 직접
  // 넣어 이 경로를 한 번도 실행하지 않았다(§4의 지적 그대로).
  it("params가 퍼센트 인코딩된 채로 와도(실제 런타임 로그에서 확인된 상황) 정상 동작한다", async () => {
    getCourseBriefMock.mockResolvedValue(thickBrief());
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: encodeURIComponent("경주"), days: encodeURIComponent("2박3일") });

    const metadata = await generateMetadata({ params });
    expect(titleOf(metadata)).toContain("경주 2박3일 코스 — 12곳");
    expect(titleOf(metadata)).toContain("| 트레쥴");
    await expect(CoursePage({ params })).resolves.toBeTruthy();
    // 디코딩된 값으로 getCourseBrief를 불렀는지도 확인한다 — 인코딩된
    // 문자열 그대로 넘겼다면 isCoursePageEnabled에서 걸러져 아예 호출되지 않았을 것이다.
    expect(getCourseBriefMock).toHaveBeenCalledWith("경주", 3);
  });

  it("NFD(자모 분해)로 정규화된 params도 정상 동작한다 (#266의 NFC 정규화와 이번 디코딩이 함께 필요한 경우)", async () => {
    getCourseBriefMock.mockResolvedValue(thickBrief());
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "경주".normalize("NFD"), days: "2박3일" });

    const metadata = await generateMetadata({ params });
    expect(titleOf(metadata)).toContain("12곳");
    await expect(CoursePage({ params })).resolves.toBeTruthy();
  });

  it("지원하지 않는 지역은 getCourseBrief를 부르지도 않고 둘 다 '못 찾음'으로 일치한다", async () => {
    getCourseBriefMock.mockResolvedValue(thickBrief({ region: "아틀란티스" }));
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "아틀란티스", days: "2박3일" });

    const metadata = await generateMetadata({ params });
    expect(titleOf(metadata)).toBe("코스를 찾을 수 없어요 - 트레쥴");
    await expect(CoursePage({ params })).rejects.toThrow();
    expect(getCourseBriefMock).not.toHaveBeenCalled();
  });

  it("미지원 지역 에러(UnsupportedRegionError)가 나면 둘 다 '못 찾음'으로 일치한다", async () => {
    const { UnsupportedRegionError } = await vi.importActual<typeof import("@/lib/server/courseBrief")>("@/lib/server/courseBrief");
    getCourseBriefMock.mockRejectedValue(new UnsupportedRegionError("경주"));
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "경주", days: "2박3일" });

    const metadata = await generateMetadata({ params });
    expect(titleOf(metadata)).toBe("코스를 찾을 수 없어요 - 트레쥴");
    await expect(CoursePage({ params })).rejects.toThrow();
  });

  // 색인 대상이 아닌 경주 1박2일(days=2)로 기존 동작을 확인한다 — 색인 코스(경주 2박3일)는 아래 "색인 코스 저장본 없음" 블록.
  it("getCourseBrief가 어떤 에러를 던지든(LLM/외부 API 일시 장애 등) 페이지가 정체불명으로 죽는 대신 제어된 '못 찾음'으로 내려간다 (작업지시서 2026-09-22 '이번엔 라우트 자체가 인식되지 않습니다' §5)", async () => {
    getCourseBriefMock.mockRejectedValue(new Error("anthropic 500"));
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "경주", days: "1박2일" });

    const metadata = await generateMetadata({ params });
    // 작업지시서 2026-10-15 장애 §2③ — 일시적 실패는 404 가 아니다(색인 보호): "준비 중" 메타 + 제어된 일시 오류.
    expect(titleOf(metadata)).toBe("코스를 준비하고 있어요 - 트레쥴");
    // getCourseBrief의 원본 에러("anthropic 500")가 그대로 페이지 밖으로 새 나가면 안 된다.
    await expect(CoursePage({ params })).rejects.toThrow("course-page-unavailable");
    await expect(CoursePage({ params })).rejects.not.toThrow("anthropic 500");
  });

  it("얇은 콘텐츠(스팟<5)는 404 가 아니라 일시 오류로 일치한다 (작업지시서 2026-10-15 장애 §2③)", async () => {
    getCourseBriefMock.mockResolvedValue(thickBrief({ spots: [spot(), spot(), spot()] }));
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "경주", days: "1박2일" });

    const metadata = await generateMetadata({ params });
    expect(titleOf(metadata)).toBe("코스를 준비하고 있어요 - 트레쥴");
    await expect(CoursePage({ params })).rejects.toThrow("course-page-unavailable");
  });

  it("평점이 없는 코스도 스팟 수만 충분하면 200 이다 · 스팟이 모자라면 얇다 (작업지시서 2026-10-20 평점은 장소를 눌렀을 때만 §1②)", async () => {
    const { default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "경주", days: "1박2일" });
    getCourseBriefMock.mockResolvedValue(thickBrief());
    await expect(CoursePage({ params })).resolves.toBeTruthy();
    getCourseBriefMock.mockResolvedValue(thickBrief({ spots: Array.from({ length: 3 }, (_, i) => spot({ order: i + 1 })) }));
    await expect(CoursePage({ params })).rejects.toThrow("course-page-unavailable");
  });

  // ---- 작업지시서 2026-10-08 "코스 페이지가 전부 404입니다" §1 — 허용목록이 아니라 (지원 지역 × 일수 범위)가 입구다.
  const thickFor = (region: string, days: 1 | 2 | 3 | 4 | 5 | 6 | 7, count: number, extra: Partial<CourseBriefSpot> = {}) =>
    thickBrief({ region, days, spots: Array.from({ length: count }, (_, i) => spot({ order: i + 1, day: ((i % days) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7, ...(i === 0 ? extra : {}) })) });

  it.each([
    ["서울", "1박2일", 2, 8],
    ["경주", "2박3일", 3, 12],
    ["오사카", "2박3일", 3, 12],
    ["도쿄", "당일치기", 1, 5],
  ])("허용목록 밖이던 조합도 200: %s %s", async (region, label, days, count) => {
    getCourseBriefMock.mockResolvedValue(thickFor(region, days as 1 | 2 | 3, count));
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region, days: label });
    expect(titleOf(await generateMetadata({ params }))).toContain(`${region} ${label} 코스`);
    await expect(CoursePage({ params })).resolves.toBeTruthy();
    expect(getCourseBriefMock).toHaveBeenCalledWith(region, days);
  });

  it("세부 5박7일(휴양형 7일)도 200 — 해변이 있는 코스", async () => {
    getCourseBriefMock.mockResolvedValue(thickFor("세부", 7, 16, { beach: true }));
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "세부", days: "5박7일" });
    expect(titleOf(await generateMetadata({ params }))).toContain("세부 5박7일 코스");
    await expect(CoursePage({ params })).resolves.toBeTruthy();
  });

  it("휴양형인데 해변이 없는 코스는 API(no_beach)와 같이 '못 찾음'", async () => {
    getCourseBriefMock.mockResolvedValue(thickFor("세부", 7, 16));
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "세부", days: "5박7일" });
    expect(titleOf(await generateMetadata({ params }))).toBe("코스를 준비하고 있어요 - 트레쥴");
    await expect(CoursePage({ params })).rejects.toThrow("course-page-unavailable");
  });

  it("일수 범위를 벗어나면 getCourseBrief 없이 '못 찾음' — 도시형 6일(5박6일), 휴양형 당일치기", async () => {
    const { generateMetadata, default: CoursePage } = await import("./page");
    for (const [region, days] of [["오사카", "5박6일"], ["세부", "당일치기"]] as const) {
      const params = Promise.resolve({ region, days });
      expect(titleOf(await generateMetadata({ params }))).toBe("코스를 찾을 수 없어요 - 트레쥴");
      await expect(CoursePage({ params })).rejects.toMatchObject({ digest: expect.stringContaining("404") }); // 존재하지 않는 지역·일수만 404
    }
    expect(getCourseBriefMock).not.toHaveBeenCalled();
  });

  it("숫자 일수(/course/오사카/3)와 별칭(/course/발리/…)은 정본 주소로 영구 리다이렉트한다 — 404가 아니다", async () => {
    const { default: CoursePage } = await import("./page");
    const numeric = await CoursePage({ params: Promise.resolve({ region: "오사카", days: "3" }) }).catch((e) => e as { digest?: string });
    expect(String((numeric as { digest?: string }).digest)).toContain("NEXT_REDIRECT");
    expect(String((numeric as { digest?: string }).digest)).toContain(`/course/${encodeURIComponent("오사카")}/${encodeURIComponent("2박3일")}`);
    const alias = await CoursePage({ params: Promise.resolve({ region: "발리", days: "1박2일" }) }).catch((e) => e as { digest?: string });
    expect(String((alias as { digest?: string }).digest)).toContain(`/course/${encodeURIComponent("우붓")}/${encodeURIComponent("1박2일")}`);
    expect(getCourseBriefMock).not.toHaveBeenCalled();
  });

  it("탈락하면 사유가 로그 한 줄로 남는다(region·days·brief 상태)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    getCourseBriefMock.mockResolvedValue(thickBrief({ spots: [spot(), spot(), spot()] }));
    const { default: CoursePage } = await import("./page");
    await expect(CoursePage({ params: Promise.resolve({ region: "경주", days: "1박2일" }) })).rejects.toThrow("course-page-unavailable");
    expect(warn.mock.calls.some((c) => String(c[0]).includes("[course-page]") && String(c[0]).includes("reason=thin"))).toBe(true);
    warn.mockRestore();
  });

  it("본문에 일자별 카드·JSON-LD(TouristTrip·BreadcrumbList)·CTA 문구가 SSR로 들어간다", async () => {
    getCourseBriefMock.mockResolvedValue(thickBrief({ dayTotals: [{ day: 1, distanceKm: 3.2, spotCount: 4 }] }));
    const { default: CoursePage } = await import("./page");
    const element = await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(element);
    expect(html).toContain("1일차");
    expect(html).toContain("TouristTrip");
    expect(html).toContain("BreadcrumbList");
    expect(html).toContain("이 코스로 내 일정 만들기");
  });
});

describe("코스 상세 지도 이미지 우선순위 (2026-11-30 course-lcp-priority → 2026-12-18 표지 LCP 합의로 조정)", () => {
  it("동선 지도 <img> 는 lazy 도 fetchPriority low 도 아니고(휴대폰 LCP), 768px 미만 preload 는 high·이상은 low", async () => {
    preloadMock.mockClear();
    getCourseBriefMock.mockResolvedValue(thickBrief({ imageUrl: "/api/content/course-map?region=%EA%B2%BD%EC%A3%BC&days=3" }));
    const { default: CoursePage } = await import("./page");
    const element = await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(element);
    const img = html.match(/<img[^>]*course-map[^>]*>/)?.[0] ?? "";
    expect(img).not.toContain('fetchPriority="low"');
    expect(img).not.toContain('loading="lazy"');
    const calls = preloadMock.mock.calls.map((c) => ({ href: c[0] as string, ...(c[1] as { fetchPriority?: string; media?: string; imageSizes?: string }) }));
    const mapCalls = calls.filter((o) => o.href.includes("course-map"));
    const coverCalls = calls.filter((o) => o.href.includes("course-covers"));
    // 지도: 휴대폰 high 그대로 · 768px 이상 low
    expect(mapCalls.find((o) => o.media === "(max-width: 767px)")?.fetchPriority).toBe("high");
    expect(mapCalls.find((o) => o.media === "(min-width: 768px)")?.fetchPriority).toBe("low");
    expect(new Set(mapCalls.map((o) => o.imageSizes)).size).toBe(mapCalls.length); // React 중복 제거 키가 달라야 둘 다 나간다
    // 표지: preload 는 768px 이상 high 하나뿐(휴대폰 preload 없음), <img> 는 fetchPriority 없음 — 휴대폰에서 지도와 high 경쟁 안 함.
    expect(coverCalls).toHaveLength(1);
    expect(coverCalls[0].fetchPriority).toBe("high");
    expect(coverCalls[0].media).toBe("(min-width: 768px)");
    const cover = html.match(/<img[^>]*data-lcp="cover"[^>]*>/)?.[0] ?? "";
    expect(cover.toLowerCase()).not.toContain("fetchpriority");
    expect(cover).not.toContain('loading="lazy"');
  });
});

// 작업지시서 2026-10-13 Search Console "리뷰 스니펫" 심각 오류 — 코스 상세 JSON-LD 에 aggregateRating 이 다시 들어가는 걸 막는다.
describe("코스 상세 JSON-LD (리뷰 스니펫 오류 방지)", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
  });

  it("aggregateRating 이 0개이고, JSON-LD 블록은 TouristTrip · BreadcrumbList 둘뿐이며 화면에도 평점 표기가 없다", async () => {
    getCourseBriefMock.mockResolvedValue(thickBrief());
    const { default: CoursePage } = await import("./page");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) }));
    expect(html).not.toContain("aggregateRating");
    expect(html).not.toContain("AggregateRating");
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1].replace(/&quot;/g, '"')) as { "@type": string });
    expect(blocks.map((b) => b["@type"]).sort()).toEqual(["BreadcrumbList", "TouristTrip"]);
    expect(html).not.toContain("평점"); // 작업지시서 2026-10-20 — 코스 화면에는 평점 표기가 없다(눌러서 여는 상세에서만)
  });
});

// 작업지시서 2026-10-13 "PR #316 후속: Google 출처 표시" A-1 → 2026-10-20: 평점이 없으므로 "장소 정보 제공: Google Maps"(이름·위치도 Google 콘텐츠).
describe("코스 상세 페이지 Google 출처 표시", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
  });

  it("목록 아래에 '장소 정보 제공: Google Maps' 출처가 한 번", async () => {
    const { default: CoursePage } = await import("./page");
    const { renderToStaticMarkup } = await import("react-dom/server");
    getCourseBriefMock.mockResolvedValue(thickBrief());
    const html = renderToStaticMarkup(await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) }));
    expect(html.match(/Google Maps/g)).toHaveLength(1);
    expect(html).toContain("장소 정보 제공:");
    expect(html).not.toContain("평점·리뷰 정보 제공:");
    expect(html).toMatch(/<span[^>]*translate="no"[^>]*>Google Maps<\/span>/);
  });
});


// 작업지시서 2026-10-21 "#333 검증" §2① — 검색 로봇은 방문 기록·재생성을 일으키지 않는다.
describe("코스 페이지 — 검색 로봇", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
    getCourseBriefMock.mockResolvedValue(thickBrief());
    recordVisitMock.mockReset();
    uaRef.value = null;
    lastOptions.value = undefined;
  });

  it("Googlebot/Yeti 는 requestSource=bot 이고 방문을 기록하지 않는다", async () => {
    const { default: CoursePage } = await import("./page");
    for (const ua of ["Mozilla/5.0 (compatible; Googlebot/2.1)", "Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)"]) {
      uaRef.value = ua;
      await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
      expect(lastOptions.value).toMatchObject({ requestSource: "bot" });
    }
    expect(recordVisitMock).not.toHaveBeenCalled();
  });

  it("일반 브라우저는 user 이고 방문을 기록한다", async () => {
    const { default: CoursePage } = await import("./page");
    uaRef.value = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
    await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
    expect(lastOptions.value).toMatchObject({ requestSource: "user" });
    expect(recordVisitMock).toHaveBeenCalledTimes(1);
  });
});

// 작업지시서 2026-10-28 "코스 페이지는 사람이 열 때만" — 색인 대상(indexedCourses.json)이 아닌 코스는 noindex · JSON-LD 없음, 사람만 그 자리에서 생성한다.
describe("코스 페이지 — 색인 대상 13개 외에는 요청 시 생성", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
    getCourseBriefMock.mockResolvedValue(thickBrief());
    peekBriefMock.mockReset();
    peekBriefMock.mockResolvedValue(null);
    uaRef.value = HUMAN_UA;
  });
  const render = async (region: string, days: string) => {
    const { default: CoursePage, generateMetadata } = await import("./page");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const params = Promise.resolve({ region, days });
    const metadata = (await generateMetadata({ params })) as { robots?: { index?: boolean } };
    // 저장본이 없는 사람 요청은 <Suspense><본문/></Suspense> 로 나온다 — 실제 런타임이 하듯 안쪽 비동기 본문을 풀어서 그린다.
    let node = (await CoursePage({ params })) as ReactElement<{ children?: ReactElement<Record<string, unknown>> }>;
    const inner = node.props?.children;
    if (inner && typeof inner.type === "function") node = (await (inner.type as (p: unknown) => Promise<ReactElement>)(inner.props)) as typeof node;
    const html = renderToStaticMarkup(node);
    return { metadata, html };
  };

  it("삿포로 3박4일은 색인 대상 — metadata 에 noindex 가 없다", async () => {
    const { metadata } = await render("삿포로", "3박4일");
    expect(metadata.robots).toBeUndefined();
  });

  it("색인 대상(경주 2박3일)은 색인 허용 + JSON-LD 2개", async () => {
    const { metadata, html } = await render("경주", "2박3일");
    expect(metadata.robots).toBeUndefined();
    expect(html.match(/application\/ld\+json/g)).toHaveLength(2);
  });

  it("비색인 코스를 사람이 열면 그 자리에서 만들고 noindex · JSON-LD 없음", async () => {
    const { metadata, html } = await render("시드니", "3박4일");
    expect(getCourseBriefMock).toHaveBeenCalled();
    expect(metadata.robots).toMatchObject({ index: false, follow: true });
    expect(html).not.toContain("application/ld+json");
  });

  it("비색인 코스를 봇이 열면 캐시가 없을 때 Google 호출 없이 가벼운 200(noindex) 페이지", async () => {
    uaRef.value = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
    const { metadata, html } = await render("시드니", "3박4일");
    expect(getCourseBriefMock).not.toHaveBeenCalled();
    expect(metadata.robots).toMatchObject({ index: false, follow: true });
    expect(html).toContain("준비하고 있어요");
    expect(html).toContain("앱에서 만들기");
  });

  it("비색인 코스를 봇이 열었는데 캐시가 있으면 그대로 보여주되 noindex · JSON-LD 없음", async () => {
    uaRef.value = "python-requests/2.31";
    peekBriefMock.mockResolvedValue(thickBrief());
    const { metadata, html } = await render("시드니", "3박4일");
    expect(getCourseBriefMock).not.toHaveBeenCalled();
    expect(metadata.robots).toMatchObject({ index: false });
    expect(html).not.toContain("application/ld+json");
    expect(html).not.toContain("준비하고 있어요");
  });
});

// 작업지시서 2026-11-27 "코스 지도 LCP" — 첫 지도는 next/image(sizes·priority)로 휴대폰용 작은 파일을 받는다.
describe("코스 페이지 첫 지도 이미지", () => {
  it("next/image 로 sizes·로컬 경로를 갖고 alt 는 그대로이며 렌더하면 srcset 이 생긴다", async () => {
    getCourseBriefMock.mockResolvedValue(
      thickBrief({ imageUrl: "https://www.tradule.co.kr/api/content/course-map?region=%EA%B2%BD%EC%A3%BC&days=3&v=abc1234567" }),
    );
    const { default: CoursePage } = await import("./page");
    const tree = await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const found: any[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk = (n: any): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      if (n.props?.alt) found.push(n);
      if (n.props?.children) walk(n.props.children);
    };
    walk(tree);
    const img = found.find((e) => String(e.props.alt).endsWith("코스 동선 지도"));
    expect(img).toBeTruthy();
    expect(img.props.alt).toBe("경주 2박3일 코스 동선 지도");
    expect(img.props.sizes).toBe("(max-width: 1023px) 100vw, 640px");
    const base = "/api/content/course-map?region=%EA%B2%BD%EC%A3%BC&days=3&v=abc1234567";
    expect(img.props.src).toBe(`${base}&fmt=webp&w=828&q=30`);
    expect(img.props.srcSet).toBe(`${base}&fmt=webp&w=640 640w, ${base}&fmt=webp&w=828&q=30 828w`);
    expect(img.props.width).toBe(1200);
    expect(img.props.height).toBe(630);
    // 휴대폰(768px 미만)은 지도가 LCP — <img> 에 low 를 주지 않는다(우선순위는 media 로 나눈 preload 가 정한다).
    expect(img.props.fetchPriority).toBeUndefined();
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(img);
    expect(html).toContain("srcSet=");
    expect(html).not.toContain("/_next/image"); // 최적화 캐시 MISS 를 피해 원본 라우트 WebP 를 직접 받는다
  });
});

// 2026-12-18 PR #701 합의 수정 + 피클 A(코스 상세 디자인) — 기본 펼침·저장 제거·sticky 계측·커버 LCP 표식.
describe("코스 상세 디자인 A — 12/18 합의 수정", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
    getCourseBriefMock.mockResolvedValue(
      thickBrief({ imageUrl: "https://www.tradule.co.kr/api/content/course-map?region=%EA%B2%BD%EC%A3%BC&days=3&v=abc1234567" }),
    );
    uaRef.value = HUMAN_UA;
    trackEventMock.mockReset();
  });

  const renderHtml = async () => {
    const { default: CoursePage } = await import("./page");
    const tree = await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
    return { tree, html: renderToStaticMarkup(tree) };
  };

  it("숙소 제휴 링크는 기본 펼침(<details open>)이고, 저장 버튼·localStorage 코드가 없다", async () => {
    const { html } = await renderHtml();
    expect(html).toContain("<details open");
    expect(html).toContain("숙소 제휴 링크 보기");
    expect(html).toMatch(/숙소 보기/);
    // 12/18 합의 — 저장 버튼 제거, 공유만 남긴다.
    expect(html).toContain("공유");
    expect(html).not.toContain("tradule_saved_courses");
    expect(html).not.toMatch(/>저장(됨)?</);
    expect(html).not.toContain("이 코스를 저장하려면 로그인");
  });

  it("모바일 고정 CTA 는 placement='sticky' 로 기록하고 페이지 맨 아래 CTA 는 'bottom' 이다", async () => {
    const { tree } = await renderHtml();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const findEl = (n: any, pred: (p: any) => boolean): any => {
      if (!n || typeof n !== "object") return null;
      if (Array.isArray(n)) {
        for (const c of n) {
          const hit = findEl(c, pred);
          if (hit) return hit;
        }
        return null;
      }
      if (pred(n.props ?? {})) return n;
      return n.props?.children ? findEl(n.props.children, pred) : null;
    };
    const stickyBar = findEl(tree, (p) => typeof p.className === "string" && p.className.includes("sticky bottom-[calc(3.5rem"));
    expect(stickyBar).toBeTruthy();
    expect(stickyBar.props.className).toContain("md:hidden");
    const stickyCta = findEl(stickyBar, (p) => p.placement === "sticky");
    expect(stickyCta).toBeTruthy();
    const stickyAnchor = stickyCta.type(stickyCta.props);
    stickyAnchor.props.onClick();
    expect(trackEventMock).toHaveBeenLastCalledWith("course_page_cta_click", "course", expect.objectContaining({ placement: "sticky", region: "경주", days: 3 }));

    trackEventMock.mockReset();
    // 2026-12-25 — 맨 아래 CTA 는 md 이상(768px~)에서 보인다. lg:block 이면 768~1023px 에서 sticky(md:hidden)와 같이 사라져 버튼이 빈다.
    const bottomWrap = findEl(tree, (p) => typeof p.className === "string" && p.className.includes("hidden md:block"));
    expect(bottomWrap).toBeTruthy();
    expect(bottomWrap.props.className).not.toContain("hidden lg:block");
    // 768~1023px: sticky 는 숨고(md:hidden) 맨 아래 CTA 는 보인다(hidden md:block) — 두 클래스가 같은 md 경계를 쓴다.
    expect(stickyBar.props.className).toContain("md:hidden");
    expect(bottomWrap.props.className).toContain("hidden md:block");
    const bottomCta = findEl(bottomWrap, (p) => p.placement === "bottom");
    expect(bottomCta).toBeTruthy();
    bottomCta.type(bottomCta.props).props.onClick();
    expect(trackEventMock).toHaveBeenLastCalledWith("course_page_cta_click", "course", expect.objectContaining({ placement: "bottom" }));
  });

  it("표지 사진(휴대폰 18:7·태블릿 16:9·데스크톱 16:7)은 data-lcp=cover, 지도는 data-lcp=map 이다", async () => {
    const { html } = await renderHtml();
    expect(html).toContain('data-lcp="cover"');
    expect(html).toContain('data-lcp="map"');
    expect(html).toContain("aspect-[18/7]");
    expect(html).toContain("md:aspect-[16/9]");
    expect(html).toContain("lg:aspect-[16/7]");
  });

  it("지도 칸은 lg 2단에서도 위 간격(mt-6)을 유지한다 — 소개글 아래 간격 0 방지", async () => {
    const { tree } = await renderHtml();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk = (n: any): any => {
      if (!n || typeof n !== "object") return null;
      if (Array.isArray(n)) {
        for (const c of n) {
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      }
      if (typeof n.props?.className === "string" && n.props.className.includes("lg:row-start-2")) return n;
      return n.props?.children ? walk(n.props.children) : null;
    };
    const mapColumn = walk(tree);
    expect(mapColumn).toBeTruthy();
    expect(mapColumn.props.className).toContain("mt-6");
    expect(mapColumn.props.className).not.toContain("lg:mt-0");
  });
});

// 2026-12-25 — 768px 미만 모바일 지도 우선 레이아웃 (Claude Code 리뷰 반영).
// · 768px 미만: 사진 → 제목·소개 → 지도 → 숙소 → 여행 준비물 → 일자별. 요약 카드 숨김·공유는 제목 옆 아이콘·CTA 는 하단 고정 하나.
// · 768~1023px: 사진 → 제목·소개 → 지도 → 요약 카드 → 숙소 → 일정.
// · 1024px 이상: 기존 12열 2단 그대로(좌 7 = 머리말 row1·지도 row2·일정 row3 / 우 5 = 요약·숙소 row-span-3).
describe("코스 상세 모바일 지도 우선 레이아웃 (2026-12-25)", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
    getCourseBriefMock.mockResolvedValue(
      thickBrief({ imageUrl: "https://www.tradule.co.kr/api/content/course-map?region=%EA%B2%BD%EC%A3%BC&days=3&v=abc1234567" }),
    );
    uaRef.value = HUMAN_UA;
    trackEventMock.mockReset();
  });

  const renderPage = async () => {
    const { default: CoursePage } = await import("./page");
    const tree = await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
    return { tree, html: renderToStaticMarkup(tree) };
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const findEl = (n: any, pred: (p: any, el: any) => boolean): any => {
    if (!n || typeof n !== "object") return null;
    if (Array.isArray(n)) {
      for (const c of n) {
        const hit = findEl(c, pred);
        if (hit) return hit;
      }
      return null;
    }
    if (pred(n.props ?? {}, n)) return n;
    return n.props?.children ? findEl(n.props.children, pred) : null;
  };

  it("DOM 순서는 머리말 → 지도 → 요약·숙소 → 일정이고, 지도는 일정 칸과 떨어진 별도 칸이다", async () => {
    const { tree, html } = await renderPage();
    const grid = findEl(tree, (_p, el) => typeof el.props?.className === "string" && el.props.className.includes("lg:grid lg:grid-cols-12"));
    expect(grid).toBeTruthy();
    const cells = (Array.isArray(grid.props.children) ? grid.props.children : [grid.props.children]).filter(Boolean);
    expect(cells).toHaveLength(4);
    // 1) 머리말 — lg row 1
    expect(cells[0].props.className).toContain("lg:row-start-1");
    expect(cells[0].props.className).toContain("lg:col-start-1");
    // 2) 지도 — lg row 2, 별도 칸. 일정(day section)을 품지 않는다.
    expect(cells[1].props.className).toContain("lg:row-start-2");
    expect(cells[1].props.className).toContain("lg:col-start-1");
    expect(findEl(cells[1], (p) => p["data-lcp"] === "map")).toBeTruthy();
    expect(findEl(cells[1], (_p, el) => el.type === "section")).toBeNull();
    // 3) 요약·숙소 — lg col 8~12 · row-span-3 (머리말·지도·일정 세 줄을 덮는 sticky 기둥)
    expect(cells[2].type).toBe("aside");
    expect(cells[2].props.className).toContain("lg:col-start-8");
    expect(cells[2].props.className).toContain("lg:row-start-1");
    expect(cells[2].props.className).toContain("lg:row-span-3");
    expect(cells[2].props.className).not.toContain("lg:row-span-2");
    // 4) 일정 — lg row 3, 일자별 카드·하단 CTA 를 품고 지도는 없다.
    expect(cells[3].props.className).toContain("lg:row-start-3");
    expect(cells[3].props.className).toContain("lg:col-start-1");
    expect(findEl(cells[3], (p) => p["data-lcp"] === "map")).toBeNull();
    expect(html).toContain('id="day-1"');
    // 모바일·태블릿 화면 순서도 HTML 순서와 같다: 사진 → 제목·소개 → 지도 → 숙소 → 일자별.
    const iIntro = html.indexOf("총 이동 19.8km");
    const iMap = html.indexOf('data-lcp="map"');
    const iLodging = html.indexOf("숙소 제휴 링크 보기");
    const iDays = html.indexOf('id="day-1"');
    expect(iIntro).toBeGreaterThan(-1);
    expect(iMap).toBeGreaterThan(iIntro);
    expect(iLodging).toBeGreaterThan(iMap);
    expect(iDays).toBeGreaterThan(iLodging);
  });

  it("768px 미만: 요약 카드는 hidden md:block 으로 숨기고, 공유는 제목 오른쪽 아이콘 버튼(44px · aria-label=공유), CTA 는 하단 고정(sticky) 하나만", async () => {
    const { tree, html } = await renderPage();
    const ghCard = findEl(tree, (_p, el) => typeof el.type === "function" && el.type.name === "GhCard");
    expect(ghCard).toBeTruthy();
    expect(ghCard.props.className).toContain("hidden");
    expect(ghCard.props.className).toContain("md:block");
    // 요약 카드의 위 CTA 는 모바일에서 카드째 숨는다(768px 이상에서만 보인다).
    const topCta = findEl(ghCard, (p) => p.placement === "top");
    expect(topCta).toBeTruthy();
    // 하단 고정 CTA 는 md:hidden / 맨 아래 CTA 는 hidden md:block — 768px 미만에서 보이는 CTA 는 sticky 하나뿐이다.
    const stickyBar = findEl(tree, (p) => typeof p.className === "string" && p.className.includes("sticky bottom-[calc(3.5rem"));
    expect(stickyBar.props.className).toContain("md:hidden");
    expect(findEl(stickyBar, (p) => p.placement === "sticky")).toBeTruthy();
    const bottomWrap = findEl(tree, (p) => typeof p.className === "string" && p.className.includes("hidden md:block"));
    expect(bottomWrap.props.className).toContain("hidden md:block");
    // 제목(h1) 오른쪽에 아이콘 전용 공유 — h1 은 페이지에 하나만.
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html.match(/<div class="mt-1 flex items-center justify-between gap-2"><h1[^>]*>경주 2박3일 코스<\/h1><div class="relative shrink-0 md:hidden">/)).toBeTruthy();
    const shareIconBtn = html.match(/<button[^>]*aria-label="공유"[^>]*>/)?.[0] ?? "";
    expect(shareIconBtn).toContain("h-11");
    expect(shareIconBtn).toContain("w-11");
    expect(shareIconBtn).toContain("min-h-11");
    expect(html.match(/aria-label="공유"/g)).toHaveLength(1);
  });

  it("숙소 칸: 휴대폰에서는 접는 제목줄을 숨기되(summary hidden md:flex) 제휴 고지·제목·클릭 추적(lodging_click)은 그대로", async () => {
    const { tree, html } = await renderPage();
    const details = findEl(tree, (_p, el) => el.type === "details");
    expect(details).toBeTruthy();
    expect(details.props.open).toBe(true);
    const summary = findEl(details, (_p, el) => el.type === "summary");
    expect(summary.props.className).toContain("hidden");
    expect(summary.props.className).toContain("md:flex");
    // 제휴 고지 문구와 "{지역} 숙소 보기" 제목은 그대로 나온다.
    expect(html).toContain("일부 링크는 제휴 링크로");
    expect(html).toContain("경주 숙소 보기");
    const lodging = findEl(details, (p) => p.title === "경주 숙소 보기");
    expect(lodging).toBeTruthy();
    // 숙소 클릭 추적 — 실제 앵커의 onClick 을 불러 lodging_click 이 남는지 확인한다.
    const lodgingTree = lodging.type(lodging.props);
    const link = findEl(lodgingTree, (_p, el) => el.type === "a" && typeof el.props?.onClick === "function");
    expect(link).toBeTruthy();
    expect(link.props.rel).toContain("sponsored");
    link.props.onClick();
    expect(trackEventMock).toHaveBeenCalledWith("lodging_click", "course", expect.objectContaining({ region: "경주", day: null, hasDates: false }));
  });

  it("디스크톱(1024px 이상) 배치: 좌 7칸 머리말·지도·일정 · 우 5칸 sticky 요약 기둥 — 이전 2단 그대로", async () => {
    const { tree } = await renderPage();
    const mapCol = findEl(tree, (p) => typeof p.className === "string" && p.className.includes("lg:row-start-2"));
    expect(mapCol.props.className).toContain("mt-6");
    expect(mapCol.props.className).toContain("lg:col-span-7");
    const aside = findEl(tree, (_p, el) => el.type === "aside");
    expect(aside.props.className).toContain("lg:col-span-5");
    expect(aside.props.className).toContain("lg:col-start-8");
    expect(aside.props.className).toContain("lg:row-span-3");
    expect(findEl(aside, (p) => typeof p.className === "string" && p.className.includes("lg:sticky lg:top-20"))).toBeTruthy();
  });
});

// 작업지시서 2026-11-27 course-map-avif — AVIF 우선 + 지도용 품질 60 허용(75 는 다른 이미지 기본값이라 유지).
describe("next.config images 설정", () => {
  it("formats 는 avif→webp 순, qualities 는 60·75 를 허용하고 로컬 패턴은 course-map 만", async () => {
    const { default: config } = await import("../../../../../../next.config");
    expect(config.images?.formats).toEqual(["image/avif", "image/webp"]);
    expect(config.images?.qualities).toEqual([60, 75]);
    expect(config.images?.localPatterns).toEqual([{ pathname: "/api/content/course-map" }, { pathname: "/course-covers/photos/*.webp" }, { pathname: "/api/blob/reviews/**" }]);
  });
});

// 작업지시서 2026-11-29 "human 카운터 경로별" §1③·§6 — 코스 페이지 1회 렌더 시 human +1(humanEntry=page) · page 방문 +1.
describe("사람 방문 집계는 코스 페이지 1회 렌더에 1회", () => {
  it("본문 1회 렌더 → getCourseBrief 1회(humanEntry=page, user) · 코스 페이지 방문 기록 1회", async () => {
    getCourseBriefMock.mockReset();
    recordPageVisitMock.mockReset();
    uaRef.value = HUMAN_UA;
    getCourseBriefMock.mockResolvedValue(thickBrief());
    const { default: CoursePage } = await import("./page");
    const props = { params: Promise.resolve({ region: "경주", days: "2박3일" }) };
    // 주의: loadCoursePage 의 React cache() 는 실제 RSC 렌더에서만 generateMetadata·본문 사이를 합친다(테스트 환경에선 합쳐지지 않는다). 그래서 여기선 본문 1회 렌더만 본다.
    await CoursePage(props);
    expect(getCourseBriefMock).toHaveBeenCalledTimes(1);
    expect(lastOptions.value).toMatchObject({ requestSource: "user", humanEntry: "page" });
    expect(recordPageVisitMock).toHaveBeenCalledTimes(1);
  });

  it("사람 방문이 missing 으로 끝나면 결과·주소·사유를 남기고 topCoursePages 는 올리지 않는다", async () => {
    getCourseBriefMock.mockReset();
    recordPageVisitMock.mockReset();
    recordOutcomeMock.mockReset();
    uaRef.value = HUMAN_UA;
    getCourseBriefMock.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { default: CoursePage } = await import("./page");
    // 경주 1박2일(days=2)은 색인 대상이 아니다 — 기존 동작(예외 → 5xx 경계) 그대로.
    await CoursePage({ params: Promise.resolve({ region: "경주", days: "1박2일" }) }).catch(() => {});
    expect(recordOutcomeMock).toHaveBeenCalledWith("missing", { path: "경주/1박2일", reason: "brief-threw" });
    expect(recordPageVisitMock).not.toHaveBeenCalled();
  });
});

// 작업지시서 2026-12-08 "색인 코스 500" §1-2 — 색인 코스는 저장본이 없고 빌드도 실패해도 500 을 내지 않는다(200 안내 · noindex 없음). 비색인 코스는 기존 동작.
describe("색인 코스 저장본 없음 + 빌드 실패", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
    bumpCounterMock.mockReset();
    recordOutcomeMock.mockReset();
    uaRef.value = HUMAN_UA;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("색인 코스(경주 2박3일)는 던지지 않고 안내 화면 · indexedUnavailable 을 센다 · 메타데이터에 noindex 없음", async () => {
    getCourseBriefMock.mockRejectedValue(new Error("transient"));
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "경주", days: "2박3일" });
    const metadata = await generateMetadata({ params });
    expect(titleOf(metadata)).toBe("경주 2박3일 코스 — 불국사·석굴암 | 트레쥴");
    expect(titleOf(metadata)).not.toContain("새로 고치는 중");
    expect(metadata.description).toBe("경주 2박3일 코스: 불국사, 석굴암, 첨성대 등 대표 명소를 일자별 동선 지도로.");
    expect(metadata.robots).toBeUndefined();
    const el = await CoursePage({ params });
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(el as React.ReactElement);
    expect(html).toContain("코스를 새로 고치는 중이에요 — 잠시 후 다시 열어 주세요");
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain("경주 2박3일 코스");
    expect(html).not.toContain("TouristTrip");
    expect(bumpCounterMock).toHaveBeenCalledWith("indexedUnavailable");
  });

  it("안내 화면에 대표 명소를 보여 준다 — 순서표가 없으면 목록, 모든 날에 명소가 있으면 일차별(#702)", async () => {
    getCourseBriefMock.mockRejectedValue(new Error("transient"));
    const { default: CoursePage } = await import("./page");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const render = async (p: Promise<{ region: string; days: string }>) => renderToStaticMarkup((await CoursePage({ params: p })) as React.ReactElement);
    const three = Promise.resolve({ region: "경주", days: "2박3일" });
    const list = await render(three);
    expect(list).toContain("경주 대표 명소");
    expect(list).toContain("불국사 · 석굴암");
    readSkeletonMock.mockResolvedValueOnce({ region: "경주", days: 3, stops: [
      { day: 1, order: 1, slot: "place", landmark: "불국사" },
      { day: 2, order: 2, slot: "place", landmark: "첨성대" },
      { day: 2, order: 3, slot: "place", landmark: "대릉원" },
      { day: 3, order: 4, slot: "place", landmark: "월정교" },
    ] });
    const byDay = await render(three);
    expect(byDay).toContain("일차별 대표 명소");
    expect(byDay).toContain("첨성대 → 대릉원");
  });

  it("색인 코스가 동기 빌드 건너뜀(SyncBuildSkippedError)이어도 noindex 없는 안내", async () => {
    const { SyncBuildSkippedError } = await import("@/lib/server/courseBrief");
    getCourseBriefMock.mockRejectedValue(new SyncBuildSkippedError("경주", "quota"));
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "경주", days: "2박3일" });
    expect((await generateMetadata({ params })).robots).toBeUndefined();
    await expect(CoursePage({ params })).resolves.toBeTruthy();
    expect(bumpCounterMock).toHaveBeenCalledWith("indexedUnavailable");
  });

  it("지난 저장본이 있으면 빈 화면 대신 그 코스를 보여주고 색인을 유지한다", async () => {
    const { SyncBuildSkippedError } = await import("@/lib/server/courseBrief");
    getCourseBriefMock.mockRejectedValue(new SyncBuildSkippedError("경주", "quota"));
    peekStaleBriefMock.mockResolvedValue(thickBrief());
    const { generateMetadata, default: CoursePage } = await import("./page");
    const params = Promise.resolve({ region: "경주", days: "2박3일" });
    // 색인 코스인데 오늘 워밍에서 밀린 경우 — noindex 를 붙이지 않고(색인 유지) 실제 코스를 보여준다.
    expect((await generateMetadata({ params })).robots).toBeUndefined();
    const el = await CoursePage({ params });
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(el as React.ReactElement);
    expect(html).not.toContain("코스를 새로 고치는 중이에요");
    expect(html).toContain("최근 확인된 코스를 그대로 보여드리고 있어요");
    expect(bumpCounterMock).not.toHaveBeenCalledWith("indexedUnavailable");
    peekStaleBriefMock.mockResolvedValue(null);
  });

  it("색인 코스가 기준 미달(thin)로 탈락해도 지난 저장본이 있으면 그 코스를 보여준다(2026-12-21)", async () => {
    getCourseBriefMock.mockResolvedValue({ ...thickBrief(), spots: thickBrief().spots.slice(0, 2) });
    peekStaleBriefMock.mockResolvedValue(thickBrief());
    const { default: CoursePage } = await import("./page");
    const el = await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(el as React.ReactElement);
    expect(html).not.toContain("코스를 새로 고치는 중이에요");
    expect(html).toContain("최근 확인된 코스를 그대로 보여드리고 있어요");
    peekStaleBriefMock.mockResolvedValue(null);
  });

  it("색인 코스가 탈락하고 저장본도 없으면 기존처럼 안내 화면", async () => {
    getCourseBriefMock.mockResolvedValue({ ...thickBrief(), spots: thickBrief().spots.slice(0, 2) });
    peekStaleBriefMock.mockResolvedValue(null);
    const { default: CoursePage } = await import("./page");
    const el = await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
    const { renderToStaticMarkup } = await import("react-dom/server");
    expect(renderToStaticMarkup(el as React.ReactElement)).toContain("코스를 새로 고치는 중이에요");
  });

  it("새로 고치는 화면(해외 다낭 3박4일)에 숙소·eSIM 제휴 링크가 나온다 — Google 호출 없음(2026-12-22)", async () => {
    getCourseBriefMock.mockRejectedValue(new Error("transient"));
    peekStaleBriefMock.mockResolvedValue(null);
    const { default: CoursePage } = await import("./page");
    const el = await CoursePage({ params: Promise.resolve({ region: "다낭", days: "3박4일" }) });
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(el as React.ReactElement);
    expect(html).toContain("코스를 새로 고치는 중이에요");
    expect(html).toContain("kr.trip.com");
    expect(html).toContain("다낭 숙소 보기");
    expect(html).toContain("다낭 여행 데이터 eSIM");
    expect(html).toContain('rel="sponsored');
  });

  it("새로 고치는 화면(국내 경주 2박3일)에는 숙소 링크만 있고 eSIM 은 없다", async () => {
    getCourseBriefMock.mockRejectedValue(new Error("transient"));
    peekStaleBriefMock.mockResolvedValue(null);
    const { default: CoursePage } = await import("./page");
    const el = await CoursePage({ params: Promise.resolve({ region: "경주", days: "2박3일" }) });
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = renderToStaticMarkup(el as React.ReactElement);
    expect(html).toContain("코스를 새로 고치는 중이에요");
    expect(html).toContain("경주 숙소 보기");
    expect(html).not.toContain("여행 데이터 eSIM");
  });

  it("비색인 코스(경주 1박2일)는 예외 그대로 — 안내 화면·카운터 없음", async () => {
    getCourseBriefMock.mockRejectedValue(new Error("transient"));
    const { default: CoursePage } = await import("./page");
    await expect(CoursePage({ params: Promise.resolve({ region: "경주", days: "1박2일" }) })).rejects.toThrow(/course-page-unavailable/);
    expect(bumpCounterMock).not.toHaveBeenCalledWith("indexedUnavailable");
  });

  it("비색인 코스를 봇이 열고 캐시가 없으면 기존처럼 preparing(noindex)", async () => {
    uaRef.value = "Googlebot/2.1";
    peekBriefMock.mockResolvedValue(null);
    const { generateMetadata } = await import("./page");
    const metadata = await generateMetadata({ params: Promise.resolve({ region: "경주", days: "1박2일" }) });
    expect(metadata.robots).toMatchObject({ index: false });
    uaRef.value = HUMAN_UA;
  });
});
