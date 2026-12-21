import { describe, expect, it } from "vitest";
import {
  OVERSEAS_THEME_SLOTS,
  THEME_SLOTS,
  buildDynamicSlots,
  dedupeSameTypePicks,
  filterLiveOverseasCandidates,
  usesOverseasThemeSlots,
  type CourseTheme,
  type RecommendSlot,
} from "./courseRecommend";
import type { RouteCandidate } from "./courseRoute";
import { curateTaste, sanitizeReason, type TasteSlotInput } from "./courseTaste";
import { applyDisplayNamesToStops } from "./placeDisplayNames";
import type { Place } from "@/lib/types";

function place(overrides: Partial<Place> = {}): Place {
  return { id: "p1", placeId: "p1", name: "실제 장소", category: "restaurant", color: "#000", lat: 35.0, lng: 135.0, icon: "pin", ...overrides };
}
function cand(id: string, name = id, lat = 35.0, lng = 135.0): RouteCandidate {
  return { id, name, lat, lng, taste: 5 };
}
const sameName = (a: string, b: string) => a === b;

describe("해외 실시간 슬롯 (OVERSEAS_THEME_SLOTS)", () => {
  it("대상은 culture·foodie·healing·active + 새 테마(themepark·hocance) 뿐 — balanced·resort 는 없다(색인 코스가 쓰는 테마)", () => {
    expect(Object.keys(OVERSEAS_THEME_SLOTS).sort()).toEqual(["active", "culture", "foodie", "golf", "healing", "hocance", "landmark", "onsen", "shopping", "themepark"]);
  });

  it("culture 에 사원 칸이 있고 첫 칸이다", () => {
    const slots = OVERSEAS_THEME_SLOTS.culture!;
    const temple = slots.find((s) => s.key === "temple");
    expect(temple).toBeDefined();
    expect(temple!.keyword).toMatch(/사원/);
    expect(temple!.keyword).toMatch(/성당/);
    expect(slots[0].key).toBe("temple");
    // 박물관·미술관은 1칸만(갤러리 칸 없음)
    expect(slots.filter((s) => /박물관|미술관|갤러리/.test(s.label)).length).toBe(1);
  });

  it("해외 슬롯 label·keyword 어디에도 '한옥'이 없고, foodie 키워드에 '포차'가 없다", () => {
    for (const slots of Object.values(OVERSEAS_THEME_SLOTS)) {
      for (const s of slots!) {
        expect(s.label).not.toContain("한옥");
        expect(s.keyword).not.toContain("한옥");
      }
    }
    for (const s of OVERSEAS_THEME_SLOTS.foodie!) expect(s.keyword).not.toContain("포차");
    expect(OVERSEAS_THEME_SLOTS.foodie!.find((s) => s.key === "market")!.keyword).toBe("시장 야시장 먹거리");
    expect(OVERSEAS_THEME_SLOTS.foodie!.find((s) => s.key === "dinner")!.keyword).toBe("현지 음식 저녁");
  });

  it("healing: 노을 칸은 전망 칸과 다른 검색어, 점심 칸은 카페가 아닌 식당", () => {
    const slots = OVERSEAS_THEME_SLOTS.healing!;
    expect(slots.find((s) => s.key === "sunset")!.keyword).toBe("해변 강변 노을");
    expect(slots.find((s) => s.key === "sunset")!.keyword).not.toBe(slots.find((s) => s.key === "view")!.keyword);
    const lunch = slots.find((s) => s.key === "lunch")!;
    expect(lunch.category).toBe("restaurant");
  });

  it("active: 거리 쇼핑 → 번화가 쇼핑 거리", () => {
    expect(OVERSEAS_THEME_SLOTS.active!.find((s) => s.key === "market")!.keyword).toBe("번화가 쇼핑 거리");
  });

  it("슬롯 수는 국내판과 같다(검색 횟수 불변) · 식사 칸 유지", () => {
    for (const theme of ["culture", "foodie", "healing", "active"] as CourseTheme[]) {
      expect(OVERSEAS_THEME_SLOTS[theme]!.length).toBe(THEME_SLOTS[theme].length);
      expect(OVERSEAS_THEME_SLOTS[theme]!.filter((s) => s.meal).length).toBe(THEME_SLOTS[theme].filter((s) => s.meal).length);
    }
  });

  it("usesOverseasThemeSlots — 옵션 + 해외 + 대상 테마일 때만", () => {
    expect(usesOverseasThemeSlots("overseas", "culture", true)).toBe(true);
    expect(usesOverseasThemeSlots("overseas", "culture", false)).toBe(false);
    expect(usesOverseasThemeSlots("overseas", "culture", undefined)).toBe(false);
    expect(usesOverseasThemeSlots("domestic", "culture", true)).toBe(false);
    expect(usesOverseasThemeSlots("overseas", "balanced", true)).toBe(false);
    expect(usesOverseasThemeSlots("overseas", "resort", true)).toBe(false);
  });
});

describe("동적 슬롯(시간 예산) — 해외판은 옵션이 켜질 때만", () => {
  it("해외판: culture 첫 슬롯이 사원, 식사 슬롯은 시간대 규칙 유지", () => {
    const slots = buildDynamicSlots("culture", 9 * 60, 21 * 60, true);
    expect(slots[0].key).toBe("temple");
    expect(slots.filter((s) => s.meal).map((s) => s.key)).toEqual(["lunch", "dinner"]);
    expect(slots.some((s) => s.label.includes("한옥"))).toBe(false);
  });
  it("옵션 없음(기본) · balanced · resort 는 기존과 동일", () => {
    expect(buildDynamicSlots("culture", 9 * 60, 21 * 60)[0].key).toBe("palace");
    for (const theme of ["balanced", "resort"] as CourseTheme[]) {
      expect(buildDynamicSlots(theme, 9 * 60, 21 * 60, true)).toEqual(buildDynamicSlots(theme, 9 * 60, 21 * 60));
    }
  });
});

describe("국내 슬롯 · balanced · resort 는 기존과 동일(스냅샷)", () => {
  it("THEME_SLOTS 전체", () => {
    // 새 테마(themepark·hocance·landmark·shopping·onsen)는 courseNewThemes.test.ts 가 따로 고정 — 기존 6개 테마만 스냅샷.
    const { themepark: _tp, hocance: _hc, landmark: _lm, shopping: _sh, onsen: _on, golf: _go, ...existing } = THEME_SLOTS;
    void _tp;
    void _hc;
    void _lm;
    void _sh;
    void _on;
    void _go;
    expect(existing).toMatchSnapshot();
  });
});

describe("filterLiveOverseasCandidates — 한국식 가게 제외", () => {
  const barSlot: RecommendSlot = { key: "bar", label: "야식·술집", keyword: "현지 술집 바", hour: 21, category: "restaurant" };
  const lunchSlot: RecommendSlot = { key: "lunch", label: "점심", keyword: "현지 음식 점심 식당", hour: 13, category: "restaurant", meal: true };
  const brunchSlot: RecommendSlot = { key: "brunch", label: "브런치", keyword: "브런치 카페", hour: 10, category: "restaurant", meal: true };
  const sightSlot: RecommendSlot = { key: "night", label: "야경 명소", keyword: "야경 명소", hour: 19, category: "attraction" };

  it("한국 술집(bar 유형 포함)을 뺀다", () => {
    const korBar = place({ id: "k", category: "bar", name: "한국바 Bar B 韓国バー 코리안바 バー 한국술집 오사카 바 KOREAN BAR" });
    const localBar = place({ id: "l", category: "bar", name: "Bar Nayuta" });
    expect(filterLiveOverseasCandidates([korBar, localBar], barSlot).map((p) => p.id)).toEqual(["l"]);
  });

  it("한식당을 뺀다 — 후보가 모두 한식이면 빈 풀(기존 빈 칸 처리)", () => {
    const only = [place({ id: "a", name: "서울 한식당" }), place({ id: "b", category: "korean_restaurant", name: "Seoul" })];
    expect(filterLiveOverseasCandidates(only, lunchSlot)).toEqual([]);
  });

  it("식사 칸에선 카페류도 빼지만, 브런치 카페 칸은 유지", () => {
    const cafe = place({ id: "c", category: "cafe", name: "maZe nishihorie" });
    const diner = place({ id: "d", category: "japanese_restaurant", name: "Tonkatsu Marugo" });
    expect(filterLiveOverseasCandidates([cafe, diner], lunchSlot).map((p) => p.id)).toEqual(["d"]);
    expect(filterLiveOverseasCandidates([cafe, diner], brunchSlot).map((p) => p.id)).toEqual(["c", "d"]);
  });

  it("명소 칸은 건드리지 않는다", () => {
    const sight = [place({ id: "m", category: "museum", name: "Korean Cultural Center" })];
    expect(filterLiveOverseasCandidates(sight, sightSlot)).toEqual(sight);
  });
});

describe("dedupeSameTypePicks — 같은 코스 안 같은 세부 유형 중복 교체", () => {
  const categories: Record<string, string> = {
    "view-1": "observation_deck",
    "view-2": "observation_deck",
    "sunset-alt": "beach",
    "park-1": "park",
    "lunch-1": "restaurant",
    "dinner-1": "restaurant",
    "sunset-alt-2": "observation_deck",
  };
  const categoryOf = (_s: string, id: string) => categories[id];

  it("두 번째 전망대는 같은 슬롯의 다른 유형 후보로 바뀐다", () => {
    const picked = new Map([
      ["view", cand("view-1")],
      ["sunset", cand("view-2")],
    ]);
    const out = dedupeSameTypePicks(["view", "sunset"], picked, categoryOf, (k) => (k === "sunset" ? [cand("view-2"), cand("sunset-alt-2"), cand("sunset-alt")] : []), sameName);
    expect(out.get("view")!.id).toBe("view-1");
    expect(out.get("sunset")!.id).toBe("sunset-alt");
  });

  it("대체 후보가 없으면 그대로 둔다", () => {
    const picked = new Map([
      ["view", cand("view-1")],
      ["sunset", cand("view-2")],
    ]);
    const out = dedupeSameTypePicks(["view", "sunset"], picked, categoryOf, () => [cand("sunset-alt-2")], sameName);
    expect(out.get("sunset")!.id).toBe("view-2");
  });

  it("식당 같은 먹는 곳 유형·범용 유형 반복은 대상이 아니다", () => {
    const picked = new Map([
      ["lunch", cand("lunch-1")],
      ["dinner", cand("dinner-1")],
    ]);
    const out = dedupeSameTypePicks(["lunch", "dinner"], picked, categoryOf, () => [cand("sunset-alt")], sameName);
    expect(out.get("dinner")!.id).toBe("dinner-1");
  });

  it("앞 스톱에서 너무 먼 대체 후보는 쓰지 않는다", () => {
    const picked = new Map([
      ["view", cand("view-1")],
      ["sunset", cand("view-2")],
    ]);
    const far = cand("sunset-alt", "far", 36.0, 136.0);
    const out = dedupeSameTypePicks(["view", "sunset"], picked, categoryOf, () => [far], sameName, () => false);
    expect(out.get("sunset")!.id).toBe("view-2");
  });
});

describe("추천 이유 과장 금지", () => {
  it("sanitizeReason — 금지어가 든 이유는 빈 문자열", () => {
    for (const bad of ["미슐랭급 돈까스", "모헤지 본점급, 고급 일식당", "오사카 한류 명소", "도쿄 최고의 라멘", "현지 1위 맛집", "유일한 전통 찻집"]) {
      expect(sanitizeReason(bad)).toBe("");
    }
    expect(sanitizeReason("  아사쿠사 인근 전통 사찰 ")).toBe("아사쿠사 인근 전통 사찰");
    expect(sanitizeReason("급행 노선 근처 시장")).toBe("급행 노선 근처 시장");
  });

  const slots: TasteSlotInput[] = [{ slotKey: "lunch", slotLabel: "점심", candidates: [{ id: "a", name: "a", category: "restaurant", rating: null, reviews: null }, { id: "b", name: "b", category: "restaurant", rating: null, reviews: null }] }];
  const resolve = (_s: string, id: string): RouteCandidate | undefined => ({ id, name: id, lat: 1, lng: 1, taste: 0 });
  const response = async () => JSON.stringify({ slots: [{ slot: "lunch", picks: [{ id: "a", reason: "미슐랭급 돈까스" }, { id: "b", reason: "현지식 정식집" }] }] });

  it("strictReasons 켜면 금지어 이유를 비우고 나머지는 유지", async () => {
    const out = await curateTaste("오사카", "미식", slots, resolve, response, { strictReasons: true });
    const [a, b] = out![0].candidates;
    expect(a.reason).toBeUndefined();
    expect(b.reason).toBe("현지식 정식집");
  });

  it("기본(색인 경로)은 검증·프롬프트가 기존과 같다", async () => {
    let prompt = "";
    const out = await curateTaste("오사카", "미식", slots, resolve, async (p) => ((prompt = p), response()));
    expect(out![0].candidates[0].reason).toBe("미슐랭급 돈까스");
    expect(prompt).not.toContain("확인할 수 없는 등급");
  });

  it("strictReasons 프롬프트에 금지 규칙이 들어간다", async () => {
    let prompt = "";
    await curateTaste("오사카", "미식", slots, resolve, async (p) => ((prompt = p), response()), { strictReasons: true });
    expect(prompt).toContain("미슐랭");
    expect(prompt).toContain("확인할 수 없는 등급");
  });
});

describe("applyDisplayNamesToStops — 이름 정리(읽기 전용)", () => {
  it("꼬리를 자르고 원문을 originalName 에 둔다(저장분 조회 대상이 아닌 id 는 DB 를 안 건드린다)", async () => {
    const [s] = await applyDisplayNamesToStops<{ name: string; placeId: string; originalName?: string }>([{ name: "Awakening Cafe Tokyo - Shibuya", placeId: "local-1" }]);
    expect(s.name).toBe("Awakening Cafe Tokyo");
    expect(s.originalName).toBe("Awakening Cafe Tokyo - Shibuya");
  });
});

// 작업지시서 2026-12-01 "AI 코스 칸과 안 맞는 장소" — 폴백 정리·도시 밖 제외
describe("칸과 안 맞는 장소 · 도시 밖 장소", () => {
  it("센소지는 야경 칸에 맞지 않고 칸 이름이 일반 이름으로 바뀐다", async () => {
    const { placeFitsSlot, adaptSlotToPlace, GENERIC_SLOT_LABEL } = await import("./courseRecommend");
    const sensoji = { name: "센소지", nativeName: "浅草寺", category: "buddhist_temple" };
    expect(placeFitsSlot(sensoji, "night", "도쿄")).toBe(false);
    const adapted = adaptSlotToPlace(sensoji, { key: "night", label: "야경 명소", keyword: "야경 명소" }, "야경 명소로 최적", "도쿄");
    expect(adapted.label).toBe(GENERIC_SLOT_LABEL);
    expect(adapted.reason).not.toContain("야경");
    expect(placeFitsSlot({ name: "도쿄 스카이트리", category: "observation_deck" }, "night", "도쿄")).toBe(true);
  });
  it("도톤보리는 노을 칸에 맞지 않지만 야경 칸에는 맞는다", async () => {
    const { placeFitsSlot } = await import("./courseRecommend");
    const d = { name: "도톤보리", category: "tourist_attraction" };
    expect(placeFitsSlot(d, "sunset", "오사카")).toBe(false);
    expect(placeFitsSlot(d, "night", "오사카")).toBe(true);
  });
  it("요코하마 주소는 도쿄 요청에서 제외되고 도쿄 주소는 유지된다", async () => {
    const { isOutsideRequestedCity } = await import("./courseRecommend");
    expect(isOutsideRequestedCity({ address: "일본 〒220-8136 가나가와현 요코하마시 니시구 미나토미라이 2-2-1" }, "도쿄")).toBe(true);
    expect(isOutsideRequestedCity({ address: "일본 〒111-0032 도쿄도 다이토구 아사쿠사 2-3-1" }, "도쿄")).toBe(false);
    expect(isOutsideRequestedCity({ address: undefined }, "도쿄")).toBe(false);
  });
  it("오호리 공원은 온천 거리 칸 후보에서 빠지고 온천은 남는다(온천이 있을 때)", async () => {
    const { filterOnsenTownCandidates } = await import("./courseRecommend");
    const out = filterOnsenTownCandidates([place({ id: "a", name: "오호리 공원", category: "park" }), place({ id: "b", name: "Hakata Natural Onsen Yaoji no Yu", category: "spa" })]);
    expect(out.map((p) => p.id)).toEqual(["b"]);
  });
  it("온천 후보가 하나도 없으면 칸을 비우지 않고 근처 명소로 채우며 칸 이름은 추천 명소", async () => {
    const { filterOnsenTownCandidates, adaptSlotToPlace, GENERIC_SLOT_LABEL } = await import("./courseRecommend");
    const ohori = place({ id: "a", name: "오호리 공원", category: "park" });
    const out = filterOnsenTownCandidates([ohori]);
    expect(out.map((p) => p.id)).toEqual(["a"]);
    const adapted = adaptSlotToPlace(out[0], { key: "town", label: "온천 거리 산책", keyword: "온천 거리" }, "온천 거리 산책하기 좋아요", "후쿠오카");
    expect(adapted.label).toBe(GENERIC_SLOT_LABEL);
    expect(adapted.reason).toBe("근처 인기 명소");
  });
  it("덴포산 하버 빌리지는 노을 칸에 맞는다", async () => {
    const { placeFitsSlot } = await import("./courseRecommend");
    expect(placeFitsSlot({ name: "덴포산 하버 빌리지", category: "tourist_attraction" }, "sunset", "오사카")).toBe(true);
  });
  it("영문뿐인 온천 이름은 확인된 표기로 한글만(원문은 originalName), 모르는 이름은 원문 유지", async () => {
    const [a, b] = await applyDisplayNamesToStops<{ name: string; placeId: string; originalName?: string }>([
      { name: "Hakata Natural Onsen Yaoji no Yu", placeId: "local-1" },
      { name: "Chisou Uosa", placeId: "local-2" },
    ]);
    expect(a.name).toBe("하카타 천연온천 야오지노유");
    expect(a.originalName).toBe("Hakata Natural Onsen Yaoji no Yu");
    expect(b.name).toBe("Chisou Uosa");
  });
});

describe("displaySpot — 한글 표기만, 원문은 originalName (작업지시서 2026-12-02)", () => {
  it("Olive Kitchen + 올리브 키친 → 올리브 키친", async () => {
    const { displaySpot } = await import("./placeDisplayNames");
    const r = displaySpot<{ name: string; originalName?: string }>({ name: "Olive Kitchen" }, "올리브 키친");
    expect(r.name).toBe("올리브 키친");
    expect(r.originalName).toBe("Olive Kitchen");
    expect(displaySpot({ name: "Hung68" }, "훙68").name).toBe("훙68");
    expect(displaySpot({ name: "Hung68" }, undefined).name).toBe("Hung68");
  });
  it("퍼 삭 하노이 (Phố Sách Hà Nội) → 하노이 책거리, 원문은 originalName (2026-12-21)", async () => {
    const { displaySpot } = await import("./placeDisplayNames");
    const r = displaySpot<{ name: string; originalName?: string }>({ name: "퍼 삭 하노이 (Phố Sách Hà Nội)" }, undefined);
    expect(r.name).toBe("하노이 책거리");
    expect(r.originalName).toBe("퍼 삭 하노이 (Phố Sách Hà Nội)");
    expect(displaySpot({ name: "Pho Sach Ha Noi" }, undefined).name).toBe("하노이 책거리");
  });
});
