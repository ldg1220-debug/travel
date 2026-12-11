/**
 * 계획(/planner) 일정 카드 썸네일용 무료 사진 출처 기록 — 생성 파일, 직접 고치지 말 것. (이슈 #669)
 * 채우는 방법: npx tsx scripts/fetch-plan-place-photos.mjs  (이 파일을 통째로 다시 쓴다)
 * 위키미디어 공용(Commons) CC0 · Public domain · CC BY · CC BY-SA 만. 이미지는 public/plan-places/ 에 있다.
 * 검색해도 맞는 사진이 없는 장소는 여기에 없고, 카드는 분류 아이콘 칸을 그린다.
 */
export interface PlanPlacePhotoRecord {
  /** 사이트 루트 기준 경로 — /plan-places/{slug}.webp */
  src: string;
  credit: string;
  license: string;
  sourceUrl: string;
}

/** 한글 이름 → 사진. */
export const PLAN_PLACE_PHOTOS: Record<string, PlanPlacePhotoRecord> = {};

/** 같은 장소의 다른 표기 → PLAN_PLACE_PHOTOS 의 한글 이름. */
export const PLAN_PLACE_PHOTO_ALIASES: Record<string, string> = {};
