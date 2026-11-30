import { describe, expect, it } from "vitest";
import { categoryIllustrationSrc, courseCoverSrc } from "./illustrations";

describe("courseCoverSrc", () => {
  const cases: [string, string][] = [
    ["도쿄", "tokyo"], ["오사카", "osaka"], ["후쿠오카", "fukuoka"], ["방콕", "bangkok"],
    ["다낭", "danang"], ["하노이", "hanoi"], ["세부", "cebu"], ["홍콩", "hongkong"],
    ["타이베이", "taipei"], ["부산", "busan"], ["제주", "jeju"], ["경주", "gyeongju"],
  ];
  it.each(cases)("%s → %s", (city, file) => {
    expect(courseCoverSrc(city)).toBe(`/course-covers/${file}.webp`);
  });
  it("없는 도시는 null", () => {
    expect(courseCoverSrc("파리")).toBeNull();
    expect(courseCoverSrc("")).toBeNull();
  });
});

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
