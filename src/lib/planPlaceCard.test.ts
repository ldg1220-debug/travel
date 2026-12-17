import { describe, expect, it } from "vitest";
import { PLAN_PLACE_PHOTOS } from "./planPlacePhotos";
import { normalizeName, planAreaLabel, planCategoryLabel, planPlacePhoto } from "./planPlaceCard";

describe("planPlaceCard (#669 계획 일정 카드)", () => {
  it("normalizeName: 괄호·공백·기호 제거", () => {
    expect(normalizeName("왓 아룬 (새벽사원)")).toBe("왓아룬");
    expect(normalizeName("오사카 성")).toBe("오사카성");
  });
  it("planPlacePhoto: place_id → 이름 → 표지 명소 순, 없으면 null", () => {
    expect(planPlacePhoto({ placeId: "ChIJ_TooXM3gAGARQR6hXH3QAQ8", name: "x" })?.src).toBe("/discover/spots/o-f1.webp");
    expect(planPlacePhoto({ name: "오사카 성" })?.src).toBe("/discover/spots/o-f1.webp");
    expect(planPlacePhoto({ name: "후쿠오카 타워" })?.src).toBe("/course-covers/photos/fukuoka.webp");
    expect(planPlacePhoto({ name: "이치란 아사쿠사점" })).toBeNull();
  });
  it("planPlacePhotos: 받아진 장소는 경로가 나오고, 없는 이름은 null", () => {
    // 하카타역은 받아진 경우에만 확인한다(정확도 우선 — 맞는 사진이 없으면 건너뜀).
    const hakata = PLAN_PLACE_PHOTOS["하카타역"];
    if (hakata) {
      expect(planPlacePhoto({ name: "하카타역" })?.src).toBe(hakata.src);
      expect(planPlacePhoto({ name: "JR하카타역" })?.src).toBe(hakata.src);
    }
    // 오사카 성·센소지는 기존 discover·표지 사진이 먼저 잡힌다.
    expect(planPlacePhoto({ name: "오사카 성" })?.src).toBe("/discover/spots/o-f1.webp");
    expect(planPlacePhoto({ name: "센소지" })?.src).toBe("/course-covers/photos/tokyo.webp");
    for (const [name, rec] of Object.entries(PLAN_PLACE_PHOTOS)) {
      expect(rec.src).toMatch(/^\/plan-places\/[a-z0-9-]+\.webp$/);
      expect(planPlacePhoto({ name })?.src).toBeTruthy();
    }
    expect(planPlacePhoto({ name: "존재하지 않는 장소 xyz" })).toBeNull();
  });
  it("planCategoryLabel: 영문 → 한글, 한글은 그대로, 모르는 값·Place 는 숨김", () => {
    expect(planCategoryLabel("train_station")).toBe("교통");
    expect(planCategoryLabel("관광지")).toBe("관광지");
    expect(planCategoryLabel("some_unknown_type")).toBeUndefined();
    expect(planCategoryLabel("Place")).toBeUndefined();
  });
  it("planAreaLabel: 한글 주소에서 도시 + 구", () => {
    expect(planAreaLabel("일본 〒812-0012 후쿠오카현 후쿠오카시 하카타구 하카타에키추오가이 1−1")).toBe("후쿠오카 하카타구");
    expect(planAreaLabel("대한민국 부산광역시 해운대구 우동 1411")).toBe("부산 해운대구");
    expect(planAreaLabel("1-1 Hakataekichuogai, Fukuoka")).toBeUndefined();
  });
});
