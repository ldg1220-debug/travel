import { describe, expect, it } from "vitest";
import { displaySpotCategory, withDisplayCategories } from "./spotDisplayCategory";
import { stripNameTail } from "./placeDisplayName";
import { placeJsonLdType } from "./coursePages";

const d = (region: string, name: string, category = "기타") => displaySpotCategory({ name, category }, region);

describe("displaySpotCategory — 기타 → 표시 단계 정리 (지시서 2026-12-21)", () => {
  it.each([
    ["제주", "성산 일출봉", "관광지"],
    ["제주", "섭지코지", "관광지"],
    ["제주", "천지연폭포", "관광지"],
    ["하노이", "호안끼엠 호", "관광지"],
    ["하노이", "하노이 오페라 하우스", "관광지"],
    ["다낭", "마블마운틴", "관광지"],
    ["세부", "산 페드로 요새", "관광지"],
    ["방콕", "퍼블릭 뷰포인트", "전망대"],
    ["방콕", "Public Viewpoint", "전망대"],
  ])("%s %s → %s", (region, name, want) => expect(d(region, name)).toBe(want));

  it("사전에 없는 일반 장소는 기타 유지", () => {
    expect(d("제주", "어느 작은 가게")).toBe("기타");
    expect(d("하노이", "호안끼엠 호수 입구")).toBe("기타");
  });
  it("기타가 아닌 종류(음식점·카페·섬)는 그대로", () => {
    expect(d("제주", "우도", "섬")).toBe("섬");
    expect(d("제주", "성산 일출봉 식당", "음식점")).toBe("음식점");
    expect(d("제주", "카페 성산", "카페")).toBe("카페");
  });
  it("withDisplayCategories 는 원본을 바꾸지 않는다", () => {
    const src = [{ name: "섭지코지", category: "기타" }];
    expect(withDisplayCategories(src, "제주")[0].category).toBe("관광지");
    expect(src[0].category).toBe("기타");
  });
});

describe("placeJsonLdType — 스파·선착장", () => {
  it("DaySpa · BoatTerminal", () => {
    expect(placeJsonLdType("스파")).toBe("DaySpa");
    expect(placeJsonLdType("선착장")).toBe("BoatTerminal");
    expect(placeJsonLdType("관광지")).toBe("TouristAttraction");
  });
});

describe("stripNameTail — ㅣ 로 나눈 조각의 l 구분자", () => {
  it("원본 전체 문자열", () => {
    expect(stripNameTail("오후의 어부(The Afternoon Fisherman) l 제주도 서귀포 맛집ㅣ숙성회 제철회 이자카야 l Jeju Seafood Restaurant l 济州岛海鲜餐厅 l チェジュ島 海鮮食堂")).toBe("오후의 어부");
  });
  it("기존 유지 이름", () => {
    expect(stripNameTail("Cafe l Onion")).toBe("Cafe l Onion");
    expect(stripNameTail("A l 제주도 카페 Onion")).toBe("A l 제주도 카페 Onion");
  });
});

import { trimMealNameTail } from "./spotDisplayCategory";
describe("trimMealNameTail — 지시서 2026-12-22", () => {
  it("한글 없는 이름의 지역 영문·○○店 꼬리를 뗀다", () => {
    expect(trimMealNameTail("GYUMON Sapporo", "삿포로")).toBe("GYUMON");
    expect(trimMealNameTail("WAGYU SUKIYAKI 龍 RYU 札幌店 Sapporo", "삿포로")).toBe("WAGYU SUKIYAKI 龍 RYU");
    expect(trimMealNameTail("MARUMI COFFEE STAND Sitatte Sapporo", "삿포로")).toBe("MARUMI COFFEE STAND Sitatte");
  });
  it("남는 이름이 2자 미만이면 원래 이름, 한글 이름은 그대로", () => {
    expect(trimMealNameTail("A Sapporo", "삿포로")).toBe("A Sapporo");
    expect(trimMealNameTail("라멘 Sapporo", "삿포로")).toBe("라멘 Sapporo");
  });
});
