/**
 * 계획 화면의 기본 날짜 규칙 — 작업지시서 2026-12-13 planner-default-date.
 * "2월 계획을 짜는데 장소 넣을 때마다 달력이 12월(오늘)로 열린다"를 막기 위해,
 * 오늘이 아니라 계획 안의 장소 날짜를 따라간다. 날짜 미정(dayNumber) 계획은 기존 동작(activeDate) 유지.
 */
type DateItem = { date: string; dayNumber?: number };

function isUndated(items: DateItem[]): boolean {
  return items.some((i) => i.dayNumber != null);
}

function sortedDates(items: DateItem[]): string[] {
  return [...new Set(items.map((i) => i.date))].sort();
}

/** 일정 넣기 창(create)이 열릴 때 기본으로 선택할 날짜. */
export function pickScheduleDefaultDate(opts: { items: DateItem[]; activeDate: string; today: string; lastAddedDate?: string | null }): string {
  const { items, activeDate, today, lastAddedDate } = opts;
  if (items.length === 0 || isUndated(items)) return activeDate;
  if (lastAddedDate) return lastAddedDate; // ① 이번 계획에서 마지막으로 넣은 날짜
  const dates = sortedDates(items);
  if (dates.includes(activeDate)) return activeDate; // ② 보고 있는 날에 일정이 있음
  return dates.find((d) => d >= today) ?? dates[dates.length - 1]; // ③ 오늘 이후 가장 이른 날 / 없으면 마지막 날
}

/**
 * 마운트 보정(한 탭 세션에 한 번)이 열 때 보여 줄 날짜. 바꿀 필요가 없으면 null.
 * - activeDate 가 오늘 이전(또는 오늘)이고 그날 일정이 없는데 오늘 이후 장소가 있으면 → 가장 이른 장소 날짜
 * - 그 밖에 activeDate 가 과거면 → 오늘 (기존 동작)
 */
export function pickOpeningDate(opts: { items: DateItem[]; activeDate: string; today: string }): string | null {
  const { items, activeDate, today } = opts;
  if (activeDate > today) return null;
  if (!isUndated(items)) {
    const dates = sortedDates(items);
    const futureFirst = dates.find((d) => d >= today);
    if (futureFirst && futureFirst !== activeDate && !dates.includes(activeDate) && !dates.includes(today)) return futureFirst;
  }
  return activeDate < today ? today : null;
}
