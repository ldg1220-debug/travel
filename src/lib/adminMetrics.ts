// 관리자 핵심 지표의 순수 계산 — 서버(집계)·화면(색) 양쪽에서 쓰고 단위 테스트한다.

/** 앞 단계 대비 비율(%) — 앞 단계가 0 이면 null(0 나누기 방지). */
export function stepPercent(current: number, previous: number): number | null {
  if (!(previous > 0)) return null;
  return Math.round((current / previous) * 100);
}

export interface FunnelStep {
  key: string;
  sessions: number;
  /** 앞 단계 대비 %. 첫 단계·앞 단계 0 이면 null. */
  percentOfPrev: number | null;
}

export function buildFunnel(steps: { key: string; sessions: number }[]): FunnelStep[] {
  return steps.map((s, i) => ({ key: s.key, sessions: s.sessions, percentOfPrev: i === 0 ? null : stepPercent(s.sessions, steps[i - 1].sessions) }));
}

export type UsageLevel = "ok" | "warn" | "danger";
/** 무료 한도 대비 사용률(%) → 색 기준: 50% 이상 warn(주황) · 80% 이상 danger(빨강). */
export function usageLevel(count: number | null, freeLimit: number): UsageLevel {
  if (count == null || !(freeLimit > 0)) return "ok";
  const pct = (count / freeLimit) * 100;
  if (pct >= 80) return "danger";
  if (pct >= 50) return "warn";
  return "ok";
}

/** KST 날짜 키 `YYYY-MM-DD`. */
export function kstDayKey(d: Date): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 오늘(KST) 포함 최근 n일의 날짜 키(오래된 순). */
export function recentKstDays(n: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(kstDayKey(new Date(now.getTime() - i * 86400_000)));
  return out;
}

/** 지난 기간 대비 증감 % — 이전 값이 0 이면 null(계산 불가). */
export function changePercent(current: number, previous: number): number | null {
  if (!(previous > 0)) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/** 기록 시작일(KST 키)부터 오늘까지 기록된 날 수(오늘 포함). 기록이 없으면 0. */
export function recordedDayCount(startKey: string | null, todayKey: string): number {
  if (!startKey || startKey > todayKey) return 0;
  return Math.round((Date.parse(todayKey) - Date.parse(startKey)) / 86400_000) + 1;
}

/** 방문자 구분 키 — 로그인한 사람은 user_id(기기가 달라도 1명), 아니면 vid. 둘 다 없으면 null(방문자 수에서 뺀다). SQL `coalesce(user_id::text, props->>'vid')` 와 같은 규칙. */
export function visitorKey(row: { userId?: number | null; vid?: string | null }): string | null {
  if (row.userId != null) return String(row.userId);
  return row.vid ? row.vid : null;
}

/** 방문 기록들에서 서로 다른 사람 수(같은 사람 여러 번 → 1). */
export function countDistinctVisitors(rows: { userId?: number | null; vid?: string | null }[]): number {
  return new Set(rows.map(visitorKey).filter((k): k is string => k != null)).size;
}
