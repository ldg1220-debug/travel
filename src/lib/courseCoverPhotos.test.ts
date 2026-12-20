import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOWED_COVER_LICENSES, COURSE_COVER_PHOTOS, courseCoverPhoto } from "./courseCoverPhotos";
import { courseCoverSrc } from "./illustrations";
import { REQUIRED_LANDMARK_NAMES } from "./requiredLandmarkNames";

const CITIES = ["도쿄", "오사카", "후쿠오카", "방콕", "다낭", "하노이", "세부", "홍콩", "타이베이", "부산", "제주", "경주", "삿포로"];
const NOT_FOUND: string[] = []; // 사진을 못 구한 도시 — 홈 카드가 같은 높이 대체 칸을 그린다(PopularCoursesSection)

describe("courseCoverPhoto", () => {
  it.each(CITIES.filter((c) => !NOT_FOUND.includes(c)))("%s → 사진 경로·출처 모두 있음", (city) => {
    const p = courseCoverPhoto(city)!;
    expect(p).not.toBeNull();
    expect(p.src).toMatch(/^\/course-covers\/photos\/[a-z]+\.webp$/);
    expect(p.credit).toBeTruthy();
    expect(p.spot).toBeTruthy();
    expect(p.sourceUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    const file = path.join(process.cwd(), "public", p.src);
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).size).toBeLessThanOrEqual(120 * 1024);
    expect(courseCoverSrc(city)).toBe(p.src);
  });
  it.each(NOT_FOUND)("%s 는 표지 없음(null)", (city) => {
    expect(courseCoverPhoto(city)).toBeNull();
    expect(courseCoverSrc(city)).toBeNull();
  });
  it("13개 색인 도시는 모두 사진이 있거나(없으면 대체 칸) — 현재는 전부 사진", () => {
    for (const c of CITIES) expect(courseCoverPhoto(c) !== null || NOT_FOUND.includes(c)).toBe(true);
  });
  it("라이선스는 허용 목록 안(NC·ND 없음)", () => {
    for (const p of Object.values(COURSE_COVER_PHOTOS)) expect(p.license).toMatch(ALLOWED_COVER_LICENSES);
  });
  it("없는 도시는 null", () => {
    expect(courseCoverPhoto("파리")).toBeNull();
    expect(courseCoverSrc("")).toBeNull();
  });
  it("폴백 명소 이름이 사전 표기와 달랐던 지역(세부·다낭·오사카)은 사전 이름을 그대로 쓴다(카드·페이지 표기 일치, 2026-12-21)", () => {
    for (const city of ["세부", "다낭", "오사카"]) {
      const cover = courseCoverPhoto(city)!;
      expect(REQUIRED_LANDMARK_NAMES[city].includes(cover.spot), `${city}: ${cover.spot}`).toBe(true);
    }
  });
});
