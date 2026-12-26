import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { allSpots } from "./discoverData";
import { DISCOVER_SPOT_IMAGES, getDiscoverSpotImage, spotCardPhotoSrc } from "./discoverSpotImages";

const base = { name: "테스트", region: "일본 · 오사카" };

describe("discoverSpotImages", () => {
  it("큐레이션 스팟은 어떤 경우에도 spot-photo URL 을 만들지 않는다", () => {
    for (const scope of ["domestic", "overseas"] as const) {
      for (const spot of allSpots(scope)) {
        const src = spotCardPhotoSrc(spot);
        expect(src === null || !src.includes("/api/discover/spot-photo")).toBe(true);
      }
    }
  });

  it("이미지가 있는 id 는 고정 파일 경로, 없는 id 는 null(아이콘 타일)", () => {
    const [id] = Object.keys(DISCOVER_SPOT_IMAGES);
    expect(spotCardPhotoSrc({ id, ...base })).toBe(`/discover/spots/${id}.webp`);
    expect(spotCardPhotoSrc({ id: "d-no-image", ...base })).toBeNull();
    expect(getDiscoverSpotImage({ id: "d-no-image" })).toBeUndefined();
  });

  it("라이브 스팟은 서버가 준 서명 URL 만 쓰고, 없으면 null(아이콘)", () => {
    const photoSrc = "/api/discover/spot-photo?q=x&sig=0123456789abcdef";
    expect(spotCardPhotoSrc({ id: "live:abc", ...base, photoSrc })).toBe(photoSrc);
    expect(spotCardPhotoSrc({ id: "live:abc", ...base })).toBeNull();
  });

  it("출처 항목마다 파일이 실제로 있고 출처 필드가 모두 채워져 있다", () => {
    const spotIds = new Set([...allSpots("domestic"), ...allSpots("overseas")].map((s) => s.id));
    for (const [id, img] of Object.entries(DISCOVER_SPOT_IMAGES)) {
      expect(spotIds.has(id)).toBe(true);
      expect(img.src).toBe(`/discover/spots/${id}.webp`);
      expect(existsSync(path.join(process.cwd(), "public", img.src))).toBe(true);
      expect(img.credit && img.license && img.sourceUrl.startsWith("https://")).toBeTruthy();
      expect(img.license).toMatch(/^(CC0|CC BY|CC BY-SA)/);
    }
  });

  it("2026-12-01 추가분은 허용 라이선스(CC0·CC BY·CC BY-SA, NC·ND 제외) + 위키미디어 출처", () => {
    const added = ["d-t2", "d-t3", "d-t4", "d-t6", "d-t7", "d-t10", "d-t16", "o-t4", "o-t10"];
    for (const id of added) {
      const img = DISCOVER_SPOT_IMAGES[id];
      expect(img, id).toBeTruthy();
      expect(img.license).toMatch(/^(CC0 \/ Public domain|CC BY(-SA)? \d\.\d)$/);
      expect(img.license).not.toMatch(/NC|ND/);
      expect(img.sourceUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    }
  });

  it("2026-12-26 C2 추가분 11곳은 허용 라이선스 + 위키미디어 출처 + 60KB 이하", () => {
    const added = ["d-t5", "d-t9", "d-t15", "d-f7", "o-t2", "o-t11", "o-f4", "o-us3", "o-th2", "o-tw2", "o-it3"];
    for (const id of added) {
      const img = DISCOVER_SPOT_IMAGES[id];
      expect(img, id).toBeTruthy();
      expect(img.license).toMatch(/^(CC0 \/ Public domain|CC BY(-SA)? \d\.\d)$/);
      expect(img.sourceUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(statSync(path.join(process.cwd(), "public", img.src)).size, id).toBeLessThanOrEqual(60 * 1024);
    }
  });
});
