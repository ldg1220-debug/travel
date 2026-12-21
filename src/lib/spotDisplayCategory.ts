/**
 * 코스 장소 "표시용 종류" — 지시서 2026-12-21. 저장본·course-brief 응답은 그대로 두고, 화면(목록·장소 상세 창·구조화 데이터)에서만
 * 종류가 "기타" 인 장소를 더 알맞은 종류로 바꾼다. 클라이언트 안전(의존성: 대표 명소 사전뿐).
 */
import { REQUIRED_LANDMARK_NAMES, matchesLandmarkName } from "./requiredLandmarkNames";

/** 공연장 이름 규칙 — courseSpotCategory(서버)와 표시 단계가 같은 규칙을 쓴다. */
export const NAME_PERFORMANCE = /극장|공연장|인형극|오페라\s?하우스|\btheat(?:er|re)\b|\bpuppet\b|\bopera\s?house\b/i;
/** 전망 지점 이름("퍼블릭 뷰포인트"). */
export const NAME_VIEWPOINT = /뷰\s?포인트|\bviewpoint\b/i;

/** 종류가 "기타" 일 때만 바꾼다 — 사전 대표 명소(별칭 포함) → "관광지", 공연장 이름 → "관광지", 뷰포인트 이름 → "전망대". 그 밖은 그대로. */
export function displaySpotCategory(spot: { name: string; category: string }, region: string): string {
  if (spot.category !== "기타") return spot.category;
  const dict = REQUIRED_LANDMARK_NAMES[region] ?? [];
  if (dict.some((d) => matchesLandmarkName(spot.name, d))) return "관광지";
  if (NAME_PERFORMANCE.test(spot.name)) return "관광지";
  if (NAME_VIEWPOINT.test(spot.name)) return "전망대";
  return spot.category;
}

/** 스팟 목록의 종류를 표시용으로 바꾼 사본(바뀐 게 없으면 같은 배열). */
export function withDisplayCategories<S extends { name: string; category: string }>(spots: readonly S[], region: string): S[] {
  return spots.map((s) => {
    const category = displaySpotCategory(s, region);
    return category === s.category ? s : { ...s, category };
  });
}
