import { describe, expect, it } from "vitest";
import { categoryIllustrationSrc } from "./illustrations";

describe("categoryIllustrationSrc", () => {
  const cases: [string, string][] = [
    ["음식점", "food"], ["카페", "cafe"], ["술집", "bar"], ["바", "bar"], ["쇼핑", "shopping"],
    ["자연", "nature"], ["공원", "nature"], ["해변", "nature"],
    ["관광지", "sight"], ["테마파크", "sight"], ["박물관", "sight"], ["", "sight"],
    ["restaurant", "food"], ["cafe", "cafe"], ["bar", "bar"], ["korean_barbecue_restaurant", "food"],
  ];
  it.each(cases)("%s → %s", (cat, name) => {
    expect(categoryIllustrationSrc(cat)).toBe(`/discover/category/${name}.webp`);
  });
  it("null/undefined 은 sight", () => {
    expect(categoryIllustrationSrc(null)).toBe("/discover/category/sight.webp");
    expect(categoryIllustrationSrc(undefined)).toBe("/discover/category/sight.webp");
  });
});
