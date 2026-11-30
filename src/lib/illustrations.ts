import { courseCoverPhoto } from "./courseCoverPhotos";

/**
 * 카테고리 일러스트(public/discover/category) 대응표 + 코스 표지 경로.
 * 작업지시서 2026-11-30 design-illustrations — 새 API 호출 없이 정적 파일만 쓴다.
 * 이 그림은 AI 일러스트이므로 사진처럼 출처(CC 등)를 붙이지 않는다.
 */
/** 도시명 → 코스 표지 사진 경로(위키미디어 실사진, courseCoverPhotos.ts). 없는 도시는 null. */
export function courseCoverSrc(city: string): string | null {
  return courseCoverPhoto(city)?.src ?? null;
}

export type CategoryIllustration = "food" | "cafe" | "bar" | "shopping" | "nature" | "sight";

const BY_KEYWORD: [RegExp, CategoryIllustration][] = [
  [/음식|식당|맛집|restaurant|food/i, "food"],
  [/카페|커피|디저트|베이커리|cafe|coffee|bakery|dessert/i, "cafe"],
  [/술집|바$|^바|pub|bar$|^bar|izakaya|night_club|이자카야/i, "bar"],
  [/쇼핑|상점|시장|mall|shop|market/i, "shopping"],
  [/자연|공원|해변|해수욕|숲|park|beach|garden|nature/i, "nature"],
];

/** 카테고리 문구(한글 태그·Google primaryType 등) → 사진 없는 카드의 대체 그림 경로. 그 외는 sight. */
export function categoryIllustrationSrc(category: string | null | undefined): string {
  const c = (category ?? "").trim();
  const hit = BY_KEYWORD.find(([re]) => re.test(c));
  return `/discover/category/${hit ? hit[1] : "sight"}.webp`;
}
