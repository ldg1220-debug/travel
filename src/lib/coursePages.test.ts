import { describe, expect, it } from "vitest";
import {
  buildRegionHubDescription,
  ENABLED_COURSE_PAGES,
  withSearchParams,
  ENABLED_COURSE_PAGE_REGIONS,
  buildCourseBreadcrumbJsonLd,
  buildCourseDescription,
  buildCourseIntro,
  buildCourseTitle,
  courseCanonicalPath,
  groupSpotsByDay,
  pickRepresentativeSpots,
  buildCourseItemListJsonLd,
  buildCourseTouristTripJsonLd,
  buildSpotDescription,
  buildTransitLine,
  buildTransitNotes,
  buildSpotMetaLine,
  transitDirectionsUrl,
  daysToLabel,
  hasFinalConsonant,
  isCourseBriefThin,
  isCoursePageEnabled,
  labelToDays,
  matchEnabledCourseRegion,
  publicCourseCounts,
} from "./coursePages";
import { INDEXED_COURSES } from "./indexedCourses";
import type { CourseBriefSpot } from "./server/courseBrief";
import type { TravelMode } from "./server/courseRecommend";

// 작업지시서 2026-09-18 "트레쥴이 구글에 7페이지만 올라가 있습니다" §4/§5:
// /course/{지역}/{일수} 공개 페이지의 URL 라벨 변환, 1단계 공개 허용목록,
// 얇은 콘텐츠 판정, 설명문 생성 로직을 검증한다.

function spot(overrides: Partial<CourseBriefSpot> = {}): CourseBriefSpot {
  return {
    name: "오호리공원",
    category: "공원",
    lat: 33.59,
    lng: 130.4,
    order: 1,
    day: 1,
    toNextMinutes: 12,
    toNextMode: "walk" as TravelMode,
    ...overrides,
  };
}

describe("daysToLabel / labelToDays", () => {
  it("round-trips every supported day count", () => {
    expect(daysToLabel(1)).toBe("당일치기");
    expect(daysToLabel(2)).toBe("1박2일");
    expect(daysToLabel(3)).toBe("2박3일");
    expect(labelToDays("당일치기")).toBe(1);
    expect(labelToDays("1박2일")).toBe(2);
    expect(labelToDays("2박3일")).toBe(3);
  });

  // 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형 7일)" §6 —
  // 4~7일 라벨이 새로 추가됐다. days=6·7은 "6박7일"이 아니라 "5박6일"·
  // "5박7일"이다(지시서 §6 원문 — 장거리 휴양지 상품 표기 관례).
  it("round-trips the new 4~7 day labels", () => {
    expect(daysToLabel(4)).toBe("3박4일");
    expect(daysToLabel(5)).toBe("4박5일");
    expect(daysToLabel(6)).toBe("5박6일");
    expect(daysToLabel(7)).toBe("5박7일");
    expect(labelToDays("3박4일")).toBe(4);
    expect(labelToDays("4박5일")).toBe(5);
    expect(labelToDays("5박6일")).toBe(6);
    expect(labelToDays("5박7일")).toBe(7);
  });

  it("returns null for an unknown label", () => {
    expect(labelToDays("6박7일")).toBeNull();
    expect(labelToDays("")).toBeNull();
  });
});

describe("isCoursePageEnabled — 1단계 허용목록 (§5)", () => {
  it("enables an allow-listed domestic region at 2박3일(3)", () => {
    expect(isCoursePageEnabled("경주", 3)).toBe(true);
  });

  it("disables the same region at any other day count (phase 1 is 2박3일 only)", () => {
    expect(isCoursePageEnabled("경주", 1)).toBe(false);
    expect(isCoursePageEnabled("경주", 2)).toBe(false);
  });

  it("disables a region not on the phase-1 allow list even at 2박3일", () => {
    expect(isCoursePageEnabled("종로", 3)).toBe(false);
  });

  it("keeps the allow list to exactly the documented phase-1 scope", () => {
    expect(ENABLED_COURSE_PAGES.length).toBe(24);
    expect(ENABLED_COURSE_PAGE_REGIONS.length).toBe(24);
  });
});

describe("isCoursePageEnabled — 광역명(서울·부산·제주·인천)은 1박2일만 켜져 있다 (§3)", () => {
  it("enables each metro/province-level region at 1박2일(days=2)", () => {
    for (const region of ["서울", "부산", "제주", "인천"]) {
      expect(isCoursePageEnabled(region, 2)).toBe(true);
    }
  });

  it("does not enable those regions at any other day count — days=3 wasn't verified for them", () => {
    for (const region of ["서울", "부산", "제주", "인천"]) {
      expect(isCoursePageEnabled(region, 1)).toBe(false);
      expect(isCoursePageEnabled(region, 3)).toBe(false);
    }
  });

  it("does not enable the existing city-level regions at days=2 — they're 2박3일-only", () => {
    expect(isCoursePageEnabled("경주", 2)).toBe(false);
  });
});

describe("isCoursePageEnabled — 유니코드 정규화(NFC/NFD)가 달라도 같은 지역으로 인식한다 (작업지시서 2026-09-23 §1)", () => {
  it("enables a region whose URL-decoded string is NFD-decomposed (visually identical, different code points)", () => {
    const nfd = "경주".normalize("NFD");
    expect(nfd).not.toBe("경주"); // 전제 확인 — 실제로 다른 문자열이어야 이 테스트가 의미 있다
    expect(isCoursePageEnabled(nfd, 3)).toBe(true);
  });
});

describe("matchEnabledCourseRegion — 후기 제목 → 코스 페이지 역방향 링크 (§4)", () => {
  it("finds an enabled region name inside the title", () => {
    expect(matchEnabledCourseRegion("경주에서 보낸 2박3일")).toBe("경주");
  });

  it("returns null when no enabled region name appears", () => {
    expect(matchEnabledCourseRegion("아무 지역도 없는 제목")).toBeNull();
  });

  it("prefers whichever enabled region appears first in the title when multiple match", () => {
    expect(matchEnabledCourseRegion("강릉 갔다가 경주도 들렀어요")).toBe("강릉");
  });
});

describe("isCourseBriefThin — 얇은 콘텐츠 판정 (§5)", () => {
  // 작업지시서 2026-09-28 §2-② — 기준값(minSpots)은 이제 호출부가 넘긴다
  // (courseBrief.ts의 minViableSpots를 몰라도 되는 순수 함수로 유지하기
  // 위해서 — 파일 상단 docstring 참고). 여기서는 API와 같은 기준을
  // 재현하기 위해 5를 그대로 인자로 넘긴다.
  it("flags a course with fewer spots than the given minimum", () => {
    expect(isCourseBriefThin([spot(), spot(), spot()], 5)).toBe(true);
  });

  it("평점이 없어도(코스에는 평점이 없다) 스팟 수가 기준 이상이면 얇지 않다 — 작업지시서 2026-10-20", () => {
    expect(isCourseBriefThin([spot(), spot(), spot(), spot(), spot()], 5)).toBe(false);
  });

  it("respects a lower minimum (e.g. resort-style days=1) — a 3-spot course isn't flagged as thin", () => {
    expect(isCourseBriefThin([spot(), spot(), spot()], 3)).toBe(false);
  });
});

describe("buildCourseIntro — 지역마다 실제로 달라지는 소개 문장 (§5 템플릿 회피)", () => {
  it("지역·일수·스팟 수·거리와 첫 대표 명소를 담고, 평점·리뷰 수는 쓰지 않는다 (작업지시서 2026-10-20)", () => {
    const intro = buildCourseIntro({
      region: "경주",
      days: 3,
      totalDistanceKm: 24.3,
      spots: [spot({ name: "황리단길", order: 1 }), spot({ name: "대릉원", order: 2 })],
    });
    expect(intro).toContain("경주");
    expect(intro).toContain("2박3일");
    expect(intro).toContain("2곳");
    expect(intro).toContain("황리단길");
    expect(intro).not.toMatch(/평점 \d|점\(리뷰|리뷰 \d/);
  });

  it("대표 명소가 없어도(식당뿐) 말이 되는 문장을 낸다", () => {
    const intro = buildCourseIntro({ region: "안동", days: 3, totalDistanceKm: 10, spots: [spot({ category: "음식점" })] });
    expect(intro).toContain("안동");
    expect(intro).not.toContain("undefined");
  });

  // 작업지시서 2026-09-23 "코스 페이지가 열립니다 + 남은 4건" §5 — "향미사을(를)
  // 포함해"처럼 받침 유무와 무관하게 "을(를)"을 그대로 찍고 있었다.
  it("받침 있는 스팟명엔 '을'을 붙인다 (예: 황리단길)", () => {
    const intro = buildCourseIntro({ region: "경주", days: 3, totalDistanceKm: 10, spots: [spot({ name: "황리단길" })] });
    expect(intro).toContain("황리단길을 포함한");
    expect(intro).not.toContain("을(를)");
  });

  it("받침 없는 스팟명엔 '를'을 붙인다 (예: 향미사)", () => {
    const intro = buildCourseIntro({ region: "부산", days: 1, totalDistanceKm: 5, spots: [spot({ name: "향미사" })] });
    expect(intro).toContain("향미사를 포함한");
    expect(intro).not.toContain("을(를)");
  });
});

describe("buildCourseIntro — 제목과 같은 대표 명소 (작업지시서 2026-12-22)", () => {
  const mk = (names: string[]) => names.map((name, i) => spot({ name, category: "관광지", order: i + 1, day: 1 }));
  const base = { totalDistanceKm: 26.6 };

  it("사전 지역: 소개 문장 대표가 제목 대표와 같다 (방콕·오사카·세부)", () => {
    const cases: [string, 2 | 3 | 4, string[]][] = [
      ["방콕", 4, ["사란롬 궁전", "방콕 왕궁", "카오산로드"]],
      ["오사카", 3, ["쓰텐카쿠", "도톤보리", "오사카 성"]],
      ["세부", 4, ["사치코스 리틀 쿄토", "산 페드로 요새", "산토니뇨 성당"]],
    ];
    for (const [region, days, names] of cases) {
      const spots = mk(names);
      const reps = pickRepresentativeSpots(spots, 2, region);
      const intro = buildCourseIntro({ region, days: days as never, ...base, spots });
      expect(buildCourseTitle({ region, days: days as never, spots })).toContain(reps.join("·"));
      expect(intro).toContain(`${reps.join("·")}`);
      expect(intro).not.toContain(names[0] + "을");
    }
  });

  it("대표 2곳·1곳·0곳, 조사는 마지막 이름 기준", () => {
    const two = buildCourseIntro({ region: "경주", days: 3, ...base, spots: mk(["대릉원", "황리단길"]) });
    expect(two).toContain("대릉원·황리단길을 포함한");
    const twoNo = buildCourseIntro({ region: "경주", days: 3, ...base, spots: mk(["황리단길", "향미사"]) });
    expect(twoNo).toContain("황리단길·향미사를 포함한");
    const one = buildCourseIntro({ region: "경주", days: 3, ...base, spots: mk(["대릉원"]) });
    expect(one).toContain("대릉원을 포함한");
    const none = buildCourseIntro({ region: "안동", days: 3, ...base, spots: [spot({ category: "음식점" })] });
    expect(none).toBe("안동 2박3일 코스 — 1곳 · 총 이동 26.6km.");
  });
});

describe("buildSpotDescription / buildTransitLine", () => {
  const next = spot({ name: "다음" });

  it("장소 줄은 종류만 — 이동·평점·리뷰 없음", () => {
    const desc = buildSpotDescription(spot({ toNextMinutes: 8, toNextMode: "walk" }));
    expect(desc).toBe(spot({}).category);
    expect(desc).not.toMatch(/평점|리뷰|분/);
  });

  it.each([
    ["walk", "도보 8분"],
    ["transit", "대중교통 8분"],
    ["car", "차량 약 8분"],
  ] as const)("이동수단 %s → '%s'", (mode, expected) => {
    expect(buildTransitLine(spot({ toNextMinutes: 8, toNextMode: mode }), next)).toEqual({ text: expected, mark: null });
  });

  it("차량 폴백은 *, 직선 추정은 † 만 붙는다(설명 문장은 줄 안에 없음)", () => {
    const fb = buildTransitLine(spot({ toNextMode: "car", toNextMinutes: 20, toNextFallback: "driving" }), next);
    expect(fb).toEqual({ text: "차량 약 20분", mark: "*" });
    const st = buildTransitLine(spot({ toNextMode: "car", toNextMinutes: 20, toNextSource: "straight" }), next);
    expect(st).toEqual({ text: "차량 약 20분", mark: "†" });
    expect(buildTransitLine(spot({ toNextMode: "car", toNextMinutes: 20, toNextSource: "route" }), next)?.mark).toBeNull();
  });

  it("배 구간은 분을 지어내지 않는다", () => {
    expect(buildTransitLine(spot({ toNextMode: "boat", toNextMinutes: null }), next)).toEqual({ text: "배로 이동", mark: null });
  });

  it("마지막 장소·분 정보 없음 → 이동 줄 없음", () => {
    expect(buildTransitLine(spot({ toNextMinutes: 8, toNextMode: "walk" }), undefined)).toBeNull();
    expect(buildTransitLine(spot({ toNextMinutes: null, toNextMode: "car" }), next)).toBeNull();
  });
});

describe("buildSpotMetaLine — 종류 · 이동 한 줄", () => {
  const next = spot({ name: "다음" });
  const kind = spot({}).category;

  it.each([
    [{ toNextMode: "walk", toNextMinutes: 8 }, "↓ 도보 8분"],
    [{ toNextMode: "walk", toNextMinutes: 0 }, "↓ 바로 옆"],
    [{ toNextMode: "transit", toNextMinutes: 12 }, "↓ 대중교통 12분"],
    [{ toNextMode: "car", toNextMinutes: 20 }, "↓ 차량 약 20분"],
    [{ toNextMode: "car", toNextMinutes: 20, toNextFallback: "driving" }, "↓ 차량 약 20분*"],
    [{ toNextMode: "car", toNextMinutes: 20, toNextSource: "straight" }, "↓ 차량 약 20분†"],
    [{ toNextMode: "boat", toNextMinutes: null }, "↓ 배로 이동"],
  ] as const)("%j → 종류 · %s", (over, tail) => {
    expect(buildSpotMetaLine(spot(over as Partial<CourseBriefSpot>), next)).toBe(`${kind} · ${tail}`);
  });

  it("도보 0분 문구는 '도보 0분' 으로 나오지 않는다", () => {
    expect(buildSpotMetaLine(spot({ toNextMode: "walk", toNextMinutes: 0 }), next)).not.toContain("도보 0분");
  });

  it("마지막 장소는 종류만", () => {
    expect(buildSpotMetaLine(spot({ toNextMode: "walk", toNextMinutes: 8 }), undefined)).toBe(kind);
  });
});

describe("buildTransitNotes", () => {
  it("폴백·직선 구간이 있으면 설명을 종류별로 한 줄씩만", () => {
    const spots = [
      spot({ toNextMode: "car", toNextMinutes: 5, toNextFallback: "driving" }),
      spot({ toNextMode: "car", toNextMinutes: 6, toNextFallback: "driving" }),
      spot({ toNextMode: "car", toNextMinutes: 7, toNextSource: "straight" }),
      spot({}),
    ];
    expect(buildTransitNotes(spots)).toEqual(["* 대중교통 정보가 없어 차량 기준 참고값", "† 직선거리 추정"]);
  });

  it("폴백 없는 코스는 설명 줄 없음", () => {
    expect(buildTransitNotes([spot({ toNextMode: "walk", toNextMinutes: 8 }), spot({})])).toEqual([]);
  });
});

describe("JSON-LD builders (§4)", () => {
  it("builds an ItemList with one ListItem per spot, positioned by order", () => {
    const jsonLd = buildCourseItemListJsonLd({ spots: [spot({ order: 1 }), spot({ order: 2, name: "동궁과 월지" })] }) as {
      "@type": string;
      itemListElement: { position: number; item: { name: string } }[];
    };
    expect(jsonLd["@type"]).toBe("ItemList");
    expect(jsonLd.itemListElement).toHaveLength(2);
    expect(jsonLd.itemListElement[1].position).toBe(2);
    expect(jsonLd.itemListElement[1].item.name).toBe("동궁과 월지");
  });

  it("never emits aggregateRating (Google Places 평점은 리뷰 스니펫 대상이 아니다 — 2026-10-13 Search Console 심각 오류) · 좌표만 싣는다", () => {
    const jsonLd = buildCourseItemListJsonLd({ spots: [spot(), spot({ order: 2 })] }) as {
      itemListElement: { item: Record<string, unknown> }[];
    };
    for (const el of jsonLd.itemListElement) {
      expect(el.item.aggregateRating).toBeUndefined();
      expect(el.item.geo).toMatchObject({ "@type": "GeoCoordinates" });
    }
    expect(JSON.stringify(jsonLd)).not.toContain("aggregateRating");
  });

  it.each([
    ["음식점", "Restaurant"],
    ["카페", "CafeOrCoffeeShop"],
    ["술집", "BarOrPub"],
    ["숙소", "LodgingBusiness"],
    ["관광지", "TouristAttraction"],
    ["해변", "TouristAttraction"],
  ])("category %s → @type %s (aggregateRating·review 없음, position·geo 유지)", (category, type) => {
    const jsonLd = buildCourseItemListJsonLd({ spots: [spot({ order: 3, category })] }) as {
      itemListElement: { position: number; item: Record<string, unknown> }[];
    };
    const el = jsonLd.itemListElement[0];
    expect(el.item["@type"]).toBe(type);
    expect(el.position).toBe(3);
    expect(el.item.geo).toMatchObject({ "@type": "GeoCoordinates" });
    expect(el.item).not.toHaveProperty("aggregateRating");
    expect(el.item).not.toHaveProperty("review");
  });

  it("builds a TouristTrip wrapping the same itinerary", () => {
    const brief = { region: "경주", days: 3 as const, spots: [spot()], imageUrl: "https://example.com/map.png" };
    const jsonLd = buildCourseTouristTripJsonLd(brief, "설명") as { "@type": string; name: string; image: string };
    expect(jsonLd["@type"]).toBe("TouristTrip");
    expect(jsonLd.name).toBe("경주 2박3일 코스");
    expect(jsonLd.image).toBe("https://example.com/map.png");
  });
});

describe("검색 품질 — 제목·설명·대표 명소·canonical·일자 카드·BreadcrumbList (작업지시서 2026-10-08 §3)", () => {
  const brief = {
    region: "오사카",
    days: 3 as const,
    totalDistanceKm: 12.3,
    imageUrl: null,
    dayImageUrls: [null, null, null],
    dayTotals: [
      { day: 1 as const, distanceKm: 4.1, spotCount: 2 },
      { day: 2 as const, distanceKm: 3.0, spotCount: 2, facilityDay: true as const },
    ],
    spots: [
      spot({ name: "오사카 성", category: "관광지", order: 1, day: 1 }),
      spot({ name: "이치란 도톤보리", category: "음식점", order: 2, day: 1 }),
      spot({ name: "도톤보리", category: "관광지", order: 3, day: 2 }),
      spot({ name: "유니버설 스튜디오 재팬", category: "테마파크", order: 4, day: 2, facilityDay: true }),
      spot({ name: "쓰텐카쿠", category: "관광지", order: 5, day: 3 }),
      spot({ name: "웰컴 호텔", category: "숙소", order: 6, day: 3, lodging: true }),
    ],
  };

  it("이름 사전 지역(타이베이)은 사전 명소를 코스 순서보다 먼저 대표로 쓴다 — 홈 카드·제목·meta", () => {
    const spots = [
      spot({ name: "인성원", category: "관광지", order: 1 }),
      spot({ name: "용러 시장", category: "관광지", order: 2 }),
      spot({ name: "중정기념당", category: "관광지", order: 3 }),
      spot({ name: "타이베이 101", category: "관광지", order: 4 }),
    ];
    expect(pickRepresentativeSpots(spots, 2, "타이베이")).toEqual(["타이베이 101", "중정기념당"]);
    expect(pickRepresentativeSpots(spots, 2)).toEqual(["인성원", "용러 시장"]); // 사전 없는 지역은 코스 순서 그대로
    expect(buildCourseTitle({ region: "타이베이", days: 3, spots })).toContain("타이베이 101·중정기념당");
  });

  it("이름 사전 지역(세부)은 동네 공원보다 사전 명소가 대표 — 홈 카드·제목", () => {
    const spots = [
      spot({ name: "탑스 언덕 전망대", category: "전망대", order: 1 }),
      spot({ name: "디 패밀리 파크 (D' Family Park)", category: "공원", order: 2 }),
      spot({ name: "마젤란 십자가", category: "관광지", order: 3 }),
      spot({ name: "산토니뇨 성당", category: "사원·성당", order: 4 }),
    ];
    expect(pickRepresentativeSpots(spots, 2, "세부")).toEqual(["산토니뇨 성당", "마젤란 십자가"]);
    expect(buildCourseTitle({ region: "세부", days: 4, spots })).toContain("산토니뇨 성당·마젤란 십자가");
  });

  it("이름 사전 지역(다낭)은 작은 사찰보다 사전 명소가 대표 — 홈 카드·제목", () => {
    const spots = [
      spot({ name: "팝럼사 (法林寺)", category: "사원·성당", order: 1 }),
      spot({ name: "3D 아트 인 파래다이스 뮤지엄", category: "관광지", order: 2 }),
      spot({ name: "다낭 오행산", category: "관광지", order: 3 }),
      spot({ name: "미케 해변", category: "해변", order: 4 }),
    ];
    expect(pickRepresentativeSpots(spots, 2, "다낭")).toEqual(["미케 해변", "다낭 오행산"]);
    expect(buildCourseTitle({ region: "다낭", days: 4, spots })).toContain("미케 해변·다낭 오행산");
  });

  it("이름 사전 지역(도쿄)은 도쿄부청사 유적보다 사전 명소가 대표 — 홈 카드·제목", () => {
    const spots = [
      spot({ name: "도쿄부청사 유적", category: "관광지", order: 1 }),
      spot({ name: "도쿄 타워", category: "전망대", order: 2 }),
      spot({ name: "도쿄 스카이트리", category: "전망대", order: 3 }),
      spot({ name: "센소지", category: "사원·성당", order: 4 }),
    ];
    const picked = pickRepresentativeSpots(spots, 2, "도쿄");
    expect(picked).toEqual(["센소지", "도쿄 스카이트리"]);
    expect(picked).not.toContain("도쿄부청사 유적");
    expect(buildCourseTitle({ region: "도쿄", days: 3, spots })).not.toContain("도쿄부청사 유적");
  });

  it("이름 사전 지역(방콕)은 프라 쑤멘 요새보다 사전 명소가 대표 — 입구·조망 골목은 사전 명소가 아니다", () => {
    const spots = [
      spot({ name: "프라 쑤멘 요새", category: "관광지", order: 1 }),
      spot({ name: "왓 포 동쪽 입구", category: "관광지", order: 2 }),
      spot({ name: "왓아룬 조망 골목(골목뷰) Night view point watarun", category: "관광지", order: 3 }),
      spot({ name: "방콕 왕궁", category: "관광지", order: 4 }),
      spot({ name: "왓 포", category: "사원·성당", order: 5 }),
    ];
    const picked = pickRepresentativeSpots(spots, 2, "방콕");
    expect(picked).toEqual(["방콕 왕궁", "왓 포"]);
    expect(buildCourseTitle({ region: "방콕", days: 4, spots })).not.toContain("프라 쑤멘 요새");
  });

  it("이름 사전 지역(하노이)은 바익마 사원보다 사전 명소가 대표 — 홈 카드·제목", () => {
    const spots = [
      spot({ name: "바익마 사원", category: "사원·성당", order: 1 }),
      spot({ name: "호안끼엠 호수 입구", category: "관광지", order: 2 }),
      spot({ name: "36거리(구시가지)", category: "관광지", order: 3 }),
      spot({ name: "문묘(반미에우)", category: "관광지", order: 4 }),
    ];
    const picked = pickRepresentativeSpots(spots, 2, "하노이");
    expect(picked).toEqual(["문묘(반미에우)", "36거리(구시가지)"]);
    expect(picked).not.toContain("바익마 사원");
    expect(buildCourseTitle({ region: "하노이", days: 4, spots })).not.toContain("바익마 사원");
  });

  it("이름 사전 지역(후쿠오카)은 나가하마·스사키 공원보다 사전 명소가 대표 — 홈 카드·제목", () => {
    const spots = [
      spot({ name: "나가하마 공원", category: "공원", order: 1 }),
      spot({ name: "스사키 공원", category: "공원", order: 2 }),
      spot({ name: "후쿠오카 성 조견로", category: "관광지", order: 3 }),
      spot({ name: "나카스 포장마차 거리", category: "관광지", order: 4 }),
      spot({ name: "후쿠오카 타워", category: "관광지", order: 5 }),
    ];
    const picked = pickRepresentativeSpots(spots, 2, "후쿠오카");
    expect(picked).toEqual(["후쿠오카 타워", "나카스 포장마차 거리"]);
    expect(picked).not.toContain("나가하마 공원");
    expect(picked).not.toContain("스사키 공원");
    const title = buildCourseTitle({ region: "후쿠오카", days: 3, spots });
    expect(title).not.toContain("나가하마 공원");
    expect(title).not.toContain("스사키 공원");
  });

  it("이름 사전 지역(홍콩)은 SKY100 보다 사전 명소가 대표 — 홈 카드·제목", () => {
    const spots = [
      spot({ name: "빅토리아 하버", category: "관광지", order: 1 }),
      spot({ name: "SKY100 홍콩 전망대", category: "전망대", order: 2 }),
      spot({ name: "피크 트램 정류장", category: "관광지", order: 3 }),
      spot({ name: "빅토리아 피크", category: "전망대", order: 4 }),
      spot({ name: "스타페리", category: "관광지", order: 5 }),
    ];
    const picked = pickRepresentativeSpots(spots, 2, "홍콩");
    // 스타페리는 NON_LANDMARK_NAME(페리)에 걸려 대표 후보에서 빠진다 — 기존 규칙, 본 작업 범위 밖
    expect(picked).toEqual(["빅토리아 피크", "빅토리아 하버"]);
    expect(picked[0]).not.toBe("SKY100 홍콩 전망대");
    expect(buildCourseTitle({ region: "홍콩", days: 3, spots })).toContain("빅토리아 피크");
  });

  it("이름 사전 지역(오사카)은 사전 명소가 대표 — 오사카 성이 1번", () => {
    const spots = [
      spot({ name: "쓰텐카쿠 전망대", category: "전망대", order: 1 }),
      spot({ name: "오사카 성", category: "관광지", order: 2 }),
      spot({ name: "신사이바시", category: "관광지", order: 3 }),
    ];
    const picked = pickRepresentativeSpots(spots, 2, "오사카");
    expect(picked[0]).toBe("오사카 성");
    expect(buildCourseTitle({ region: "오사카", days: 3, spots })).toContain("오사카 성");
  });

  it("사전 명소는 카테고리가 기타·섬이어도 대표 후보 (작업지시서 2026-11-29)", () => {
    const spots = [
      spot({ name: "협재굴", category: "관광지", order: 1 }),
      spot({ name: "임의 기타 스팟", category: "기타", order: 2 }),
      spot({ name: "성산 일출봉", category: "기타", order: 3 }),
      spot({ name: "우도", category: "섬", order: 4 }),
    ];
    // (a) 사전 1·2순위
    expect(pickRepresentativeSpots(spots, 2, "제주")).toEqual(["성산 일출봉", "우도"]);
    // (b) 사전에 없는 기타 스팟은 계속 제외
    expect(pickRepresentativeSpots(spots, 6, "제주")).not.toContain("임의 기타 스팟");
    // (c) 사전 이름이어도 숙소면 제외
    const lodged = [spot({ name: "성산 일출봉", category: "기타", order: 1, lodging: true })];
    expect(pickRepresentativeSpots(lodged, 2, "제주")).toEqual([]);
  });

  it("대표 명소는 식당·카페·숙소·선착장을 빼고 코스 순서대로 뽑는다", () => {
    expect(pickRepresentativeSpots(brief.spots, 3)).toEqual(["오사카 성", "도톤보리", "유니버설 스튜디오 재팬"]);
    expect(pickRepresentativeSpots([spot({ name: "제셀톤 선착장", category: "관광지" }), spot({ name: "Poin Spa", category: "기타" })], 2)).toEqual([]);
  });

  it("title: '{지역} {일수} 코스 — {N}곳 · {대표1}·{대표2} | 트레쥴', description: 대표 3곳 + 고정 문구", () => {
    expect(buildCourseTitle(brief)).toBe("오사카 2박3일 코스 — 6곳 · 오사카 성·도톤보리 | 트레쥴");
    expect(buildCourseDescription(brief)).toBe(
      "오사카 2박3일 코스: 오사카 성, 도톤보리, 쓰텐카쿠 등 6곳. 1일차 오사카 성 → 2일차 유니버설 스튜디오 재팬 → 3일차 쓰텐카쿠. 식당·카페 1곳 포함, 일자별 동선 지도·이동 시간.",
    );
    // 6·7일은 URL 라벨과 같은 "5박6일"·"5박7일"
    expect(buildCourseTitle({ ...brief, region: "세부", days: 7 })).toContain("세부 5박7일 코스");
  });

  it("description: 120자 넘는 하노이형(20곳·4일)은 일자별 부분을 뒤에서부터 줄인다", () => {
    const names = ["탕롱황성", "문묘", "호안끼엠 호수", "성 요셉 성당", "서호", "호치민 묘소", "일주사", "쭉박 호수"];
    const spots = Array.from({ length: 20 }, (_, i) =>
      i % 3 === 2
        ? spot({ name: `식당${i}`, category: "음식점", order: i + 1, day: ((i % 4) + 1) as 1 | 2 | 3 | 4 })
        : spot({ name: names[i % names.length] + (i >= 8 ? ` ${i}` : ""), category: "관광지", order: i + 1, day: ((i % 4) + 1) as 1 | 2 | 3 | 4 }),
    );
    const d = buildCourseDescription({ region: "하노이", days: 4, spots });
    expect(d.length).toBeLessThanOrEqual(120);
    expect(d).toContain("등 20곳.");
    expect(d).toContain("1일차");
    // 2026-12-22 줄임 순서 변경: 날짜보다 식당·카페 문구를 먼저 뺀다(이전엔 날짜를 먼저 지워 식당 문구가 남았다)
    expect(d).not.toContain("식당·카페");
    expect(d).toContain("4일차");
    // 끝 문장까지 빼야 하는 극단: 대표 3곳 + 일자 전부 생략해도 120자 안
    const long = spots.map((s, i) => ({ ...s, name: i % 3 === 2 ? s.name : `아주아주긴이름의명소장소${i}번째`, category: s.category }));
    expect(buildCourseDescription({ region: "하노이", days: 4, spots: long }).length).toBeLessThanOrEqual(120);
  });

  const dayspots = (perDay: string[][], mealsPerDay = 1) => {
    let order = 0;
    return perDay.flatMap((names, di) => [
      ...names.map((n) => spot({ name: n, category: "관광지", order: ++order, day: (di + 1) as 1 | 2 | 3 | 4 })),
      ...Array.from({ length: mealsPerDay }, (_, k) => spot({ name: `식당${di}${k}`, category: "음식점", order: ++order, day: (di + 1) as 1 | 2 | 3 | 4 })),
    ]);
  };

  it("description 줄임 ①: 뒤 날부터 이름 2곳→1곳, 모든 날이 남는다", () => {
    const spots = dayspots([["가나다라 명소", "마바사아 명소"], ["자차카타 명소", "파하가나 명소"], ["다라마바 명소", "사아자차 명소"]], 0);
    const d = buildCourseDescription({ region: "경주", days: 3, spots });
    expect(d.length).toBeLessThanOrEqual(120);
    expect(d).toContain("3일차");
    expect(d).toContain("1일차 가나다라 명소·마바사아 명소");
    expect(d).not.toContain("3일차 다라마바 명소·");
  });

  it("description 줄임: 4일 코스(세부·삿포로·하노이)·3일 타이베이는 모든 날이 나오고 120자 이하", () => {
    const cases: [string, 2 | 3 | 4, string[][]][] = [
      ["세부", 4, [["사치코스 리틀 쿄토", "막탄 뉴타운"], ["오슬롭 고래상어", "카와산 폭포"], ["산 페드로 요새", "산토니뇨 성당"], ["마젤란 십자가", "카본 시장"]]],
      ["삿포로", 4, [["삿포로 시계탑", "오도리 공원"], ["홋카이도 신궁", "마루야마 공원"], ["삿포로 맥주박물관", "모이와산 전망대"], ["오타루 운하", "기타이치 글라스"]]],
      ["하노이", 4, [["호안끼엠 호", "하노이 문묘"], ["호아 로 감옥 박물관", "서호"], ["호치민 묘소", "일주사"], ["하롱베이", "닌빈 짱안"]]],
      ["타이베이", 3, [["용산사", "중정기념당"], ["국립고궁박물원", "스린 야시장"], ["타이베이 101", "샹산"]]],
    ];
    for (const [region, days, perDay] of cases) {
      const d = buildCourseDescription({ region, days: days as never, spots: dayspots(perDay, 2) });
      expect(d.length).toBeLessThanOrEqual(120);
      for (let n = 1; n <= perDay.length; n++) expect(d).toContain(`${n}일차`);
    }
  });

  it("description 줄임: 이름이 극단적으로 길어도 120자 이하 (날짜는 마지막에 생략)", () => {
    const long = (n: number) => `아주아주아주긴이름의명소장소${n}번째이름입니다`;
    const spots = dayspots([[long(1), long(2)], [long(3), long(4)], [long(5), long(6)], [long(7), long(8)]], 2);
    const d = buildCourseDescription({ region: "경주", days: 4, spots });
    expect(d.length).toBeLessThanOrEqual(120);
  });

  it("description 줄임 ②~④: 식당 문구 → 머리말 3→2곳 → 끝 문장 순으로 빠진다 (날짜는 그대로)", () => {
    const gen = (len: number, days: number) => dayspots(Array.from({ length: days }, (_, di) => [String.fromCharCode(0xac00 + di * 10).repeat(len)]), 1);
    const run = (len: number) => buildCourseDescription({ region: "경주", days: 3, spots: gen(len, 3) });
    const s1 = run(8); // 120자 안 — 그대로
    expect(s1).toContain("식당·카페 3곳 포함, 일자별 동선 지도·이동 시간.");
    const s2 = run(9); // ② 식당 문구만 빠짐
    expect(s2).not.toContain("식당·카페");
    expect(s2).toContain("일자별 동선 지도·이동 시간.");
    expect(s2.match(/, /g)?.length).toBe(2); // 머리말 3곳
    const s3 = run(11); // ③ 머리말 2곳
    expect(s3).toContain("일자별 동선 지도·이동 시간.");
    expect(s3.split(" 등 ")[0].split(", ").length).toBe(2);
    const s4 = run(13); // ④ 끝 문장 빠짐, 3일차까지 유지
    expect(s4).not.toContain("일자별 동선 지도·이동 시간.");
    expect(s4).toContain("3일차");
    for (const d of [s1, s2, s3, s4]) expect(d.length).toBeLessThanOrEqual(120);
  });

  it("description: 원문 괄호 이름은 한글만 쓴다(바뇨 비치 (Vaño Beach) → 바뇨 비치)", () => {
    const spots = [spot({ name: "바뇨 비치 (Vaño Beach)", category: "해변", order: 1, day: 1 })];
    const d = buildCourseDescription({ region: "세부", days: 2, spots });
    expect(d).toContain("바뇨 비치");
    expect(d).not.toContain("Vaño");
    expect(d).not.toContain("(");
  });

  it("description: 식당·카페가 0곳이면 식당 문구를 넣지 않는다", () => {
    const spots = [spot({ name: "오호리공원", category: "공원", order: 1, day: 1 })];
    const d = buildCourseDescription({ region: "후쿠오카", days: 1, spots });
    expect(d).not.toContain("식당");
    expect(d).toBe("후쿠오카 당일치기 코스: 오호리공원 등 1곳. 1일차 오호리공원. 일자별 동선 지도·이동 시간.");
  });

  it("description: 종일 시설 날은 그 시설 1곳만 쓴다", () => {
    const spots = [
      spot({ name: "롯데월드", category: "테마파크", order: 1, day: 1, facilityDay: true }),
      spot({ name: "롯데 식당", category: "음식점", order: 2, day: 1 }),
      spot({ name: "아쿠아리움", category: "수족관", order: 3, day: 1 }),
    ];
    const d = buildCourseDescription({ region: "서울", days: 1, spots, dayTotals: [{ day: 1, distanceKm: 1, spotCount: 3, facilityDay: true }] });
    expect(d).toContain("1일차 롯데월드.");
    expect(d).not.toContain("롯데월드·아쿠아리움");
  });

  it("canonical 경로는 지역·일수 라벨을 인코딩해 한 가지로만 만든다", () => {
    expect(courseCanonicalPath("오사카", 3)).toBe(`/course/${encodeURIComponent("오사카")}/${encodeURIComponent("2박3일")}`);
  });

  it("groupSpotsByDay: 일자별 묶음에 이동거리·시설 날 표시가 붙는다", () => {
    const groups = groupSpotsByDay(brief);
    expect(groups.map((g) => [g.day, g.spots.length])).toEqual([[1, 2], [2, 2], [3, 2]]);
    expect(groups[0].distanceKm).toBe(4.1);
    expect(groups[1].facilityDay).toBe(true);
    expect(groups[2].distanceKm).toBeNull();
  });

  it("BreadcrumbList: 홈 > 여행 코스 모음(허브) > {지역}(지역 허브) > {지역} {일수} 코스, 마지막 항목은 canonical 절대 주소", () => {
    const ld = buildCourseBreadcrumbJsonLd("오사카", 3) as { itemListElement: { position: number; name: string; item: string }[] };
    expect(ld.itemListElement.map((e) => e.position)).toEqual([1, 2, 3, 4]);
    expect(ld.itemListElement[1].item).toBe("https://www.tradule.co.kr/course/all");
    expect(ld.itemListElement[2].item).toBe(`https://www.tradule.co.kr/course/${encodeURIComponent("오사카")}`);
    expect(ld.itemListElement[3].name).toBe("오사카 2박3일 코스");
    expect(ld.itemListElement[3].item).toBe(`https://www.tradule.co.kr${courseCanonicalPath("오사카", 3)}`);
  });

});

describe("transitDirectionsUrl", () => {
  const next = spot({ name: "다음", lat: 35.7, lng: 139.8 });
  it("차량 폴백 구간에만 travelmode=transit · origin · destination 링크", () => {
    const url = transitDirectionsUrl(spot({ toNextMode: "car", toNextFallback: "driving" }), next) as string;
    expect(url).toContain("https://www.google.com/maps/dir/?api=1");
    expect(url).toContain("travelmode=transit");
    expect(url).toContain("origin=33.59%2C130.4");
    expect(url).toContain("destination=35.7%2C139.8");
  });
  it("도보·대중교통·배·직선추정·일반 차량 구간엔 없다", () => {
    for (const o of [{ toNextMode: "walk" }, { toNextMode: "transit" }, { toNextMode: "boat" }, { toNextMode: "car", toNextSource: "straight" }, { toNextMode: "car" }] as Partial<CourseBriefSpot>[]) {
      expect(transitDirectionsUrl(spot(o), next)).toBeNull();
    }
    expect(transitDirectionsUrl(spot({ toNextFallback: "driving" }), undefined)).toBeNull();
  });
});

describe("withSearchParams", () => {
  it("쿼리가 없으면 그대로", () => {
    expect(withSearchParams("/course/a/b")).toBe("/course/a/b");
    expect(withSearchParams("/course/a/b", {})).toBe("/course/a/b");
  });
  it("utm 을 유지한다", () => {
    expect(withSearchParams("/course/a/b", { utm_source: "maeilg", x: ["1", "2"], y: undefined })).toBe("/course/a/b?utm_source=maeilg&x=1&x=2");
  });
});

describe("buildRegionHubDescription — 지역 허브 meta description", () => {
  const rank = (d: number) => d;
  it("대표 명소와 곳 수를 넣는다(대표 일수 코스 기준)", () => {
    const pages = [{ days: 1 as const, info: { spotCount: 5, reps: ["가"] } }, { days: 2 as const, info: { spotCount: 9, reps: ["해운대해수욕장", "광안리해수욕장"] } }];
    const d = buildRegionHubDescription("부산", pages, (x) => (x === 2 ? 0 : 1));
    expect(d).toContain("해운대해수욕장·광안리해수욕장 등 9곳");
    expect(d.startsWith("부산 ")).toBe(true);
  });
  it("대표 명소가 없으면 기존 문구를 유지한다", () => {
    expect(buildRegionHubDescription("부산", [{ days: 2 as const }, { days: 3 as const, info: { spotCount: 8, reps: [] } }], rank)).toBe("부산 여행 코스 2개(1박2일·2박3일): 일자별 동선 지도 · 이동 시간 정리.");
  });
});

describe("hasFinalConsonant — 끝 괄호 병기 제외 (작업지시서 2026-11-29)", () => {
  it("괄호 영문 병기를 떼고 마지막 한글 글자로 판단한다", () => {
    expect(hasFinalConsonant("콘마켓 (Con Market)")).toBe(true);
    expect(hasFinalConsonant("아웃타 다 블루 다낭 (Outta da Blue Đà Nẵng)")).toBe(true);
    expect(hasFinalConsonant("하노이 코너 레스토랑 (Hanoi Corner Restaurant)")).toBe(true);
  });
  it("괄호 없는 이름은 기존대로", () => {
    expect(hasFinalConsonant("향미사")).toBe(false);
    expect(hasFinalConsonant("황리단길")).toBe(true);
    expect(hasFinalConsonant("Con Market")).toBe(false);
  });
});

// 2026-12-15 — 홈 한 화면에 여권 스탬프 `TRADULE 13 개 도시 코스` 와 버튼 `전체 12개 코스 보기` 가 같이 떴다.
// 스탬프는 색인 목록(indexedCourses.json) 13개 도시, 버튼은 DB 가 확인한 코스 페이지 12개를 세고 있었다.
describe("publicCourseCounts — 스탬프·버튼·허브가 같은 분모를 쓴다 (2026-12-15)", () => {
  it("확인된 코스 페이지에서 센다 — 같은 도시의 다른 일수는 도시 1 · 코스 2", () => {
    expect(publicCourseCounts([{ region: "오사카", days: 3 }, { region: "오사카", days: 4 }, { region: "도쿄", days: 3 }])).toEqual({ cities: 2, courses: 3 });
  });

  it("색인 목록에만 있고 코스가 아직 없는 도시(2026-12-15 삿포로)는 숫자에 끼지 않는다", () => {
    // 삿포로는 indexedCourses.json 에는 있지만 확인된 코스가 아니다 — 정답은 색인 목록 수가 아니라 확인된 코스 수.
    const live = INDEXED_COURSES.filter((c) => c.region !== "삿포로");
    const counts = publicCourseCounts(live);
    expect(counts).toEqual({ cities: new Set(live.map((c) => c.region)).size, courses: live.length });
    expect(counts.courses).toBeLessThan(INDEXED_COURSES.length);
  });

  it("확인된 조합이 하나도 없으면(DB 장애) 색인 목록 수로 대신한다", () => {
    expect(publicCourseCounts([])).toEqual({ cities: new Set(INDEXED_COURSES.map((c) => c.region)).size, courses: INDEXED_COURSES.length });
  });
});

describe("COURSE_STALE_NOTICE", () => {
  it("갱신 시점을 약속하지 않는다", async () => {
    const { COURSE_STALE_NOTICE } = await import("./coursePages");
    expect(COURSE_STALE_NOTICE).not.toMatch(/오늘 안에|갱신될 예정/);
    expect(COURSE_STALE_NOTICE.length).toBeGreaterThan(0);
  });
});
