import { expiresBeforeNextWarm } from "./warmPlan";
import { pool } from "./db";
import { getLlmFallbackToday } from "./llmStats";
import { mapsRouteDayKey, ptDateString, readCounter, todayLimitFor, WARM_SHARE_OF_DAILY } from "./mapsBudget";
import { daysToLabel } from "@/lib/coursePages";
import { hasHangul } from "@/lib/placeDisplayName";
import type { CourseDays } from "./courseBrief";
import { summarizeWebVitals, type WebVitalsHealth } from "@/lib/webVitals";

/**
 * 코스 생성(재생성) 상태 — 작업지시서 2026-10-21 "긴급: 새 버전(v44) 코스가 만들어지지 않음" §2④⑤. Cowork 이 `/api/health` 의 `courseBuild` 만 보고 "재생성이 예약됐는지 ·
 * 시작됐는지 · 끝났는지 · 실패했는지"를 알 수 있게 DB(place_candidate_cache)에 마지막 사건과 하루 카운터를 남긴다. 비밀 값은 없다(키·지역·일수·결과 문구뿐).
 * 모든 쓰기는 실패해도 코스 생성을 막지 않는다(조용히 로그만).
 */
const STATUS_KEY = "course-build:status";

/** human/bot=방문, stale=직전 버전 서빙, sync=직전 버전이 없어 사용자 요청이 동기로 새 버전을 만든 횟수, botRebuild=검색 로봇 요청이 재생성을 일으킨 횟수(설계상 항상 0). */
export type CourseCounterKind = "human" | "bot" | "internal" | "api" | "stale" | "sync" | "botRebuild" | "blogLanding" | "blogLandingSync" | "syncSkipped" | "syncLocked" | "syncRepeatBlocked" | "indexedUnavailable";
export function courseCounterKey(kind: CourseCounterKind, now = new Date()): string {
  return `course-build-day:${kind}:${ptDateString(now)}`;
}

/** 오늘(태평양 시간 날짜 — mapsBudget 의 오늘과 같다) 카운터를 1 올린다. */
export async function bumpCourseCounter(kind: CourseCounterKind, now = new Date()): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()`,
      [courseCounterKey(kind, now)],
    );
  } catch (err) {
    console.error("[courseBuildStatus] counter failed:", err);
  }
}

/** 사람(human) 방문이 들어온 경로 — page=코스 페이지 · course-open · course-map · other=옵션 없이 부른 경우. */
export type HumanEntry = "page" | "course-open" | "course-map" | "other";
export const HUMAN_ENTRIES: readonly HumanEntry[] = ["page", "course-open", "course-map", "other"];
export function humanEntryKey(entry: HumanEntry, now = new Date()): string {
  return `course-human-entry:${ptDateString(now)}:${entry}`;
}

/** 오늘 사람 방문을 들어온 경로별로도 센다(human 합계와 같은 시점에 올린다) — health courseBuild.humanByEntryToday. */
export async function bumpHumanEntry(entry: HumanEntry, now = new Date()): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()`,
      [humanEntryKey(entry, now)],
    );
  } catch (err) {
    console.error("[courseBuildStatus] human entry counter failed:", err);
  }
}

const UA_PREFIX_LEN = 120;
export function userAgentKey(userAgent: string | null | undefined, now = new Date()): string {
  return `course-ua:${ptDateString(now)}:${(userAgent ?? "(none)").trim().slice(0, UA_PREFIX_LEN) || "(none)"}`;
}

/** 오늘 코스 요청의 User-Agent(앞 120자)별 횟수를 센다 — 봇 목록에 없는 수집기를 찾는 용도. */
export async function recordUserAgent(userAgent: string | null | undefined, now = new Date()): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()`,
      [userAgentKey(userAgent, now)],
    );
  } catch (err) {
    console.error("[courseBuildStatus] ua counter failed:", err);
  }
}

/** 작업지시서 2026-12-20 "human-visit-ua" — 오늘 human 으로 센 요청만의 User-Agent(앞 120자) 카운터 키. */
export function humanUserAgentKey(userAgent: string | null | undefined, now = new Date()): string {
  return `course-ua-human:${ptDateString(now)}:${(userAgent ?? "(none)").trim().slice(0, UA_PREFIX_LEN) || "(none)"}`;
}

export async function recordHumanUserAgent(userAgent: string | null | undefined, now = new Date()): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()`,
      [humanUserAgentKey(userAgent, now)],
    );
  } catch (err) {
    console.error("[courseBuildStatus] human ua counter failed:", err);
  }
}

/** 작업지시서 2026-12-21 "human-ua-course-spread" — 오늘 사람 방문의 UA(120자) × 코스 경로(80자) 조합 카운터 키. 구분자 | 는 양쪽에서 뺀다. */
export function humanUaCourseKey(userAgent: string | null | undefined, path: string, now = new Date()): string {
  const ua = (userAgent ?? "(none)").trim().replace(/\|/g, "").slice(0, UA_PREFIX_LEN) || "(none)";
  return `course-ua-course:${ptDateString(now)}:${path.trim().replace(/\|/g, "").slice(0, 80)}|${ua}`;
}

export async function recordHumanUaCourse(userAgent: string | null | undefined, path: string, now = new Date()): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()`,
      [humanUaCourseKey(userAgent, path, now)],
    );
  } catch (err) {
    console.error("[courseBuildStatus] human ua course counter failed:", err);
  }
}

export interface UaCourseSpread { userAgent: string; visits: number; distinctCourses: number }
/** (경로|UA, 횟수) 행들을 UA 별 {visits, distinctCourses} 로 모아 방문 많은 순 상위 limit 개. */
export function aggregateUaCourseSpread(rows: Array<{ key: string; n: number }>, limit = 10): UaCourseSpread[] {
  const by = new Map<string, { visits: number; courses: Set<string> }>();
  for (const { key, n } of rows) {
    const bar = key.indexOf("|");
    if (bar < 0) continue;
    const path = key.slice(0, bar);
    const ua = key.slice(bar + 1);
    const e = by.get(ua) ?? { visits: 0, courses: new Set<string>() };
    e.visits += n;
    e.courses.add(path);
    by.set(ua, e);
  }
  return [...by.entries()]
    .map(([userAgent, e]) => ({ userAgent, visits: e.visits, distinctCourses: e.courses.size }))
    .sort((a, b) => b.visits - a.visits || b.distinctCourses - a.distinctCourses)
    .slice(0, limit);
}

export const CRAWLER_SPREAD_MIN_COURSES = 8;
export const CRAWLER_SPREAD_COURSE_SHARE = 0.6;
export const CRAWLER_SPREAD_MAX_VISITS_PER_COURSE = 2;
/** distinctCourses ≥ max(8, 색인 코스 수 × 0.6) 이고 visits ≤ distinctCourses × 2 인 UA 목록(코스를 1~2번씩 훑는 수집기 의심). */
export function crawlerSpreadSuspectList(spread: UaCourseSpread[] | null | undefined, indexedCount: number | null | undefined): UaCourseSpread[] {
  if (!spread) return [];
  const minCourses = Math.max(CRAWLER_SPREAD_MIN_COURSES, (indexedCount ?? 0) * CRAWLER_SPREAD_COURSE_SHARE);
  return spread.filter((u) => u.distinctCourses >= minCourses && u.visits <= u.distinctCourses * CRAWLER_SPREAD_MAX_VISITS_PER_COURSE);
}
export function crawlerSpreadSuspects(spread: UaCourseSpread[] | null | undefined, indexedCount: number | null | undefined): number {
  return crawlerSpreadSuspectList(spread, indexedCount).length;
}
/** 사람 방문 수에서 수집기 의심 UA 방문 합을 뺀 보정값(0 미만이면 0). 사람 방문 수가 null 이면 null — 판정은 바꾸지 않고 숫자만 보여 준다. */
export function visitsHumanAdjusted(visitsHuman: number | null, suspects: UaCourseSpread[] | null | undefined): number | null {
  if (visitsHuman == null) return null;
  const sum = (suspects ?? []).reduce((a, u) => a + u.visits, 0);
  return Math.max(0, visitsHuman - sum);
}
export function crawlerSpreadWarning(spread: UaCourseSpread[] | null | undefined, indexedCount: number | null | undefined): string | null {
  const n = crawlerSpreadSuspects(spread, indexedCount);
  return n >= 1 ? `사람 UA 중 코스 순회 수집기 의심 ${n}개` : null;
}

export interface HumanJsConfirmed { humanVisits: number | null; pageLoads: number | null; ratio: number | null }
/** 사람 방문 대비 브라우저 페이지 로드(web vitals direct+soft) 비율 — humanVisits 0·null 이면 ratio null, 소수 둘째 자리. */
export function humanJsConfirmed(humanVisits: number | null, pageLoads: { direct: number; soft: number } | null | undefined): HumanJsConfirmed {
  const loads = pageLoads ? pageLoads.direct + pageLoads.soft : null;
  const ratio = humanVisits != null && humanVisits > 0 && loads != null ? Math.round((loads / humanVisits) * 100) / 100 : null;
  return { humanVisits, pageLoads: loads, ratio };
}

export const HUMAN_JS_WARN_MIN_VISITS = 30;
export const HUMAN_JS_WARN_RATIO = 0.1;
/** humanVisits ≥ 30 이고 ratio < 0.1 이면 1줄(수집기 의심), 아니면 null. */
export function humanJsConfirmedWarning(c: HumanJsConfirmed | null | undefined): string | null {
  if (!c || c.humanVisits == null || c.ratio == null) return null;
  return c.humanVisits >= HUMAN_JS_WARN_MIN_VISITS && c.ratio < HUMAN_JS_WARN_RATIO ? "사람 방문 중 브라우저 확인 비율 낮음(수집기 의심)" : null;
}

export function coursePageVisitKey(path: string, now = new Date()): string {
  return `course-page:${ptDateString(now)}:${path.trim().slice(0, 80)}`;
}

/** 오늘 코스 페이지(/course/{지역}/{일수})별 사람 방문 수를 센다 — 어느 색인 코스가 실제로 보이는지 확인하는 용도. */
export async function recordCoursePageVisit(path: string, now = new Date()): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()`,
      [coursePageVisitKey(path, now)],
    );
  } catch (err) {
    console.error("[courseBuildStatus] page visit counter failed:", err);
  }
}

/** 코스 페이지 사람 방문의 결과 종류 — ok=코스 화면 · preparing=준비 중 안내(색인 밖) · missing=“코스를 준비하고 있어요/못 찾음”. */
export type HumanOutcome = "ok" | "preparing" | "missing";
export const HUMAN_OUTCOMES: readonly HumanOutcome[] = ["ok", "preparing", "missing"];
export function humanOutcomeKey(outcome: HumanOutcome, now = new Date()): string {
  return `course-human-outcome:${ptDateString(now)}:${outcome}`;
}

/** 사유 앞부분(첫 공백 전, 최대 40자)만 남긴다 — judgeCourseBrief 사유 뒤의 pool=… 같은 꼬리·구분자(|)는 버린다. */
export function missingReasonCode(reason: string | null | undefined): string {
  const first = (reason ?? "").trim().split(/\s+/)[0] ?? "";
  return first.replace(/\|/g, "").slice(0, 40) || "unknown";
}
export function courseMissingKey(path: string, reason: string | null | undefined, now = new Date()): string {
  return `course-missing:${ptDateString(now)}:${path.trim().replace(/\|/g, "").slice(0, 80)}|${missingReasonCode(reason)}`;
}

async function bumpKey(key: string, label: string): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()`,
      [key],
    );
  } catch (err) {
    console.error(`[courseBuildStatus] ${label} counter failed:`, err);
  }
}

/** 코스 페이지 사람 방문을 결과 종류별로 센다 — health courseBuild.humanByOutcomeToday. missing 이면 주소·사유별로도 센다(missingCoursePagesToday). */
export async function recordHumanOutcome(outcome: HumanOutcome, detail?: { path: string; reason: string }, now = new Date()): Promise<void> {
  await bumpKey(humanOutcomeKey(outcome, now), "human outcome");
  if (outcome === "missing" && detail) await bumpKey(courseMissingKey(detail.path, detail.reason, now), "missing page");
}

export function blogLandingCourseKey(path: string, now = new Date()): string {
  return `course-blog-page:${ptDateString(now)}:${path.trim().slice(0, 80)}`;
}

/** 오늘 블로그(utm_source=maeilg) 유입 사람 방문을 코스별("지역/일수 숫자")로 센다 — health courseBuild.blogLandingByCourseToday. */
export async function recordBlogLandingCourse(path: string, now = new Date()): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()`,
      [blogLandingCourseKey(path, now)],
    );
  } catch (err) {
    console.error("[courseBuildStatus] blog landing course counter failed:", err);
  }
}

/** 이틀 넘은 User-Agent·코스 페이지 방문 카운터를 지운다(워밍 크론이 부른다). */
export async function purgeOldUserAgents(): Promise<void> {
  try {
    await pool.query(`delete from place_candidate_cache where (cache_key like 'course-ua:%' or cache_key like 'course-ua-human:%' or cache_key like 'course-ua-course:%' or cache_key like 'course-human-entry:%' or cache_key like 'course-page:%' or cache_key like 'course-human-outcome:%' or cache_key like 'course-missing:%' or cache_key like 'course-blog-page:%' or cache_key like 'course-sync-by:%' or cache_key like 'feature-event-write:%') and created_at < now() - interval '2 days'`);
  } catch (err) {
    console.error("[courseBuildStatus] ua purge failed:", err);
  }
}

export type RebuildResult = "scheduled" | "started" | "ok" | "fail" | "skipped-lock" | "deferred" | "thin-rejected";
export interface RebuildEvent {
  key: string;
  result: RebuildResult;
  /** 실패 사유·완료 요약(스팟 수 등) — 짧은 문구. */
  detail?: string;
}

/** 재생성 사건을 상태 행에 합친다(마지막 값만 남는다). scheduled → started → ok|fail 순서로 갱신되므로 "started 에서 멈춤"이면 중간에 함수가 끊긴 것이다. */
export async function recordRebuildEvent(event: RebuildEvent, now = new Date()): Promise<void> {
  const at = now.toISOString();
  const patch: Record<string, unknown> = {
    lastRebuildAt: at,
    lastRebuildKey: event.key,
    lastRebuildResult: event.detail ? `${event.result}: ${event.detail}`.slice(0, 200) : event.result,
    ...(event.result === "started" ? { lastRebuildStartedAt: at } : {}),
    ...(event.result === "ok" ? { lastRebuildOkAt: at } : {}),
  };
  await mergeStatus(patch);
}

/** 워밍 크론 실행 결과를 상태 행에 합친다. */
/** 워밍 호출 출처 — Vercel 크론(08:00 UTC = 17:00 KST, UA `vercel-cron/…`) · gh-actions(과거 GitHub Actions 워밍, 폐지됨 — 옛 기록용) · 그 밖의 수동 호출. */
export type WarmSource = "vercel-cron" | "gh-actions" | "manual";
export function warmSourceFrom(userAgent: string | null | undefined, warmSourceHeader: string | null | undefined): WarmSource {
  if (/^vercel-cron\//i.test(userAgent ?? "")) return "vercel-cron";
  if (warmSourceHeader === "gh-actions") return "gh-actions";
  return "manual";
}

/** 마지막 색인 코스 재생성의 대표 명소 보고(추적 대상 · 최종 코스에 있는 것 · 사라진 것과 단계·사유) — `/api/health` courseBuild.lastAnchorReport. */
export interface AnchorReportRecord {
  region: string;
  days: number;
  accepted: string[];
  placed: string[];
  dropped: Array<{ name: string; stage: string; reason: string; nearPool?: string[] }>;
  mealsPerDay?: number[];
  facilityDays?: boolean[];
  zeroMealDays?: number[];
  /** 해외 색인 코스 식사 장소별 유형(Google primaryType) — 한식당 판정이 왜 걸렸는지/안 걸렸는지 확인용(작업지시서 2026-12-08). */
  mealPlaces?: MealPlaceRecord[];
  mealGapReasons?: Array<{ day: number; facility: boolean; candidatesWithin3km: number; nearestRestaurantKm: number | null; donorDays: number; fetchFailed?: boolean; failStatus?: string }>;
  /** 단계별 장소 수·빠진 이름과 사유·채운 이름(작업지시서 2026-12-21) — 최소 개수에 모자라거나 채운 코스에만. */
  spotFlow?: { stages: Array<{ stage: string; count: number }>; lost: Array<{ name: string; reason: string }>; filled: string[] };
}
export interface MealPlaceRecord {
  day: number;
  name: string;
  category: string;
  /** 한글 이름이 아닌데 같은 자리에 한글 후보도 없었음(어쩔 수 없이 쓴 이름). */
  noAlt?: boolean;
}
/** 지역·일수별 마지막 빌드의 식사 요약 — health courseBuild.mealsByRegion. */
export interface MealsSummary {
  days: number;
  mealsPerDay: number[];
  facilityDays: boolean[];
  zeroMealDays: number[];
  mealPlaces?: MealPlaceRecord[];
  /** 한글이 하나도 없는 식사 장소 이름(작업지시서 2026-12-08 meal-english-only-names). */
  nonHangulMealNames?: string[];
  /** 위 이름 중 한글 후보가 없어서 어쩔 수 없이 쓴 수(2026-12-11). */
  nonHangulMealNoAlt?: number;
  /** 식사 0 인 날의 원인 진단(후보 수·가장 가까운 식당·donor 날) — 지역별로 남겨 다낭·제주 같은 반복 0끼 원인을 health 에서 볼 수 있게 한다. */
  mealGapReasons?: NonNullable<AnchorReportRecord["mealGapReasons"]>;
}
/** 한글이 없는 식사 장소 이름 목록 — 중복 제거. */
export function nonHangulMealNames(places: MealPlaceRecord[]): string[] {
  return [...new Set(places.filter((m) => !hasHangul(m.name)).map((m) => m.name))];
}
/** 마지막 보고 1건 + 지역별 식사 요약을 한 번의 쓰기로 저장한다(mealsByRegion 은 jsonb 안에서 키별로 합쳐 다른 지역 값을 지우지 않는다). */
export async function recordAnchorReport(report: AnchorReportRecord): Promise<void> {
  if (!report.mealsPerDay || !report.facilityDays) {
    await mergeStatus({ lastAnchorReport: report });
    return;
  }
  const summary: MealsSummary = { days: report.days, mealsPerDay: report.mealsPerDay, facilityDays: report.facilityDays, zeroMealDays: report.zeroMealDays ?? [], ...(report.mealGapReasons?.length ? { mealGapReasons: report.mealGapReasons } : {}), ...(report.mealPlaces ? { mealPlaces: report.mealPlaces, nonHangulMealNames: nonHangulMealNames(report.mealPlaces), nonHangulMealNoAlt: report.mealPlaces.filter((m) => !hasHangul(m.name) && m.noAlt).length } : {}) };
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('lastAnchorReport', $2::jsonb, 'mealsByRegion', $3::jsonb))
       on conflict (cache_key) do update set payload = place_candidate_cache.payload
         || jsonb_build_object('lastAnchorReport', $2::jsonb, 'mealsByRegion', coalesce(place_candidate_cache.payload->'mealsByRegion', '{}'::jsonb) || $3::jsonb),
         created_at = now()`,
      [STATUS_KEY, JSON.stringify(report), JSON.stringify({ [`${report.region}:${report.days}`]: summary })],
    );
  } catch (err) {
    console.error("[courseBuildStatus] status write failed:", err);
  }
}

/** 지역·일수별 마지막 빌드의 명소 풀 기록(작업지시서 2026-12-19) — health courseBuild.landmarksByRegion. 지역별 최신 1건만 남는다. */
export interface LandmarkRegionRecord {
  at: string;
  /** 앵커 후보 풀(fetchLandmarkCandidates 결과) 크기. */
  poolSize: number;
  /** 이름 사전 중 풀에 들어온(검색·게이트 통과) 수. */
  namedFound: number;
  namedFailed: Array<{ name: string; reason: string }>;
  /** 최종 코스에 있는 사전 대표 명소. */
  placedDict: string[];
  /** 사전 이름 수 — 0 이면 사전 없는 지역(경고 대상 아님). */
  dictSize: number;
  /** 풀 조회가 예외로 끝났거나 Places 호출 실패(한도·페이싱 포함)가 있었는지. */
  fetchFailed: boolean;
  /** 분류 문자열만("paced"·"status-500"·"exception") — 응답 본문·키는 싣지 않는다. */
  failStatus?: string;
  /** 하루 몫·페이싱(503)에 막혀 풀 조회가 실패한 마지막 시각 — 직전 정상 기록을 덮어쓰지 않고 이 필드만 덧붙는다. */
  lastPacedAt?: string;
}

/** 실패 사유를 분류 문자열로만 줄인다(503 = 한도·페이싱으로 건너뜀). */
export function classifyLandmarkFailure(status: number | null | undefined): string {
  if (status == null) return "exception";
  return status === 503 ? "paced" : `status-${status}`;
}

/**
 * 명소 풀 기록을 `${지역}/${일수}` 키로 합쳐 저장한다(다른 지역 값은 지우지 않고, 같은 키는 덮어쓴다). 기록 실패는 빌드를 막지 않는다.
 * 작업지시서 2026-12-21 — 페이싱(paced)으로 풀 조회가 막힌 빌드는 직전 기록을 덮어쓰지 않고 `lastPacedAt` 만 덧붙인다(거짓 "대표 명소 0곳" 경고 방지).
 * `($2::jsonb->$3::text)` 괄호 필수 — Postgres 에서 `||` 와 `->` 는 같은 우선순위(왼쪽 결합)라 괄호가 없으면 직전 기록 전체가 `{lastPacedAt}` 로 덮인다.
 */
export async function recordLandmarkRegion(course: string, rec: LandmarkRegionRecord): Promise<void> {
  try {
    if (rec.fetchFailed && rec.failStatus === "paced") {
      await pool.query(
        `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('landmarksByRegion', $2::jsonb))
         on conflict (cache_key) do update set payload = place_candidate_cache.payload
           || jsonb_build_object('landmarksByRegion', coalesce(place_candidate_cache.payload->'landmarksByRegion', '{}'::jsonb)
             || jsonb_build_object($3::text, coalesce(place_candidate_cache.payload->'landmarksByRegion'->$3::text, '{}'::jsonb) || ($2::jsonb->$3::text))),
           created_at = now()`,
        [STATUS_KEY, JSON.stringify({ [course]: { lastPacedAt: rec.at } }), course],
      );
      return;
    }
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('landmarksByRegion', $2::jsonb))
       on conflict (cache_key) do update set payload = place_candidate_cache.payload
         || jsonb_build_object('landmarksByRegion', coalesce(place_candidate_cache.payload->'landmarksByRegion', '{}'::jsonb) || $2::jsonb),
         created_at = now()`,
      [STATUS_KEY, JSON.stringify({ [course]: rec })],
    );
  } catch (err) {
    console.error("[courseBuildStatus] landmark record write failed:", err);
  }
}

/**
 * 작업지시서 2026-12-24 — 검색이 실패했고 이번 빌드가 저장되지 않으면(장소 0곳 등) 그 빌드의 placedDict 는 실제 코스가 아니므로 직전 기록을 덮어쓰지 않게
 * 페이싱 경로(`lastPacedAt` 만 덧붙임)로 바꾼다. 저장되는 빌드, 또는 검색 실패 없이 명소가 0곳인 빌드(진짜 경고)는 그대로 기록한다.
 */
export function landmarkRecordForBuild(rec: LandmarkRegionRecord, build: { searchFailed: boolean; cacheable: boolean }): LandmarkRegionRecord {
  if (build.searchFailed && !build.cacheable) return { ...rec, fetchFailed: true, failStatus: "paced" };
  return rec;
}

/** `대표 명소 0곳 코스: 경주/2박3일, 제주/2박3일` — 저장된 빌드 기록의 placedDict 가 0개이고 사전이 있는 코스만(페이싱 실패 기록·lastPacedAt 만 있는 기록 제외). 없으면 null. */
export function zeroLandmarkWarning(byRegion: Record<string, LandmarkRegionRecord> | null | undefined): string | null {
  const zero = Object.entries(byRegion ?? {})
    .filter(([, r]) => r && !(r.fetchFailed && r.failStatus === "paced") && r.dictSize > 0 && Array.isArray(r.placedDict) && r.placedDict.length === 0)
    .map(([k]) => k);
  return zero.length > 0 ? `대표 명소 0곳 코스: ${zero.join(", ")}` : null;
}

export async function recordWarmRun(summary: string, now = new Date(), source: WarmSource = "manual"): Promise<void> {
  await mergeStatus({ lastWarmAt: now.toISOString(), lastWarmResult: summary.slice(0, 400), lastWarmSource: source });
}

/** 워밍 1회에서 색인 코스 한 건이 쓴 text-pro(워밍 출처 예약 − 환불). ok=false 면 중간에 멈춘 부분 사용량이라 평균에서 뺀다. */
export interface WarmCourseUsage {
  region: string;
  days: number;
  textPro: number;
  ok: boolean;
  /** 이번 실행에서 현재 버전 캐시가 실제로 저장됐는지(place_candidate_cache.created_at). 성공 건만, 확인 못 하면 생략. */
  saved?: boolean;
  /** saved:false 일 때 쓰기 경로가 거른 이유 라벨. */
  unsavedReason?: string;
}
export interface WarmRunUsage {
  at: string;
  courses: WarmCourseUsage[];
  /** 그 실행의 워밍 대상 키(`지역/일수`) — 대상인데 courses 에 없으면 밀린 코스(다음 워밍에서 같은 순위 안 앞당김, 작업지시서 2026-12-19). 옛 기록엔 없다. */
  targets?: string[];
}

/** 코스별 Google(text-pro) 사용 이력 — health courseBuild.warmCourseState. 새 테이블 없이 상태 행 payload 에 합친다. */
export interface WarmCourseState {
  /** 마지막으로 text-pro 를 실제로 쓰고 성공한 워밍 시각. 아직 없으면 생략. */
  lastGoogleAt?: string;
  /** 그 뒤로 워밍에서 처리됐지만 text-pro 를 0회 쓴 연속 횟수(워밍은 하루 1회라 ≈ 연속 일수). */
  zeroStreakRuns: number;
  /** 마지막으로 워밍에서 처리된(성공·실패 무관) 시각. */
  lastRunAt: string;
}

/** 이번 실행 결과를 코스별 상태에 반영한다 — 성공+text-pro>0 이면 시각 갱신·연속 0 으로, text-pro 0 이면 연속 +1. 처리되지 않은 코스는 그대로. */
export function applyWarmCourseState(prev: unknown, courses: readonly WarmCourseUsage[], nowIso: string): Record<string, WarmCourseState> {
  const next: Record<string, WarmCourseState> = prev && typeof prev === "object" ? { ...(prev as Record<string, WarmCourseState>) } : {};
  for (const c of courses) {
    const k = `${c.region}/${c.days}`;
    const old = next[k];
    if (c.ok && c.textPro > 0) next[k] = { lastGoogleAt: nowIso, zeroStreakRuns: 0, lastRunAt: nowIso };
    else if (c.textPro > 0) next[k] = { ...(old?.lastGoogleAt ? { lastGoogleAt: old.lastGoogleAt } : {}), zeroStreakRuns: 0, lastRunAt: nowIso }; // 실패했지만 Google 을 쓰긴 함 — 갱신은 아니라 시각은 그대로
    else next[k] = { ...(old?.lastGoogleAt ? { lastGoogleAt: old.lastGoogleAt } : {}), zeroStreakRuns: (old?.zeroStreakRuns ?? 0) + 1, lastRunAt: nowIso };
  }
  return next;
}

/** 다음 워밍의 같은 순위 앞당김 판단에 쓰는 지난 기록 — 상태 행에서 명소 풀 기록과 마지막 워밍 실행을 읽는다. 읽기 실패 시 빈 값(순서만 기존대로). */
export async function readWarmCarryover(): Promise<{ landmarks: Record<string, LandmarkRegionRecord> | null; lastRun: { targets?: string[]; processed: string[] } | null }> {
  try {
    const r = await pool.query<{ payload: Record<string, unknown> }>(`select payload from place_candidate_cache where cache_key = $1`, [STATUS_KEY]);
    const payload = r.rows[0]?.payload;
    const lm = payload?.landmarksByRegion;
    const runs = appendWarmRun(payload?.warmRuns, { at: "", courses: [] });
    const last = runs[runs.length - 1];
    return {
      landmarks: lm && typeof lm === "object" ? (lm as Record<string, LandmarkRegionRecord>) : null,
      lastRun: last ? { ...(Array.isArray(last.targets) ? { targets: last.targets } : {}), processed: last.courses.map((c) => `${c.region}/${c.days}`) } : null,
    };
  } catch (err) {
    console.error("[courseBuildStatus] warm carryover read failed:", err);
    return { landmarks: null, lastRun: null };
  }
}
export const WARM_RUN_HISTORY = 7;

/** 최근 WARM_RUN_HISTORY 회만 남기도록 새 실행 기록을 뒤에 붙인다. 코스가 0건인 실행은 기록하지 않는다. */
export function appendWarmRun(prev: unknown, run: WarmRunUsage): WarmRunUsage[] {
  const list = Array.isArray(prev) ? (prev as WarmRunUsage[]).filter((r) => r && Array.isArray(r.courses)) : [];
  if (run.courses.length === 0) return list.slice(-WARM_RUN_HISTORY);
  return [...list, run].slice(-WARM_RUN_HISTORY);
}

/** 워밍 실행별 코스 사용량을 상태 행에 남긴다(최근 7회). 쓰기 실패는 워밍을 막지 않는다. */
export async function recordWarmUsage(courses: WarmCourseUsage[], now = new Date(), targets?: string[]): Promise<void> {
  try {
    const r = await pool.query<{ payload: Record<string, unknown> }>(`select payload from place_candidate_cache where cache_key = $1`, [STATUS_KEY]);
    const payload = r.rows[0]?.payload;
    await mergeStatus({
      warmRuns: appendWarmRun(payload?.warmRuns, { at: now.toISOString(), courses, ...(targets ? { targets } : {}) }),
      warmCourseState: applyWarmCourseState(payload?.warmCourseState, courses, now.toISOString()),
    });
  } catch (err) {
    console.error("[courseBuildStatus] warm usage record failed:", err);
  }
}

export interface WarmBudgetFit {
  /** 최근 워밍 색인 코스 1건당 평균 text-pro(성공한 빌드만). 기록 없으면 null. */
  warmTextProPerCourse: number | null;
  /**
   * 평균 × 색인 코스 수(INDEXED_COURSES.length — 지금 13개) = 매일 전부 새로 만들 때 필요한 text-pro.
   * 13번째(삿포로)를 넣은 뒤 `워밍 몫 부족` 경고가 뜨는 것은 정상이다 — 경고를 없애려고 MAPS_FREE_LIMITS·WARM_SHARE_OF_DAILY 를 올리지 않는다.
   * 몫이 모자라면 계절 코스가 먼저 돌고(warmPlan orderWarmTasks) 밀린 코스는 stale 서빙(#680)으로 200 을 유지한다.
   */
  warmDailyNeed: number | null;
  /** 오늘 text-pro 상한 × WARM_SHARE_OF_DAILY. */
  warmDailyShare: number | null;
  /** 평균에 쓴 워밍 실행 수 · 코스 건수. */
  warmSampleRuns: number;
  warmSampleBuilds: number;
}

export function computeWarmBudgetFit(runs: readonly WarmRunUsage[], indexedTotal: number, todayLimit: number | null): WarmBudgetFit {
  const ok = runs.flatMap((r) => r.courses.filter((c) => c.ok && c.textPro > 0));
  const usedRuns = runs.filter((r) => r.courses.some((c) => c.ok && c.textPro > 0)).length;
  const share = todayLimit == null ? null : Math.floor(todayLimit * WARM_SHARE_OF_DAILY);
  if (ok.length === 0) return { warmTextProPerCourse: null, warmDailyNeed: null, warmDailyShare: share, warmSampleRuns: 0, warmSampleBuilds: 0 };
  const avg = Math.round((ok.reduce((s, c) => s + c.textPro, 0) / ok.length) * 10) / 10;
  return { warmTextProPerCourse: avg, warmDailyNeed: Math.round(avg * indexedTotal), warmDailyShare: share, warmSampleRuns: usedRuns, warmSampleBuilds: ok.length };
}

/** `워밍 몫 부족: 필요 약 130 / 몫 114` — 필요량이 몫을 넘을 때만. 값이 없으면 null. */
export function warmBudgetWarning(fit: Pick<WarmBudgetFit, "warmDailyNeed" | "warmDailyShare">): string | null {
  const { warmDailyNeed: need, warmDailyShare: share } = fit;
  return need != null && share != null && need > share ? `워밍 몫 부족: 필요 약 ${need} / 몫 ${share}` : null;
}

async function mergeStatus(patch: Record<string, unknown>): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, $2::jsonb)
       on conflict (cache_key) do update set payload = place_candidate_cache.payload || excluded.payload, created_at = now()`,
      [STATUS_KEY, JSON.stringify(patch)],
    );
  } catch (err) {
    console.error("[courseBuildStatus] status write failed:", err);
  }
}

/** 색인 대상(indexedCourses.json) 코스 한 건 — currentKey 는 현재 버전 브리프 캐시 키(`content-brief:{scope}:{지역}:{일수}:v{N}`). */
export interface IndexedCourseKey {
  region: string;
  days: number;
  currentKey: string;
}

/** 버전 전환 진행률 — 색인 대상 코스 가운데 현재 버전 캐시가 있는 것 / 직전 버전만 있는 것 / 둘 다 없는 것. */
export interface VersionProgress {
  total: number;
  onCurrent: number;
  onPrevious: number;
  missing: number;
  /** 현재 버전 브리프가 없는 색인 대상 상위 10. */
  missingList: Array<{ region: string; days: number }>;
}

export async function getVersionProgress(ttlMs: number, indexed: readonly IndexedCourseKey[]): Promise<VersionProgress | null> {
  try {
    const briefs = await pool.query<{ cache_key: string }>(
      `select cache_key from place_candidate_cache where cache_key like 'content-brief:%' and created_at > now() - ($1 || ' milliseconds')::interval`,
      [String(ttlMs)],
    );
    const keys = new Set(briefs.rows.map((r) => r.cache_key));
    let onCurrent = 0;
    let onPrevious = 0;
    const missingList: Array<{ region: string; days: number }> = [];
    for (const c of indexed) {
      if (keys.has(c.currentKey)) {
        onCurrent++;
        continue;
      }
      const prefix = c.currentKey.slice(0, c.currentKey.lastIndexOf(":v") + 2);
      if ([...keys].some((k) => k.startsWith(prefix))) onPrevious++;
      else if (missingList.length < 10) missingList.push({ region: c.region, days: c.days });
    }
    const missing = indexed.length - onCurrent - onPrevious;
    return { total: indexed.length, onCurrent, onPrevious, missing, missingList };
  } catch (err) {
    console.error("[courseBuildStatus] version progress failed:", err);
    return null;
  }
}

export interface IndexedExpiring {
  count: number;
  list: Array<{ region: string; days: number }>;
}

/** 지금 저장본 기준 다음 워밍 예정 시각 전에 만료되는 색인 코스(이미 없는 것은 제외 — missing 쪽). 읽기 실패 시 null. */
export async function getIndexedExpiringBeforeNextWarm(ttlMs: number, indexed: readonly IndexedCourseKey[], now = new Date()): Promise<IndexedExpiring | null> {
  if (indexed.length === 0) return { count: 0, list: [] };
  try {
    const r = await pool.query<{ cache_key: string; created_at: string }>(`select cache_key, created_at from place_candidate_cache where cache_key = any($1)`, [indexed.map((c) => c.currentKey)]);
    const createdAt = new Map(r.rows.map((row) => [row.cache_key, new Date(row.created_at).getTime()]));
    const list = indexed.filter((c) => expiresBeforeNextWarm(createdAt.get(c.currentKey) ?? NaN, now.getTime(), ttlMs)).map((c) => ({ region: c.region, days: c.days }));
    return { count: list.length, list };
  } catch (err) {
    console.error("[courseBuildStatus] expiring before next warm failed:", err);
    return null;
  }
}

/** `다음 워밍 전 만료 예정 2개: 후쿠오카/3, 홍콩/3` — 0개면 null. */
export function expiringBeforeNextWarmWarning(info: IndexedExpiring | null): string | null {
  return info && info.count > 0 ? `다음 워밍 전 만료 예정 ${info.count}개: ${info.list.map((c) => `${c.region}/${c.days}`).join(", ")}` : null;
}

/** 실제 방문자 속도(feature_events.web_vital) 오늘(KST)·최근 7일 — pageLoads(direct/soft/hiddenAtLoad) 와 지표별 표본 수·p75·p50(표본 5 미만이면 표본 수만). 읽기 실패 시 null. */
export async function getWebVitals(): Promise<WebVitalsHealth | null> {
  try {
    const r = await pool.query<{ metric: string; value: string | number; entry: string | null; hidden: string | null; redirect: string | null; connect: string | null; server: string | null; lcpKind: string | null; l_ttfb: string | null; l_delay: string | null; l_load: string | null; l_render: string | null; today: boolean }>(
      `select props->>'metric' as metric, (props->>'value')::float8 as value, props->>'entry' as entry, props->>'hiddenAtLoad' as hidden,
              props->>'redirectMs' as redirect, props->>'connectMs' as connect, props->>'serverMs' as server,
              props->>'lcpKind' as "lcpKind", props->>'ttfbMs' as l_ttfb, props->>'loadDelayMs' as l_delay, props->>'loadMs' as l_load, props->>'renderDelayMs' as l_render,
              (created_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date as today
         from feature_events
        where event = 'web_vital' and created_at >= now() - interval '7 days'
        order by created_at desc limit 50000`,
    );
    const part = (v: string | null) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
    const rows = r.rows.map((x) => ({ metric: x.metric, value: Number(x.value), entry: x.entry, hiddenAtLoad: x.hidden === "true", redirectMs: part(x.redirect), connectMs: part(x.connect), serverMs: part(x.server), lcpKind: x.lcpKind, ttfbMs: part(x.l_ttfb), loadDelayMs: part(x.l_delay), loadMs: part(x.l_load), renderDelayMs: part(x.l_render), today: x.today })).filter((x) => Number.isFinite(x.value));
    return { today: summarizeWebVitals(rows.filter((x) => x.today)), last7d: summarizeWebVitals(rows) };
  } catch (err) {
    console.error("[courseBuildStatus] web vitals failed:", err);
    return null;
  }
}

export interface CourseBuildHealth {
  currentVersion: number;
  lastRebuildAt: string | null;
  lastRebuildKey: string | null;
  lastRebuildResult: string | null;
  lastRebuildStartedAt: string | null;
  lastRebuildOkAt: string | null;
  lastWarmAt: string | null;
  lastWarmResult: string | null;
  /** 마지막 워밍을 부른 쪽 — "vercel-cron"(08:00 UTC) · "gh-actions"(과거·폐지) · "manual". */
  lastWarmSource: WarmSource | null;
  lastAnchorReport: AnchorReportRecord | null;
  /** 최근 워밍 7회의 코스별 text-pro 사용량(오래된 것부터). */
  warmRuns: WarmRunUsage[];
  /** 색인 코스 1건당 워밍 text-pro 평균 · 12개 일일 필요량 · 오늘 워밍 몫 — 필요량 > 몫이면 warnings 에 "워밍 몫 부족". */
  warmTextProPerCourse: number | null;
  warmDailyNeed: number | null;
  warmDailyShare: number | null;
  warmSampleRuns: number;
  warmSampleBuilds: number;
  /** 코스별(`지역/일수`) 마지막 Google(text-pro) 실사용 갱신 시각과 그 뒤 연속 0회 횟수(작업지시서 2026-12-19) — 같은 코스가 며칠째 새로 안 만들어지는지. 기록 전이면 null. */
  warmCourseState: Record<string, WarmCourseState> | null;
  /** 색인 코스별(`지역:일수`) 마지막 빌드의 날별 식사 수·시설 날·식사 0 날(1-기반). */
  mealsByRegion: Record<string, MealsSummary> | null;
  /** 지역·일수별 명소 풀 기록(작업지시서 2026-12-19) — 풀 크기·사전 명소 실패 사유·조용한 조회 실패. */
  landmarksByRegion: Record<string, LandmarkRegionRecord> | null;
  /** 오늘(태평양 시간) 직전 버전을 내보낸 요청 수. */
  staleServedToday: number | null;
  /** 오늘 사람 방문(검색 로봇 제외)과 로봇 요청 수 — course-brief · 코스 페이지 · 지도 · 열기 요청의 getCourseBrief 호출 기준.
   * 2026-12-21 이전 값은 링크 미리 불러오기가 섞여 크게 잡힘 — 전후 비교 금지. */
  visitsHumanToday: number | null;
  visitsBotToday: number | null;
  /** 오늘 직전 버전이 없어 사용자 요청이 동기로 새 버전을 만든 횟수(text-pro todayBySource.user 의 일부). */
  syncBuildsToday: number | null;
  /** 오늘 검색 로봇 요청이 재생성을 일으킨 횟수 — 0 이어야 한다. */
  rebuildTriggeredByBotToday: number | null;
  versionProgress: VersionProgress | null;
  /** 색인 대상 코스 요약 — fresh = 현재 버전 캐시가 있는 것, missing = 그 밖(직전 버전만·없음). */
  indexed: { total: number; fresh: number; missing: number } | null;
  /** 지금 저장본 기준 다음 워밍 예정 시각(08:00 UTC) 전에 만료되는 색인 코스 수·이름 — 1 이상이면 warnings 에 "다음 워밍 전 만료 예정 N개". 읽기 실패 시 null. */
  indexedExpiringBeforeNextWarm: IndexedExpiring | null;
  /** 오늘 코스 요청의 출처 분포 — human=사람(브라우저+Accept-Language+화면), bot=수집기, internal=TraduleAutoPipeline 등 우리 서버, api=브라우저가 아닌 직접 호출. */
  visitsBySource: { human: number | null; bot: number | null; internal: number | null; api: number | null };
  /** 오늘 블로그(utm_source=maeilg) 링크로 코스 페이지에 들어온 사람 방문 수 — 사람 방문(human)의 일부. */
  blogLandingToday: number | null;
  /** 최근 7일(오늘 포함, 카운터 날짜 기준) 블로그 유입 사람 방문 합계 — 일별 blogLanding 카운터 7개 합. 읽기 실패 시 null. */
  blogLanding7d: number | null;
  /** 오늘 블로그 유입 코스별 상위 10 — indexed = 색인 대상 코스 여부, kind = ok(색인 코스) | preparing(색인 밖 — 로봇에겐 준비 중 화면). */
  blogLandingByCourseToday: Array<{ course: string; count: number; indexed: boolean; kind: "ok" | "preparing" }> | null;
  /** 오늘 블로그 유입 중 그 자리 코스 생성(동기 빌드)으로 이어진 수 — syncBuildsToday 의 일부. */
  blogLandingSyncBuildToday: number | null;
  /** 오늘 코스 페이지별 사람 방문 상위 10 (path = "지역/일수"). */
  topCoursePagesToday: Array<{ path: string; count: number }> | null;
  /** 오늘 사람 방문을 들어온 경로별로 나눈 것(합 = visitsHumanToday, 이 측정이 배포되기 전 방문은 빠진다). 읽기 실패 시 null. */
  humanByEntryToday: Array<{ entry: HumanEntry; count: number }> | null;
  /** 오늘 코스 페이지 사람 방문의 결과 종류별 수(ok·preparing·missing). 배포 전 방문은 빠진다. 읽기 실패 시 null. */
  humanByOutcomeToday: Array<{ outcome: HumanOutcome; count: number }> | null;
  /** 오늘 사람 방문이 missing 으로 끝난 주소 상위 10(path = "지역/일수", reason = 짧은 사유 코드). 읽기 실패 시 null. */
  missingCoursePagesToday: Array<{ path: string; reason: string; count: number }> | null;
  /** 오늘 동기 빌드 결과 — 조합(지역/일수 라벨)·방문 분류별 성공/실패 수, 상위 10. 읽기 실패 시 null. */
  syncBuildsTodayBy: Array<{ course: string; visit: string; ok: number; failed: number }> | null;
  /** 오늘 사전 대표 명소 0곳이라 저장본 쓰기를 거른 코스와 횟수(작업지시서 2026-12-18) — 이전 저장본은 그대로 남는다. 읽기 실패 시 null. */
  landmarkGuardSkippedToday: Array<{ course: string; count: number }> | null;
  /** 오늘 쿨다운·몫 상한으로 동기 빌드를 건너뛴(preparing 으로 답한) 횟수. */
  syncBuildSkippedToday: number | null;
  /** 오늘 다른 서버가 같은 코스를 이미 만드는 중이라(빌드 잠금) 동기 빌드를 건너뛴 횟수(작업지시서 2026-12-18). */
  syncBuildLockedToday: number | null;
  /** 오늘 같은 코스를 이미 동기 빌드로 한 번 만들어(성공) 다시 만들지 않고 preparing 으로 답한 횟수(작업지시서 2026-12-18). */
  syncBuildRepeatBlockedToday: number | null;
  /** 오늘 색인 코스 페이지를 저장본·동기 빌드 없이 "새로 고치는 중" 화면으로 낸 횟수(500 대신 — 작업지시서 2026-12-08). 봇 포함. 읽기 실패 시 null. */
  indexedUnavailableToday: number | null;
  /** 오늘 User-Agent(앞 120자) 상위 10. */
  topUserAgents: Array<{ userAgent: string; count: number }> | null;
  /** 오늘 human 으로 센 요청만의 User-Agent(앞 120자) 상위 10(작업지시서 2026-12-20). 읽기 실패 시 null. */
  topHumanUserAgentsToday: Array<{ userAgent: string; count: number }> | null;
  /** 사람 방문 수 대비 브라우저 페이지 로드(webVitals 오늘 direct+soft) 비율 — 낮으면 수집기 의심(작업지시서 2026-12-20). */
  humanJsConfirmedToday: HumanJsConfirmed;
  /** 오늘 사람 UA 상위 10 별 방문 수·본 코스 수(작업지시서 2026-12-21). 읽기 실패 시 null. */
  humanUaCourseSpreadToday: UaCourseSpread[] | null;
  /** visitsHumanToday 에서 코스 순회 수집기 의심 UA 방문 합을 뺀 값(작업지시서 2026-12-22). 읽기 실패 시 null. */
  visitsHumanAdjustedToday: number | null;
  /** 코스 순회 수집기 의심 UA 목록(최대 5). 읽기 실패 시 null. */
  crawlerSpreadSuspectsToday: UaCourseSpread[] | null;
  /** 색인 코스 페이지 실제 방문자 속도(작업지시서 2026-12-09) — 오늘·7일 표본 수와 LCP·INP(ms)·CLS p75. 표본 5 미만이면 samples 만. */
  webVitals: WebVitalsHealth | null;
  /** 오늘(KST) 코스 생성에서 LLM 이 실패해 규칙 기반(휴리스틱)으로 폴백한 횟수 — 코스 키(`지역/일수`)별, 예: {"제주/2박3일": 1}. 충전 후 다시 만들 대상 확인용. 읽기 실패 시 null. */
  llmFallbackToday: Record<string, number> | null;
}

export async function getCourseBuildStatus(currentVersion: number, now = new Date(), ttlMs = 26 * 60 * 60 * 1000, indexed: readonly IndexedCourseKey[] = []): Promise<CourseBuildHealth> {
  const read = async (key: string): Promise<Record<string, unknown> | null> => {
    try {
      const r = await pool.query<{ payload: Record<string, unknown> }>(`select payload from place_candidate_cache where cache_key = $1`, [key]);
      return r.rows[0]?.payload ?? {};
    } catch (err) {
      console.error("[courseBuildStatus] read failed:", err);
      return null;
    }
  };
  const topUa = async (family = "course-ua"): Promise<Array<{ userAgent: string; count: number }> | null> => {
    try {
      const prefix = `${family}:${ptDateString(now)}:`;
      const r = await pool.query<{ cache_key: string; n: number | null }>(
        `select cache_key, (payload->>'count')::int as n from place_candidate_cache where left(cache_key, $1) = $2 order by n desc nulls last limit 10`,
        [prefix.length, prefix],
      );
      return r.rows.map((row) => ({ userAgent: row.cache_key.slice(prefix.length), count: row.n ?? 0 }));
    } catch (err) {
      console.error("[courseBuildStatus] top ua failed:", err);
      return null;
    }
  };
  const topPages = async (): Promise<Array<{ path: string; count: number }> | null> => {
    try {
      const prefix = `course-page:${ptDateString(now)}:`;
      const r = await pool.query<{ cache_key: string; n: number | null }>(
        `select cache_key, (payload->>'count')::int as n from place_candidate_cache where cache_key like $1 order by n desc nulls last limit 10`,
        [`${prefix}%`],
      );
      return r.rows.map((row) => ({ path: row.cache_key.slice(prefix.length), count: row.n ?? 0 }));
    } catch (err) {
      console.error("[courseBuildStatus] top pages failed:", err);
      return null;
    }
  };
  const blogByCourse = async (): Promise<CourseBuildHealth["blogLandingByCourseToday"]> => {
    try {
      const prefix = `course-blog-page:${ptDateString(now)}:`;
      const r = await pool.query<{ cache_key: string; n: number | null }>(
        `select cache_key, (payload->>'count')::int as n from place_candidate_cache where cache_key like $1 order by n desc nulls last limit 10`,
        [`${prefix}%`],
      );
      const indexedSet = new Set(indexed.map((c) => `${c.region}/${c.days}`));
      return r.rows.map((row) => {
        const path = row.cache_key.slice(prefix.length); // "지역/일수 숫자"
        const slash = path.lastIndexOf("/");
        const days = Number(path.slice(slash + 1));
        const isIndexed = indexedSet.has(path);
        const course = Number.isInteger(days) && days >= 1 && days <= 7 ? `${path.slice(0, slash)}/${daysToLabel(days as CourseDays)}` : path;
        return { course, count: row.n ?? 0, indexed: isIndexed, kind: isIndexed ? ("ok" as const) : ("preparing" as const) };
      });
    } catch (err) {
      console.error("[courseBuildStatus] blog by course failed:", err);
      return null;
    }
  };
  const humanUaCourseSpread = async (): Promise<UaCourseSpread[] | null> => {
    try {
      const prefix = `course-ua-course:${ptDateString(now)}:`;
      const r = await pool.query<{ cache_key: string; n: number | null }>(
        `select cache_key, (payload->>'count')::int as n from place_candidate_cache where cache_key like $1 limit 5000`,
        [`${prefix}%`],
      );
      return aggregateUaCourseSpread(r.rows.map((row) => ({ key: row.cache_key.slice(prefix.length), n: row.n ?? 0 })));
    } catch (err) {
      console.error("[courseBuildStatus] human ua course spread failed:", err);
      return null;
    }
  };
  const humanByEntry = async (): Promise<CourseBuildHealth["humanByEntryToday"]> => {
    const rows = await Promise.all(HUMAN_ENTRIES.map((e) => read(humanEntryKey(e, now))));
    if (rows.some((p) => p == null)) return null;
    return HUMAN_ENTRIES.map((entry, i) => ({ entry, count: typeof rows[i]?.count === "number" ? (rows[i]!.count as number) : 0 }));
  };
  const humanByOutcome = async (): Promise<CourseBuildHealth["humanByOutcomeToday"]> => {
    const rows = await Promise.all(HUMAN_OUTCOMES.map((o) => read(humanOutcomeKey(o, now))));
    if (rows.some((p) => p == null)) return null;
    return HUMAN_OUTCOMES.map((outcome, i) => ({ outcome, count: typeof rows[i]?.count === "number" ? (rows[i]!.count as number) : 0 }));
  };
  const missingPages = async (): Promise<CourseBuildHealth["missingCoursePagesToday"]> => {
    try {
      const prefix = `course-missing:${ptDateString(now)}:`;
      const r = await pool.query<{ cache_key: string; n: number | null }>(
        `select cache_key, (payload->>'count')::int as n from place_candidate_cache where cache_key like $1 order by n desc nulls last limit 10`,
        [`${prefix}%`],
      );
      return r.rows.map((row) => {
        const rest = row.cache_key.slice(prefix.length);
        const bar = rest.lastIndexOf("|");
        return { path: bar < 0 ? rest : rest.slice(0, bar), reason: bar < 0 ? "unknown" : rest.slice(bar + 1), count: row.n ?? 0 };
      });
    } catch (err) {
      console.error("[courseBuildStatus] missing pages failed:", err);
      return null;
    }
  };
  const landmarkGuardBy = async (): Promise<CourseBuildHealth["landmarkGuardSkippedToday"]> => {
    try {
      const prefix = `course-landmark-guard:${ptDateString(now)}:`;
      const r = await pool.query<{ cache_key: string; n: number | null }>(`select cache_key, (payload->>'count')::int as n from place_candidate_cache where cache_key like $1 order by n desc nulls last limit 10`, [`${prefix}%`]);
      return r.rows.map((row) => ({ course: row.cache_key.slice(prefix.length), count: row.n ?? 0 }));
    } catch (err) {
      console.error("[courseBuildStatus] landmark guard by failed:", err);
      return null;
    }
  };
  const syncBuildsBy = async (): Promise<CourseBuildHealth["syncBuildsTodayBy"]> => {
    try {
      const prefix = `course-sync-by:${ptDateString(now)}:`;
      const r = await pool.query<{ cache_key: string; n: number | null }>(`select cache_key, (payload->>'count')::int as n from place_candidate_cache where cache_key like $1`, [`${prefix}%`]);
      return aggregateSyncBuilds(r.rows.map((row) => ({ key: row.cache_key.slice(prefix.length), n: row.n ?? 0 })));
    } catch (err) {
      console.error("[courseBuildStatus] sync builds by failed:", err);
      return null;
    }
  };
  const blog7d = async (): Promise<number | null> => {
    const dates = [...new Set(Array.from({ length: 7 }, (_, i) => ptDateString(new Date(now.getTime() - i * 24 * 3600_000))))];
    const rows = await Promise.all(dates.map((d) => read(`course-build-day:blogLanding:${d}`)));
    if (rows.some((p) => p == null)) return null;
    return rows.reduce((sum, p) => sum + (typeof p?.count === "number" ? p.count : 0), 0);
  };
  const [status, stale, human, bot, sync, botRebuild, versionProgress, internal, api, blogLanding, topUserAgents, topHumanUserAgentsToday, topCoursePagesToday, blogLanding7d, blogLandingByCourseToday, blogLandingSync, humanByEntryToday, humanByOutcomeToday, missingCoursePagesToday, syncBuildsTodayBy, landmarkGuardSkippedToday, syncSkipped, syncLocked, syncRepeatBlocked, indexedUnavailable, webVitals, llmFallbackToday, humanUaCourseSpreadToday] = await Promise.all([
    read(STATUS_KEY),
    read(courseCounterKey("stale", now)),
    read(courseCounterKey("human", now)),
    read(courseCounterKey("bot", now)),
    read(courseCounterKey("sync", now)),
    read(courseCounterKey("botRebuild", now)),
    getVersionProgress(ttlMs, indexed),
    read(courseCounterKey("internal", now)),
    read(courseCounterKey("api", now)),
    read(courseCounterKey("blogLanding", now)),
    topUa(),
    topUa("course-ua-human"),
    topPages(),
    blog7d(),
    blogByCourse(),
    read(courseCounterKey("blogLandingSync", now)),
    humanByEntry(),
    humanByOutcome(),
    missingPages(),
    syncBuildsBy(),
    landmarkGuardBy(),
    read(courseCounterKey("syncSkipped", now)),
    read(courseCounterKey("syncLocked", now)),
    read(courseCounterKey("syncRepeatBlocked", now)),
    read(courseCounterKey("indexedUnavailable", now)),
    getWebVitals(),
    getLlmFallbackToday(now),
    humanUaCourseSpread(),
  ]);
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const count = (p: Record<string, unknown> | null) => (p == null ? null : typeof p.count === "number" ? p.count : 0);
  const indexedExpiringBeforeNextWarm = await getIndexedExpiringBeforeNextWarm(ttlMs, indexed, now);
  const warmRuns = appendWarmRun(status?.warmRuns, { at: "", courses: [] });
  return {
    currentVersion,
    warmRuns,
    ...computeWarmBudgetFit(warmRuns, indexed.length, null),
    lastRebuildAt: str(status?.lastRebuildAt),
    lastRebuildKey: str(status?.lastRebuildKey),
    lastRebuildResult: str(status?.lastRebuildResult),
    lastRebuildStartedAt: str(status?.lastRebuildStartedAt),
    lastRebuildOkAt: str(status?.lastRebuildOkAt),
    lastWarmAt: str(status?.lastWarmAt),
    lastWarmResult: str(status?.lastWarmResult),
    warmCourseState: ((v) => (v && typeof v === "object" ? (v as Record<string, WarmCourseState>) : null))(status?.warmCourseState),
    mealsByRegion: ((v) => (v && typeof v === "object" ? (v as Record<string, MealsSummary>) : null))(status?.mealsByRegion),
    landmarksByRegion: ((v) => (v && typeof v === "object" ? (v as Record<string, LandmarkRegionRecord>) : null))(status?.landmarksByRegion),
    lastAnchorReport: ((v) => (v && typeof v === "object" ? (v as AnchorReportRecord) : null))(status?.lastAnchorReport),
    lastWarmSource: ((v) => (v === "vercel-cron" || v === "gh-actions" || v === "manual" ? v : null))(status?.lastWarmSource),
    staleServedToday: count(stale),
    visitsHumanToday: count(human),
    visitsBotToday: count(bot),
    syncBuildsToday: count(sync),
    rebuildTriggeredByBotToday: count(botRebuild),
    versionProgress,
    indexedExpiringBeforeNextWarm,
    indexed: versionProgress ? { total: versionProgress.total, fresh: versionProgress.onCurrent, missing: versionProgress.total - versionProgress.onCurrent } : null,
    visitsBySource: { human: count(human), bot: count(bot), internal: count(internal), api: count(api) },
    blogLandingToday: count(blogLanding),
    blogLanding7d,
    blogLandingByCourseToday,
    blogLandingSyncBuildToday: count(blogLandingSync),
    topCoursePagesToday,
    humanByEntryToday,
    humanByOutcomeToday,
    missingCoursePagesToday,
    syncBuildsTodayBy,
    landmarkGuardSkippedToday,
    syncBuildSkippedToday: count(syncSkipped),
    syncBuildLockedToday: count(syncLocked),
    syncBuildRepeatBlockedToday: count(syncRepeatBlocked),
    indexedUnavailableToday: count(indexedUnavailable),
    topUserAgents,
    topHumanUserAgentsToday,
    humanJsConfirmedToday: humanJsConfirmed(count(human), webVitals?.today.pageLoads),
    humanUaCourseSpreadToday,
    visitsHumanAdjustedToday: humanUaCourseSpreadToday ? visitsHumanAdjusted(count(human), crawlerSpreadSuspectList(humanUaCourseSpreadToday, versionProgress?.total)) : null,
    crawlerSpreadSuspectsToday: humanUaCourseSpreadToday ? crawlerSpreadSuspectList(humanUaCourseSpreadToday, versionProgress?.total).slice(0, 5) : null,
    webVitals,
    llmFallbackToday,
  };
}

/** `색인 코스 저장본 없음: 세부/4, 타이베이/3` — 없으면 null. */
export function indexedMissingWarning(missingList: ReadonlyArray<{ region: string; days: number }>): string | null {
  return missingList.length > 0 ? `색인 코스 저장본 없음: ${missingList.map((c) => `${c.region}/${c.days}`).join(", ")}` : null;
}

/** 워밍 실패 사유 문구 — 워밍 몫(pacing)이 바닥나 후보 0개로 건너뛴 것은 API 장애(transient)와 구분해 보인다(health lastWarmResult). */
export const WARM_PACING_LABEL = "워밍 몫 소진(pacing)";
export function warmErrorLabel(message: string, opts: { transient: boolean; spotCount: number; throttled: boolean; skus?: string[] }): string {
  if (opts.transient && opts.spotCount === 0 && opts.throttled) return opts.skus && opts.skus.length > 0 ? `${WARM_PACING_LABEL}:${opts.skus.join("+")}` : WARM_PACING_LABEL;
  return message.slice(0, 60);
}

// ------------------------------------------------------------------------------------------------
// 작업지시서 2026-12-06 "색인 코스 동기 빌드 실패 쿨다운·몫 상한·진단" (#611)

/** 같은 조합의 사람 요청 동기 빌드가 실패한 뒤 다시 동기 빌드하지 않는 시간. */
export const SYNC_BUILD_FAIL_COOLDOWN_MS = 60 * 60 * 1000;
/** `user:course-sync`(text-pro)가 오늘 상한에서 차지할 수 있는 최대 비율 — 넘으면 그날은 동기 빌드 대신 preparing(워밍 몫을 남긴다). */
export const SYNC_BUILD_SHARE_OF_DAILY = 0.4;
/** 사용자 몫(오늘 상한 − 워밍 몫) 안에서 사람의 직접 장소 검색(user:search 등)에 항상 남겨 두는 하루 최소 호출 수 — 작업지시서 2026-12-18. */
export const SEARCH_MIN_RESERVE = 30;
/** 동기 빌드 잠금이 유효한 시간 — 이 시간이 지난 잠금은 자동으로 무효(빌드가 중간에 죽어도 풀린다). */
export const SYNC_BUILD_LOCK_MS = 3 * 60 * 1000;

/** `user:course-sync` 가 오늘 쓸 수 있는 최대 호출 수 = min(상한 × 0.4, 사용자 몫 − SEARCH_MIN_RESERVE). 예: 상한 152 → 사용자 몫 76 → min(60, 46) = 46. */
export function syncBuildDailyCap(textProLimit: number): number {
  const userShare = textProLimit - Math.floor(textProLimit * WARM_SHARE_OF_DAILY);
  return Math.max(0, Math.min(Math.floor(textProLimit * SYNC_BUILD_SHARE_OF_DAILY), userShare - SEARCH_MIN_RESERVE));
}

export type SyncSkipReason = "cooldown" | "quota" | "repeat" | "locked";

/** 동기 빌드를 건너뛸지 — 쿨다운 중이면 cooldown, 오늘 이미 성공했으면 repeat, 오늘 course-sync 사용이 몫 상한 이상이면 quota, 아니면 null. 값을 못 읽으면(null) 기존 동작(빌드) 유지. */
export function decideSyncBuildSkip(input: { cooldownActive: boolean; builtToday?: boolean; syncUsedToday: number | null; textProLimit: number | null }): SyncSkipReason | null {
  if (input.cooldownActive) return "cooldown";
  if (input.builtToday) return "repeat";
  const { syncUsedToday, textProLimit } = input;
  if (syncUsedToday != null && textProLimit != null && syncUsedToday >= syncBuildDailyCap(textProLimit)) return "quota";
  return null;
}

export function syncFailKey(cacheKey: string): string {
  return `course-sync-fail:${cacheKey}`;
}
function syncByKey(course: string, visit: string, outcome: "ok" | "failed", now: Date): string {
  return `course-sync-by:${ptDateString(now)}:${course.replace(/\|/g, "")}|${visit}|${outcome}`;
}

/** 이 조합이 쿨다운 중인가(최근 SYNC_BUILD_FAIL_COOLDOWN_MS 안에 동기 빌드 실패 기록). 조회 실패면 false. */
export async function isSyncBuildCoolingDown(cacheKey: string): Promise<boolean> {
  try {
    const r = await pool.query(`select 1 from place_candidate_cache where cache_key = $1 and created_at > now() - ($2 || ' milliseconds')::interval`, [syncFailKey(cacheKey), String(SYNC_BUILD_FAIL_COOLDOWN_MS)]);
    return r.rows.length > 0;
  } catch (err) {
    console.error("[courseBuildStatus] sync cooldown read failed:", err);
    return false;
  }
}

export function syncDoneKey(cacheKey: string): string {
  return `course-sync-done:${cacheKey}`;
}
export function syncLockKey(cacheKey: string): string {
  return `course-build-lock:${cacheKey}`;
}

/** 이 조합을 오늘(PT 날짜) 이미 동기 빌드로 한 번 성공시켰는가. 조회 실패면 false(기존 동작). */
export async function isSyncBuiltToday(cacheKey: string, now = new Date()): Promise<boolean> {
  try {
    const r = await pool.query<{ payload: { day?: string } }>(`select payload from place_candidate_cache where cache_key = $1`, [syncDoneKey(cacheKey)]);
    return r.rows[0]?.payload?.day === ptDateString(now);
  } catch (err) {
    console.error("[courseBuildStatus] sync done read failed:", err);
    return false;
  }
}

/**
 * 인스턴스 간 동기 빌드 잠금 — `course-build-lock:{cacheKey}` 행을 원자적으로 잡는다(없으면 insert, 3분 지난 행만 덮어쓴다). 잡으면 true.
 * 잠금 조회가 실패하면 기존 동작(빌드)을 유지하려고 true.
 */
export async function acquireSyncBuildLock(cacheKey: string): Promise<boolean> {
  try {
    const r = await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, '{}'::jsonb)
       on conflict (cache_key) do update set payload = '{}'::jsonb, created_at = now()
         where place_candidate_cache.created_at < now() - ($2 || ' milliseconds')::interval
       returning cache_key`,
      [syncLockKey(cacheKey), String(SYNC_BUILD_LOCK_MS)],
    );
    return (r.rowCount ?? 0) > 0;
  } catch (err) {
    console.error("[courseBuildStatus] sync lock failed:", err);
    return true;
  }
}

/** 동기 빌드 잠금을 푼다(성공·실패 모두). 실패해도 3분 뒤 자동 무효. */
export async function releaseSyncBuildLock(cacheKey: string): Promise<void> {
  try {
    await pool.query(`delete from place_candidate_cache where cache_key = $1`, [syncLockKey(cacheKey)]);
  } catch (err) {
    console.error("[courseBuildStatus] sync unlock failed:", err);
  }
}

function landmarkGuardKey(course: string, now: Date): string {
  return `course-landmark-guard:${ptDateString(now)}:${course.replace(/\|/g, "")}`;
}

/** 작업지시서 2026-12-18 — 대표 명소 0곳이라 저장을 거른 건을 코스별로 센다(health courseBuild.landmarkGuardSkippedToday). 기록 실패는 빌드를 막지 않는다. */
export async function recordLandmarkGuardSkip(course: string, now = new Date()): Promise<void> {
  await bumpKey(landmarkGuardKey(course, now), "landmark guard");
}

/** 지금 이 동기 빌드를 건너뛸지 DB 값으로 판단한다. */
export async function checkSyncBuildSkip(cacheKey: string, now = new Date()): Promise<SyncSkipReason | null> {
  const cooldownActive = await isSyncBuildCoolingDown(cacheKey);
  if (cooldownActive) return "cooldown";
  if (await isSyncBuiltToday(cacheKey, now)) return "repeat";
  const [syncUsedToday, textProLimit] = await Promise.all([readCounter(mapsRouteDayKey("text-pro", "course-sync", now)), todayLimitFor("text-pro", now).catch(() => null)]);
  return decideSyncBuildSkip({ cooldownActive, syncUsedToday, textProLimit });
}

/** 동기 빌드 결과를 남긴다(조합·방문 분류별 성공/실패). 실패면 쿨다운 행도 갱신한다. 기록 실패는 빌드를 막지 않는다. */
export async function recordSyncBuildResult(input: { course: string; cacheKey: string; visit: string; ok: boolean; reason?: string }, now = new Date()): Promise<void> {
  await bumpKey(syncByKey(input.course, input.visit, input.ok ? "ok" : "failed", now), "sync build");
  if (input.ok) {
    // 작업지시서 2026-12-18 — 성공해도 같은 조합은 오늘(PT) 다시 동기 빌드하지 않는다.
    try {
      await pool.query(
        `insert into place_candidate_cache (cache_key, payload) values ($1, $2::jsonb)
         on conflict (cache_key) do update set payload = excluded.payload, created_at = now()`,
        [syncDoneKey(input.cacheKey), JSON.stringify({ day: ptDateString(now) })],
      );
    } catch (err) {
      console.error("[courseBuildStatus] sync done record failed:", err);
    }
    return;
  }
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, $2::jsonb)
       on conflict (cache_key) do update set payload = excluded.payload, created_at = now()`,
      [syncFailKey(input.cacheKey), JSON.stringify({ reason: (input.reason ?? "unknown").slice(0, 120) })],
    );
  } catch (err) {
    console.error("[courseBuildStatus] sync fail record failed:", err);
  }
}

/** `{course}|{visit}|{ok|failed}` 행들을 조합·방문 분류별로 합쳐 총 횟수 순 상위 10개로 돌려준다. */
export function aggregateSyncBuilds(rows: Array<{ key: string; n: number }>): Array<{ course: string; visit: string; ok: number; failed: number }> {
  const map = new Map<string, { course: string; visit: string; ok: number; failed: number }>();
  for (const { key, n } of rows) {
    const parts = key.split("|");
    if (parts.length !== 3) continue;
    const [course, visit, outcome] = parts;
    const id = `${course}|${visit}`;
    const e = map.get(id) ?? { course, visit, ok: 0, failed: 0 };
    if (outcome === "ok") e.ok += n;
    else e.failed += n;
    map.set(id, e);
  }
  return [...map.values()].sort((a, b) => b.ok + b.failed - (a.ok + a.failed)).slice(0, 10);
}
