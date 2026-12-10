import { formatKoreanDisplay, hasHangul, knownKoreanName, stripNameTail } from "./placeDisplayName";
import { landmarkKoreanName } from "./requiredLandmarkNames";

/**
 * 표시 이름(displaySpot 과 같은 규칙 — 꼬리 정리 · 이미 아는 원어명/사전 · 대표 명소 한글 이름)에 한글이 하나라도 있는가.
 * 영문뿐 아니라 한자만인 이름("吟鮮熱炒食堂")도 false. 새 호출·번역 없이 이미 받은 이름만 본다(작업지시서 2026-12-11).
 */
export function hasHangulDisplayName(p: { name?: string; nativeName?: string }, region?: string): boolean {
  const stripped = stripNameTail(p.name ?? "");
  const formatted = formatKoreanDisplay(knownKoreanName(stripped, p.nativeName), stripped);
  return hasHangul(landmarkKoreanName(region, formatted) ?? formatted);
}

/** 정렬용 순위 — 한글 표시 이름이 있으면 0, 없으면 1. */
export function nonHangulRank(p: { name?: string; nativeName?: string }, region?: string): number {
  return hasHangulDisplayName(p, region) ? 0 : 1;
}
