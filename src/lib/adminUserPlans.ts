// 관리자 "사용자 계획" 탭의 순수 계산 — 서버(집계)·화면 양쪽에서 쓰고 단위 테스트한다.
// 개인정보처리방침상 회원을 알아볼 수 있는 이용 현황 열람은 목적에 없으므로,
// 여기서 다루는 값은 회원번호와 숫자·분류뿐이다(닉네임·이메일·제목·장소 이름 없음).

/** 만든 방식 — 후기 담기 / 코스 담기 / 공유 링크 담기 / 직접 만듦 또는 기록 전. */
export type PlanOrigin = "review" | "course" | "link" | "own";
export const PLAN_ORIGIN_LABELS: Record<PlanOrigin, string> = {
  review: "후기 담기",
  course: "코스 담기",
  link: "공유 링크 담기",
  own: "직접 만듦 또는 기록 전",
};

/** 용도(추정). */
export type PlanPurpose = "prep" | "browse" | "together" | "record";
export const PLAN_PURPOSE_LABELS: Record<PlanPurpose, string> = {
  prep: "실제 여행 준비",
  browse: "구경·보관",
  together: "함께 계획",
  record: "기록용",
};
/** 동률일 때의 우선순위. */
const PURPOSE_ORDER: PlanPurpose[] = ["prep", "together", "browse", "record"];

/** 한 계획의 숫자 요약 — SQL 이 placesData 에서 뽑아 넘긴다(장소 내용은 들어 있지 않다). */
export interface PlanFacts {
  origin: string | null;
  sourceReviewId: number | null;
  sourceItineraryId: number | null;
  /** 담아온 원본이 코스(origin='content')인지. */
  sourceIsContent: boolean;
  /** 이 계획에 연결된 후기(trip_posts)가 있는지. */
  hasLinkedReview: boolean;
  region: string;
  placeCount: number;
  /** date 가 YYYY-MM-DD 인 항목 수. */
  datedCount: number;
  /** dayNumber 가 있는 항목 수. */
  dayNumberCount: number;
  distinctDates: number;
  maxDayNumber: number;
  /** 가장 늦은 날짜(YYYY-MM-DD), 없으면 null. */
  lastDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export function classifyOrigin(p: Pick<PlanFacts, "origin" | "sourceReviewId" | "sourceItineraryId" | "sourceIsContent">): PlanOrigin {
  if (p.origin !== "copy") return "own";
  if (p.sourceReviewId != null) return "review";
  if (p.sourceItineraryId != null && p.sourceIsContent) return "course";
  return "link";
}

/** 날짜 정한 계획 — 모든 항목에 date 가 있고 dayNumber 는 없다(`planFlightDates` 와 같은 기준). */
export function hasFixedDates(p: Pick<PlanFacts, "placeCount" | "datedCount" | "dayNumberCount">): boolean {
  return p.placeCount > 0 && p.datedCount === p.placeCount && p.dayNumberCount === 0;
}

/** 일수 — 날짜 정한 계획은 서로 다른 날짜 수, 아니면 dayNumber 최대값. */
export function planDays(p: Pick<PlanFacts, "placeCount" | "datedCount" | "dayNumberCount" | "distinctDates" | "maxDayNumber">): number {
  if (p.dayNumberCount > 0) return p.maxDayNumber;
  return p.distinctDates;
}

const TEN_MINUTES = 10 * 60_000;

/** 한 계획의 용도(추정). 어디에도 안 맞으면 null. today 는 YYYY-MM-DD. */
export function classifyPurpose(p: PlanFacts, today: string): PlanPurpose | null {
  const origin = classifyOrigin(p);
  if (p.lastDate && p.lastDate < today && (origin === "review" || p.hasLinkedReview)) return "record";
  if (hasFixedDates(p) || (origin === "own" && p.placeCount >= 5)) return "prep";
  if (origin === "link") return "together";
  if ((origin === "course" || origin === "review") && Date.parse(p.updatedAt) - Date.parse(p.createdAt) <= TEN_MINUTES) return "browse";
  return null;
}

/** 사용자의 대표 용도 — 계획별 분류 중 가장 많은 것(동률은 PURPOSE_ORDER 순). 분류된 계획이 없으면 null. */
export function dominantPurpose(plans: PlanFacts[], today: string): PlanPurpose | null {
  const counts = new Map<PlanPurpose, number>();
  for (const p of plans) {
    const k = classifyPurpose(p, today);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best: PlanPurpose | null = null;
  for (const k of PURPOSE_ORDER) {
    const c = counts.get(k) ?? 0;
    if (c > 0 && (best == null || c > (counts.get(best) ?? 0))) best = k;
  }
  return best;
}

export interface Distribution {
  zero: number;
  one: number;
  twoToThree: number;
  fourPlus: number;
}

/** 사용자별 계획 수 목록(0 포함) → 0개 / 1개 / 2~3개 / 4개 이상 사용자 수. */
export function buildDistribution(planCounts: number[]): Distribution {
  const d: Distribution = { zero: 0, one: 0, twoToThree: 0, fourPlus: 0 };
  for (const c of planCounts) {
    if (c <= 0) d.zero++;
    else if (c === 1) d.one++;
    else if (c <= 3) d.twoToThree++;
    else d.fourPlus++;
  }
  return d;
}

export interface UserPlanSummary {
  userId: number;
  joinedMonth: string;
  planCount: number;
  lastUpdatedAt: string;
  byOrigin: Record<PlanOrigin, number>;
  domestic: number;
  international: number;
  datedPlans: number;
  avgDays: number;
  avgPlaces: number;
  purpose: PlanPurpose | null;
  plans: { region: string; days: number; placeCount: number; origin: PlanOrigin; updatedAt: string }[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** 한 사용자의 계획들 → 표 한 줄. plans 는 1개 이상. */
export function summarizeUser(userId: number, joinedAt: string, plans: PlanFacts[], today: string): UserPlanSummary {
  const byOrigin: Record<PlanOrigin, number> = { review: 0, course: 0, link: 0, own: 0 };
  let domestic = 0;
  let international = 0;
  let dated = 0;
  let daySum = 0;
  let placeSum = 0;
  let last = 0;
  for (const p of plans) {
    byOrigin[classifyOrigin(p)]++;
    if (p.region === "domestic") domestic++;
    else international++;
    if (hasFixedDates(p)) dated++;
    daySum += planDays(p);
    placeSum += p.placeCount;
    last = Math.max(last, Date.parse(p.updatedAt));
  }
  const n = plans.length;
  return {
    userId,
    joinedMonth: joinedAt.slice(0, 7),
    planCount: n,
    lastUpdatedAt: new Date(last).toISOString(),
    byOrigin,
    domestic,
    international,
    datedPlans: dated,
    avgDays: round1(daySum / n),
    avgPlaces: round1(placeSum / n),
    purpose: dominantPurpose(plans, today),
    plans: plans
      .map((p) => ({ region: p.region, days: planDays(p), placeCount: p.placeCount, origin: classifyOrigin(p), updatedAt: p.updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  };
}

export interface UserPlansResponse {
  summary: {
    usersWithPlans: number;
    totalUsers: number;
    avgPlansPerOwner: number;
    editedLast30Days: number;
    distribution: Distribution;
  };
  users: UserPlanSummary[];
}

export function buildUserPlansResponse(rows: { userId: number; joinedAt: string; plan: PlanFacts }[], totalUsers: number, today: string, now: Date): UserPlansResponse {
  const byUser = new Map<number, { joinedAt: string; plans: PlanFacts[] }>();
  for (const r of rows) {
    const e = byUser.get(r.userId) ?? { joinedAt: r.joinedAt, plans: [] };
    e.plans.push(r.plan);
    byUser.set(r.userId, e);
  }
  const users = [...byUser].map(([id, e]) => summarizeUser(id, e.joinedAt, e.plans, today)).sort((a, b) => b.lastUpdatedAt.localeCompare(a.lastUpdatedAt));
  const cutoff = now.getTime() - 30 * 86400_000;
  const planTotal = users.reduce((a, u) => a + u.planCount, 0);
  const counts = users.map((u) => u.planCount);
  while (counts.length < totalUsers) counts.push(0);
  return {
    summary: {
      usersWithPlans: users.length,
      totalUsers,
      avgPlansPerOwner: users.length ? round1(planTotal / users.length) : 0,
      editedLast30Days: users.filter((u) => Date.parse(u.lastUpdatedAt) >= cutoff).length,
      distribution: buildDistribution(counts),
    },
    users,
  };
}
