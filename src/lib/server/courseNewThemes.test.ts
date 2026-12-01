import { describe, expect, it } from "vitest";
import {
  OVERSEAS_THEME_SLOTS,
  THEME_SLOTS,
  THEMEPARK_LUNCH_NOTE,
  HOCANCE_REST_NOTE,
  buildDynamicSlots,
  filterHocanceCandidates,
  isLargeFacility,
  parseTheme,
  THEME_LABELS,
} from "./courseRecommend";
import { AI_THEMES, visibleAiThemes } from "@/lib/courseThemeChips";
import type { Place } from "@/lib/types";

const searched = (theme: keyof typeof THEME_SLOTS, overseas = false) => ((overseas ? OVERSEAS_THEME_SLOTS[theme] : undefined) ?? THEME_SLOTS[theme]).filter((s) => !s.fixedNote);
const place = (name: string, category = "tourist_attraction"): Place => ({ id: name, placeId: name, name, category, color: "#000", lat: 1, lng: 1, icon: "pin" });

describe("새 테마 슬롯 구성 (themepark · hocance)", () => {
  it("parseTheme 이 새 테마를 알아보고, 라벨이 있다", () => {
    expect(parseTheme("themepark")).toBe("themepark");
    expect(parseTheme("hocance")).toBe("hocance");
    expect(THEME_LABELS.themepark).toBeTruthy();
    expect(THEME_LABELS.hocance).toBeTruthy();
  });

  it("검색 칸 수가 balanced(7) 이하 — 테마파크 2, 호캉스 4", () => {
    const balanced = THEME_SLOTS.balanced.length;
    for (const overseas of [false, true]) {
      expect(searched("themepark", overseas).length).toBe(2);
      expect(searched("hocance", overseas).length).toBe(4);
      expect(searched("themepark", overseas).length).toBeLessThanOrEqual(balanced);
      expect(searched("hocance", overseas).length).toBeLessThanOrEqual(balanced);
    }
  });

  it("고정 칸은 검색어가 비어 있고 안내 문구만 갖는다", () => {
    const fixed = [...THEME_SLOTS.themepark, ...THEME_SLOTS.hocance].filter((s) => s.fixedNote);
    expect(fixed.map((s) => s.fixedNote).sort()).toEqual([HOCANCE_REST_NOTE, THEMEPARK_LUNCH_NOTE].sort());
    for (const s of fixed) expect(s.keyword).toBe("");
  });

  it("테마파크 골격: 09시 테마파크 → 점심(고정) → 19시 저녁", () => {
    const hours = THEME_SLOTS.themepark.map((s) => [s.key, s.hour]);
    expect(hours).toEqual([["park", 9], ["lunch", 12], ["dinner", 19]]);
  });

  it("호캉스 골격: 12 점심 → 15 휴식(고정) → 17 스파·산책 → 19 저녁 → 21 야경", () => {
    expect(THEME_SLOTS.hocance.map((s) => s.hour)).toEqual([12, 15, 17, 19, 21]);
  });

  it("시간 예산 동적 슬롯에도 고정 칸이 표시만 남고 검색 칸은 그대로", () => {
    const dyn = buildDynamicSlots("hocance", 10 * 60, 22 * 60);
    expect(dyn.filter((s) => s.fixedNote).length).toBe(1);
    expect(dyn.filter((s) => !s.fixedNote).every((s) => s.keyword !== "")).toBe(true);
  });

  it("기존 테마 슬롯은 불변(balanced 7칸·resort 3칸, 고정 칸 없음)", () => {
    expect(THEME_SLOTS.balanced.length).toBe(7);
    expect(THEME_SLOTS.resort.length).toBe(3);
    for (const t of ["balanced", "foodie", "healing", "culture", "active", "resort"] as const) {
      expect(THEME_SLOTS[t].some((s) => s.fixedNote)).toBe(false);
    }
    expect(Object.keys(OVERSEAS_THEME_SLOTS)).not.toContain("balanced");
    expect(Object.keys(OVERSEAS_THEME_SLOTS)).not.toContain("resort");
  });
});

describe("테마파크 후보 · 호캉스 호텔 제외", () => {
  it("종일시설 판정: USJ 통과, 수족관·동물원·상점은 제외", () => {
    expect(isLargeFacility(place("유니버설 스튜디오 재팬"))).toBe(true);
    expect(isLargeFacility(place("롯데월드 어드벤처"))).toBe(true);
    expect(isLargeFacility(place("오사카 해유관", "aquarium"))).toBe(false);
    expect(isLargeFacility(place("디즈니 스토어"))).toBe(false);
  });

  it("호캉스 후보에서 호텔·리조트·료칸 이름과 숙소 유형을 뺀다", () => {
    const kept = filterHocanceCandidates([
      place("그랜드 하얏트 호텔 스파", "spa"),
      place("Beach Resort Cafe", "cafe"),
      place("유모토 료칸", "tourist_attraction"),
      place("Bangkok Wellness Spa", "spa"),
      place("룸피니 공원", "park"),
      place("Some Place", "lodging"),
    ]);
    expect(kept.map((p) => p.name)).toEqual(["Bangkok Wellness Spa", "룸피니 공원"]);
  });
});

describe("B단계 테마 (landmark · shopping · onsen)", () => {
  it("parseTheme·라벨", () => {
    for (const t of ["landmark", "shopping", "onsen"] as const) {
      expect(parseTheme(t)).toBe(t);
      expect(THEME_LABELS[t]).toBeTruthy();
    }
  });
  it("검색 칸 수 ≤ balanced(7), 고정 칸 없음, 국내·해외 동일", () => {
    for (const t of ["landmark", "shopping", "onsen"] as const) {
      for (const overseas of [false, true]) {
        expect(searched(t, overseas).length).toBeLessThanOrEqual(THEME_SLOTS.balanced.length);
        expect(searched(t, overseas).length).toBe(THEME_SLOTS[t].length);
      }
    }
  });
  it("관광지 투어: 명소 칸 5개 · 순서", () => {
    expect(THEME_SLOTS.landmark.map((s) => s.key)).toEqual(["icon", "landmark", "lunch", "icon2", "paid", "night", "dinner"]);
    expect(THEME_SLOTS.landmark.filter((s) => s.category === "attraction").length).toBe(5);
  });
  it("쇼핑: 국내 아울렛 / 해외 드럭스토어·잡화", () => {
    expect(THEME_SLOTS.shopping.find((s) => s.key === "outlet")!.keyword).toBe("아울렛");
    expect(OVERSEAS_THEME_SLOTS.shopping!.find((s) => s.key === "outlet")!.keyword).toContain("드럭스토어");
  });
  it("온천: 당일 온천 칸, 해외판은 日帰り温泉, 시간 오름차순", () => {
    expect(OVERSEAS_THEME_SLOTS.onsen!.find((s) => s.key === "bath")!.keyword).toContain("日帰り温泉");
    for (const t of ["landmark", "shopping", "onsen"] as const) {
      const h = THEME_SLOTS[t].map((s) => s.hour);
      expect([...h].sort((a, b) => a - b)).toEqual(h);
    }
  });
  it("동적 슬롯 템플릿도 만들어진다", () => {
    for (const t of ["landmark", "shopping", "onsen"] as const) expect(buildDynamicSlots(t, 9 * 60, 21 * 60).length).toBeGreaterThan(0);
  });
  it("온천 후보에서도 료칸·호텔 제외(filterHocanceCandidates 공용)", () => {
    expect(filterHocanceCandidates([place("유모토 료칸"), place("하코네 대중온천", "spa")]).map((p) => p.name)).toEqual(["하코네 대중온천"]);
  });
});

describe("테마 칩 노출", () => {
  it("칩 순서", () => {
    expect(visibleAiThemes("도쿄").map((t) => t.key)).toEqual(["balanced", "landmark", "foodie", "healing", "culture", "active", "themepark", "hocance", "shopping", "onsen"]);
  });
  it("온천 칩은 일본만, 휴양 칩은 휴양 지역만", () => {
    const keys = (c: string) => visibleAiThemes(c).map((t) => t.key);
    expect(keys("도쿄")).toContain("onsen");
    expect(keys("후쿠오카")).toContain("onsen");
    expect(keys("세부")).not.toContain("onsen");
    expect(keys("세부")).toContain("resort");
    expect(keys("제주")).not.toContain("onsen");
    expect(keys("제주")).not.toContain("resort");
    expect(keys("")).not.toContain("onsen");
  });
  const keys = (city: string) => visibleAiThemes(city).map((t) => t.key);
  it("테마파크·호캉스는 항상, 휴양은 휴양 지역에서만", () => {
    expect(keys("도쿄")).toContain("themepark");
    expect(keys("도쿄")).toContain("hocance");
    expect(keys("도쿄")).not.toContain("resort");
    expect(keys("세부")).toContain("resort");
    expect(keys("제주")).not.toContain("resort");
    expect(keys("")).not.toContain("resort");
  });
  it("골프 칩은 없다", () => {
    expect(AI_THEMES.map((t) => t.key)).not.toContain("golf" as never);
  });
  it("칩 키가 서버 THEME_SLOTS 에 모두 있다(클라이언트·서버 테마 키 일치)", () => {
    for (const t of AI_THEMES) expect(Object.keys(THEME_SLOTS)).toContain(t.key);
  });
});

describe("C단계 골프 (숨김·측정용)", () => {
  it("parseTheme·라벨·서버/클라 키 일치", () => {
    expect(parseTheme("golf")).toBe("golf");
    expect(THEME_LABELS.golf).toBeTruthy();
  });

  it("검색 칸 4개 ≤ balanced, 첫 칸은 golf_course 유형(5시간 체류 템플릿)", () => {
    for (const overseas of [false, true]) {
      const s = searched("golf", overseas);
      expect(s.length).toBe(4);
      expect(s.length).toBeLessThanOrEqual(THEME_SLOTS.balanced.length);
      expect(s[0].category).toBe("golf");
    }
  });

  it("화면 칩이 없다(어느 도시에서도)", () => {
    expect(AI_THEMES.some((t) => t.key === "golf")).toBe(false);
    for (const city of ["후쿠오카", "다낭", "세부", "제주", "방콕", "도쿄"]) {
      expect(visibleAiThemes(city).some((t) => t.key === "golf")).toBe(false);
    }
  });
});
