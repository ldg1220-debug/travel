import { describe, expect, it } from "vitest";
import { nonHangulMealNames } from "./courseBuildStatus";

describe("nonHangulMealNames", () => {
  it("한글 없는 식사 장소 이름만 중복 없이 모은다", () => {
    expect(
      nonHangulMealNames([
        { day: 1, name: "Bakehouse (Wan Chai)", category: "bakery" },
        { day: 2, name: "Bakehouse (Wan Chai)", category: "bakery" },
        { day: 2, name: "딘타이펑", category: "restaurant" },
      ]),
    ).toEqual(["Bakehouse (Wan Chai)"]);
  });
});
