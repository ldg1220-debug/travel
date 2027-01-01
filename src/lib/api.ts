import type { CourseSnapshot, ItineraryItem, Place, Region } from "./types";
import type { CuisineTag, DiscoverBundle, DiscoverScope, DiscoverSpot, DiscoverRoute, PlaceCategoryTag, RegionNode, Season } from "./discoverData";
import type { CommunityVisibility } from "./community";

export async function fetchTrendingPlaces(region: Region): Promise<Place[]> {
  const res = await fetch(`/api/trends?region=${region}`);
  if (!res.ok) throw new Error("Failed to load trending places");
  const data = (await res.json()) as { places: Place[] };
  return data.places;
}

export async function searchPlaces(region: Region, query: string): Promise<Place[]> {
  return (await searchPlacesWithNotice(region, query)).places;
}

/** searchPlaces + 한도 소진 표시(`limited`) — 하루 몫이 차서 빈 결과일 때 "결과 없음" 대신 안내 문구를 보이게 한다. */
export async function searchPlacesWithNotice(region: Region, query: string): Promise<{ places: Place[]; limited?: boolean; quotaResetAt?: string; source?: string }> {
  if (!query.trim()) return { places: [] };
  const res = await fetch(`/api/places/search?region=${region}&q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error("Search failed");
  return (await res.json()) as { places: Place[]; limited?: boolean; quotaResetAt?: string; source?: string };
}

/** Loose category hint for /api/places/search's query-expansion — best-effort, not an exact match to /discover's own tag set. */
function placesSearchCategory(tag?: string): string | undefined {
  if (tag === "관광지" || tag === "테마파크") return "attraction";
  if (tag === "음식점" || tag === "술집") return "restaurant";
  if (tag === "숙소") return "lodging";
  return undefined;
}

/**
 * Real, live place search backing /discover's "실시간 검색 결과" — hits the
 * same Google Places Text Search (overseas) / Kakao Local keyword search
 * (domestic) already used by /planner's sidebar, so an arbitrary real store
 * name (not just /discover's own curated seed list) can actually be found,
 * with real ratings where the underlying API provides them. Never throws:
 * missing API keys, a live-API error, or a network failure all just mean
 * "no live results this time" rather than breaking the rest of the search
 * page, since /discover's curated results are still shown regardless.
 */
export interface LivePlaceSearchResult {
  places: Place[];
  /** Present only when the server found a genuine Google `nextPageToken` — pass it back in to fetch the next batch ("더 보기"). Undefined means there's nothing more to fetch. */
  nextPageToken?: string;
  /** 하루 몫이 차서 Google 을 부르지 않은 빈 결과 — "결과 없음" 대신 안내 문구를 보여 준다(`quotaResetAt` = 리셋 시각 ISO). */
  limited?: boolean;
  quotaResetAt?: string;
}

export async function fetchLivePlaceSearch(
  scope: DiscoverScope,
  query: string,
  tag?: string,
  /** Set only when the user explicitly asked for "내 주변순" — resolved client-side via the browser's Geolocation API and forwarded as-is, never stored. */
  userLocation?: { lat: number; lng: number } | null,
  /** Set only for a "더 보기" continuation — the previous response's `nextPageToken`. */
  pageToken?: string,
  /** `true` 면 현지어 이름(`nativeName`) 조회까지 요청한다(`native=1`, text-pro 1회 추가). 현지어 이름을 화면에 보여 주는 탐색만 켠다. */
  withNative = false,
): Promise<LivePlaceSearchResult> {
  if (!query.trim() && !userLocation && !pageToken) return { places: [] };
  try {
    const region: Region = scope === "domestic" ? "domestic" : "international";
    const params = new URLSearchParams({ region, q: query });
    const category = placesSearchCategory(tag);
    if (category) params.set("category", category);
    if (userLocation) {
      params.set("lat", String(userLocation.lat));
      params.set("lng", String(userLocation.lng));
    }
    if (pageToken) params.set("pageToken", pageToken);
    if (withNative) params.set("native", "1");
    const res = await fetch(`/api/places/search?${params.toString()}`);
    if (!res.ok) return { places: [] };
    const data = (await res.json()) as { places?: Place[]; source?: "google" | "kakao" | "mock"; nextPageToken?: string; limited?: boolean; quotaResetAt?: string };
    // "mock" means the route had no real API key (or the live call itself
    // failed) and quietly fell back to a cached/offline place list — showing
    // that under a "실시간 검색 결과 · 실제 장소" heading would be misleading,
    // so only a genuine google/kakao hit counts as a live result here.
    if (data.limited && (data.places ?? []).length === 0) return { places: [], limited: true, quotaResetAt: data.quotaResetAt };
    if (data.source !== "google" && data.source !== "kakao") return { places: [] };
    return { places: data.places ?? [], nextPageToken: data.nextPageToken };
  } catch {
    return { places: [] };
  }
}

export interface PlaceDetails {
  photoNames: string[];
  reviews: { author: string; rating: number | null; text: string; when: string; authorPhotoUri?: string | null; authorUri?: string | null; googleMapsUri?: string | null }[];
  rating: number | null;
  reviewCount: number | null;
  openNow: boolean | null;
  address?: string | null;
  googleMapsUri?: string | null;
  resolvedPlaceId?: string | null;
}

/**
 * Google reviews + photo gallery for the detail popup — the in-app stand-in
 * for the menu tab (Places API exposes no menu data). `placeId` alone is
 * enough for a place that came from a live Google search; a Kakao(국내)
 * result or a /discover 큐레이션 seed spot isn't a real Google id, so
 * `name`+`lat`+`lng` are also sent — the server resolves those to the
 * nearest matching real Google place and fetches its reviews/photos instead
 * of just giving up. Returns null on a hard failure; an empty-but-successful
 * result (nothing found) still resolves to a valid all-empty PlaceDetails.
 */
export async function fetchPlaceDetails(placeId: string, hint?: { name: string; lat: number; lng: number }): Promise<PlaceDetails | null> {
  if (!placeId.trim() && !hint?.name.trim()) return null;
  try {
    const params = new URLSearchParams({ placeId });
    if (hint?.name.trim()) {
      params.set("name", hint.name.trim());
      params.set("lat", String(hint.lat));
      params.set("lng", String(hint.lng));
    }
    const res = await fetch(`/api/places/details?${params.toString()}`);
    if (!res.ok) return null;
    return (await res.json()) as PlaceDetails;
  } catch {
    return null;
  }
}

export interface RouteLegRequest {
  fromLat: number;
  fromLng: number;
  toLat: number;
  toLng: number;
}

export interface RouteLegResult {
  distanceM: number | null;
  durationMin: number | null;
  /** 실제 도로를 따라가는 좌표열 — null이면 실제 경로를 확인하지 못했다는 뜻(호출부가 점선 직선으로 대체). */
  path: { lat: number; lng: number }[] | null;
  /** true면 위 값들이 실제 경로가 아니라 직선 추정이다 — 작업지시서 2026-09-15 "도보 구간이 직선으로 그려집니다" §4: path가 있어도(2점짜리 직선) 실선으로 그리면 안 된다, 이 값으로 판단한다. */
  estimated: boolean;
}

const NO_ROUTE_RESULT: RouteLegResult = { distanceM: null, durationMin: null, path: null, estimated: true };

/**
 * 계획 탭 지도·일정 시각용 실제 경로 조회 — 작업지시서 2026-09-11 "계획
 * 탭 동선을 실제 경로로" §3. 응답은 요청한 legs와 같은 순서·개수로
 * 온다고 가정하지만, 네트워크 실패 시 배열 길이가 안 맞을 수 있어
 * legs 길이에 맞춰 없는 자리를 NO_ROUTE로 채워 돌려준다 — 호출부가
 * 인덱스로 안전하게 접근할 수 있게.
 */
export async function fetchRouteLegs(legs: RouteLegRequest[]): Promise<RouteLegResult[]> {
  if (legs.length === 0) return [];
  try {
    const res = await fetch("/api/routes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ legs }),
    });
    if (!res.ok) return legs.map(() => NO_ROUTE_RESULT);
    const results = (await res.json()) as RouteLegResult[];
    return legs.map((_, i) => results[i] ?? NO_ROUTE_RESULT);
  } catch {
    return legs.map(() => NO_ROUTE_RESULT);
  }
}

export interface TraduleReview {
  id: number;
  authorId: number;
  authorName: string | null;
  authorImage: string | null;
  rating: number;
  content: string;
  images: string[];
  createdAt: string;
  /** 이 리뷰가 담긴 여행 후기로 이동할 때 쓴다("이 후기 보러가기"). */
  tripPostId: number;
}

/** 이 장소에 대한 트레쥴 회원들의 리뷰(별점+글) — 글쓴이 본인 것이든, 그 글의 공개범위상 지금 로그인 상태로 볼 수 있는 다른 사람 것이든 전부 모아서 최신순으로 준다. */
export async function fetchTraduleReviews(placeId: string): Promise<TraduleReview[]> {
  if (!placeId.trim()) return [];
  const res = await fetch(`/api/places/tradule-reviews?placeId=${encodeURIComponent(placeId)}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { reviews?: TraduleReview[] };
  return data.reviews ?? [];
}

export interface RecommendedStop extends Place {
  /** Which day-course slot this stop fills (e.g. "lunch") — used to reroll just this stop via fetchRerolledStop. */
  slotKey: string;
  slotLabel: string;
  hour: number;
  meal: boolean;
  /** One-line recommendation rationale — only present when the LLM curation layer ran (LLM_API_KEY set). */
  reason?: string;
}

/** 코스 테마 — 하루 골격/키워드를 바꾼다. server의 THEME_SLOTS와 키가 일치해야 함. */
export type CourseTheme = "balanced" | "foodie" | "healing" | "culture" | "active" | "resort" | "themepark" | "hocance" | "landmark" | "shopping" | "onsen" | "golf";

/** 스톱 간 이동 시간 상한(분). 0 = 제한없음. server의 TravelRadius와 값이 일치해야 함. */
export type CourseTravelRadius = 0 | 15 | 30 | 60 | 120;

/** 이동 수단 — 위 반경이 가정하는 이동 속도를 바꾼다. server의 TravelMode와 값이 일치해야 함. */
export type CourseTravelMode = "walk" | "transit" | "car";

/** 시작·종료 위치 고정(DP 앵커)에 쓰는 사용자가 직접 고른 실제 장소. */
export interface CourseAnchor {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

/** "세부 설정" 패널에서만 채워지는 선택 옵션들 — 전부 생략하면 기존(v2 기본) 동작과 동일하다. */
export interface RecommendedCourseOptions {
  mode?: CourseTravelMode;
  /** "HH:MM" — 시작·종료 둘 다 있어야 서버가 시간 예산 기반 동적 슬롯을 켠다. */
  startTime?: string;
  endTime?: string;
  startAnchor?: CourseAnchor;
  endAnchor?: CourseAnchor;
  /** 다일정(멀티데이) — 이전 날짜에 이미 배정된 place id들. 이번 날 후보에서 제외해 같은 장소가 이틀 걸러 또 뽑히는 걸 막는다. */
  excludeIds?: string[];
  /** 다일정 — 이전 날짜에 이미 쓰인 장소 "이름"들. id가 다른 같은 브랜드(다른 지점)까지 걸러낸다(excludeIds는 정확히 같은 장소만 막음). */
  excludeNames?: string[];
  /** 다일정 — 지금까지 배정된 스팟들의 좌표 중심. 있으면 그 근처 후보에 소폭 감점을 줘 날짜마다 같은 동네로 쏠리는 걸 완화한다. */
  avoidCentroid?: { lat: number; lng: number };
  /** 다일정 — 0부터 시작하는 날짜 인덱스. 뒤쪽 날짜(서버 기준 3일차부터)일수록 excludeIds/excludeNames 누적으로 후보 풀이 마르기 쉬워, 서버가 이 값을 보고 후보 풀을 넓혀 쓴다. */
  dayIndex?: number;
  /** 다일정 — 마지막 날 + 실제 출발 지점(공항 등)이 있을 때만 true. 테마파크 같은 대형 시설이 이 날 후보에서 아예 빠진다(GitHub issue #156). */
  excludeLargeFacilities?: boolean;
  /** 다일정 — 이전 날짜에 이미 나온 음식 종류들(예: "규카츠"). 같은 종류가 다시 뽑히면 소폭 감점만 준다(하드 제외 아님 — GitHub issue #157). */
  avoidCuisines?: string[];
}

/** 조건(품질 게이트·중복 제외·반경)에 맞는 곳을 못 찾아 빈 채로 남은 슬롯 — UI가 "이 시간대엔 조건에 맞는 곳을 못 찾았어요" 안내를 띄울 때 쓴다. */
export interface EmptyStopSlot {
  slotKey: string;
  slotLabel: string;
  hour: number;
}

/** 고정 칸(장소 검색 없음) — 테마파크 "파크 안 점심"·호캉스 "체크인·숙소에서 휴식". 타임라인에 안내 행으로 끼워 보여준다. */
export interface FixedStopSlot {
  slotKey: string;
  slotLabel: string;
  hour: number;
  note: string;
}

export interface RecommendedCourseResult {
  stops: RecommendedStop[];
  /** 고정 칸(없는 테마는 빈 배열). */
  fixedSlots: FixedStopSlot[];
  /** 테마파크 테마에 하루 코스로 갈 테마파크가 없을 때 등 — 코스가 비어 있는 이유 안내. */
  notice?: string;
  /**
   * Present only when the server used the v2 pipeline
   * (COURSE_PIPELINE=v2 — see courseRecommendV2.ts). v1 has no server-side
   * course state, so it's null then; fetchRerolledStop uses this to pick
   * which reroll contract to speak (v2's courseId-only vs v1's
   * exclude-list+anchor-from-client).
   */
  courseId: string | null;
  /** v2 전용(v1은 항상 빈 배열) — 조건에 맞는 곳을 못 찾아 빈 채로 남은 시간대들. */
  emptySlots: EmptyStopSlot[];
}

/** AI 추천 동선 — a full auto-assembled day course of real top-rated places for a city, shaped by `theme`. Empty when the live API is unavailable (no key). */
export async function fetchRecommendedCourse(
  scope: DiscoverScope,
  city: string,
  theme: CourseTheme = "balanced",
  radius: CourseTravelRadius = 60,
  options: RecommendedCourseOptions = {},
): Promise<RecommendedCourseResult> {
  const empty: RecommendedCourseResult = { stops: [], fixedSlots: [], courseId: null, emptySlots: [] };
  if (!city.trim()) return empty;
  try {
    const params = new URLSearchParams({ scope, city, theme, radius: String(radius) });
    if (options.mode) params.set("mode", options.mode);
    if (options.startTime) params.set("startTime", options.startTime);
    if (options.endTime) params.set("endTime", options.endTime);
    if (options.startAnchor) {
      params.set("startId", options.startAnchor.id);
      params.set("startName", options.startAnchor.name);
      params.set("startLat", String(options.startAnchor.lat));
      params.set("startLng", String(options.startAnchor.lng));
    }
    if (options.endAnchor) {
      params.set("endId", options.endAnchor.id);
      params.set("endName", options.endAnchor.name);
      params.set("endLat", String(options.endAnchor.lat));
      params.set("endLng", String(options.endAnchor.lng));
    }
    if (options.excludeIds && options.excludeIds.length > 0) params.set("excludeIds", options.excludeIds.join(","));
    if (options.excludeNames && options.excludeNames.length > 0) params.set("excludeNames", options.excludeNames.map((n) => encodeURIComponent(n)).join(","));
    if (options.avoidCentroid) {
      params.set("avoidLat", String(options.avoidCentroid.lat));
      params.set("avoidLng", String(options.avoidCentroid.lng));
    }
    if (options.dayIndex != null) params.set("dayIndex", String(options.dayIndex));
    if (options.excludeLargeFacilities) params.set("excludeLargeFacilities", "1");
    if (options.avoidCuisines && options.avoidCuisines.length > 0) params.set("avoidCuisines", options.avoidCuisines.map((n) => encodeURIComponent(n)).join(","));
    const res = await fetch(`/api/course/recommend?${params.toString()}`);
    if (res.status === 429) {
      // 요청 수 상한 — "동선이 비어 있어요" 대신 서버 안내 문구를 그대로 보여준다.
      const { notice } = (await res.json()) as { notice?: string };
      return { ...empty, notice };
    }
    if (!res.ok) return empty;
    const data = (await res.json()) as { course?: RecommendedStop[]; source?: string; courseId?: string; emptySlots?: EmptyStopSlot[]; fixedSlots?: FixedStopSlot[]; notice?: string };
    if (data.notice) return { ...empty, notice: data.notice };
    // "llm"/"google"/"kakao" = v1 (Claude-curated or deterministic ranker).
    // "llm-v2"/"deterministic-v2" = v2 (COURSE_PIPELINE=v2). All are real
    // live results either way. "mock" = no API key configured.
    const REAL_SOURCES = new Set(["google", "kakao", "llm", "llm-v2", "deterministic-v2"]);
    if (!data.source || !REAL_SOURCES.has(data.source)) return empty;
    return { stops: data.course ?? [], fixedSlots: data.fixedSlots ?? [], courseId: data.courseId ?? null, emptySlots: data.emptySlots ?? [] };
  } catch {
    return empty;
  }
}

/** 하루짜리 코스 하나 + 그 날짜 번호(1부터). fetchMultiDayCourse가 반환하는 배열의 원소. */
export interface RecommendedDayCourse {
  day: number;
  stops: RecommendedStop[];
  courseId: string | null;
  emptySlots: EmptyStopSlot[];
  fixedSlots?: FixedStopSlot[];
  notice?: string;
}

/** 다일정(멀티데이) "세부 설정"에서 입력하는 공통 지점들 — 전부 선택 사항. */
export interface MultiDayAnchors {
  /** 매일 아침 출발·저녁 복귀하는 공통 지점(보통 숙소) — 중간 날짜의 시작·종료 둘 다로, 그리고 도착/출발 지점을 안 정했을 때 첫날/마지막날의 나머지 한쪽으로도 쓰인다. */
  lodging?: CourseAnchor;
  /** 첫날 시작 지점(공항·기차역 등). 없으면 lodging으로 대체. */
  arrival?: CourseAnchor;
  arrivalTime?: string;
  /** 마지막날 종료 지점(공항 등). 없으면 lodging으로 대체. */
  departure?: CourseAnchor;
  departureTime?: string;
}

// 오사카 3박4일 프리뷰 실측에서 나온 버그 — Day 1에 도착 시각(예:14:00)만
// 주고 종료 시각은 안 줬는데(그날 저녁 몇 시까지 놀지는 안 정하는 게
// 자연스러움), 서버의 buildDynamicSlots는 시작·종료가 "둘 다" 있어야
// 켜지는 설계라 통째로 기본 골격(10:00~)으로 폴백해 도착 전 시각에 일정이
// 잡혔다. 당일(단일) 모드는 "둘 다 입력해야 적용"이라는 안내 문구가 이미
// 있어 그 규칙을 그대로 두고, 다일정에서만 한쪽이 비면 아래 기본값으로
// 채워 넣어 항상 동적 슬롯이 켜지게 한다.
const DEFAULT_DAY_START_TIME = "10:00";
const DEFAULT_DAY_END_TIME = "21:00";
/** 마지막 날 출발 시각 그 자체까지 일정을 채우면 공항 이동·체크인 여유가 없다 — 활동 종료를 이만큼 앞당긴다. */
const DEPARTURE_BUFFER_MINUTES = 90;

function timeToMinutes(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
function minutesToTime(mins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, mins));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

// src/lib/server/courseRecommend.ts의 CUISINE_KEYWORDS/cuisineKeyword와
// 반드시 같은 목록이어야 한다 — 서버 전용 모듈(pool import 등)이라 여기서
// import할 수 없어 리터럴을 그대로 미러링했다(GitHub issue #157).
const CUISINE_KEYWORDS = [
  "규카츠", "라멘", "우동", "소바", "스시", "초밥", "돈카츠", "텐푸라", "오코노미야키",
  "다코야키", "야키니쿠", "샤브샤브", "스키야키", "이자카야", "카레", "오니기리",
  "불고기", "삼겹살", "곱창", "치킨", "피자", "파스타", "버거", "훠궈", "딤섬",
];
function cuisineKeyword(name: string): string | undefined {
  return CUISINE_KEYWORDS.find((k) => name.includes(k));
}

/**
 * 여러 날짜의 코스를 순차 생성한다 — 하루 개념만 아는 기존
 * generateCourseV2(=/api/course/recommend)를 day 수만큼 그대로 반복
 * 호출하는 것뿐이라 서버에 새 엔드포인트/함수를 두지 않았다. 앵커는 날짜별로:
 *
 *   Day 1(첫날):    시작=도착 지점(없으면 숙소), 종료=숙소
 *   중간 날짜:      시작=종료=숙소 (기존 순환 경로 그대로)
 *   마지막 날:      시작=숙소, 종료=출발 지점(없으면 숙소)
 *
 * 이전 날짜에서 이미 나온 장소 id를 다음 날짜의 excludeIds로 넘겨 같은
 * 여행 안에서 같은 곳(정확히 같은 place)이 또 뽑히지 않게 한다(하드
 * 개런티). 같은 "브랜드"의 다른 지점(예: 규카츠 모토무라 난바점/도톤보리점
 * — id는 다르지만 사실상 같은 가게)은 excludeIds로는 안 걸러져서
 * excludeNames로 따로 넘긴다(서버가 sameShop으로 매칭). 완전한 지리적
 * 군집화(예: "시내 → 근교 당일치기"처럼 날짜별 방향을 다르게)까지는 하지
 * 않고, avoidCentroid(지금까지 배정된 스팟들의 좌표 중심)를 넘겨 그
 * 근처 후보에 소폭 감점만 주는 가벼운 넛지로 그쳤다 — 새 DP 없이
 * 스코어링 단계에서만 처리(Directions API 연동을 보류한 것과 같은
 * 이유로, 완전한 군집화는 범위 대비 이득이 불확실해 후속 과제로 남김).
 *
 * 순차 실행(day를 병렬로 안 돌림) — 다음 날짜의 excludeIds/excludeNames/
 * avoidCentroid가 이전 날짜 결과에 의존하므로 병렬화할 수 없다.
 * `onProgress`는 각 날짜 요청을 시작하기 직전에 (진행 중인 날짜, 전체
 * 날짜 수)로 호출된다 — 순차라 오사카 3박4일 실측에서 총 ~40초가
 * 걸렸는데 그 사이 화면에 아무 표시가 없어 멈춘 것처럼 보였다는 피드백을
 * 반영.
 */
export async function fetchMultiDayCourse(
  scope: DiscoverScope,
  city: string,
  theme: CourseTheme,
  radius: CourseTravelRadius,
  days: number,
  mode: CourseTravelMode,
  anchors: MultiDayAnchors,
  onProgress?: (day: number, days: number) => void,
): Promise<RecommendedDayCourse[]> {
  const result: RecommendedDayCourse[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const seenCuisines = new Set<string>();
  let centroidLatSum = 0;
  let centroidLngSum = 0;
  let centroidCount = 0;

  for (let day = 1; day <= days; day++) {
    onProgress?.(day, days);
    const isFirst = day === 1;
    const isLast = day === days;
    const startAnchor = isFirst ? (anchors.arrival ?? anchors.lodging) : anchors.lodging;
    const endAnchor = isLast ? (anchors.departure ?? anchors.lodging) : anchors.lodging;

    let startTime: string | undefined;
    let endTime: string | undefined;
    if (isFirst && anchors.arrivalTime) {
      startTime = anchors.arrivalTime;
      endTime = DEFAULT_DAY_END_TIME;
    }
    if (isLast && anchors.departureTime) {
      const departureMinutes = timeToMinutes(anchors.departureTime);
      endTime = departureMinutes != null ? minutesToTime(departureMinutes - DEPARTURE_BUFFER_MINUTES) : anchors.departureTime;
      startTime = startTime ?? DEFAULT_DAY_START_TIME;
    }

    // 테마파크는 하루만 — 첫날만 테마파크 골격, 나머지 날은 balanced. 호캉스·그 외 테마는 날마다 같은 테마.
    const dayTheme: CourseTheme = theme === "themepark" && day > 1 ? "balanced" : theme;
    const { stops, courseId, emptySlots, fixedSlots, notice } = await fetchRecommendedCourse(scope, city, dayTheme, radius, {
      mode,
      startTime,
      endTime,
      startAnchor,
      endAnchor,
      excludeIds: [...seenIds],
      excludeNames: [...seenNames],
      avoidCentroid: centroidCount > 0 ? { lat: centroidLatSum / centroidCount, lng: centroidLngSum / centroidCount } : undefined,
      dayIndex: day - 1,
      // 마지막 날 + 실제 출발 지점(공항 등)이 있을 때만 — 숙소로만
      // 돌아오는 중간 날짜는 대상이 아니다(GitHub issue #156).
      excludeLargeFacilities: isLast && Boolean(anchors.departure),
      avoidCuisines: [...seenCuisines],
    });
    stops.forEach((s) => {
      seenIds.add(s.id);
      seenNames.add(s.name);
      const cuisine = cuisineKeyword(s.name);
      if (cuisine) seenCuisines.add(cuisine);
      if (s.lat && s.lng) {
        centroidLatSum += s.lat;
        centroidLngSum += s.lng;
        centroidCount++;
      }
    });
    // 테마파크가 없는 지역 — 다른 장소로 채우지 않고 안내만 돌려준다(다른 테마 추천).
    if (notice && stops.length === 0) return [{ day, stops: [], courseId: null, emptySlots: [], fixedSlots: [], notice }];
    result.push({ day, stops, courseId, emptySlots, fixedSlots });
  }
  return result;
}

/**
 * "다른 곳 추천" — replaces a single stop of an already-built AI course
 * without regenerating the whole day. Returns null if no alternative was
 * found (e.g. the pool is exhausted).
 *
 * Two different reroll contracts depending on which pipeline built the
 * course (`courseId` is how the caller tells them apart — see
 * RecommendedCourseResult):
 *  - v2: the server already holds this course's full state (shortlists,
 *    raw pools, shown-ids) keyed by `courseId`, so only that + the slot key
 *    are needed.
 *  - v1: stateless per-request — `currentCourse` supplies the exclude-list
 *    (never repeat a place already shown) and an anchor point (the
 *    previous stop, if any) for proximity ranking.
 *
 * `extraExcludeIds` only matters on the v2/courseId path — the server's
 * course state only knows this one day's history, so a multi-day caller
 * (fetchMultiDayCourse) passes every OTHER day's stop ids here to stop a
 * reroll from re-suggesting a place already used on a different day.
 */
export async function fetchRerolledStop(
  scope: DiscoverScope,
  city: string,
  theme: CourseTheme,
  slotKey: string,
  currentCourse: RecommendedStop[],
  radius: CourseTravelRadius = 60,
  courseId?: string | null,
  extraExcludeIds?: string[],
): Promise<RecommendedStop | null> {
  if (!city.trim()) return null;
  const params = new URLSearchParams({ scope, city, theme, slot: slotKey, radius: String(radius) });
  if (courseId) {
    params.set("courseId", courseId);
    if (extraExcludeIds && extraExcludeIds.length > 0) params.set("excludeIds", extraExcludeIds.join(","));
  } else {
    const idx = currentCourse.findIndex((s) => s.slotKey === slotKey);
    const anchor = idx > 0 ? currentCourse[idx - 1] : null;
    params.set("excludeIds", currentCourse.map((s) => s.id).join(","));
    params.set("excludeNames", currentCourse.map((s) => encodeURIComponent(s.name)).join(","));
    if (anchor) {
      params.set("anchorLat", String(anchor.lat));
      params.set("anchorLng", String(anchor.lng));
    }
  }
  try {
    const res = await fetch(`/api/course/recommend/reroll?${params.toString()}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { stop?: RecommendedStop | null };
    return data.stop ?? null;
  } catch {
    return null;
  }
}

/**
 * Creates or updates one of the current user's server-side itineraries.
 * Pass `id` (a SavedPlan's own `remoteId`, if it has one) to update that
 * specific plan in place and reuse its existing shareToken — omitting it
 * always creates a new row, so saving/sharing a plan that was never synced
 * before doesn't collide with any other plan's row.
 */
export async function saveItinerary(
  region: Region,
  placesData: ItineraryItem[],
  title?: string,
  id?: number,
  isDraft?: boolean,
): Promise<{ id: number; shareToken: string }> {
  const res = await fetch("/api/itineraries", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, region, placesData, title, isDraft }),
  });
  if (!res.ok) throw new Error("Failed to save itinerary");
  return res.json();
}

export interface UserItinerary {
  id: number;
  title: string;
  region: Region;
  placesData: ItineraryItem[];
  shareToken: string;
  /** 서버 행의 만든 시각·마지막 수정 시각(ISO) — 저장된 계획 목록의 날짜 표시용. */
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Every itinerary the logged-in user has saved/shared across any device —
 * used to hydrate 저장된 계획 on login, including reconciling plans deleted
 * from another device — plus the one unnamed 진행 중인 계획 draft row
 * separately, if one exists. Throws (rather than resolving to `[]`) on a
 * failed request, so a transient network/server hiccup can't be mistaken
 * for "this account genuinely has zero itineraries" and wipe every
 * locally-synced plan during reconciliation.
 */
export async function fetchUserItineraries(): Promise<{ itineraries: UserItinerary[]; draft: UserItinerary | null }> {
  const res = await fetch("/api/itineraries");
  if (!res.ok) throw new Error("Failed to fetch itineraries");
  const data = (await res.json()) as { itineraries?: UserItinerary[]; draft?: UserItinerary | null };
  return { itineraries: data.itineraries ?? [], draft: data.draft ?? null };
}

/**
 * Deletes a saved plan's server-side row. Without this, deleting a synced
 * plan only ever removed it from this device's local list — the next
 * cross-device hydration (e.g. a page refresh) would fetch the still-alive
 * server row and pull it right back in as a "new" plan.
 */
export async function deleteItinerary(id: number): Promise<void> {
  const res = await fetch(`/api/itineraries?id=${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("계획을 삭제하지 못했어요");
}

export interface ItineraryRevisionSummary {
  id: number;
  title: string;
  region: Region;
  itemCount: number;
  createdAt: string;
  /** 'restore'면 어떤 되돌리기 실행 직전의 상태를 남긴 스냅샷이라는 뜻 — 작업지시서 2026-09-18 §7. */
  createdBy: "save" | "restore";
}

export interface ItineraryRevisionDetail {
  id: number;
  title: string;
  region: Region;
  placesData: ItineraryItem[];
  createdAt: string;
  createdBy: "save" | "restore";
}

/**
 * "변경 내역" — 작업지시서 2026-09-16 "남은 작업 + 데이터 안전장치" §3:
 * itinerary_revisions(#258)를 사용자가 직접 꺼내 볼 수 있게 한다. 목록엔
 * 전체 일정(placesData)을 싣지 않는다 — 고르는 데는 제목·지역·스팟
 * 수·시각이면 충분하고, 실제 내용은 restoreItineraryRevision이 서버
 * 쪽에서만 다룬다.
 */
export async function fetchItineraryRevisions(itineraryId: number): Promise<ItineraryRevisionSummary[]> {
  const res = await fetch(`/api/itineraries/${itineraryId}/revisions`);
  if (!res.ok) throw new Error("변경 내역을 불러오지 못했어요");
  const data = (await res.json()) as { revisions?: ItineraryRevisionSummary[] };
  return data.revisions ?? [];
}

/** 고른 이력 시점으로 계획을 되돌린다 — 되돌리기 직전 내용도 새 이력으로 남아, 이 되돌리기 자체를 다시 되돌릴 수 있다. */
export async function restoreItineraryRevision(itineraryId: number, revisionId: number): Promise<UserItinerary> {
  const res = await fetch(`/api/itineraries/${itineraryId}/revisions/${revisionId}/restore`, { method: "POST" });
  if (!res.ok) throw new Error("되돌리지 못했어요");
  return res.json();
}

/** 이력 하나의 전체 일정 — 작업지시서 2026-09-18 §7 "되돌리기 전에 무엇으로 돌아가는지 볼 수 있어야 합니다"의 미리보기용. */
export async function fetchItineraryRevisionDetail(itineraryId: number, revisionId: number): Promise<ItineraryRevisionDetail> {
  const res = await fetch(`/api/itineraries/${itineraryId}/revisions/${revisionId}`);
  if (!res.ok) throw new Error("변경 내역을 불러오지 못했어요");
  return res.json();
}

export interface SharedItinerary {
  title: string;
  region: Region;
  placesData: ItineraryItem[];
  updatedAt: string;
  authorName: string;
  /** True when the current viewer is this plan's own author — lets the client hide "내 계획으로 담아가기" from the author. */
  isOwner: boolean;
  /** course-open 이 만든 콘텐츠 일정(날짜는 만든 날일 뿐) — 화면이 날짜 대신 "N일차"로 보여 준다. */
  isContentPlan?: boolean;
}

/** A shared link is a read-only snapshot as of when it was created/last re-shared — nothing pushes edits back to it automatically. */
export async function fetchSharedItinerary(shareToken: string): Promise<SharedItinerary> {
  const res = await fetch(`/api/itineraries/shared/${shareToken}`);
  if (!res.ok) throw new Error("Failed to load shared itinerary");
  return res.json();
}

/**
 * "내 계획으로 담아가기" — 공유 링크(shareToken)로 열람 중인 계획을 항상
 * 새 계획(itineraries 새 행)으로 복사한다. 작업지시서 2026-09-14 "공유
 * 링크에도 담아가기 (유입 루프)" §2. 로그인이 필요하다(401이면 호출부가
 * 로그인 유도).
 */
export interface CopyPlanChoice {
  /** 선택한 여행 시작일(YYYY-MM-DD) — 모든 항목이 이 날짜 기준으로 이동한다. */
  startDate?: string;
  /** true 면 날짜 없이 1일차·2일차…로 저장(나중에 지정). */
  undated?: boolean;
}

export interface CopiedPlan {
  id: number;
  shareToken: string;
  title: string;
  region: Region;
  placesData: ItineraryItem[];
}

export async function copySharedItineraryToPlan(shareToken: string, choice: CopyPlanChoice = {}): Promise<CopiedPlan | null> {
  const res = await fetch(`/api/itineraries/${shareToken}/copy`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(choice),
  });
  if (!res.ok) return null;
  return res.json();
}

export interface Review {
  id: number;
  itineraryId: number | null;
  tripPostId?: number | null;
  placeId: string;
  placeName: string;
  rating: number;
  content: string;
  images: string[];
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Uploads one or more 후기 photos to Vercel Blob, returning their public URLs. */
export async function uploadReviewPhotos(files: File[]): Promise<string[]> {
  const form = new FormData();
  for (const file of files) form.append("files", file);
  const res = await fetch("/api/upload", { method: "POST", body: form });
  if (!res.ok) {
    // A non-JSON response here (data stays null) means the request never
    // reached our route handler at all — e.g. rejected upstream for being
    // too large — rather than one of our own JSON error replies.
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "사진 업로드에 실패했어요. 잠시 후 다시 시도해주세요");
  }
  const data = (await res.json()) as { urls: string[] };
  return data.urls;
}

/** Updates the current user's nickname and/or avatar. `image: null` clears it back to the initial-letter fallback. */
export async function updateProfile(input: {
  nickname?: string;
  image?: string | null;
  agreeTerms?: boolean;
  notifyMateRequests?: boolean;
  notifyLikes?: boolean;
  notifyMessages?: boolean;
  notifyComments?: boolean;
}): Promise<void> {
  const res = await fetch("/api/profile", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "저장에 실패했어요");
  }
}

/** 회원 탈퇴 1단계 — 가입 이메일로 확인 링크를 보낸다. 그 링크를 눌러야 유예기간(2주)이 시작되고, 즉시 삭제되지는 않는다. */
export async function requestAccountDeletion(): Promise<void> {
  const res = await fetch("/api/account/deletion-request", { method: "POST" });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "탈퇴 요청에 실패했어요");
  }
}

/** "계정 살리기" — 유예기간 중인 탈퇴를 취소한다. */
export async function reviveAccount(): Promise<void> {
  const res = await fetch("/api/account/revive", { method: "POST" });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "계정 살리기에 실패했어요");
  }
}

/** Every review the current user has written, optionally scoped to one trip — used to prefill 후기 작성 and show per-trip progress. */
export async function fetchMyReviews(itineraryId?: number): Promise<Review[]> {
  const url = itineraryId ? `/api/reviews?itineraryId=${itineraryId}` : "/api/reviews";
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = (await res.json()) as { reviews?: Review[] };
  return data.reviews ?? [];
}

/**
 * Creates or updates the current user's review for a place. `itineraryId`
 * null means it's not tied to a saved plan — a plan-less review must then
 * instead be scoped to a specific `tripPostId` (which trip post it's the
 * "다녀온 장소" for), never both null.
 */
export async function saveReview(input: {
  itineraryId: number | null;
  tripPostId?: number | null;
  placeId: string;
  placeName: string;
  rating: number;
  content: string;
  images: string[];
  isPublic: boolean;
}): Promise<{ id: number }> {
  const res = await fetch("/api/reviews", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error("Failed to save review");
  return res.json();
}

export async function deleteReview(id: number): Promise<void> {
  const res = await fetch(`/api/reviews?id=${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("후기를 삭제하지 못했어요");
}

/** 전체공개 / 트메공개(맞팔로우만) / 특정인공개(선택한 팔로워만) / 비공개(나만). */
export type Visibility = "public" | "friends" | "custom" | "private";

export interface TripPost {
  id: number;
  itineraryId: number | null;
  title: string;
  content: string;
  images: string[];
  visibility: Visibility;
  /** Only populated when visibility is "custom" — the allowed viewers' user ids. */
  visibleToUserIds: number[];
  createdAt: string;
  updatedAt: string;
}

/** The current user's own trip post for a specific trip, if they've written one — used to prefill 여행 후기 쓰기. */
export async function fetchMyTripPost(itineraryId: number): Promise<TripPost | null> {
  const res = await fetch(`/api/trip-posts?itineraryId=${itineraryId}`);
  if (!res.ok) return null;
  const data = (await res.json()) as { posts?: TripPost[] };
  return data.posts?.[0] ?? null;
}

/** Every trip post the current user has ever written, most recently edited first — used to tell 여행 보관함 which saved plans have actually been written about ("다녀온 여행"), and to list/re-open posts that aren't tied to any saved plan. */
export async function fetchMyTripPosts(): Promise<TripPost[]> {
  const res = await fetch("/api/trip-posts");
  if (!res.ok) return [];
  const data = (await res.json()) as { posts?: TripPost[] };
  return data.posts ?? [];
}

/**
 * Creates or updates the current user's overall blog/Instagram-style
 * write-up for a trip. Pass `id` to update that specific post directly
 * (needed once it's not tied to a plan, since there's nothing else to
 * upsert against); otherwise `itineraryId` upserts the one post for that
 * plan, or omit both for a wholly fresh, plan-less post.
 */
export async function saveTripPost(input: {
  id?: number;
  itineraryId?: number | null;
  title: string;
  content: string;
  images: string[];
  visibility: Visibility;
  /** Required when visibility is "custom" — ignored otherwise. */
  visibleToUserIds?: number[];
}): Promise<{ id: number }> {
  const res = await fetch("/api/trip-posts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error("Failed to save trip post");
  return res.json();
}

export async function deleteTripPost(id: number): Promise<void> {
  const res = await fetch(`/api/trip-posts?id=${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("삭제하지 못했어요");
}

export interface FeedPost {
  id: number;
  title: string;
  content: string;
  images: string[];
  createdAt: string;
  authorId: number;
  authorName: string | null;
  authorImage: string | null;
  tripTitle: string | null;
  /** The linked trip's region, if any — null for a plan-less ("완전 새로 작성") post. */
  region: Region | null;
  /** 후기 작성 시점에 얼려둔 코스 사본 — 원본 계획이 나중에 수정·삭제돼도 이 값은 그대로다. 스냅샷이 없으면(계획 없는 후기, 마이그레이션 이전 글) null. */
  coursesSnapshot: CourseSnapshot | null;
}

export interface FeedResponse {
  posts: FeedPost[];
  pagination: { page: number; limit: number; total: number; hasMore: boolean };
}

/** The public in-app feed of everyone's published 여행 후기 (trip posts), most recent first — optionally filtered by region, a free-text search across the post's title/content/trip title/visited place names, and/or scoped to only people the viewer follows ("트메" tab) or just the viewer's own posts ("내 후기", /my). */
export async function fetchFeed(
  page = 1,
  limit = 10,
  options?: { region?: Region; q?: string; scope?: "all" | "following" | "mine" },
): Promise<FeedResponse> {
  return (await fetchFeedChecked(page, limit, options)) ?? { posts: [], pagination: { page, limit, total: 0, hasMore: false } };
}

/** fetchFeed 와 같지만 실패(네트워크 오류·비정상 응답)를 빈 목록이 아니라 null 로 돌려줘 "진짜 0건" 과 구분한다. */
export async function fetchFeedChecked(
  page = 1,
  limit = 10,
  options?: { region?: Region; q?: string; scope?: "all" | "following" | "mine" },
): Promise<FeedResponse | null> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (options?.region) params.set("region", options.region);
  if (options?.q?.trim()) params.set("q", options.q.trim());
  if (options?.scope === "following" || options?.scope === "mine") params.set("scope", options.scope);
  try {
    const res = await fetch(`/api/feed?${params.toString()}`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export interface TripPostPlaceReview {
  placeId: string;
  placeName: string;
  rating: number;
  content: string;
  images: string[];
}

export interface TripPostDetail extends FeedPost {
  visibility: Visibility;
  /** Only populated for the owner when visibility is "custom". */
  visibleToUserIds: number[];
  /** null for a plan-less ("완전 새로 작성") post. */
  itineraryId: number | null;
  likesCount: number;
  /** Whether the current viewer has liked this post — always false when signed out. */
  isLiked: boolean;
}

/** A single trip post with author/trip context and its author's per-place ratings for the same trip (embedded "다녀온 장소" section) — null if it doesn't exist or isn't visible to the current viewer. */
export async function fetchTripPost(id: number): Promise<{ post: TripPostDetail; placeReviews: TripPostPlaceReview[]; isOwner: boolean } | null> {
  const res = await fetch(`/api/trip-posts/${id}`);
  if (!res.ok) return null;
  return res.json();
}

export async function likeTripPost(id: number): Promise<void> {
  const res = await fetch(`/api/trip-posts/${id}/like`, { method: "POST" });
  if (!res.ok) throw new Error("좋아요를 처리하지 못했어요");
}

/**
 * "내 계획으로 담아가기" — 후기의 코스 스냅샷을 항상 새 계획(itineraries
 * 새 행)으로 복사한다. 작업지시서 2026-09-14 "후기에 코스 스냅샷 저장 +
 * 담아가기" §4 "항상 새 행이 핵심입니다 — 복사는 어떤 경우에도 기존
 * 계획을 건드리면 안 됩니다". 로그인이 필요하다(401이면 호출부가 로그인
 * 유도).
 */
export async function copyTripPostToPlan(postId: number): Promise<{ shareToken: string } | null> {
  const res = await fetch(`/api/trip-posts/${postId}/copy`, { method: "POST" });
  if (!res.ok) return null;
  return res.json();
}

export async function unlikeTripPost(id: number): Promise<void> {
  const res = await fetch(`/api/trip-posts/${id}/like`, { method: "DELETE" });
  if (!res.ok) throw new Error("좋아요를 처리하지 못했어요");
}

export interface TripPostComment {
  id: number;
  postId: number;
  userId: number;
  authorName: string | null;
  authorImage: string | null;
  content: string;
  createdAt: string;
}

/** 이 글의 댓글 목록 — 글을 볼 수 있는 사람만 조회할 수 있고(공개범위 기준 재검증), 그 외에는 빈 목록으로 대체된다. */
export async function fetchComments(postId: number): Promise<TripPostComment[]> {
  const res = await fetch(`/api/trip-posts/${postId}/comments`);
  if (!res.ok) return [];
  const data = (await res.json()) as { comments?: TripPostComment[] };
  return data.comments ?? [];
}

export async function postComment(postId: number, content: string): Promise<TripPostComment> {
  const res = await fetch(`/api/trip-posts/${postId}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "댓글을 남기지 못했어요");
  }
  const data = (await res.json()) as { comment: TripPostComment };
  return data.comment;
}

export async function deleteComment(postId: number, commentId: number): Promise<void> {
  const res = await fetch(`/api/trip-posts/${postId}/comments/${commentId}`, { method: "DELETE" });
  if (!res.ok) throw new Error("댓글을 삭제하지 못했어요");
}

// ─────────────────────────────────────────────────────────────
// 커뮤니티 게시판 — 여행 후기(trip_posts)와 별개로, 카테고리별로 자유롭게
// 정보를 주고받는 게시판(src/lib/community.ts에 카테고리/공개범위 정의).

export interface CommunityPostSummary {
  id: number;
  category: string;
  title: string;
  content: string;
  images: string[];
  createdAt: string;
  authorId: number;
  authorName: string | null;
  authorImage: string | null;
  commentCount: number;
}

export interface CommunityPostListResponse {
  posts: CommunityPostSummary[];
  pagination: { page: number; limit: number; total: number; hasMore: boolean };
}

export async function fetchCommunityPosts(
  page = 1,
  limit = 15,
  options?: { category?: string; q?: string },
): Promise<CommunityPostListResponse> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (options?.category) params.set("category", options.category);
  if (options?.q?.trim()) params.set("q", options.q.trim());
  const res = await fetch(`/api/community-posts?${params.toString()}`);
  if (!res.ok) return { posts: [], pagination: { page, limit, total: 0, hasMore: false } };
  return res.json();
}

export interface CommunityPostDetail {
  id: number;
  category: string;
  title: string;
  content: string;
  images: string[];
  visibility: CommunityVisibility;
  /** Only populated for the owner when visibility is "custom". */
  visibleToUserIds: number[];
  createdAt: string;
  authorId: number;
  authorName: string | null;
  authorImage: string | null;
  likesCount: number;
  /** Whether the current viewer has liked this post — always false when signed out. */
  isLiked: boolean;
}

/** 커뮤니티 글 하나 — null이면 존재하지 않거나 지금 로그인 상태로는 볼 수 없는 글. */
export async function fetchCommunityPost(id: number): Promise<{ post: CommunityPostDetail; isOwner: boolean } | null> {
  const res = await fetch(`/api/community-posts/${id}`);
  if (!res.ok) return null;
  return res.json();
}

export async function likeCommunityPost(id: number): Promise<void> {
  const res = await fetch(`/api/community-posts/${id}/like`, { method: "POST" });
  if (!res.ok) throw new Error("좋아요를 처리하지 못했어요");
}

export async function unlikeCommunityPost(id: number): Promise<void> {
  const res = await fetch(`/api/community-posts/${id}/like`, { method: "DELETE" });
  if (!res.ok) throw new Error("좋아요를 처리하지 못했어요");
}

export async function createCommunityPost(input: {
  category: string;
  title: string;
  content: string;
  images: string[];
  visibility: CommunityVisibility;
  visibleToUserIds?: number[];
}): Promise<{ id: number }> {
  const res = await fetch("/api/community-posts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "글을 작성하지 못했어요");
  }
  return res.json();
}

export async function updateCommunityPost(
  id: number,
  input: Partial<{
    category: string;
    title: string;
    content: string;
    images: string[];
    visibility: CommunityVisibility;
    visibleToUserIds: number[];
  }>,
): Promise<void> {
  const res = await fetch(`/api/community-posts/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "수정하지 못했어요");
  }
}

export async function deleteCommunityPost(id: number): Promise<void> {
  const res = await fetch(`/api/community-posts/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("삭제하지 못했어요");
}

export interface CommunityComment {
  id: number;
  postId: number;
  userId: number;
  authorName: string | null;
  authorImage: string | null;
  content: string;
  createdAt: string;
}

export async function fetchCommunityComments(postId: number): Promise<CommunityComment[]> {
  const res = await fetch(`/api/community-posts/${postId}/comments`);
  if (!res.ok) return [];
  const data = (await res.json()) as { comments?: CommunityComment[] };
  return data.comments ?? [];
}

export async function postCommunityComment(postId: number, content: string): Promise<CommunityComment> {
  const res = await fetch(`/api/community-posts/${postId}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "댓글을 남기지 못했어요");
  }
  const data = (await res.json()) as { comment: CommunityComment };
  return data.comment;
}

export async function deleteCommunityComment(postId: number, commentId: number): Promise<void> {
  const res = await fetch(`/api/community-posts/${postId}/comments/${commentId}`, { method: "DELETE" });
  if (!res.ok) throw new Error("댓글을 삭제하지 못했어요");
}

// ─────────────────────────────────────────────────────────────
// 팔로우 — "트메공개"(맞팔로우)와 "특정인공개"(내 팔로워 중 선택)의 기반이
// 되는 단방향 팔로우 관계. "트메 신청"은 상대가 수락해야 실제 관계로
// 카운트되고, "트메" 판정은 양방향(맞팔로우)이 모두 수락 상태여야 한다.
// "팔로잉"과 "친구"(맞팔로우)는 이 앱에서 통틀어 "트래블메이트(트메)"라고
// 부른다 — UI 문구만 그렇고, 내부 필드명(isFriend 등)은 의미를 그대로 유지한다.

export interface FollowUser {
  id: number;
  name: string | null;
  image: string | null;
}

export interface FollowStatus {
  /** I follow them (수락됨). */
  isFollowing: boolean;
  /** They follow me (수락됨). */
  isFollowedBy: boolean;
  /** Both directions — what "트메공개" gates on. */
  isFriend: boolean;
  /** I've sent them a 트메 신청 that they haven't responded to yet. */
  isPendingOutgoing: boolean;
  /** They've sent me a 트메 신청 I haven't responded to yet. */
  isPendingIncoming: boolean;
  followerCount: number;
  followingCount: number;
}

const EMPTY_FOLLOW_STATUS: FollowStatus = {
  isFollowing: false,
  isFollowedBy: false,
  isFriend: false,
  isPendingOutgoing: false,
  isPendingIncoming: false,
  followerCount: 0,
  followingCount: 0,
};

/** Follow status + counts for one target user, relative to the current session. */
export async function fetchFollowStatus(targetUserId: number): Promise<FollowStatus> {
  const res = await fetch(`/api/follows?targetUserId=${targetUserId}`);
  if (!res.ok) return EMPTY_FOLLOW_STATUS;
  return res.json();
}

/** Just the current session's own 트래블 메이트 count — a single-query fast path (see /api/follows `list=count`) for UI that only needs the number, not the full status/list payloads. */
export async function fetchMateCount(): Promise<number> {
  const res = await fetch("/api/follows?list=count");
  if (!res.ok) return 0;
  const data = (await res.json()) as { count: number };
  return data.count;
}

/** 실패를 조용히 삼키지 않도록 — 세션 만료(401) 등으로 실패했는데도 버튼만
 * 아무 반응 없이 끝나 보이는 문제를 막는다. 서버가 주는 원문 에러는 영문
 * 코드라 그대로 보여주지 않고, 상황별 한국어 메시지로 치환한다. */
async function assertFollowsOk(res: Response, fallback: string): Promise<void> {
  if (res.ok) return;
  if (res.status === 401) throw new Error("로그인이 만료됐어요 — 다시 로그인해주세요");
  if (res.status === 429) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? fallback);
  }
  throw new Error(fallback);
}

/** Sends a 트메 신청 — needs the recipient's acceptance before it counts as a real connection. */
export async function followUser(targetUserId: number): Promise<void> {
  const res = await fetch("/api/follows", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ targetUserId }),
  });
  await assertFollowsOk(res, "트래블 메이트 신청을 보내지 못했어요");
}

/** Cancels my own pending 트메 신청 to `targetUserId`, or ends an already-accepted connection. */
export async function unfollowUser(targetUserId: number): Promise<void> {
  const res = await fetch(`/api/follows?targetUserId=${targetUserId}`, { method: "DELETE" });
  await assertFollowsOk(res, "요청을 처리하지 못했어요");
}

/** Accepts a pending 트메 신청 sent to me by `requesterId`. */
export async function acceptFollowRequest(requesterId: number): Promise<void> {
  const res = await fetch("/api/follows", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requesterId }),
  });
  await assertFollowsOk(res, "수락하지 못했어요");
}

/** Rejects a pending 트메 신청 sent to me by `requesterId`. */
export async function rejectFollowRequest(requesterId: number): Promise<void> {
  const res = await fetch(`/api/follows?requesterId=${requesterId}`, { method: "DELETE" });
  await assertFollowsOk(res, "거절하지 못했어요");
}

/** The current user's own follow-related lists — followers/following은 수락된 관계, received/sent는 대기 중인 트메 신청(받은 것/보낸 것). */
export async function fetchFollowList(list: "followers" | "following" | "received" | "sent"): Promise<FollowUser[]> {
  const res = await fetch(`/api/follows?list=${list}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { users?: FollowUser[] };
  return data.users ?? [];
}

export interface UserProfile {
  id: number;
  nickname: string | null;
  image: string | null;
  followerCount: number;
  followingCount: number;
  isFollowing: boolean;
  isFollowedBy: boolean;
  isFriend: boolean;
  isPendingOutgoing: boolean;
  isPendingIncoming: boolean;
}

/** Public profile snapshot for any user (nickname/avatar + follower/트메 수 + 뷰어의 팔로우 상태) — powers the profile popup opened by tapping a nickname anywhere in the app. */
export async function fetchUserProfile(userId: number): Promise<UserProfile | null> {
  const res = await fetch(`/api/users/${userId}`);
  if (!res.ok) return null;
  return res.json();
}

// ─────────────────────────────────────────────────────────────
// 알림 — 앱 우측 상단 벨 아이콘. 누가 나에게 트메를 신청하거나(수락/거절
// 필요), 신청을 수락하거나, 내 후기에 좋아요를 누르면 한 건씩 쌓인다.

export interface AppNotification {
  id: number;
  type: "follow_request" | "follow_accept" | "like" | "comment" | "announcement";
  actorId: number | null;
  actorName: string | null;
  actorImage: string | null;
  /** "like"·"comment" 알림에만 있음 — 눌러서 바로 그 후기로 이동할 때 쓴다. */
  postId: number | null;
  postTitle: string | null;
  /** 후기 대신 커뮤니티 글에 대한 "like"·"comment" 알림일 때만 있음 — postId와 동시에 채워지지 않는다. */
  communityPostId: number | null;
  communityPostTitle: string | null;
  /** "announcement" 알림에만 있음 — 관리자가 작성한 공지 본문. */
  message: string | null;
  /** "follow_request" 알림에만 있음 — 'pending'이면 수락/거절 버튼을 보여준다, 이미 처리됐거나(수락/취소/거절) 지난 신청이면 'accepted'|'none'. */
  requestStatus: "pending" | "accepted" | "none" | null;
  read: boolean;
  createdAt: string;
}

export async function fetchNotifications(): Promise<{ notifications: AppNotification[]; unreadCount: number }> {
  const res = await fetch("/api/notifications");
  if (!res.ok) return { notifications: [], unreadCount: 0 };
  return res.json();
}

/** Marks every notification the current user has as read — called when the bell panel opens. */
export async function markNotificationsRead(): Promise<void> {
  await fetch("/api/notifications", { method: "PATCH" });
}

/** 관리자(부관리자 포함) 전체 공지 발송 — 정지되지 않은 모든 사용자의 알림 벨에 쌓인다. */
export async function sendAnnouncement(message: string): Promise<{ count: number }> {
  const res = await fetch("/api/admin/announcements", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "공지 발송에 실패했어요");
  }
  return res.json();
}

// ─────────────────────────────────────────────────────────────
// 다이렉트 메시지 — 서로 트래블 메이트인 사람끼리만 보낼 수 있다.

export interface Conversation {
  userId: number;
  nickname: string | null;
  image: string | null;
  lastMessage: string;
  lastMessageDeleted: boolean;
  lastSenderId: number;
  lastMessageAt: string;
  unreadCount: number;
}

export interface ChatMessage {
  id: number;
  senderId: number;
  recipientId: number;
  content: string;
  createdAt: string;
  read: boolean;
  deleted: boolean;
}

/** "관리자에게 문의하기" 진입점이 쪽지 대화를 열 대상(root admin)의 userId를 찾는 데 쓴다 — 아직 관리자 계정이 없으면(로컬 개발 등) null. */
export async function fetchAdminContactId(): Promise<number | null> {
  const res = await fetch("/api/admin/contact");
  if (!res.ok) return null;
  const data = (await res.json()) as { userId: number | null };
  return data.userId;
}

export async function fetchConversations(): Promise<Conversation[]> {
  const res = await fetch("/api/messages");
  if (!res.ok) return [];
  const data = (await res.json()) as { conversations: Conversation[] };
  return data.conversations;
}

/** Loads (and marks read) the message thread with one specific 트래블 메이트. */
export async function fetchThread(userId: number): Promise<ChatMessage[]> {
  const res = await fetch(`/api/messages/${userId}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { messages: ChatMessage[] };
  return data.messages;
}

export async function sendMessage(recipientId: number, content: string): Promise<ChatMessage> {
  const res = await fetch("/api/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipientId, content }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "메시지를 보내지 못했어요");
  }
  const data = (await res.json()) as { message: ChatMessage };
  return data.message;
}

/** 내가 보낸 메시지를 삭제한다 — 성공하면 대화 양쪽 모두에서 "삭제된 메시지"로 보인다. */
export async function deleteMessage(otherId: number, messageId: number): Promise<void> {
  const res = await fetch(`/api/messages/${otherId}?messageId=${messageId}`, { method: "DELETE" });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "메시지를 삭제하지 못했어요");
  }
}

export interface DiscoverBrowseResponse {
  bundle: DiscoverBundle;
  regionTree: RegionNode[];
  season: Season;
  /**
   * Set when a fully-drilled-down 지역별 selection had no curated spots.
   * "coming_soon" — fell back to scope-wide popular spots (live search
   * also came up empty, e.g. no API key). "live" — filled from a live
   * Kakao/Google search instead (#164) — `bundle.trending` holds real,
   * un-curated places rather than trending-ranked ones.
   */
  notice: "coming_soon" | "live" | null;
}

/**
 * Browse feed for /discover — branches by scope + category (계절별/최근
 * 핫한/지역별). `path` is the 지역별 drill-down so far, most-general
 * first: [continent, country, city] overseas, [region, neighborhood]
 * domestic (see regionHierarchy/matchesRegionPath in discoverData.ts).
 */
export async function fetchDiscoverBundle(
  scope: DiscoverScope,
  category: string,
  path: string[],
  /** 계절/핫한 check-filters — combinable with each other and with a region path. */
  checks?: { season?: boolean; hot?: boolean },
): Promise<DiscoverBrowseResponse> {
  const params = new URLSearchParams({ scope, category });
  if (path.length > 0) params.set("path", path.join(","));
  if (checks?.season) params.set("season", "1");
  if (checks?.hot) params.set("hot", "1");
  const res = await fetch(`/api/discover/trends?${params.toString()}`);
  if (!res.ok) throw new Error("Failed to load discover feed");
  return res.json();
}

export interface SpotMetrics {
  rating: number | null;
  reviewCount: number | null;
  priceLevel: number | null;
}

/** spot_id → 실제 Google 지표 맵. 없는 spot_id는 키 자체가 없다(placeId 미확정이거나 갱신 배치 대상 아님) — SpotCard가 이 부재로 지표 영역 렌더 여부를 결정한다. */
export async function fetchSpotMetrics(): Promise<Record<string, SpotMetrics>> {
  const res = await fetch("/api/discover/spot-metrics");
  if (!res.ok) throw new Error("Failed to load spot metrics");
  const data = (await res.json()) as { metrics: Record<string, SpotMetrics> };
  return data.metrics;
}

export interface DiscoverSearchPagination {
  page: number;
  limit: number;
  /** Total matching spots (post category/cuisine filter, pre-pagination) — drives the page-number UI. */
  total: number;
  hasMore: boolean;
  /** Mocked for shape-compatibility with a real Places API paged response — not currently decoded, paging is driven by `page` directly. */
  nextPageToken: string | null;
}

export interface DiscoverSearchResponse {
  /** `spots` is just the current page (<= limit items) — routes are small enough to stay unpaginated. */
  results: { spots: DiscoverSpot[]; routes: DiscoverRoute[] };
  /** Category implied by an intent keyword or dish name in the query (e.g. "밥집"/"라멘" -> 음식점), for auto-activating the results' filter chip. Null if the query had no recognizable intent. */
  intentTag: PlaceCategoryTag | null;
  /** The category actually applied server-side: an explicit `tag` override, else `intentTag`, else "all". */
  appliedCategory: PlaceCategoryTag | "all";
  pagination: DiscoverSearchPagination;
}

export interface DiscoverSearchOptions {
  /** Explicit category chip override — omit to let the server fall back to the query's detected intent. */
  tag?: PlaceCategoryTag | "all";
  /** 음식점 sub-filter — only meaningful when tag (or the detected intent) is 음식점. */
  cuisine?: CuisineTag | "all";
  page?: number;
  limit?: number;
}

/** Free-text, server-side-paginated search across /discover's spots + routes for the given scope. */
export async function fetchDiscoverSearch(
  scope: DiscoverScope,
  query: string,
  options: DiscoverSearchOptions = {},
): Promise<DiscoverSearchResponse> {
  const params = new URLSearchParams({ scope, q: query });
  if (options.tag && options.tag !== "all") params.set("tag", options.tag);
  if (options.cuisine && options.cuisine !== "all") params.set("cuisine", options.cuisine);
  if (options.page) params.set("page", String(options.page));
  if (options.limit) params.set("limit", String(options.limit));
  const res = await fetch(`/api/discover/trends?${params.toString()}`);
  if (!res.ok) throw new Error("Discover search failed");
  return res.json();
}

export type ReportTargetType = "trip_post" | "community_post" | "message" | "user";
export type ReportReason = "spam" | "abuse" | "sexual" | "illegal" | "other";

export interface Report {
  id: number;
  reporterId: number | null;
  reporterNickname: string | null;
  reportedUserId: number | null;
  reportedNickname: string | null;
  targetType: string;
  targetId: number;
  reason: string;
  detail: string;
  status: string;
  adminNote: string;
  createdAt: string;
}

/** 여행 후기·메시지·사용자 프로필을 관리자에게 신고한다. */
export async function submitReport(input: { targetType: ReportTargetType; targetId: number; reason: ReportReason; detail?: string }): Promise<void> {
  const res = await fetch("/api/reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "신고를 접수하지 못했어요");
  }
}

/** 관리자 전용 — 전체 신고 목록. */
export async function fetchReports(): Promise<Report[]> {
  const res = await fetch("/api/reports");
  if (!res.ok) return [];
  const data = (await res.json()) as { reports: Report[] };
  return data.reports;
}

/** 관리자 전용 — 신고 처리 상태/메모 갱신. */
export async function updateReport(id: number, input: { status?: string; adminNote?: string }): Promise<void> {
  const res = await fetch(`/api/reports/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error("신고 처리 갱신에 실패했어요");
}

/** 관리자 전용 — 사용자 정지/정지 해제. */
export async function setUserBanned(userId: number, isBanned: boolean): Promise<void> {
  const res = await fetch(`/api/admin/users/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ isBanned }),
  });
  if (!res.ok) throw new Error("계정 상태 변경에 실패했어요");
}

export interface AdminStats {
  core: import("@/lib/server/adminCoreMetrics").AdminCoreMetrics | null;
  /** 못 불러온 핵심 지표 조각("이름: 짧은 오류"). */
  coreErrors?: string[];
  totalUsers: number;
  newUsers: { today: number; last7: number; last30: number };
  activeUsers: { last1: number; last7: number; last30: number };
  anonymousVisits: { today: number; last7: number; last30: number };
  signupTrend: { date: string; count: number }[];
  engagement: {
    savedPlans: number;
    tripPosts: number;
    reviews: number;
    messages: number;
    mateConnections: number;
  };
  recentSignups: { id: number; name: string; image: string | null; createdAt: string }[];
  featureEvents: { event: string; last7: number; last30: number; uniqueSessions7: number; uniqueSessions30: number }[];
  emptySearchQueries: { query: string; count: number }[];
  /** AI 코스 생성의 테마별 생성 수(7·30일) — 옛 응답엔 없을 수 있다. */
  courseThemes?: { theme: string; last7: number; last30: number }[];
}

/** 관리자 전용 — 가입 추이·활성 사용자·이용량 대시보드 데이터. */
export async function fetchAdminStats(): Promise<AdminStats | null> {
  const res = await fetch("/api/admin/stats");
  if (!res.ok) return null;
  return (await res.json()) as AdminStats;
}

export interface AdminUserRow {
  id: number;
  name: string;
  email: string | null;
  image: string | null;
  isAdmin: boolean;
  isBanned: boolean;
  createdAt: string;
}

/** 루트 관리자 전용 — 닉네임으로 사용자 검색(관리자 지정/해제 화면). */
export async function fetchAdminUsers(query: string): Promise<AdminUserRow[]> {
  const res = await fetch(`/api/admin/users?query=${encodeURIComponent(query)}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { users: AdminUserRow[] };
  return data.users;
}

/** 루트 관리자 전용 — 관리자 권한 부여/회수. */
export async function setUserAdmin(userId: number, isAdmin: boolean): Promise<void> {
  const res = await fetch(`/api/admin/users/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ isAdmin }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "관리자 권한 변경에 실패했어요");
  }
}

/**
 * 플래너의 "숙소 예약" CTA 전환 추적 — VisitorPing과 같은 fire-and-forget
 * 방식(응답을 기다리거나 실패를 화면에 드러낼 이유가 없는 순수 로깅이라).
 * `kind: "open"`은 팝업을 연 시점, `kind: "click"`은 특정 예약사 링크를
 * 실제로 누른 시점 — 둘의 비율이 곧 이 CTA의 실제 전환율.
 */
export function logLodgingCtaEvent(
  kind: "open" | "click",
  // "course" = 코스 만들기의 "세부 설정" 시작·종료 위치 입력란에 붙은
  // "숙소 정하셨나요?" CTA — 아직 숙소를 안 정한 사용자가 동선을 짜기
  // *직전*에 뜨는 지점이라 플래너의 header/timeline보다도 의도가 높을
  // 것으로 보고 별도 placement로 남겨 비교한다. "card" = discover의 숙박
  // 카드에 바로 붙은 예약 버튼 — 유일하게 특정 스팟(spotCategory)에 묶인
  // placement라, 카테고리 게이팅(affiliates.ts) 검증은 이 placement에서만
  // 의미가 있다. "course_esim"은 해외 코스 화면의 eSIM 배너(작업지시서
  // 2026-08-26 A-4·A-5).
  placement: "header" | "timeline" | "course" | "card" | "course_esim",
  city: string,
  region: Region,
  provider?: string,
  isAffiliate?: boolean,
  spotCategory?: string,
  // 작업지시서 2026-08-26 A-4 — 숙박 외 제휴가 붙으며 필요해진 상품군
  // 구분. 생략하면 서버가 기존 동작 그대로 "lodging"으로 채운다.
  product?: "lodging" | "esim" | "activity",
): void {
  fetch("/api/track/lodging-cta", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, placement, city, region, provider, isAffiliate, spotCategory, product }),
  }).catch(() => {});
}
