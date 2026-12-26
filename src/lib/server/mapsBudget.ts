import { AsyncLocalStorage } from "node:async_hooks";
import { pool } from "./db";
import { isBotUserAgent } from "@/lib/botUserAgent";
import { SEARCH_CALLERS, type SearchCaller } from "@/lib/searchCaller";

/**
 * Google Maps Platform 월 무료 한도 가드 — 작업지시서 2026-10-14 "긴급: #319 이후 Places 호출 비용 — 무료 한도 안으로 막는 가드" §2①②.
 * Places API (New)는 요청 필드 마스크에 따라 SKU 가 갈린다(rating · userRatingCount · priceLevel · 영업시간 · 리뷰 = Enterprise,
 * displayName · 주소 · 좌표 · 타입 · 사진 · googleMapsUri = Pro, id 만 = Essentials IDs Only). 호출 직전에 DB 카운터
 * (`maps-ops:{sku}:YYYY-MM`)를 +1 하고, 월 무료 한도의 90% 에 닿으면 그 SKU 호출을 하지 않는다 — 옛 값을 쓰는 게 아니라
 * 평점 없이(Enterprise → Pro 필드로 강등) 또는 해당 기능 없이(사진 플레이스홀더 · 지도 없음 · 경로 직선 추정) 보여준다.
 * 카운터는 달력 월 기준 추정치다(Google 청구 주기와 다를 수 있다). DB 오류면 막지 않는다(추정 불가 — 호출은 허용).
 * 한도를 임시로 바꾸려면 환경 변수 MAPS_BUDGET_OVERRIDE='{"text-enterprise":0}' (가드 테스트용).
 */
export type MapsSku =
  | "text-enterprise"
  | "text-pro"
  | "details-enterprise"
  | "details-pro"
  | "photos"
  | "static"
  | "routes";

/** 월 무료 한도(Google 가격표, 2026-10-08 갱신본) */
export const MAPS_FREE_LIMITS: Readonly<Record<MapsSku, number>> = {
  "text-enterprise": 1000,
  "text-pro": 5000,
  "details-enterprise": 1000,
  "details-pro": 5000,
  photos: 1000,
  static: 10000,
  routes: 10000,
};
/** 상한 = 무료 한도의 90% */
export const MAPS_BUDGET_RATIO = 0.9;

export function mapsBudgetLimit(sku: MapsSku): number {
  const raw = process.env.MAPS_BUDGET_OVERRIDE;
  if (raw) {
    try {
      const override = (JSON.parse(raw) as Partial<Record<MapsSku, number>>)[sku];
      if (typeof override === "number" && Number.isFinite(override) && override >= 0) return Math.floor(override);
    } catch {
      // 잘못된 JSON 은 무시한다(기본 한도)
    }
  }
  return Math.floor(MAPS_FREE_LIMITS[sku] * MAPS_BUDGET_RATIO);
}

// ------------------------------------------------------------------------------------------------
// 날짜 기준 = America/Los_Angeles — Google 의 하루(콘솔 SearchTextRequest per day 등)는 태평양 시간 자정(KST 16:00, 서머타임이 끝나면 17:00)에 리셋된다.
// 작업지시서 2026-10-16 "긴급(장애 원인 확정): 콘솔 하루 상한 100 소진 → 모든 Text Search 429" §2②. 일·월 카운터와 429 표시의 날짜가 모두 이 기준이다.
const PT_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
/** 태평양 시간 기준 날짜 `YYYY-MM-DD`. */
export function ptDateString(now = new Date()): string {
  return PT_DATE.format(now);
}

/** 다음 태평양 시간 자정(= 콘솔 일 상한 리셋) 시각. */
export function nextQuotaResetAt(now = new Date()): Date {
  const today = ptDateString(now);
  let t = now.getTime();
  // 1시간씩 올라가 날짜가 바뀌는 시간을 찾고, 그 직전 1시간 안에서 분 단위로 좁힌다.
  for (let i = 0; i < 26 && ptDateString(new Date(t)) === today; i++) t += 3600_000;
  t -= 3600_000;
  for (let i = 0; i < 61 && ptDateString(new Date(t)) === today; i++) t += 60_000;
  return new Date(t);
}
/** KST 표기 `YYYY-MM-DD HH:mm KST`. */
export function formatKst(d: Date): string {
  return `${new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ")} KST`;
}

export function mapsOpsKey(sku: MapsSku, now = new Date()): string {
  return `maps-ops:${sku}:${ptDateString(now).slice(0, 7)}`;
}

// ------------------------------------------------------------------------------------------------
// 일 단위 페이싱 · 호출 출처 — 작업지시서 2026-10-15 "긴급: 평점 검색(Enterprise) 하루 만에 243/900" §2①③.

/** 일 단위 페이싱을 거는 SKU — 평점(Enterprise)을 월중 내내 쓰도록 월 예산을 날짜에 나눠 쓴다. */
// text-pro 는 작업지시서 2026-10-20 "#331 검증" §2① — 코스 후보 검색이 Pro 로 옮겨 오면서 하루 300 이 이어지면 월 4,500 이 월말 전에 바닥난다(10/30 전후). Enterprise 와 같은 일 페이싱을 건다.
// photos 는 작업지시서 2026-11-22 "photos 호출 경로별 계측·일일 페이싱" — 새 글·코스 없이도 월 사용이 늘어(11/22 600/1000) 월 90% 에 닿아 남은 기간 사진이 모두 사라지는 걸 막는다.
export const PACED_SKUS: ReadonlySet<MapsSku> = new Set<MapsSku>(["text-enterprise", "details-enterprise", "text-pro", "photos"]);
/** 오늘 상한의 최소값 — 월 예산이 거의 바닥이어도 하루 이만큼은 쓴다. */
export const DAILY_PACING_MIN = 10;
/** 워밍 크론이 쓸 수 있는 오늘 상한의 비율 — 나머지는 사용자 요청용으로 남긴다. */
// 2026-12-02 0.5 → 0.75: 색인 코스 12개 워밍이 약 96~100회(9개에 72회 실측)라 72회 상한에서 도쿄·다낭·홍콩이 pacing 으로 건너뛰어졌다. 사용자 몫(오늘 상한 전체)·월 한도는 그대로다.
// 2026-12-13 0.75 → 0.5(동근님 직접 요청 · 지시서 warm-diet-user-search): 하루 2~3명이 보는 코스 때문에 몫을 거의 다 쓰던 것을 줄여 나머지 50% 를 이용자 장소 검색에 남긴다.
export const WARM_SHARE_OF_DAILY = 0.5;
/** 워밍·재생성이 오늘 쓸 수 있는 최대 호출 수 — 오늘 상한(limit)의 WARM_SHARE_OF_DAILY. */
export function warmCap(limit: number): number {
  return Math.floor(limit * WARM_SHARE_OF_DAILY);
}

/** "user"=사용자 요청 · "warm"=워밍 크론 · "rebuild"=사용자 방문이 응답 뒤에 일으킨 새 버전 재생성(작업지시서 2026-10-21 §2② — 하루 Pro 사용량을 출처별로 센다). */
export type MapsCallSource = "user" | "warm" | "rebuild";
/** 워밍·재생성은 오늘 상한의 일부(WARM_SHARE_OF_DAILY)까지만 쓴다 — 나머지는 사용자 요청 몫. */
export function isBackgroundSource(source: MapsCallSource | undefined): boolean {
  return source === "warm" || source === "rebuild";
}
const sourceContext = new AsyncLocalStorage<MapsCallSource>();
/** fn 안에서 일어나는 모든 Places/Maps 호출을 source 로 센다(워밍 크론은 "warm"). */
export function runWithMapsSource<T>(source: MapsCallSource, fn: () => Promise<T>): Promise<T> {
  return sourceContext.run(source, fn);
}

/**
 * 작업지시서 2026-12-08 "워밍 몫" §1-1 — fn 안에서 실제로 예약된(환불 제외) text-pro 호출 수를 tally.textPro 에 센다. 새 호출·DB 쓰기 없이 기존 예약 경로에서 메모리 값만 올린다.
 * AsyncLocalStorage 라 워밍이 지역을 병렬로 돌려도 코스별로 섞이지 않는다.
 */
export interface TextProTally {
  textPro: number;
}
const tallyContext = new AsyncLocalStorage<TextProTally>();
export function runWithTextProTally<T>(tally: TextProTally, fn: () => Promise<T>): Promise<T> {
  return tallyContext.run(tally, fn);
}
function tallyTextPro(sku: MapsSku, delta: 1 | -1): void {
  const t = tallyContext.getStore();
  if (t && sku === "text-pro") t.textPro = Math.max(0, t.textPro + delta);
}

const fullShareContext = new AsyncLocalStorage<boolean>();
/**
 * 작업지시서 2026-12-08 §1-1 — fn 안의 백그라운드(warm) 호출은 워밍 몫(WARM_SHARE_OF_DAILY) 대신 오늘 상한 100%까지 쓸 수 있다.
 * 저장본이 없는 색인 코스를 워밍할 때만 쓴다(그대로 두면 사용자 방문이 500/일시 화면을 받는다). 월 한도 가드·콘솔 하루 상한(90%)·429 표시는 그대로 적용된다.
 */
export function runWithFullWarmShare<T>(fn: () => Promise<T>): Promise<T> {
  return fullShareContext.run(true, fn);
}
/** 백그라운드 출처가 쓸 수 있는 하루 몫 — runWithFullWarmShare 안에서도 상한의 WARM_SHARE_OF_DAILY(50%)다(fullWarmCap). */
function backgroundCap(limit: number): number {
  return fullShareContext.getStore() ? fullWarmCap(limit) : warmCap(limit);
}
/** 작업지시서 2026-12-13 "계획 화면 해외 검색" §1-4④ — 전부 워밍이 써서 이용자 검색이 막히던 것을 막는다: full share 안에서도 하루 이만큼은 이용자용으로 남긴다. */
export const USER_MIN_RESERVE = 25;
/**
 * full share 의 워밍 상한 — 2026-12-13 지시서 warm-diet-user-search §1-2: 워밍은 full share 안에서도 오늘 상한의 50%(warmCap)까지만 쓴다.
 * 나머지 50% 는 이용자 몫이다(이전의 "상한 − USER_MIN_RESERVE" 는 이보다 커서 더 이상 쓰지 않는다).
 */
export function fullWarmCap(limit: number): number {
  return warmCap(limit);
}

/**
 * 작업지시서 2026-12-13 "계획 화면 해외 검색" §1-3 — 하루 몫이 차서 Google 을 부르지 않은 요청을 "결과 없음"과 구분한다.
 * runWithLimitTracker 안에서 markSearchLimited() 가 불리면 tracker.limited 가 true. 새 DB 쓰기 없이 메모리 값만 올린다.
 */
export interface LimitTracker {
  limited: boolean;
}
const limitContext = new AsyncLocalStorage<LimitTracker>();
export function runWithLimitTracker<T>(tracker: LimitTracker, fn: () => Promise<T>): Promise<T> {
  return limitContext.run(tracker, fn);
}
export function markSearchLimited(): void {
  const t = limitContext.getStore();
  if (t) t.limited = true;
}

/**
 * 사용자 출처("user") 호출의 경로 — 작업지시서 2026-11-03 "text-pro user 일일 상한 소진" §1①. health todayBySource 에 `user:{경로}` 로 나뉘어 나온다.
 *  search=/api/places/search(검색창·내 주변·장소 탐색) · spot-photo=/api/discover/spot-photo(명소 사진 조회) · course-sync=코스 페이지/API 가 직전 버전 없이 동기로 만든 후보 검색 ·
 *  pipeline=AutoPipeline 장소 매핑 · place-photo=/api/places/photo(검색 결과 photoName 으로 사진 조회, 작업지시서 2026-11-22) · other=경로 표시가 없는 호출.
 */
export type MapsUserRoute = "search" | "spot-photo" | "course-sync" | "pipeline" | "place-photo" | "other";
export const MAPS_USER_ROUTES: readonly MapsUserRoute[] = ["search", "spot-photo", "course-sync", "pipeline", "place-photo", "other"];
const routeContext = new AsyncLocalStorage<MapsUserRoute>();
/** fn 안의 사용자 출처 Places 호출을 route 로 센다(출처가 warm·rebuild 면 경로는 세지 않는다). */
export function runWithMapsRoute<T>(route: MapsUserRoute, fn: () => Promise<T>): Promise<T> {
  return routeContext.run(route, fn);
}
export function currentMapsRoute(): MapsUserRoute {
  return routeContext.getStore() ?? "other";
}
/** 사용자 출처 호출이면 경로별 카운터를 올리거나(+1) 되돌린다(-1). 백그라운드 출처는 세지 않는다. */
async function bumpRoute(name: MapsSku | MapsDailyAgg, delta: 1 | -1, now: Date): Promise<void> {
  if (currentMapsSource() === "user") await bump(mapsRouteDayKey(name, currentMapsRoute(), now), delta);
}

/**
 * photos 호출을 일으킨 화면 — 작업지시서 2026-11-22 §1②. 사진 URL 에 쿼리를 붙이면 CDN 캐시 키가 화면별로 갈라져 같은 장소가 화면 수만큼 다시 과금되므로,
 * 쿼리 대신 브라우저가 이미지 요청에 실어 보내는 Referer(페이지 경로)로 화면을 가른다. CDN 캐시 히트는 서버에 오지 않으므로 "실제로 과금된 호출"만 센다.
 */
export type PhotoScreen = "home" | "discover" | "scrapbook" | "course" | "planner" | "no-referer" | "other";
export const PHOTO_SCREENS: readonly PhotoScreen[] = ["home", "discover", "scrapbook", "course", "planner", "no-referer", "other"];
export function photoScreenFromReferer(referer: string | null | undefined): PhotoScreen {
  if (!referer) return "no-referer"; // 봇·직접 호출(작업지시서 2026-12-05 §1②)
  let path: string;
  try {
    path = new URL(referer).pathname;
  } catch {
    return "other";
  }
  if (path === "/") return "home";
  for (const s of ["discover", "scrapbook", "course", "planner"] as const) {
    if (path === `/${s}` || path.startsWith(`/${s}/`)) return s;
  }
  return "other";
}
const screenContext = new AsyncLocalStorage<PhotoScreen>();
/** fn 안의 photos 호출을 screen 별로 센다. */
export function runWithPhotoScreen<T>(screen: PhotoScreen, fn: () => Promise<T>): Promise<T> {
  return screenContext.run(screen, fn);
}
/** 화면별 오늘 photos 호출 수 키 — `/api/health` 의 maps.photosByScreenToday. */
export function photoScreenDayKey(screen: PhotoScreen, now = new Date()): string {
  return `maps-ops-day-screen:photos:${screen}:${ptDateString(now)}`;
}
async function bumpPhotoScreen(sku: MapsSku, delta: 1 | -1, now: Date): Promise<void> {
  if (sku === "photos" && currentMapsSource() === "user") await bump(photoScreenDayKey(screenContext.getStore() ?? "other", now), delta);
}

/**
 * 호출을 일으킨 요청이 사람인가 봇인가 — 작업지시서 2026-12-05 §1③. `isBotUserAgent`(코스 방문 집계와 같은 판별)로 라우트가 정한다.
 * 라우트가 표시하지 않은 사용자 호출(코스 동기 빌드·파이프라인 등)은 세지 않으므로 human+bot 은 user 합보다 작을 수 있다.
 */
export type MapsAudience = "human" | "bot";
export const MAPS_AUDIENCES: readonly MapsAudience[] = ["human", "bot"];
const audienceContext = new AsyncLocalStorage<MapsAudience>();
export function runWithMapsAudience<T>(userAgent: string | null | undefined, fn: () => Promise<T>): Promise<T> {
  return audienceContext.run(isBotUserAgent(userAgent) ? "bot" : "human", fn);
}
export function mapsAudienceDayKey(name: MapsSku, audience: MapsAudience, now = new Date()): string {
  return `maps-ops-day-aud:${name}:${audience}:${ptDateString(now)}`;
}
async function bumpAudience(sku: MapsSku, delta: 1 | -1, now: Date): Promise<void> {
  const aud = audienceContext.getStore();
  if (aud && currentMapsSource() === "user") await bump(mapsAudienceDayKey(sku, aud, now), delta);
}

/**
 * /api/places/search 호출자 종류(same-origin · cross-site · none)와 검색어 해시 — 작업지시서 2026-12-26. Google 을 실제로 부른(예약 성공) 호출만 센다.
 * 검색어 원문·IP 는 저장하지 않는다(서로 다른 검색어 수는 해시 키 존재 여부로만 센다). 계측 전용 — 호출을 막지 않는다.
 */
/** 요청 하나의 계측 상태 — textReserved: 이 요청에서 아직 되돌려지지 않은 text 예약 수, distinctCounted: 이 요청이 오늘 처음 본 검색어로 +1 했는지. */
interface SearchCallerState { caller: SearchCaller; queryHash: string | null; textReserved: number; distinctCounted: boolean }
const searchCallerContext = new AsyncLocalStorage<SearchCallerState>();
export function runWithSearchCaller<T>(info: { caller: SearchCaller; queryHash: string | null }, fn: () => Promise<T>): Promise<T> {
  return searchCallerContext.run({ ...info, textReserved: 0, distinctCounted: false }, fn);
}
export function searchCallerDayKey(sku: MapsSku, caller: SearchCaller, now = new Date()): string {
  return `maps-ops-day-caller:${sku}:${caller}:${ptDateString(now)}`;
}
export function searchDistinctDayKey(now = new Date()): string {
  return `maps-search-distinct:${ptDateString(now)}`;
}
export function searchQueryDayKey(hash: string, now = new Date()): string {
  return `maps-search-q:${ptDateString(now)}:${hash}`;
}
async function bumpSearchCaller(sku: MapsSku, delta: 1 | -1, now: Date): Promise<void> {
  const info = searchCallerContext.getStore();
  if (!info || currentMapsSource() !== "user") return;
  await bump(searchCallerDayKey(sku, info.caller, now), delta);
  if (!info.queryHash || (sku !== "text-pro" && sku !== "text-enterprise")) return;
  const markerKey = searchQueryDayKey(info.queryHash, now);
  if (delta === 1) {
    info.textReserved += 1;
    // 오늘 처음 보는 검색어면 서로 다른 검색어 수를 +1 (같은 요청이 text-pro·text-enterprise 를 둘 다 불러도 한 번만 센다).
    if (!info.distinctCounted) {
      const r = await pool.query(`insert into place_candidate_cache (cache_key, payload) values ($1, '{}'::jsonb) on conflict (cache_key) do nothing returning cache_key`, [markerKey]);
      if ((r.rows?.length ?? 0) > 0) {
        info.distinctCounted = true;
        await bump(searchDistinctDayKey(now), 1);
      }
    }
    return;
  }
  // 되돌림(Google 실패 → settleGuarded): 이 요청의 text 예약이 모두 되돌려졌고 이 요청이 +1 했던 검색어면 표식·건수도 되돌린다(Codex #822 P2).
  info.textReserved = Math.max(0, info.textReserved - 1);
  if (info.textReserved === 0 && info.distinctCounted) {
    info.distinctCounted = false;
    await pool.query(`delete from place_candidate_cache where cache_key = $1`, [markerKey]);
    await bump(searchDistinctDayKey(now), -1);
  }
}

/** 지금 호출의 출처(워밍 크론이면 "warm", 그 밖엔 "user"). */
export function currentMapsSource(): MapsCallSource {
  return sourceContext.getStore() ?? "user";
}

// 콘솔 하루 상한 집계 — Text Search 는 SKU(Enterprise/Pro/IDs Only)와 상관없이 같은 `SearchTextRequest per day` 를, Place Details 는 `GetPlaceRequest per day` 를 나눠 쓴다.
export type MapsDailyAgg = "text-search-all" | "get-place-all";
const AGG_ENV: Record<MapsDailyAgg, string> = { "text-search-all": "GOOGLE_TEXT_SEARCH_DAILY_QUOTA", "get-place-all": "GOOGLE_GET_PLACE_DAILY_QUOTA" };
const AGG_DEFAULT_QUOTA = 100; // 콘솔 값(2026-10-14 동근님이 100 으로 낮춤) — 콘솔을 바꾸면 환경 변수를 같이 바꾼다
export function aggFor(sku: MapsSku): MapsDailyAgg | null {
  if (sku === "text-enterprise" || sku === "text-pro") return "text-search-all";
  if (sku === "details-enterprise" || sku === "details-pro") return "get-place-all";
  return null;
}
export function aggForKind(kind: "text" | "details"): MapsDailyAgg {
  return kind === "text" ? "text-search-all" : "get-place-all";
}
/** 콘솔 하루 상한(환경 변수, 기본 100). */
export function aggQuota(agg: MapsDailyAgg): number {
  const n = Number(process.env[AGG_ENV[agg]]);
  return Number.isFinite(n) && n >= 0 && process.env[AGG_ENV[agg]] != null && process.env[AGG_ENV[agg]] !== "" ? Math.floor(n) : AGG_DEFAULT_QUOTA;
}
/** 가드 상한 = 콘솔 상한 × 0.9 (MAPS_BUDGET_OVERRIDE 로 덮어쓸 수 있다). */
export function aggLimit(agg: MapsDailyAgg): number {
  const raw = process.env.MAPS_BUDGET_OVERRIDE;
  if (raw) {
    try {
      const override = (JSON.parse(raw) as Record<string, unknown>)[agg];
      if (typeof override === "number" && Number.isFinite(override) && override >= 0) return Math.floor(override);
    } catch {
      // 잘못된 JSON 은 무시한다
    }
  }
  return Math.floor(aggQuota(agg) * MAPS_BUDGET_RATIO);
}

type CounterName = MapsSku | MapsDailyAgg;
export function mapsDayKey(name: CounterName, now = new Date()): string {
  return `maps-ops-day:${name}:${ptDateString(now)}`;
}
/** 출처별 오늘 호출 수(페이싱 SKU) — `/api/health` 의 todayBySource. */
export function mapsSourceDayKey(name: MapsSku | MapsDailyAgg, source: MapsCallSource, now = new Date()): string {
  return `maps-ops-day-src:${name}:${source}:${ptDateString(now)}`;
}
/** 오늘 워밍 + 재생성이 쓴 호출 수(없으면 0, 조회 실패면 null). 워밍·재생성 몫(WARM_SHARE_OF_DAILY)은 사용자 사용분과 섞지 않고 이 값만으로 센다 — 작업지시서 2026-10-22 "#336 검증" §2①. */
export async function readBackgroundToday(name: MapsSku | MapsDailyAgg, now = new Date()): Promise<number | null> {
  const [w, r] = await Promise.all([readCounter(mapsSourceDayKey(name, "warm", now)), readCounter(mapsSourceDayKey(name, "rebuild", now))]);
  return w == null || r == null ? null : w + r;
}
/** 사용자 출처 호출의 경로별 오늘 호출 수(페이싱 SKU) — `/api/health` 의 todayBySource["user:search"] 등. */
export function mapsRouteDayKey(name: MapsSku | MapsDailyAgg, route: MapsUserRoute, now = new Date()): string {
  return `maps-ops-day-route:${name}:${route}:${ptDateString(now)}`;
}
export function mapsQuota429Key(name: CounterName, now = new Date()): string {
  return `maps-429:${name}:${ptDateString(now)}`;
}

/** 오늘을 포함해 이번 달(태평양 시간 달력)에 남은 날 수. */
export function daysRemainingInMonth(now = new Date()): number {
  const [y, m, d] = ptDateString(now).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return last - d + 1;
}

/**
 * 오늘 상한 = floor((월 상한 − 오늘 이전까지의 이번 달 사용) / 남은 날수), 최소 DAILY_PACING_MIN.
 * 예: 10/15 → (900 − 243) / 17 ≈ 38.
 */
export function dailyPacingLimit(monthLimit: number, usedBeforeToday: number, daysRemaining: number): number {
  return Math.max(DAILY_PACING_MIN, Math.floor((monthLimit - usedBeforeToday) / Math.max(1, daysRemaining)));
}

export async function readCounter(key: string): Promise<number | null> {
  try {
    const r = await pool.query<{ n: number | null }>(`select (payload->>'count')::int as n from place_candidate_cache where cache_key = $1`, [key]);
    return r.rows[0]?.n ?? 0;
  } catch (err) {
    console.error("[mapsBudget] read failed:", err);
    return null;
  }
}

/** 이번 달 호출 수(없으면 0, 조회 실패면 null). */
export async function readMapsOps(sku: MapsSku, now = new Date()): Promise<number | null> {
  return readCounter(mapsOpsKey(sku, now));
}

/** 오늘 호출 수(없으면 0, 조회 실패면 null). */
export async function readMapsOpsToday(sku: MapsSku, now = new Date()): Promise<number | null> {
  return readCounter(mapsDayKey(sku, now));
}

/** 오늘 이 SKU 의 상한(페이싱 SKU 만; 그 외는 null). 월 한도가 0 이면 0. */
export async function todayLimitFor(sku: MapsSku, now = new Date()): Promise<number | null> {
  if (!PACED_SKUS.has(sku)) return null;
  const monthLimit = mapsBudgetLimit(sku);
  if (monthLimit <= 0) return 0;
  const [month, today] = await Promise.all([readMapsOps(sku, now), readMapsOpsToday(sku, now)]);
  if (month == null) return null;
  return dailyPacingLimit(monthLimit, month - (today ?? 0), daysRemainingInMonth(now));
}

/** 이용자 보장 몫 — 오늘 사용자 사용분(총 − 백그라운드)이 상한−워밍 몫 안인가. 읽기 실패(null)면 보장 몫 없음으로 본다. */
async function userShareOpen(sku: MapsSku, today: number, todayLimit: number, now: Date): Promise<boolean> {
  const bgUsed = (await readBackgroundToday(sku, now)) ?? 0;
  return today - bgUsed < todayLimit - warmCap(todayLimit);
}

/**
 * 예약 없이 "지금 이 SKU 를 더 쓸 여유가 있는가"만 본다(작업지시서 2026-11-24 #388).
 * 월 한도·오늘 페이싱 상한에 이미 닿았을 때만 false. 숫자를 못 읽으면(DB 장애) 기존 동작 유지를 위해 true.
 * 호출 직전 가드(reserveMapsOp)를 대체하지 않는다 — 앞선 비싼 호출(검색)을 헛되이 쓰지 않으려는 사전 확인용.
 */
export async function hasMapsHeadroom(sku: MapsSku, now = new Date()): Promise<boolean> {
  const limit = mapsBudgetLimit(sku);
  if (limit <= 0) return false;
  const [month, today] = await Promise.all([readMapsOps(sku, now), readMapsOpsToday(sku, now)]);
  if (month == null) return true;
  if (month >= limit) return false;
  if (PACED_SKUS.has(sku) && today != null) {
    const todayLimit = dailyPacingLimit(limit, month - today, daysRemainingInMonth(now));
    if (today < todayLimit) return true;
    return isBackgroundSource(currentMapsSource()) ? false : userShareOpen(sku, today, todayLimit, now);
  }
  return true;
}

async function bump(key: string, delta: 1 | -1): Promise<void> {
  await pool.query(
    `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', greatest($2::int, 0)))
     on conflict (cache_key) do update
       set payload = jsonb_build_object('count', greatest(coalesce((place_candidate_cache.payload->>'count')::int, 0) + $2::int, 0)), created_at = now()`,
    [key, delta],
  );
}

/**
 * 호출 직전에 부른다. 거절 사유 세 가지:
 *  ① quota429 — 오늘 Google 이 이 SKU 를 429(RESOURCE_EXHAUSTED, 콘솔 하루 상한 도달)로 거절했다 → 그날 남은 호출 skip
 *  ② pacing — (Enterprise) 오늘 상한을 넘었다. 사용자 요청은 오늘 상한까지, 워밍 크론은 오늘 상한의 50%까지(WARM_SHARE_OF_DAILY)
 *  ③ 월 한도(무료 한도의 90%)
 * 허용이면 월·일 카운터를 +1 한다 — Google 이 실제로 처리하지 못한 호출(429/5xx/타임아웃)은 settleGuarded 가 되돌린다.
 * 거절하면 로그 `[mapsBudget] sku= count= limit= action=skip|pacing|quota429`.
 */
export async function reserveMapsOp(sku: MapsSku, now = new Date()): Promise<{ allowed: boolean; count: number | null; limit: number }> {
  const limit = mapsBudgetLimit(sku);
  if (limit <= 0) {
    console.warn(`[mapsBudget] sku=${sku} count=0 limit=0 action=skip`);
    return { allowed: false, count: 0, limit };
  }
  const agg = aggFor(sku);
  let aggReserved = false;
  try {
    // ① 오늘 Google 이 429 로 거절했다 — Text Search/Get Place 는 SKU 와 무관하게 같은 콘솔 상한이라 집계 키로 표시한다
    if (((await readCounter(mapsQuota429Key(agg ?? sku, now))) ?? 0) > 0) {
      console.warn(`[mapsBudget] sku=${sku} count=? limit=${limit} action=quota429`);
      return { allowed: false, count: null, limit };
    }
    // ② 일 단위 페이싱(PACED_SKUS — Enterprise 두 SKU + text-pro)
    if (PACED_SKUS.has(sku)) {
      const [month, today] = await Promise.all([readMapsOps(sku, now), readMapsOpsToday(sku, now)]);
      if (month != null && today != null) {
        const todayLimit = dailyPacingLimit(limit, month - today, daysRemainingInMonth(now));
        // 워밍·재생성은 자기 사용분(warm+rebuild)이 오늘 상한의 WARM_SHARE_OF_DAILY 안일 때만, 사용자는 총 사용이 오늘 상한 안일 때만 — 사용자 요청이 먼저 쌓여도 백그라운드 몫은 그대로 남는다.
        const bg = isBackgroundSource(sourceContext.getStore());
        const bgUsed = bg ? ((await readBackgroundToday(sku, now)) ?? 0) : 0;
        const cap = bg ? backgroundCap(todayLimit) : todayLimit;
        // 사용자: 총 사용이 오늘 상한 안이거나, 워밍이 먼저 몫을 다 써도 이용자 사용분이 보장 몫(상한−워밍 몫) 안이면 허용한다(2026-12-13 user-share-now).
        // 그날 총 사용량이 todayLimit 을 넘을 수 있지만 다음 날 페이싱이 남은 월 예산으로 자동 조정되고, 월 한도(④)·콘솔 하루 상한(③)·429(①)가 무료 한도를 지킨다.
        const userAllowed = bg ? false : today < todayLimit || (await userShareOpen(sku, today, todayLimit, now));
        if (bg ? (bgUsed >= cap || today >= todayLimit) : !userAllowed) {
          console.warn(`[mapsBudget] sku=${sku} today=${today} bgUsed=${bgUsed} todayLimit=${todayLimit} cap=${cap} source=${sourceContext.getStore() ?? "user"} action=pacing`);
          return { allowed: false, count: month, limit };
        }
      }
    }
    // ③ 콘솔 하루 상한(SKU 합산) — 상한×0.9 에 닿으면 429 를 맞기 전에 멈춘다. 워밍은 그 절반까지만.
    if (agg && !(await reserveAggregate(agg, now))) return { allowed: false, count: null, limit };
    aggReserved = agg != null;
    // ④ 월 한도
    const r = await pool.query<{ n: number }>(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()
         where coalesce((place_candidate_cache.payload->>'count')::int, 0) < $2
       returning (payload->>'count')::int as n`,
      [mapsOpsKey(sku, now), limit],
    );
    if (r.rows.length > 0) {
      await bump(mapsDayKey(sku, now), 1);
      if (PACED_SKUS.has(sku)) {
        await bump(mapsSourceDayKey(sku, currentMapsSource(), now), 1);
        await bumpRoute(sku, 1, now);
        await bumpAudience(sku, 1, now);
        await bumpSearchCaller(sku, 1, now);
      }
      await bumpPhotoScreen(sku, 1, now);
      tallyTextPro(sku, 1);
      return { allowed: true, count: r.rows[0].n, limit };
    }
    if (aggReserved && agg) {
      await bump(mapsDayKey(agg, now), -1); // 월 한도에서 막혔으니 집계 예약을 되돌린다
      if (isBackgroundSource(currentMapsSource())) await bump(mapsSourceDayKey(agg, currentMapsSource(), now), -1);
    }
    const count = await readMapsOps(sku, now);
    console.warn(`[mapsBudget] sku=${sku} count=${count ?? "?"} limit=${limit} action=skip`);
    return { allowed: false, count, limit };
  } catch (err) {
    console.error("[mapsBudget] reserve failed:", err);
    return { allowed: true, count: null, limit };
  }
}

/**
 * 콘솔 하루 상한 집계(text-search-all · get-place-all)를 예약한다 — 한도(상한×0.9, 워밍은 절반)에 닿았거나 오늘 429 표시가 있으면 false.
 * IDs Only 호출도 같은 콘솔 상한을 쓰므로 SKU 가드를 거치지 않는 호출은 이 함수만 부른다.
 */
export async function reserveAggregate(agg: MapsDailyAgg, now = new Date()): Promise<boolean> {
  const limit = aggLimit(agg);
  if (limit <= 0) {
    console.warn(`[mapsBudget] agg=${agg} count=0 limit=0 action=skip`);
    return false;
  }
  try {
    if (((await readCounter(mapsQuota429Key(agg, now))) ?? 0) > 0) {
      console.warn(`[mapsBudget] agg=${agg} limit=${limit} action=quota429`);
      return false;
    }
    const bgSource = isBackgroundSource(sourceContext.getStore());
    const bgCap = backgroundCap(limit);
    if (bgSource && ((await readBackgroundToday(agg, now)) ?? 0) >= bgCap) {
      console.warn(`[mapsBudget] agg=${agg} limit=${limit} bgCap=${bgCap} source=${sourceContext.getStore()} action=skip (워밍·재생성 몫)`);
      return false;
    }
    const cap = limit; // 총 사용은 상한까지 — 백그라운드 몫은 위에서 자기 사용분만으로 따로 막았다
    const r = await pool.query<{ n: number }>(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update
         set payload = jsonb_build_object('count', coalesce((place_candidate_cache.payload->>'count')::int, 0) + 1), created_at = now()
         where coalesce((place_candidate_cache.payload->>'count')::int, 0) < $2
       returning (payload->>'count')::int as n`,
      [mapsDayKey(agg, now), Math.max(cap, 0)],
    );
    if (r.rows.length > 0 && cap > 0) {
      if (bgSource) await bump(mapsSourceDayKey(agg, currentMapsSource(), now), 1);
      return true;
    }
    console.warn(`[mapsBudget] agg=${agg} limit=${limit} cap=${cap} source=${sourceContext.getStore() ?? "user"} action=skip (콘솔 하루 상한 ${aggQuota(agg)} 의 90%)`);
    return false;
  } catch (err) {
    console.error("[mapsBudget] reserveAggregate failed:", err);
    return true;
  }
}

/** 예약했지만 Google 이 처리하지 않은 호출(429/5xx/타임아웃)의 카운트를 되돌린다. */
export async function releaseMapsOp(sku: MapsSku, now = new Date()): Promise<void> {
  tallyTextPro(sku, -1);
  try {
    await bump(mapsOpsKey(sku, now), -1);
    await bump(mapsDayKey(sku, now), -1);
    if (PACED_SKUS.has(sku)) {
      await bump(mapsSourceDayKey(sku, currentMapsSource(), now), -1);
      await bumpRoute(sku, -1, now);
      await bumpAudience(sku, -1, now);
      await bumpSearchCaller(sku, -1, now);
    }
    await bumpPhotoScreen(sku, -1, now);
    const agg = aggFor(sku);
    if (agg) {
      await bump(mapsDayKey(agg, now), -1);
      if (isBackgroundSource(currentMapsSource())) await bump(mapsSourceDayKey(agg, currentMapsSource(), now), -1);
    }
  } catch (err) {
    console.error("[mapsBudget] release failed:", err);
  }
}

/** Google 이 429 로 거절 = 콘솔 하루 상한 도달 → 오늘(태평양 시간) 남은 호출을 skip 하도록 표시한다. Text Search/Get Place 는 집계 키에 표시한다. */
export async function markQuota429(target: MapsSku | MapsDailyAgg, now = new Date()): Promise<void> {
  const name: CounterName = (target in AGG_ENV ? target : aggFor(target as MapsSku) ?? target) as CounterName;
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, jsonb_build_object('count', 1))
       on conflict (cache_key) do update set created_at = now()`,
      [mapsQuota429Key(name, now)],
    );
    console.warn(`[mapsBudget] name=${name} action=quota429-mark (Google 429 RESOURCE_EXHAUSTED — 태평양 시간 자정(${formatKst(nextQuotaResetAt(now))})까지 남은 호출 skip)`);
  } catch (err) {
    console.error("[mapsBudget] mark429 failed:", err);
  }
}

/**
 * 가드를 통과한 호출의 결과를 정산한다 — status 가 200 대(처리됨)면 그대로 두고, 429 면 오늘 상한 도달로 표시하고 되돌리며,
 * 그 밖의 실패(5xx · 타임아웃 = null)는 되돌리기만 한다. 4xx(400/403/404)도 Google 이 과금하지 않으므로 되돌린다.
 * IDs Only 호출(sku 없음, ids=true)은 콘솔 하루 상한 집계만 정산한다.
 */
export async function settleGuarded(guarded: { sku?: MapsSku; ids?: boolean; kind?: PlacesCallKind } | null, status: number | null, now = new Date()): Promise<void> {
  if (!guarded) return;
  if (status != null && status >= 200 && status < 300) return;
  if (guarded.sku) {
    if (status === 429) await markQuota429(guarded.sku, now);
    await releaseMapsOp(guarded.sku, now);
    return;
  }
  if (guarded.ids && guarded.kind) {
    const agg = aggForKind(guarded.kind);
    if (status === 429) await markQuota429(agg, now);
    try {
      await bump(mapsDayKey(agg, now), -1);
      if (isBackgroundSource(currentMapsSource())) await bump(mapsSourceDayKey(agg, currentMapsSource(), now), -1);
    } catch (err) {
      console.error("[mapsBudget] release failed:", err);
    }
  }
}

/**
 * 지금 이 SKU 호출이 막혀 있는가(읽기 전용) — 월 한도 도달 · 오늘 페이싱 상한 도달 · 오늘 Google 429 표시 중 하나. 조회 실패면 false.
 * 이때 만든 코스는 평점 없이(강등) 나가므로 "평점 없는 코스"(ratingsUnavailable)로 표시하고, 평점 보강 결과(null)를 캐시하지 않는 데 쓴다.
 */
export async function isMapsThrottled(sku: MapsSku, now = new Date()): Promise<boolean> {
  const limit = mapsBudgetLimit(sku);
  if (limit <= 0) return true;
  try {
    const agg = aggFor(sku);
    if (((await readCounter(mapsQuota429Key(agg ?? sku, now))) ?? 0) > 0) return true;
    if (agg) {
      const aggToday = await readCounter(mapsDayKey(agg, now));
      if (aggToday != null && aggToday >= aggLimit(agg)) return true;
      if (isBackgroundSource(currentMapsSource())) {
        const aggBg = await readBackgroundToday(agg, now);
        if (aggBg != null && aggBg >= backgroundCap(aggLimit(agg))) return true;
      }
    }
    const month = await readMapsOps(sku, now);
    if (month != null && month >= limit) return true;
    if (PACED_SKUS.has(sku)) {
      const today = await readMapsOpsToday(sku, now);
      if (month != null && today != null) {
        const todayLimit = dailyPacingLimit(limit, month - today, daysRemainingInMonth(now));
        if (today >= todayLimit && (isBackgroundSource(currentMapsSource()) || !(await userShareOpen(sku, today, todayLimit, now)))) return true;
        if (isBackgroundSource(currentMapsSource())) {
          const bgUsed = await readBackgroundToday(sku, now);
          return bgUsed != null && bgUsed >= backgroundCap(todayLimit);
        }
        return false;
      }
    }
  } catch {
    // 조회 실패는 막힌 것으로 보지 않는다
  }
  return false;
}

/** 지금 막혀 있는 SKU 이름들(읽기 전용) — 워밍 실패 원인을 health 에 남기는 진단용. */
export async function throttledSkus(now = new Date()): Promise<MapsSku[]> {
  const skus: MapsSku[] = ["text-enterprise", "text-pro", "details-enterprise", "photos"];
  const flags = await Promise.all(skus.map((s) => isMapsThrottled(s, now)));
  return skus.filter((_, i) => flags[i]);
}

/** 이번 달 호출 수를 올리지 않고 한도에 닿았는가(읽기 전용). 조회 실패면 false. */
export async function isMapsBudgetExhausted(sku: MapsSku, now = new Date()): Promise<boolean> {
  const limit = mapsBudgetLimit(sku);
  if (limit <= 0) return true;
  const count = await readMapsOps(sku, now);
  return count != null && count >= limit;
}

export interface MapsSkuUsage {
  /** 페이싱 SKU 의 오늘 호출 수를 출처별로(user · warm · rebuild) — 봇 요청은 호출을 일으키지 않으므로 항목이 없다(작업지시서 2026-10-21 §2②). */
  todayBySource?: Partial<Record<MapsCallSource | `user:${MapsUserRoute}`, number | null>>;
  /** 같은 사용자 호출을 사람/봇으로 나눈 오늘 호출 수(페이싱 SKU, 라우트가 표시한 호출만). */
  todayByAudience?: Record<MapsAudience, number | null>;
  /** /api/places/search 에서 Google 을 부른 오늘 호출을 호출자 종류별로(페이싱 SKU) — 계측 전용. */
  searchCallersToday?: Record<SearchCaller, number | null>;
  count: number | null;
  limit: number;
  freeLimit: number;
  todayCount: number | null;
  todayLimit: number | null;
}
export interface MapsDailyUsage {
  todayCount: number | null;
  /** 가드 상한(콘솔 상한 × 0.9) */
  todayLimit: number;
  /** 콘솔 하루 상한(환경 변수 GOOGLE_*_DAILY_QUOTA, 기본 100) */
  quota: number;
  /** 오늘 Google 이 429 로 거절했는가(켜지면 리셋까지 호출 skip) */
  quota429: boolean;
  /** 다음 리셋(태평양 시간 자정) — ISO, KST 표기 */
  quotaResetAt: string;
  quotaResetAtKst: string;
}
export type MapsUsage = Record<MapsSku, MapsSkuUsage> & {
  textSearchAll: MapsDailyUsage;
  getPlaceAll: MapsDailyUsage;
  /** 오늘 화면별 photos 호출 수(사용자 출처, 과금된 호출만 — CDN 캐시 히트 제외). 화면은 Referer 경로로 가른다. */
  photosByScreenToday: Record<PhotoScreen, number | null>;
  /** 오늘 Google 을 부른 검색의 서로 다른 검색어 수(원문은 저장하지 않는다). */
  searchDistinctQueriesToday: number | null;
};

async function dailyUsage(agg: MapsDailyAgg, now: Date): Promise<MapsDailyUsage> {
  const [todayCount, flag] = await Promise.all([readCounter(mapsDayKey(agg, now)), readCounter(mapsQuota429Key(agg, now))]);
  const reset = nextQuotaResetAt(now);
  return { todayCount, todayLimit: aggLimit(agg), quota: aggQuota(agg), quota429: (flag ?? 0) > 0, quotaResetAt: reset.toISOString(), quotaResetAtKst: formatKst(reset) };
}

/** SKU 별 이번 달 사용량·상한, (페이싱 SKU 는) 오늘 사용량·오늘 상한, 콘솔 하루 상한 집계(textSearchAll · getPlaceAll) — /api/health. */
export async function getMapsUsage(now = new Date()): Promise<MapsUsage> {
  const skus = Object.keys(MAPS_FREE_LIMITS) as MapsSku[];
  const rows = await Promise.all(
    skus.map(async (s) => {
      const [count, todayCount, todayLimit] = await Promise.all([readMapsOps(s, now), readMapsOpsToday(s, now), todayLimitFor(s, now)]);
      const bySource = PACED_SKUS.has(s)
        ? await Promise.all([
            ...(["user", "warm", "rebuild"] as const).map(async (src) => [src, await readCounter(mapsSourceDayKey(s, src, now))] as const),
            // 사용자 출처를 경로별로 쪼갠 값 — user 는 전체 합이고, 경로 표시가 생기기 전에 쌓인 호출은 user 에만 있다.
            ...MAPS_USER_ROUTES.map(async (r) => [`user:${r}` as const, await readCounter(mapsRouteDayKey(s, r, now))] as const),
          ])
        : null;
      return {
        count,
        limit: mapsBudgetLimit(s),
        freeLimit: MAPS_FREE_LIMITS[s],
        todayCount,
        todayLimit,
        ...(bySource ? { todayByAudience: Object.fromEntries(await Promise.all(MAPS_AUDIENCES.map(async (a) => [a, await readCounter(mapsAudienceDayKey(s, a, now))] as const))) as Record<MapsAudience, number | null> } : {}),
        ...(bySource ? { searchCallersToday: Object.fromEntries(await Promise.all(SEARCH_CALLERS.map(async (c) => [c, await readCounter(searchCallerDayKey(s, c, now))] as const))) as Record<SearchCaller, number | null> } : {}),
        ...(bySource ? { todayBySource: Object.fromEntries(bySource) as NonNullable<MapsSkuUsage["todayBySource"]> } : {}),
      };
    }),
  );
  const [textSearchAll, getPlaceAll] = await Promise.all([dailyUsage("text-search-all", now), dailyUsage("get-place-all", now)]);
  const screens = await Promise.all(PHOTO_SCREENS.map(async (sc) => [sc, await readCounter(photoScreenDayKey(sc, now))] as const));
  return {
    ...(Object.fromEntries(skus.map((s, i) => [s, rows[i]])) as Record<MapsSku, MapsSkuUsage>),
    textSearchAll,
    getPlaceAll,
    photosByScreenToday: Object.fromEntries(screens) as Record<PhotoScreen, number | null>,
    searchDistinctQueriesToday: await readCounter(searchDistinctDayKey(now)),
  };
}

// ------------------------------------------------------------------------------------------------
// 필드 마스크 → SKU

/** Enterprise 필드(평점 · 리뷰 수 · 가격대 · 영업시간 · 리뷰 · 연락처/웹사이트). 이 중 하나라도 있으면 Enterprise. */
const ENTERPRISE_FIELD = /(^|[.,])(rating|userRatingCount|priceLevel|priceRange|regularOpeningHours|currentOpeningHours|reviews|websiteUri|nationalPhoneNumber|internationalPhoneNumber)\b/;
const IDS_ONLY_FIELD = /^(places\.)?(id|name)$/;

export type PlacesCallKind = "text" | "details";

/** 필드 마스크의 SKU 등급 — "ids"(무료·무제한) · "pro" · "enterprise". */
export function placesFieldTier(mask: string): "ids" | "pro" | "enterprise" {
  if (ENTERPRISE_FIELD.test(mask)) return "enterprise";
  const fields = mask.split(",").map((f) => f.trim()).filter(Boolean);
  // nextPageToken 은 응답 페이징 필드라 등급에 영향을 주지 않는다.
  const rest = fields.filter((f) => f !== "nextPageToken");
  return rest.every((f) => IDS_ONLY_FIELD.test(f)) ? "ids" : "pro";
}

/** Enterprise 필드를 뺀 마스크(평점 없이 보여주는 강등). */
export function stripEnterpriseFields(mask: string): string {
  return mask
    .split(",")
    .map((f) => f.trim())
    .filter((f) => f && !ENTERPRISE_FIELD.test(f))
    .join(",");
}

/**
 * Places 호출 한 건에 쓸 필드 마스크를 정한다 — 한도 안이면 요청한 마스크 그대로, Enterprise 한도에 닿았으면 평점 등을 뺀 Pro 마스크로
 * 강등, 그것도 한도에 닿았으면 null(호출하지 않는다). 반환의 `degraded` 가 true 면 평점 없이 받는 중이다.
 */
export async function chooseGuardedMask(
  kind: PlacesCallKind,
  mask: string,
): Promise<{ mask: string; degraded: boolean; sku?: MapsSku; ids?: boolean; kind: PlacesCallKind } | null> {
  const tier = placesFieldTier(mask);
  const enterpriseSku: MapsSku = kind === "text" ? "text-enterprise" : "details-enterprise";
  const proSku: MapsSku = kind === "text" ? "text-pro" : "details-pro";
  // IDs Only 는 SKU 요금은 무료지만 콘솔 하루 상한(SearchTextRequest/GetPlaceRequest per day)은 똑같이 쓴다 — 집계 예약만 한다.
  const idsChoice = async (m: string, degraded: boolean) => ((await reserveAggregate(aggForKind(kind))) ? { mask: m, degraded, ids: true, kind } : null);
  if (tier === "ids") return idsChoice(mask, false);
  if (tier === "enterprise") {
    if ((await reserveMapsOp(enterpriseSku)).allowed) return { mask, degraded: false, sku: enterpriseSku, kind };
    const stripped = stripEnterpriseFields(mask);
    if (!stripped) return null;
    const strippedTier = placesFieldTier(stripped);
    if (strippedTier === "ids") return idsChoice(stripped, true);
    return (await reserveMapsOp(proSku)).allowed ? { mask: stripped, degraded: true, sku: proSku, kind } : null;
  }
  return (await reserveMapsOp(proSku)).allowed ? { mask, degraded: false, sku: proSku, kind } : null;
}
