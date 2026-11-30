import { courseCoverPhoto } from "./courseCoverPhotos";

/** 코스 표지 경로. (카테고리 일러스트는 2026-11-30 discover-text-cards 로 제거) */
/** 도시명 → 코스 표지 사진 경로(위키미디어 실사진, courseCoverPhotos.ts). 없는 도시는 null. */
export function courseCoverSrc(city: string): string | null {
  return courseCoverPhoto(city)?.src ?? null;
}
