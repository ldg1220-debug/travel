import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...args: unknown[]) => queryMock(...args) } }));

import { fetchConfirmedCoursePages, pickRegionHubLinks, parentOfRegion, pickRelatedCourseLinks, resetConfirmedCoursePagesMemo, type ConfirmedCoursePage } from "./coursePageIndex";
import { COURSE_ALGO_VERSION, courseSitemapKey, recordConfirmedCoursePage } from "./courseBrief";

// 작업지시서 2026-10-08 "코스 페이지가 전부 404입니다" §2·§3 — 확인된 조합 목록과 내부 링크.

const spots = (n: number, extra: object = {}) => Array.from({ length: n }, (_, i) => ({ name: `s${i}`, category: "관광지", rating: 4.4, ...extra }));

describe("fetchConfirmedCoursePages", () => {
  beforeEach(() => {
    queryMock.mockReset();
    resetConfirmedCoursePagesMemo();
  });

  it("현재 알고리즘 버전의 브리프 캐시에서 페이지 기준을 통과한 조합만 lastmod(생성 시각)와 함께 돌려준다", async () => {
    const created = new Date("2026-10-07T01:00:00Z");
    queryMock.mockImplementation(async (sql: string) => (String(sql).includes("course-sitemap") ? { rows: [] } : { rows: [
        { region: "오사카", days: "3", created_at: created, spots: spots(12) },
        { region: "서울", days: "3", created_at: created, spots: spots(5) }, // 스팟 부족(422 조합)
        { region: "세부", days: "7", created_at: created, spots: spots(16) }, // 해변 없음
        { region: "세부", days: "7", created_at: created, spots: spots(16, { beach: true }) },
        { region: null, days: "3", created_at: created, spots: spots(12) },
        { region: "삿포로", days: "4", created_at: created, spots: spots(14) }, // 2026-12-14 sapporo-course — 사이트맵·허브가 같은 색인 목록을 쓴다
      ] }));
    const result = await fetchConfirmedCoursePages();
    expect(result.map((p) => `${p.region}/${p.days}`)).toEqual(["오사카/3", "삿포로/4"]); // 세부 7일은 색인 대상(indexedCourses.json)이 아니라 제외(2026-10-28)
    expect(result[0].lastModified).toEqual(created);
    expect(queryMock.mock.calls[0][1][0]).toBe(`content-brief:%:v${COURSE_ALGO_VERSION}`);
  });

  it("DB 장애면 빈 목록(사이트맵 전체가 죽지 않는다)이고, 성공 결과는 메모된다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryMock.mockRejectedValueOnce(new Error("db down"));
    expect(await fetchConfirmedCoursePages()).toEqual([]);
    queryMock.mockImplementation(async (sql: string) => (String(sql).includes("course-sitemap") ? { rows: [] } : { rows: [{ region: "오사카", days: "3", created_at: new Date(), spots: spots(12) }] }));
    expect(await fetchConfirmedCoursePages()).toHaveLength(1);
    const callsAfterSuccess = queryMock.mock.calls.length;
    await fetchConfirmedCoursePages();
    expect(queryMock).toHaveBeenCalledTimes(callsAfterSuccess); // 성공 결과는 메모
  });
});

describe("pickRelatedCourseLinks", () => {
  const page = (region: string, days: number): ConfirmedCoursePage => ({ region, days: days as 1, lastModified: new Date() });
  const parent = (r: string) => ({ 오사카: "일본", 도쿄: "일본", 교토: "일본", 시드니: "호주" })[r];

  it("같은 지역 다른 일수는 대표 일수 순(오사카 3·4·2), 같은 나라 다른 지역은 지역당 1개(같은 일수 우선)로 걸고 다른 나라는 거른다", () => {
    const confirmed = [page("오사카", 2), page("오사카", 3), page("오사카", 4), page("도쿄", 2), page("도쿄", 3), page("교토", 5), page("시드니", 3)];
    const links = pickRelatedCourseLinks({ region: "오사카", days: 3 }, confirmed, parent);
    expect(links.sameRegion.map((p) => p.days)).toEqual([4, 2]);
    expect(links.sameCountry.map((p) => `${p.region}/${p.days}`)).toEqual(["교토/5", "도쿄/3"]);
    expect(links.otherDestinations.map((p) => `${p.region}/${p.days}`)).toEqual(["시드니/3"]);
  });

  it("같은 나라가 없는 단독 지역도 다른 여행지 코스(지역당 1개·최대 4개)로 이어진다", () => {
    const confirmed = ["가", "나", "다", "라", "마", "바"].map((r) => page(r, 3));
    const links = pickRelatedCourseLinks({ region: "가", days: 3 }, confirmed, (r) => r);
    expect(links.sameCountry).toEqual([]);
    expect(links.otherDestinations.map((p) => p.region)).toEqual(["나", "다", "라", "마"]);
  });

  it("확인된 조합이 없으면 링크도 없다(404가 될 수 있는 페이지로 걸지 않는다)", () => {
    expect(pickRelatedCourseLinks({ region: "오사카", days: 3 }, [], parent)).toEqual({ sameRegion: [], sameCountry: [], otherDestinations: [] });
  });
});

describe("pickRelatedCourseLinks — 색인 코스 12개 링크 분산(2026-12-03)", () => {
  const real = [
    ["오사카", 3], ["도쿄", 3], ["후쿠오카", 3], ["다낭", 4], ["방콕", 4], ["세부", 4],
    ["하노이", 4], ["타이베이", 3], ["홍콩", 3], ["제주", 3], ["부산", 2], ["경주", 3],
  ] as const;
  const confirmed: ConfirmedCoursePage[] = real.map(([region, days]) => ({ region, days: days as 1, lastModified: new Date() }));
  const linksOf = (region: string, days: number) => pickRelatedCourseLinks({ region, days: days as 1 }, confirmed, parentOfRegion);

  it("모든 색인 코스가 다른 코스 페이지에서 최소 1회 링크를 받고, 한 페이지가 받는 최대값은 7 이하", () => {
    const received = new Map<string, number>(real.map(([r]) => [r, 0]));
    for (const [region, days] of real) {
      const l = linksOf(region, days);
      for (const p of [...l.sameCountry, ...l.otherDestinations]) received.set(p.region, (received.get(p.region) ?? 0) + 1);
    }
    for (const [region, n] of received) expect(n, region).toBeGreaterThanOrEqual(1);
    expect(Math.max(...received.values())).toBeLessThanOrEqual(7);
  });

  it("국내 지역은 국내 코스가 먼저, 해외 지역은 해외 코스가 먼저 나온다", () => {
    expect(linksOf("제주", 3).otherDestinations.slice(0, 2).map((p) => p.region).sort()).toEqual(["경주", "부산"]);
    const overseas = new Set(["다낭", "방콕", "세부", "하노이", "타이베이", "홍콩", "오사카", "도쿄", "후쿠오카"]);
    expect(linksOf("세부", 4).otherDestinations.every((p) => overseas.has(p.region))).toBe(true);
  });

  it("같은 입력이면 같은 결과이고 최대 4개", () => {
    const a = linksOf("홍콩", 3);
    expect(linksOf("홍콩", 3)).toEqual(a);
    expect(a.otherDestinations.length).toBeLessThanOrEqual(4);
  });
});

describe("pickRegionHubLinks", () => {
  const page = (region: string, days: number): ConfirmedCoursePage => ({ region, days: days as 1, lastModified: new Date() });
  const parent = (r: string) => ({ 오사카: "일본", 도쿄: "일본", 후쿠오카: "일본", 부산: "부산", 경주: "경북", 시드니: "호주" })[r];

  it("자기 지역을 빼고 같은 나라만 걸며, 같은 나라가 3개 미만이면 다른 여행지도 붙인다", () => {
    const confirmed = [page("도쿄", 3), page("오사카", 3), page("후쿠오카", 2), page("시드니", 3)];
    const links = pickRegionHubLinks("도쿄", confirmed, parent);
    expect(links.sameCountry.map((p) => p.region)).toEqual(["오사카", "후쿠오카"]);
    expect(links.otherDestinations.map((p) => p.region)).toEqual(["시드니"]);
  });

  it("국내는 같은 광역만 같은 묶음 — 다른 광역은 다른 여행지로", () => {
    const links = pickRegionHubLinks("부산", [page("부산", 2), page("경주", 2)], parent);
    expect(links.sameCountry).toEqual([]);
    expect(links.otherDestinations.map((p) => p.region)).toEqual(["경주"]);
  });

  it("확인된 조합만 쓰고, 자기 지역 코스가 확인되지 않았으면 링크가 없다", () => {
    expect(pickRegionHubLinks("도쿄", [page("오사카", 3)], parent)).toEqual({ sameCountry: [], otherDestinations: [] });
    expect(pickRegionHubLinks("도쿄", [], parent)).toEqual({ sameCountry: [], otherDestinations: [] });
  });
});

// 작업지시서 2026-10-08 "#300 검증" §3① — 버전과 무관한 사이트맵 기록.
describe("버전 무관 사이트맵 기록", () => {
  beforeEach(() => {
    queryMock.mockReset();
    resetConfirmedCoursePagesMemo();
  });

  it("브리프 캐시(현재 버전)가 비어도 최근 30일 기록으로 목록이 유지되고, 같은 조합은 더 최근 시각을 쓴다", async () => {
    const old = new Date("2026-09-20T00:00:00Z");
    const recent = new Date("2026-10-07T00:00:00Z");
    queryMock.mockImplementation(async (sql: string) =>
      String(sql).includes("course-sitemap")
        ? { rows: [{ region: "오사카", days: "3", created_at: recent }, { region: "도쿄", days: "3", created_at: old }, { region: "세부", days: "9", created_at: recent }] }
        : { rows: [{ region: "오사카", days: "3", created_at: old, spots: spots(12) }] },
    );
    const result = await fetchConfirmedCoursePages();
    expect(result.map((p) => `${p.region}/${p.days}`).sort()).toEqual(["도쿄/3", "오사카/3"]); // days=9는 범위 밖이라 제외
    expect(result.find((p) => p.region === "오사카")!.lastModified).toEqual(recent);
    const recordedSql = String(queryMock.mock.calls.find((c) => String(c[0]).includes("course-sitemap"))![0]);
    expect(recordedSql).toContain("30 days"); // 버전 키가 아니라 기간으로 거른다
    expect(recordedSql).not.toContain("content-brief");
  });

  it("recordConfirmedCoursePage: API·페이지 기준을 통과한 브리프만 버전 무관 키로 기록하고, 얇으면 기록하지 않는다", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    const brief = (n: number) => ({
      region: "오사카",
      days: 3 as const,
      spots: Array.from({ length: n }, (_, i) => ({ name: `s${i}`, category: "관광지", lat: 0, lng: 0, order: i + 1, day: 1 as const, toNextMinutes: 5, toNextMode: "walk" as const })),
    });
    await recordConfirmedCoursePage(brief(12), "city", 3);
    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(queryMock.mock.calls[0][1][0]).toBe(courseSitemapKey("오사카", 3));
    expect(queryMock.mock.calls[0][1][0]).not.toContain("v"); // 버전 없음
    queryMock.mockClear();
    await recordConfirmedCoursePage(brief(5), "city", 3); // 스팟 부족
    expect(queryMock).not.toHaveBeenCalled();
  });
});

// 2026-12-21 — 26시간 안 브리프가 없는 색인 코스의 카드 요약을 72시간 저장본으로 채운다(코스 페이지 stale 경로와 같은 기준).
describe("fetchConfirmedCoursePages — 72시간 저장본으로 카드 요약 채우기", () => {
  beforeEach(() => {
    queryMock.mockReset();
    resetConfirmedCoursePagesMemo();
  });

  const recordedAt = new Date("2026-12-20T00:00:00Z");
  const names = ["린응사", "오행산", "미케 해변", "다낭 대성당", "한시장", "드래곤 브리지", "a1", "a2", "a3", "a4", "a5", "a6"];
  const staleSpots = names.map((name, i) => ({ name, category: "관광지", rating: 4.4, order: i + 1, day: 1, lat: 0, lng: 0, beach: name === "미케 해변" }));
  const stalePayload = { region: "다낭", days: 4, ratingPolicy: "on-click", distanceSource: "haversine", spots: staleSpots, dayTotals: [], dayImageUrls: [], totalDistanceKm: 12.5, imageUrl: "https://img/x" };

  /** 26시간 안 브리프는 없고(첫 쿼리 빈 결과), 지역·일수 기록만 있다. 저장본은 prefix(버전)가 맞을 때만 돌려준다. */
  const mockDb = (stale: { cacheKeyVersion: number; payload: object } | null) =>
    queryMock.mockImplementation(async (sql: string, params: unknown[]) => {
      const q = String(sql);
      if (q.includes("course-sitemap")) return { rows: [{ region: "다낭", days: "4", created_at: recordedAt }] };
      if (q.includes("cache_key = $1")) {
        return { rows: stale && String(params[0]).endsWith(`:v${stale.cacheKeyVersion}`) ? [{ payload: stale.payload }] : [] };
      }
      return { rows: [] };
    });

  it("(a) 저장본이 있으면 한글 대표 명소 2곳·스팟 수로 info 를 채우고 lastModified 는 그대로", async () => {
    mockDb({ cacheKeyVersion: COURSE_ALGO_VERSION, payload: stalePayload });
    const [page] = await fetchConfirmedCoursePages();
    expect(page.region).toBe("다낭");
    expect(page.lastModified).toEqual(recordedAt);
    expect(page.info?.reps).toHaveLength(2);
    expect(page.info!.reps.every((r) => /[가-힣]/.test(r))).toBe(true);
    expect(page.info!.spotCount).toBe(staleSpots.length);
    expect(page.info!.totalDistanceKm).toBe(12.5);
  });

  it("(b) 72시간 저장본도 없으면 info 없이 링크만(카드는 표지 사진 폴백)", async () => {
    mockDb(null);
    const [page] = await fetchConfirmedCoursePages();
    expect(page.info).toBeUndefined();
  });

  it("(c) 버전이 다른 저장본은 쓰지 않는다", async () => {
    mockDb({ cacheKeyVersion: COURSE_ALGO_VERSION - 1, payload: stalePayload });
    const [page] = await fetchConfirmedCoursePages();
    expect(page.info).toBeUndefined();
  });

  it("필수 필드가 빠진 저장본(isFreshBriefPayload 미통과)은 쓰지 않는다", async () => {
    mockDb({ cacheKeyVersion: COURSE_ALGO_VERSION, payload: { ...stalePayload, dayTotals: undefined } });
    const [page] = await fetchConfirmedCoursePages();
    expect(page.info).toBeUndefined();
  });
});
