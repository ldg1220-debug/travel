import type { ConfirmedCoursePage } from "@/lib/server/coursePageIndex";

/**
 * 홈 "인기 여행 코스" 시안 B(대표 코스 강조) 설정 — 작업지시서 2026-12-07 popular-courses-design §1-2.
 * src/data/homeFeature.json 으로 켠다. 기본값 enabled:false 면 항상 시안 A. 날짜는 KST YYYY-MM-DD.
 * label·title·subtitle 은 설정값 그대로만 쓴다(순위·인기 문구를 코드가 만들지 않는다).
 */
export interface HomeFeatureConfig {
  enabled: boolean;
  label: string;
  title: string;
  subtitle: string;
  region: string;
  days: number;
  startsAt: string;
  endsAt: string;
}

/** 시각 → KST 날짜 YYYY-MM-DD. */
export function kstDateString(now: Date): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 시안 B 를 쓸 수 있으면 대표 코스(확인된 조합)를, 아니면 null(→ 시안 A).
 * 조건: enabled · 오늘(KST)이 startsAt~endsAt(양끝 포함) · region/days 가 확인된 코스에 있음.
 */
export function resolveHomeFeature(config: HomeFeatureConfig, confirmed: readonly ConfirmedCoursePage[], now: Date = new Date()): ConfirmedCoursePage | null {
  if (config.enabled !== true) return null;
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(config.startsAt) || !re.test(config.endsAt)) return null;
  const today = kstDateString(now);
  if (today < config.startsAt || today > config.endsAt) return null;
  return confirmed.find((p) => p.region === config.region && p.days === config.days) ?? null;
}
