import { peekBrief, peekStaleBrief, type CourseDays } from "./courseBrief";
import { judgeCourseBrief } from "./coursePageGate";
import { applyDisplayNamesStale } from "./placeDisplayNames";
import { groupSpotsByDay } from "@/lib/coursePages";
import { withDisplayCategories, withDisplayMealNames } from "@/lib/spotDisplayCategory";
import { typicalDayRank } from "@/lib/regionTypicalDays";
import { REQUIRED_LANDMARK_NAMES } from "@/lib/requiredLandmarkNames";

/**
 * 지역 허브(/course/{지역}) 본문 보강 — 지시서 2026-12-22 region-hub-content.
 * 이미 저장된 코스만 읽는다(26시간 안 → 없으면 72시간 안 저장본, 코스 상세·홈 카드와 같은 기준). 새 Google·LLM 호출·코스 생성·방문 집계 없음.
 * 읽기 실패·저장본 없음·기준 미달이면 null(구역 생략) — 페이지는 절대 5xx 가 되지 않는다.
 */
export interface RegionHubDaySummary {
  days: CourseDays;
  /** 일자별 장소 이름(표시 이름, 상세 페이지와 같은 순서). */
  groups: { day: number; names: string[] }[];
}

export async function loadRegionHubDaySummary(region: string, pages: readonly { days: CourseDays }[]): Promise<RegionHubDaySummary | null> {
  try {
    const rep = [...pages].sort((a, b) => typicalDayRank(region, a.days) - typicalDayRank(region, b.days))[0];
    if (!rep) return null;
    let brief = await peekBrief(region, rep.days).catch(() => null);
    if (!brief || judgeCourseBrief(brief, region, rep.days) != null) {
      brief = await peekStaleBrief(region, rep.days).catch(() => null);
    }
    if (!brief || judgeCourseBrief(brief, region, rep.days) != null) return null;
    const named = await applyDisplayNamesStale(brief);
    const groups = groupSpotsByDay({ ...named, spots: withDisplayMealNames(withDisplayCategories(named.spots, region), region) })
      .map((g) => ({ day: g.day, names: g.spots.map((s) => s.name).filter(Boolean) }))
      .filter((g) => g.names.length > 0);
    return groups.length > 0 ? { days: rep.days, groups } : null;
  } catch (err) {
    console.error("[region-hub] day summary failed:", err);
    return null;
  }
}

/** 저장본이 없을 때의 "대표 명소" — 코스 상세 meta description 과 같은 사전. 사전이 없는 지역은 빈 배열. */
export function regionHubLandmarks(region: string, n = 4): string[] {
  return (REQUIRED_LANDMARK_NAMES[region] ?? []).slice(0, n);
}
