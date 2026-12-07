/** 항공권 날짜 도우미 — 검증(서버·클라이언트 공용)과 계획 날짜 추출. */
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const addDays = (iso: string, n: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const isRealIsoDate = (v: string | null | undefined): v is string => {
  if (!v || !ISO.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** 오늘 이후 1년 안인지. */
export const isFlightDateInRange = (v: string, today: string): boolean => v >= today && v <= addDays(today, 365);

/**
 * 날짜 파라미터 검증 — YYYY-MM-DD · 오늘~1년 안 · 오는 날 ≥ 가는 날.
 * ok:false 면 잘못된 입력, ok:true 의 depart 가 null 이면 날짜 없음.
 */
export function parseFlightDates(depart: string | null | undefined, ret: string | null | undefined, today: string): { ok: true; depart: string | null; ret: string | null } | { ok: false } {
  const d = depart?.trim() || null;
  const r = ret?.trim() || null;
  if (!d && !r) return { ok: true, depart: null, ret: null };
  if (!d || !isRealIsoDate(d) || !isFlightDateInRange(d, today)) return { ok: false };
  if (r) {
    if (!isRealIsoDate(r) || !isFlightDateInRange(r, today) || r < d) return { ok: false };
  }
  return { ok: true, depart: d, ret: r };
}

/** 계획(일정 항목)의 시작일·종료일 — 날짜 기반 계획만(dayNumber 있는 날짜 미정 계획은 제외). 이미 지난 계획이면 null. */
export function planFlightDates(items: { date: string; dayNumber?: number }[] | null | undefined, today: string): { depart: string; ret: string } | null {
  if (!items || items.length === 0 || items.some((i) => i.dayNumber != null)) return null;
  const dates = [...new Set(items.map((i) => i.date).filter(isRealIsoDate))].sort();
  if (dates.length === 0) return null;
  const depart = dates[0];
  const ret = dates[dates.length - 1];
  if (ret < today || !isFlightDateInRange(depart < today ? today : depart, today)) return null;
  return { depart: depart < today ? today : depart, ret };
}

/**
 * 항공 칸에 넘길 계획 날짜 — 날짜가 정해지지 않은 계획이면 null(날짜 없는 조회·검색 링크).
 * 시스템 코스 계획을 비소유자가 볼 때의 날짜는 빌드 시점 자리표시일 뿐이라 쓰지 않는다.
 * 날짜 미정으로 담은 계획(항목에 dayNumber)은 planFlightDates 가 이미 null 을 돌려준다.
 */
export function flightDatesForPlan(
  items: { date: string; dayNumber?: number }[] | null | undefined,
  today: string,
  opts: { isContentPlan?: boolean; isOwner?: boolean } = {},
): { depart: string; ret: string } | null {
  if (opts.isContentPlan === true && opts.isOwner !== true) return null;
  return planFlightDates(items, today);
}
