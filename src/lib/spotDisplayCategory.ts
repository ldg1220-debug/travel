/**
 * 코스 장소 "표시용 종류" — 지시서 2026-12-21. 저장본·course-brief 응답은 그대로 두고, 화면(목록·장소 상세 창·구조화 데이터)에서만
 * 종류가 "기타" 인 장소를 더 알맞은 종류로 바꾼다. 클라이언트 안전(의존성: 대표 명소 사전뿐).
 */
import { REQUIRED_LANDMARK_NAMES, matchesLandmarkName } from "./requiredLandmarkNames";

/** 공연장 이름 규칙 — courseSpotCategory(서버)와 표시 단계가 같은 규칙을 쓴다. */
export const NAME_PERFORMANCE = /극장|공연장|인형극|오페라\s?하우스|\btheat(?:er|re)\b|\bpuppet\b|\bopera\s?house\b/i;
/** 전망 지점 이름("퍼블릭 뷰포인트"). */
export const NAME_VIEWPOINT = /뷰\s?포인트|\bviewpoint\b/i;
/**
 * 이름 없는 일반 경치 지점 표현(지시서 2026-12-22) — "Beautiful scenery Point for Sapporo". 한글이 없는 이름에만 적용한다(사전 대표 명소는 한글 이름이라 해당 없음).
 * 코스 고르기 단계가 후보에서 뺀다. 빈 자리는 이미 받은 후보 묶음으로 기존 채우기 단계가 메운다.
 */
const GENERIC_SCENERY_NAME = /\b(?:scenery|scenic)\s+(?:point|spot)\b|\bview\s?point\b|\bphoto\s+spot\b/i;
export function isGenericSceneryName(name: string | undefined): boolean {
  const n = name ?? "";
  if (/[\uAC00-\uD7A3\u3131-\u318E]/.test(n)) return false;
  return GENERIC_SCENERY_NAME.test(n);
}

/** 해외 색인 코스 지역의 영문 표기 — 식당·카페 이름 꼬리("... Sapporo") 정리용. */
const REGION_EN: Readonly<Record<string, readonly string[]>> = {
  삿포로: ["Sapporo"], 도쿄: ["Tokyo"], 오사카: ["Osaka"], 후쿠오카: ["Fukuoka"], 타이베이: ["Taipei"], 세부: ["Cebu", "Cebu City"],
  다낭: ["Da Nang", "Danang"], 방콕: ["Bangkok"], 하노이: ["Hanoi", "Ha Noi"], 홍콩: ["Hong Kong"],
};

/**
 * 한글이 없는 식당·카페 이름의 꼬리 정리(표시용) — 끝의 지역 영문 이름과 "○○店" 지점 표기를 뗀다.
 * 남는 이름이 2자 미만이면 원래 이름 그대로. 한글이 있는 이름은 건드리지 않는다.
 */
export function trimMealNameTail(name: string, region: string): string {
  if (/[\uAC00-\uD7A3\u3131-\u318E]/.test(name)) return name;
  const en = [...(REGION_EN[region] ?? [])].sort((a, b) => b.length - a.length);
  let out = name.trim();
  for (let guard = 0; guard < 4; guard++) {
    const before = out;
    out = out.replace(/\s*[\u3400-\u9FFFぁ-んァ-ヶー]{0,10}店\s*$/u, "").trim();
    for (const e of en) {
      const re = new RegExp(`[\\s\\-–,]+${e.replace(/\s+/g, "\\s+")}\\s*$`, "i");
      out = out.replace(re, "").trim();
    }
    if (out === before) break;
  }
  return out.length >= 2 ? out : name;
}

/** 스팟 목록의 식당·카페 이름 꼬리를 표시용으로 정리한 사본(저장 데이터·id 는 그대로). */
export function withDisplayMealNames<S extends { name: string; category: string }>(spots: readonly S[], region: string): S[] {
  return spots.map((s) => {
    if (s.category !== "음식점" && s.category !== "카페") return s;
    const name = trimMealNameTail(s.name, region);
    return name === s.name ? s : { ...s, name };
  });
}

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
