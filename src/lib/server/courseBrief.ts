import { regionCoords } from "@/lib/regionTypicalDays";
import { writeCourseSkeleton } from "@/lib/server/courseSkeleton";
import { PLACES_CONTENT_TTL_MS, PLACES_LATLNG_TTL_MS } from "@/lib/server/placesRetention";
import { currentMapsSource, isBackgroundSource, isMapsBudgetExhausted, isMapsThrottled, reserveMapsOp, runWithMapsRoute, runWithMapsSource } from "@/lib/server/mapsBudget";
import { createHash, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { acquireSyncBuildLock, bumpCourseCounter, bumpHumanEntry, checkSyncBuildSkip, isSyncBuiltToday, releaseSyncBuildLock, recordSyncBuildResult, type HumanEntry, recordAnchorReport, classifyLandmarkFailure, recordLandmarkGuardSkip, recordLandmarkRegion, landmarkRecordForBuild, recordRebuildEvent, recordUserAgent, recordHumanUserAgent, recordHumanUaCourse } from "@/lib/server/courseBuildStatus";
import { recordDeferredRebuild } from "@/lib/server/courseVisits";
import { isIndexedCourse } from "@/lib/indexedCourses";
import type { Place } from "@/lib/types";
import { pool } from "@/lib/server/db";
import { generateCourseV2, type FinalStop, type GenerateResultV2 } from "@/lib/server/courseRecommendV2";
import { decodePolyline, encodePolyline, haversineKm } from "@/lib/server/courseRoute";
import {
  MODE_SPEED_KMH,
  collectPoolStats,
  cuisineKeyword,
  fetchAreaCandidates,
  fetchLandmarkCandidates,
  isNightViewLandmark,
  matchesRequiredLandmark,
  REQUIRED_LANDMARK_NAMES,
  fetchSlotCandidates,
  isBeach,
  isEatingPlaceType,
  isIsland,
  isJetty,
  isKoreanRestaurant,
  isLargeFacility,
  isLodging,
  isNonAttractionVenue,
  isPier,
  isSpa,
  isTravelAgency,
  popularityOf,
  sameShop,
  stripBranchSuffix,
  type CourseTheme,
  type PoolStats,
  type RecommendSlot,
  type TravelMode,
  type TravelRadius,
} from "@/lib/server/courseRecommend";
import { liveCategoryBucket } from "@/lib/liveCategoryBucket";
import { LANDMARK_ALIASES, aliasCanonical, complexOf, isCanonicalAliasName, isPartOfLandmark, isSameAliasGroup, matchesLandmarkName } from "@/lib/requiredLandmarkNames";
import { isGenericSceneryName } from "@/lib/spotDisplayCategory";
import { daysToLabel, isCourseBriefThin } from "@/lib/coursePages";
import { recordLlmFallback } from "./llmStats";
import { courseSpotCategory } from "./courseSpotCategory";
import { expiresBeforeNextWarm } from "./warmPlan";
import { DOMESTIC_LOCALITY_NAMES, OVERSEAS_LOCALITY_NAMES, resolveRegionAlias, styleForRegion, type RegionStyle } from "@/lib/discoverData";
import { isDomesticCoordinate } from "@/lib/maps/regionForCoords";
import { routeLegColorStaticParam } from "@/lib/mapRouteColors";

/**
 * 트레쥴 콘텐츠 API(`/api/content/course-brief`)의 실제 조립 로직 —
 * 사전 워밍 크론(`/api/cron/warm-course-brief`)도 같은 로직을 그대로
 * 재사용해야 해서 여기 별도 모듈로 뺐다(작업지시서 2026-09-01 "PR #223
 * 검증 결과 + 후속" §3 — 워밍 크론이 필수가 됨). App Router의 route.ts는
 * GET/POST 등 정해진 이름만 export하는 관례라 buildBrief 같은 헬퍼를
 * route.ts에서 바로 export해 재사용하는 대신, 이 lib 모듈에 로직을 두고
 * route.ts는 얇은 어댑터로만 남긴다.
 *
 * 스펙은 AutoPipeline 쪽 지시서와 동일한 계약이라 필드명·구조를 임의로
 * 바꾸면 안 된다(작업지시서 2026-08-27 "트레쥴 콘텐츠 API"). 새 추천
 * 로직을 만들지 않고 기존 courseRecommendV2/courseRoute를 그대로
 * 재사용한다.
 */

export type CourseBriefScope = "domestic" | "overseas";

// 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형 7일)" §1·§6 —
// 3일 상한(D-053)은 알고리즘 한계가 아니라 이 타입의 하드코딩된 범위였다.
// 도시형 최대 5일(4박5일), 휴양형 최대 7일(5박7일)까지 넓힌다 — 실제
// 상한 검사는 maxDaysForStyle()이 스타일별로 한다(이 타입 자체는 "이
// 시스템이 다루는 범위"만 표현한다).
export type CourseDays = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface CourseBriefSpot {
  name: string;
  /**
   * 그 지역 랜드마크 풀(관광 명소 질의 `{지역} 관광명소`)에서의 응답 순서(1,2,3…) — 평점이 없어진 뒤의 "대표성" 신호다(작업지시서 2026-10-21 §2③). 풀에 없는 스팟은 생략한다.
   * AutoPipeline 은 제목·FAQ 의 대표 명소로 가장 작은 값을 쓴다. 순수 추가 필드.
   */
  landmarkRank?: number;
  /**
   * Google place id(해외 후보만 — 국내 Kakao id 는 넣지 않는다). 작업지시서 2026-10-16 "코스 → 일정 저장 후 장소 정보가 안 보임" §2-①:
   * 일정으로 저장될 때 상세(사진·평점·주소)를 런타임에 조회할 열쇠다. placeId 는 약관상 무기한 보관 가능 — 평점·사진·리뷰 수는 저장하지 않는다.
   */
  placeId?: string;
  category: string;
  lat: number;
  lng: number;
  order: number;
  // 이 스팟이 몇 일차인지 — 작업지시서 2026-09-06 "승격 후 실측" §3:
  // order가 날짜 구분 없는 평면 배열(1..N)이라 AutoPipeline이 블로그
  // 일차별 타임라인 표를 만들 수 없었다. 순수 추가 필드라 기존 계약을
  // 깨지 않는다.
  day: CourseDays;
  /** 다음 스팟까지 이동시간(분) — 마지막 스팟이거나 배편("boat")이면 null(배편 시간은 모른다 — 지어내지 않는다). */
  toNextMinutes: number | null;
  /**
   * 다음 스팟까지 이동수단. "boat"는 섬이 낀 구간(도로 경로가 없음이 확인된
   * 경우)이다. 하루의 마지막 스팟은 다음 구간이 없어 null이다(작업지시서
   * 2026-09-29 "#285 검증" §4 — 예전엔 기본값 "car"가 붙어 있었다).
   */
  toNextMode: LegMode | null;
  /**
   * 이 구간이 실제 경로가 아니라 추정이면 true(아니면 필드 자체가 없다) —
   * 작업지시서 2026-09-29 "#282 검증: 섬이 들어왔습니다. 그런데 섬까지
   * '차로' 갑니다" §2. 배편 구간은 항상 true, 그 밖의 구간은 직선 거리로
   * 대체된 경우(distanceSource가 "straight"가 되는 것과 같은 판정 —
   * 국내 도보의 의도된 직선은 제외). 순수 추가 필드.
   */
  toNextEstimated?: true;
  /**
   * 이 구간 값의 출처(하루의 마지막 스팟에는 없다) — 작업지시서 2026-10-07 "#297 검증" §3. "route" =
   * 실제 경로(또는 국내 도보처럼 의도된 직선 — toNextEstimated와 같은 판정), "straight" = 실제 경로를 못 구해
   * 직선 추정으로 대체됨(배편 구간 포함, toNextEstimated true와 항상 함께). 순수 추가 필드.
   */
  toNextSource?: "route" | "straight";
  /**
   * 대중교통(transit) 조회가 실패해 자동차(driving) 경로로 대신 구한 구간이면 "driving"(아니면 필드 없음) —
   * 작업지시서 2026-10-08 "#298 검증". 일본은 Google Directions가 대중교통 데이터를 거의 주지 않아 구간이
   * 전부 car로 바뀌었다. 시간·거리는 참고값으로 유효하나 실제 이동수단(대중교통)과 다르다는 표시. 순수 추가 필드.
   */
  toNextFallback?: "driving";
  /**
   * 원래(Google 공식) 이름 — name이 표시용으로 정리됐을 때만 채워진다
   * (cleanDisplayName 참고, 예: "대한불교조계종 제11교구 본사 불국사"의
   * name은 "불국사"). 작업지시서 2026-09-29 "#280 검증" §3 "원래 이름은
   * 별도 필드로 보존". 순수 추가 필드라 기존 계약을 깨지 않는다.
   */
  originalName?: string;
  /**
   * 이 스팟이 해변이면 true(아니면 필드 자체가 없다). category는
   * liveCategoryBucket으로 한글 버킷("관광지"·"기타" 등)이 돼 Google의
   * primaryType("beach")이 사라지므로, 휴양형 "해변 최소 1곳" 요건
   * (meetsResortBeachRequirement)이 이름만으로 판정하면 이름에 해변
   * 관련 단어가 없는 진짜 해변(섬 이름 등)을 놓친다 — 작업지시서
   * 2026-09-29 "#280 검증" §2. 순수 추가 필드.
   */
  beach?: true;
  /**
   * 이 스팟이 그날을 통째로 쓰는 종일시설(USJ·디즈니·동물원 등)이면 true(아니면 필드 자체가
   * 없다). 시설 날은 동반이 없으면 하루 1곳일 수 있어, AutoPipeline이 "하루 1곳 이하 = 일자 분배
   * 실패"로 오판해 코스를 건너뛰지 않도록 구분한다 — 작업지시서 2026-10-06 "#294 검증" §2.
   * 순수 추가 필드.
   */
  facilityDay?: true;
  /** 이 스팟이 숙소이면 true(아니면 필드 자체가 없다). 숙소는 그날 마지막 순서로 고정한다 — 작업지시서 2026-10-06 "#294 검증" §4. 순수 추가 필드. */
  lodging?: true;
}

export interface CourseBrief {
  /** 이 코스를 만들 때의 후보 풀 출처 집계(cache|google|degraded 호출 수와 후보 수) — 장애 로그용. 캐시에서 읽은 브리프에도 그대로 남는다. */
  poolStats?: PoolStats;
  region: string;
  days: CourseDays;
  totalDistanceKm: number;
  spots: CourseBriefSpot[];
  imageUrl: string | null;
  appUrl: string;
  /**
   * 평점 정책 — 작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만". 코스(spots)에는 평점·리뷰 수가 없다: 평점·사진·리뷰는 사용자가 장소를 눌렀을 때 상세 시트(Place Details)에서만
   * 보여 준다. 예전 spots[].rating · reviewCount · ratingSource 는 사라졌다 — AutoPipeline 은 이 필드로 계약 변경을 감지한다. placeId 는 계속 있다(무기한 보관 허용).
   */
  ratingPolicy: "on-click";
  /**
   * totalDistanceKm/toNextMinutes가 실제 경로(route) 기준인지, 하나라도
   * 실제 경로를 못 구해 직선거리(straight)로 대체됐는지 — 작업지시서
   * 2026-09-11 "해외 경로가 조용히 직선으로 떨어지고 있습니다" §3:
   * 실패해도 조용히 직선으로 폴백해 사흘 동안 해외 코스가 잘못된
   * 수치로 블로그에 발행된 것을 알아챌 수 없었다. 도보 구간(모빌리티
   * API가 애초에 다루지 않는, 의도된 폴백)은 "실패"로 안 세고, 그 외
   * 구간이 하나라도 직선으로 대체됐으면 "straight". AutoPipeline이 이
   * 필드를 보고 "직선거리 기준" 표기를 자동으로 붙일 수 있다.
   *
   * 작업지시서 2026-10-07 "#297 검증" §3 — 일부 구간만 실패했는데 코스 전체가 "straight"로 나가
   * AutoPipeline이 모든 이동 분을 지웠다(오사카·도쿄·KK). 이제 구간별 출처는 spots[].toNextSource가
   * 알려주고, 이 필드는 전부 실제 경로면 "route", 전부 직선 추정이면 "straight", 섞여 있으면 "mixed"다
   * (배편 구간은 세지 않는다). "mixed"면 toNextSource가 "route"인 구간의 이동 시간은 믿어도 된다.
   */
  distanceSource: "route" | "straight" | "mixed";
  /**
   * 일차별 이동 거리·스팟 수 — 작업지시서 2026-09-15 "og:image가
   * 404입니다" §4: AutoPipeline(지식iN 답변·블로그)이 "**1일차 (총 N
   * km)**" 같은 일차별 표기를 쓰고 싶어 하는데, 지금까지는 전체 합산
   * (totalDistanceKm)만 있어 1일 코스에서만 그 표기를 쓸 수 있었다.
   * assembleDaySpots가 이미 날짜별로 거리를 나눠 계산해두므로 합산만
   * 했다 — 클라이언트가 좌표로 추정하면 직선거리가 되어 부정확하다.
   * 권역명(예: "도심", "항만")은 넣지 않는다 — 지시서 §4: 사람이 붙이는
   * 이름이라 자동 판정하면 틀린다.
   */
  /** facilityDay: 그날이 종일시설 날이면 true(아니면 필드 없음) — spots[].facilityDay와 같은 신호(작업지시서 2026-10-06 "#294 검증" §2). */
  dayTotals: { day: CourseDays; distanceKm: number; spotCount: number; facilityDay?: true; /** 시설 날인데 근처 식당 후보가 없어 "시설 안 식당 이용"으로 안내하는 날(2026-12-05). */ facilityMeal?: true }[];
  /**
   * 일자별 동선 지도 — 작업지시서 2026-09-29 "일자별 동선 지도 · #279가
   * 경주에서 효과 없음 · 오사카 2일" §1: 블로그 7일 글에 7일 전체 지도
   * 한 장(imageUrl)이 일자마다 반복됐다. i번째 원소가 (i+1)일차 스팟·
   * 구간 경로만 그린 지도의 URL이다 — 번호 마커는 그날 순서대로 1부터,
   * 줌은 그날 스팟에 맞춘다. 그 날짜 지도를 못 만들었으면(키 미설정·
   * 생성 실패) 그 자리는 null이다. 구조 캐시 단계(지도 생성 이전)에는
   * 빈 배열이다 — imageUrl이 null인 것과 같은 의미.
   */
  dayImageUrls: (string | null)[];
}

const DEFAULT_THEME: CourseTheme = "balanced";
const DEFAULT_RADIUS: TravelRadius = 60;

export function resolveScope(region: string): CourseBriefScope {
  // OVERSEAS_LOCALITY_NAMES(discoverData.ts) — 이미 검증된 카탈로그의
  // 부산물이라 새로 만든 판정 로직이 아니다. 못 찾으면 국내로 취급한다
  // (기존 코스 만들기 화면의 기본 스코프와 동일).
  return OVERSEAS_LOCALITY_NAMES.has(region) ? "overseas" : "domestic";
}

/**
 * region이 이 앱이 실제로 아는 지역(국내/해외 정본 목록 — /api/content/regions와
 * 같은 소스)인지 확인한다. 작업지시서 2026-09-14 "미지원 지역이 엉뚱한
 * 동명 지역으로 바뀝니다" §1/§3 — resolveScope는 모르는 이름을 전부
 * "국내"로 기본 취급하다 보니, "발리"처럼 우리 카탈로그엔 없는 해외
 * 지명이 국내 라이브 검색(Kakao)으로 조용히 넘어가 우연히 같은 이름의
 * 국내 동네·상호(울산 온양읍 발리)와 매칭돼버렸다 — "데이터가 없는
 * 것보다 나쁜", 자신 있게 틀린 응답이었다. getCourseBrief가 이 함수로
 * 먼저 걸러 generateCourseV2를 아예 부르지 않는다.
 */
export function isSupportedRegion(region: string): boolean {
  return DOMESTIC_LOCALITY_NAMES.has(region) || OVERSEAS_LOCALITY_NAMES.has(region);
}

/**
 * getCourseBrief가 region을 지원하지 않는다고 판단하면 던진다 —
 * isSupportedRegion 실패(§3 1번) 또는 해외로 인식된 요청인데 실제 결과
 * 좌표가 한반도 안인 경우(§3 "최소한 이것만이라도") 둘 다 여기로 모인다.
 * 호출부(각 route.ts)가 이 타입을 캐치해 각자의 관례대로(JSON 거부 또는
 * course-open의 코스 만들기 화면 리다이렉트) 처리한다.
 */
export class UnsupportedRegionError extends Error {
  constructor(public readonly region: string) {
    super(`unsupported region: ${region}`);
    this.name = "UnsupportedRegionError";
  }
}

/**
 * 작업지시서 2026-09-27 "해외 코스 후보가 2개로 무너졌습니다" / "Places
 * API 비용 절감" A-6 — 고베 d2·교토 d1·오사카 d2가 전부 정확히 count=2로
 * 무너졌는데, 이게 "이 지역은 원래 후보가 적다"(정상적인 422 대상)인지
 * "Places 호출이 실패해서 얇아졌다"(일시적 문제, 재시도하면 나아질 수
 * 있음)인지 응답만으로 구분할 방법이 없었다. getCourseBrief가 이번
 * 생성 중 실제로 Places 호출 실패가 있었는지(onCandidateFetchFailure)를
 * 알고 있을 때만 이 에러를 던진다 — route.ts가 이걸 잡아 422가 아니라
 * 503(잠시 후 재시도)으로 응답한다.
 */
/** getCourseBrief 요청 출처 — user=사람(브라우저 UA + Accept-Language + 화면 요청), bot, internal(TraduleAutoPipeline), api(그 밖의 직접 호출). */
export type CourseRequestSource = "user" | "bot" | "internal" | "api";

export class TransientApiFailureError extends Error {
  constructor(
    public readonly region: string,
    public readonly spotCount: number,
  ) {
    super(`transient API failure while building course for ${region} (${spotCount} spots)`);
    this.name = "TransientApiFailureError";
  }
}

/**
 * 작업지시서 2026-12-06 #611 — 사람 요청 동기 빌드를 쿨다운·하루 몫 상한으로 건너뛴 경우. TransientApiFailureError 의 하위라
 * API 라우트들은 기존처럼 503/리다이렉트로 답하고, 코스 페이지만 이 타입을 잡아 "preparing"(200, noindex)으로 답한다.
 */
export class SyncBuildSkippedError extends TransientApiFailureError {
  constructor(region: string, public readonly skipReason: "cooldown" | "quota" | "repeat" | "locked" | "throttled") {
    super(region, 0);
    this.name = "SyncBuildSkippedError";
  }
}

/**
 * 작업지시서 2026-12-21 degraded-brief-guard — 검색이 실패한 채 만든 색인 코스가 사전 대표 명소 기준에 못 미쳐 저장하지 않았고(`reason`),
 * 쓸 수 있는 지난 저장본이 있어 페이지가 그것을 보여 줘야 할 때 던진다(`options.preferStaleOnDegraded` 로 고른 호출만). `brief` 는 저장하지 않은 새로 만든 코스다.
 */
export class DegradedBriefError extends Error {
  constructor(
    public readonly region: string,
    public readonly reason: string,
    public readonly brief: CourseBrief,
  ) {
    super(`degraded brief for ${region}: ${reason}`);
    this.name = "DegradedBriefError";
  }
}

/**
 * §3 "최소한 이것만이라도" — isSupportedRegion을 통과한(=해외 카탈로그에
 * 있는) 이름이라도, 실제 라이브 검색 결과 좌표가 전부 한반도 안이면
 * 이름만 맞고 완전히 다른 곳을 찾아온 것일 가능성이 크다. 순수 함수로
 * 뽑아둬야 buildBrief의 나머지 I/O(경로 조회·지도 생성·DB 캐시)를 몰라도
 * 단위 테스트로 확인할 수 있다.
 */
export function looksLikeMismatchedOverseasResult(scope: CourseBriefScope, spots: GeoPoint[]): boolean {
  return scope === "overseas" && spots.length > 0 && spots.every((s) => isDomesticCoordinate(s.lat, s.lng));
}

// 세 라우트(course-brief/course-map/course-open)가 공통으로 쓰는 days
// 파싱 — 작업지시서 2026-09-06 "승격 후 실측" §7-5: 승격 전 프로덕션이
// days=3 요청을 조용히 days=1로 깎아 응답했다("지원하지 않는 값은 조용히
// 축소하지 말고 400으로 거절"). 값이 없으면(생략) 1을 기본값으로 쓴다.
//
// 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형 7일)" §1·§6 —
// 1~3 하드코딩을 1~7로 넓힌다. 여기서는 형식(1~7 정수인지)만 본다 —
// 스타일별 상한(도시형 5·휴양형 7)은 지역을 알아야 판단할 수 있어 이
// 함수의 책임 밖이다(호출부가 maxDaysForStyle로 별도 확인한다).
export function parseDays(value: string | null): CourseDays | null {
  if (value == null) return 1;
  if (/^[1-7]$/.test(value)) return Number(value) as CourseDays;
  return null;
}

/**
 * 스타일별 최대 일수 — 작업지시서 §1: "도시형 하루 4~5곳을 돌면 4~5일이면
 * 대부분 다 봄", "휴양형은 5박7일이 흔함". D-053의 sanitizeDaysAgainstTripData
 * 는 AutoPipeline 쪽(별도 저장소) 로직이라 여기서 건드리지 않는다 — 이
 * 함수는 트레쥴 API 자체의 상한만 정한다.
 */
export function maxDaysForStyle(style: RegionStyle): CourseDays {
  return style === "resort" ? 7 : 5;
}

/**
 * 작업지시서 2026-09-23 "자동 코스 일수 확장" §4 표는 city: days×4,
 * resort: days×2였다 — 실제로 기존 city 2·3일 요청 다수가 이 기준에
 * 못 미쳐 새로 422가 났다(예측대로였다, 위 옛 주석 참고). 원인은 이
 * 세션이 §4를 "먼저 후보 풀을 일수에 맞게 늘리고, 그 다음 기준을
 * 올리라"는 순서로 구현하지 않고 기준만 올렸기 때문이다(작업지시서
 * 2026-09-28 "새 기준선이 멀쩡한 도시를 떨어뜨립니다" §2) — 후보 수집이
 * 아직 A-2(일수와 무관하게 지역당 한 번만 수집)로 바뀌지 않아 하루
 * 4~5곳을 안정적으로 채우지 못하는 지역이 흔했다.
 *
 * A-2가 들어오기 전까지 city 계수를 4 → 3으로 임시로 낮춘다 — **되돌리는
 * 게 아니라 순서를 맞추는 것**(지시서 원문)이다. A-2가 배포되면 다시
 * 4로 올려야 한다(§2 "①은 되돌리는 게 아니라 순서를 맞추는 것입니다.
 * A-2가 들어오면 ×4로 올리세요"). resort(days×2)는 이번에 건드리지
 * 않는다 — 세부 d5(9/10)·d7(13/14)도 기준선 근처에서 걸리긴 했지만,
 * 지시서 §2 "고칠 것" 목록이 명시한 대상은 도시형뿐이다. 공통 바닥값
 * 3(1일짜리조차 스팟 3곳 미만이면 애초에 코스라고 부르기 어렵다는
 * 기존 MIN_VIABLE_SPOTS 전제)은 스타일과 무관하게 유지한다.
 */
export function minViableSpots(style: RegionStyle, days: CourseDays): number {
  const perDay = style === "resort" ? 2 : 3;
  return Math.max(MIN_VIABLE_SPOTS, perDay * days);
}

/** "코스 만들기" 화면 — course-open이 빈 코스(스팟 0개)일 때 대체 목적지로 쓴다. appUrlFor와 분리해둬야 그쪽이 course-open URL로 바뀌어도 순환 리다이렉트가 안 생긴다. */
export function courseBuilderUrlFor(region: string): string {
  return `https://www.tradule.co.kr/course?region=${encodeURIComponent(region)}`;
}

// 작업지시서 2026-09-06 "승격 후 실측" §4 — 기존엔 지역·일수 정보가 없는
// "/course" 루트를 줘서 "이 코스 그대로 열기"라는 §B-2 요청과 맞지
// 않았다. course-open이 바로 그 역할(코스를 실제 계획으로 저장하고
// 공유 페이지로 보냄)을 하므로, appUrl 자체를 그 엔드포인트로 바꾼다
// (방법 A — course-open 자체 URL로 교체. course-open은 idempotent해서
// 여러 번 클릭해도 같은 계획으로 수렴한다).
export function appUrlFor(region: string, days: CourseDays): string {
  return `https://www.tradule.co.kr/api/content/course-open?region=${encodeURIComponent(region)}&days=${days}`;
}

// 이 응답 캐시는 course_cache가 아니라 place_candidate_cache를 쓴다
// (2026-08-27 지시서는 course_cache를 지정했었지만, 2026-09-01 "워밍
// 크론 필수화" 이후로는 맞지 않게 됐다 — course_cache는 courseRecommendV2
// 자신의 코스 재생성/리롤 상태용으로, 그쪽 코드가 5% 확률로 "1시간
// 지난 행"을 청소하는 잡을 이미 돌리고 있다. 워밍 크론은 하루 1회,
// 응답은 그 다음 크론이 돌 때까지(최대 ~24시간) 캐시가 살아 있어야
// 하는데, course_cache에 그대로 얹으면 TTL을 아무리 길게 잡아도 저
// 청소 잡이 1시간마다 물리적으로 행을 지워버려 워밍 효과가 사라진다.
// place_candidate_cache는 cache_key가 TEXT라 결정론적 UUID로 접어 넣는
// 우회도 필요 없어지고(코드도 단순해짐), 청소 주기도 30일이라 아래 TTL과
// 충돌하지 않는다 — 국내 평점 라이브 조회 캐시(아래 RATING_ENRICH_*)도
// 이미 같은 테이블을 이렇게 쓰고 있다.
const BRIEF_CACHE_TTL_MS = PLACES_CONTENT_TTL_MS; // 하루 1회 워밍 + 다음 크론까지 버틸 여유(1일 + 2시간)

// 배분/생성 로직을 바꿀 때마다 올린다 — 작업지시서 2026-09-07 "PR #234
// 프로덕션 검증 결과" §1: 캐시 키가 지역·일수만 반영해서, 알고리즘을
// 바꿔도(예: 이 배포의 지리 재배분 도입) 이미 캐시된 지역엔 옛 결과가
// TTL(26시간)이 지나기 전까지 계속 나갔다 — 워밍 크론이 미리 채워둔
// 인기 지역일수록 오히려 개선이 반영 안 되는 역설이었다("오사카 30m
// 근접쌍"이 실제로는 이 배포 이전 워밍 캐시였음이 실측으로 확인됨).
// 버전을 올리면 옛 캐시는 자연히 미스가 돼 다음 요청/워밍 때 새로
// 만들어진다 — 일괄 DELETE보다 안전하다(새 버전에 문제가 있으면 상수만
// 되돌려도 옛 캐시가 즉시 다시 유효해진다).
// course-open(itineraries 행)의 멱등 키에도 재사용한다 — 작업지시서
// 2026-09-08 "블로그에서 넘어온 코스가 비어 있습니다" §2: 알고리즘이
// 바뀌어도 콘텐츠 CTA로 이미 저장된 예전 계획이 계속 열렸다(itineraries."contentKey"에
// 이 버전이 안 들어가 있었음). export해서 course-open/route.ts가
// 직접 참조한다.
export const COURSE_ALGO_VERSION = 52; // 작업지시서 2026-10-30 "#348 검증" — 이름 사전 지역은 사전 명소를 사전 순서로 먼저 앵커로 뽑고(월정교 누락 수정)·가득 찬 날은 식당이 2곳이면 1곳을 빼고 추적 명소를 넣는다. 이전 51: // // 작업지시서 2026-10-30 "경주 야경 명소 배치" — 야경 명소(경주 동궁과 월지·월정교 · 오사카 도톤보리)는 그날 마지막 명소·월정교는 첨성대 권역 날·경주월드는 종일시설(시설 + 저녁 1곳)·하루 식사 최소 1 최종 보장(재배치 뒤 한 번 더)·종단 접두어 제거가 최종 결과를 바꾼다(색인 12개 워밍 안에서만 재생성). 이전 50: // // 작업지시서 2026-10-30 — 색인 코스 대표 명소 최소 보장·해외 도시형 권역 군집·핵심이 아닌 앵커(보문)는 시내 날 금지·국립공원 제외·하루 식사 최소 1·명소 최소 2가 최종 결과를 바꾼다(색인 12개 워밍 안에서만 재생성). 이전 49: // // 작업지시서 2026-10-29 "#343 검증" — 권역(군집 중심)별 후보 검색으로 하루 최소 4곳 채우기·접두어 변형 중복 코스 전체 제거·시내와 먼 곳(보문·경주월드)은 자기 날·사전 명소 보호가 최종 결과를 바꾼다(색인 12개 워밍 안에서만 재생성). 이전 48: // // 작업지시서 2026-10-29 "#342 검증" §2 — 이름 사전 국내 지역은 앵커를 권역(군집)별 날에 먼저 배정(하루 한도 8km·제주 15km)하고 하루 최소 4곳·우도 같은 배 섬 날 최대 3곳이 최종 결과를 바꾼다(색인 12개 워밍 안에서만 재생성). 이전 47: // // 작업지시서 2026-10-29 "#341 검증" §2 — 올레길 등 "코스" 이름 후보 제외·제주/부산 대표 명소 이름 사전·국내 앵커 수 확대·하루 스팟 간 최대 직선거리(8km, 제주 15km)·숙소 제외가 최종 결과를 바꾼다(색인 12개 워밍 안에서만 재생성). 이전 46: // // 작업지시서 2026-10-28 §1⑦ — 경주 대표 명소 이름 사전(불국사·석굴암·첨성대·대릉원·동궁과 월지)·지역명 접두어 변형 중복 제거·국내 하루 구성(식당 최대 2·명소 최소 2)이 최종 결과를 바꾼다(색인 대상 12개만 워밍으로 재생성). 이전 45: // // 작업지시서 2026-10-22 "#336 검증" §2⑥ — 종일시설 날은 시설 + 저녁 1곳(3km 이내 식당·야간형)까지이고 관광지·전망대·시장은 다른 날로 옮겨져 최종 결과를 바꾼다. 재생성 몫은 warm+rebuild 사용분만으로 센다(사용자 요청에 뺏기지 않음). 이전 44: // // 작업지시서 2026-10-21 "3km 구간 대중교통 59분" — 대중교통 상식 검사(구간 시간·이동수단)·다리 분류·spots[].landmarkRank 가 최종 결과를 바꾼다. 이전 43: // // 작업지시서 2026-10-21 "#333 검증" §3 — 야간형 스팟은 하루 마지막, 하루 카페 최대 1 을 재배치 뒤에도 보장, 종일시설 사전(해양 공원) 보강이 최종 결과를 바꾼다. 재생성은 방문 + 워밍 몫 안에서만(봇 제외). 이전 42: // // 작업지시서 2026-10-20 "#331 검증" §3 — 명소 슬롯에서 카페·식당 제외, 하루 순서 규칙(첫 스팟 식당·카페 금지 · 식당 연속 금지), 하루 카페 최대 1, 대표 랜드마크 days 곳, 종일시설 이름 보강이 최종 결과를 바꾼다. 일괄 재생성 금지(stale-while-rebuild·페이싱). 이전 41: // 작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만" — 후보 검색이 Pro 필드(평점 없음)로 바뀌고 품질 게이트·정렬 신호(검색 순위)가 달라져 코스 결과가 바뀐다. 일괄 재생성 금지 — stale-while-rebuild(직전 버전 캐시 서빙)로 방문된 조합만 페이싱 안에서 다시 만든다. 이전 40(설명): // 작업지시서 2026-10-15 장애 hotfix — 41 로 올리자 캐시가 전부 미스가 돼 첫 방문 재빌드가 Enterprise 오늘 상한을 소진하고 Pro 강등 빌드가 임계 미만으로 422→404 가 났다. 40 으로 되돌린다(풀 공유·페이싱 코드는 유지). 41 설명(이전):  작업지시서 2026-10-15 "긴급: 평점 검색 하루 만에 243/900" §2② — 후보 풀을 지역 단위 1벌로 공유(3일차 이후 넓히기는 식당 슬롯의 동의어 질의 1회뿐)해 코스 결과가 바뀐다. 일괄 재생성 금지 — 방문된 조합이 페이싱 안에서 천천히 다시 만들어진다. 이전 40: 작업지시서 2026-10-13 "긴급: Vercel Blob 한도 초과" — 지도를 Blob 대신 course-map URL(내용 해시)로 두는 변경은 imageUrl·dayImageUrls 값을 바꾸고, v39 캐시는 imageUrl 이 null 이라 올려야 모든 코스가 지도를 다시 얻는다. 이전 39: 작업지시서 2026-10-13 "#312 검증" — 도시형 원거리(지역 좌표 40km 근교 날 분리/제외)·섬 복귀 순서(섬은 그날 마지막)·cafe 타입 레스토랑 종류가 최종 결과를 바꾼다. 이전 38: 작업지시서 2026-10-13 "새 대표 일수 코스 점검" — 섬·해변 판정 규칙(식음료·공연 제외, 이름 끝 일치), 도시형 원거리 제외, marina 선착장→섬 순서, 식사 분산, 캐리비안베이·대관람차 이름 사전이 모두 최종 결과를 바꾼다. 이전 37: // 작업지시서 2026-10-12 "#306 검증: 오분류 2건 해결. 국내 테마파크 종류만" — 종일시설(isLargeFacility)이면 종류도 테마파크로 두는 규칙은 최종 브리프 조립 결과에만 있어, 버전을 올리지 않으면 서울 롯데월드 어드벤처가 26시간 동안 "관광지"인 v36 결과를 반환한다.

export function briefCacheKey(scope: CourseBriefScope, region: string, days: number): string {
  return `content-brief:${scope}:${normalizeForMatch(region)}:${days}:v${COURSE_ALGO_VERSION}`;
}

// 필드를 새로 추가할 때(ratingSource — 작업지시서 2026-09-05, day —
// 2026-09-06 "승격 후 실측" §3) TTL이 지나기 전까지는 그 필드 없이
// 저장된 오래된 payload가 그대로 반환될 수 있다 — 실제로 2026-09-06
// 검증 문서 §1에서 프리뷰의 경주(캐시 히트) 응답이 ratingSource=undefined로
// 관측됐다(도메스틱이라 카카오라서가 아니라, ratingSource 필드가 생기기
// 전에 캐시된 옛 payload였을 뿐). 새 필드를 추가할 때마다 이 목록에
// 검증을 더한다 — 필수 필드가 없는 캐시는 캐시 미스로 취급해 새로 만든다.
export function isFreshBriefPayload(payload: CourseBrief): boolean {
  // 새 형식(ratingPolicy) 또는 평점 정책 이전 형식(ratingSource)만 쓸 수 있다 — 옛 형식은 normalizeBriefPayload 가 읽을 때 새 형식으로 바꾼다.
  if (payload.ratingPolicy !== "on-click" && typeof (payload as { ratingSource?: unknown }).ratingSource !== "string") return false;
  if (typeof payload.distanceSource !== "string") return false;
  if (!Array.isArray(payload.spots)) return false;
  if (!Array.isArray(payload.dayTotals)) return false; // 작업지시서 2026-09-15 §4 — 이 필드가 생기기 전 캐시는 미스로 취급한다.
  if (!Array.isArray(payload.dayImageUrls)) return false; // 작업지시서 2026-09-29 §1 — 같은 이유.
  // 작업지시서 2026-09-23 "ASCII 라우트가 증명했습니다 + 기존 실패 캐시를
  // 비워주세요" §3 — isCacheableBrief(쓰기 경로, #268)는 앞으로 스팟 부족
  // brief가 캐시에 새로 들어가는 것만 막는다. 이미 들어간 빈약한 brief는
  // 읽기 경로에서 계속 그대로 반환돼 route가 다시 422를 낸다(고베
  // d2·교토 d1·오사카 d2). 여기서도 같은 기준으로 걸러 캐시 미스로
  // 취급해야 재생성된다. 작업지시서 2026-09-23 "자동 코스 일수 확장
  // (도시형 5일·휴양형 7일)" §4 이후로는 그 기준이 스타일·일수에 따라
  // 다르다(minViableSpots) — payload 자체에 region/days가 이미 있어
  // 별도 인자 없이 여기서 구할 수 있다.
  if (payload.spots.length < minViableSpots(styleForRegion(payload.region), payload.days)) return false;
  // 작업지시서 2026-09-29 "#277 검증: 세 가지는 됐고, 7일 코스에서
  // 해변이 사라졌습니다" §2 — 스팟 수 기준과 같은 이유로, 해변이 하나도
  // 없는 휴양형 결과도 읽기 경로에서 캐시 미스로 취급해야 한다(안
  // 그러면 캐시 TTL 26시간 동안 해변 없는 "휴양 코스"가 계속 나간다).
  if (!meetsResortBeachRequirement(payload.spots, styleForRegion(payload.region))) return false;
  return payload.spots.every((s) => typeof (s as { day?: unknown }).day === "number");
}

/**
 * 평점 정책(2026-10-20) 이전에 저장된 브리프를 새 계약으로 바꾼다 — spots 의 rating · reviewCount 와 ratingSource · ratingsUnavailable 을 걷어 내고 ratingPolicy 를 단다.
 * 이미 새 형식이면 그대로 돌려준다. 읽기 경로(readBriefCache · readPreviousVersionBrief)에서 항상 거치므로, 캐시에 옛 형식이 남아 있어도 응답은 새 계약이다.
 */
export function normalizeBriefPayload(payload: CourseBrief): CourseBrief {
  const legacy = payload as CourseBrief & { ratingSource?: string; ratingsUnavailable?: boolean };
  if (payload.ratingPolicy === "on-click" && legacy.ratingSource === undefined && legacy.ratingsUnavailable === undefined) return payload;
  const { ratingSource: _s, ratingsUnavailable: _u, ...rest } = legacy;
  void _s;
  void _u;
  return {
    ...rest,
    ratingPolicy: "on-click",
    spots: payload.spots.map((spot) => {
      const { rating: _r, reviewCount: _c, ...clean } = spot as CourseBriefSpot & { rating?: unknown; reviewCount?: unknown };
      void _r;
      void _c;
      return clean;
    }),
  };
}

/**
 * 같은 (scope, region, days)의 *다른 버전* 최종 브리프 중 가장 최근 것 — 26시간(PLACES_CONTENT_TTL_MS) 이내이고 현재 기준(isFreshBriefPayload)을 통과하는 것만.
 * 키 접두(`content-brief:{scope}:{region}:{days}:v`)를 SQL 의 left()로 비교한다(지역명의 LIKE 와일드카드 문자와 무관).
 */
export async function readPreviousVersionBrief(scope: CourseBriefScope, region: string, days: number): Promise<{ brief: CourseBrief; version: string } | null> {
  const current = briefCacheKey(scope, region, days);
  const prefix = current.slice(0, current.lastIndexOf(":v") + 2);
  const result = await pool.query<{ cache_key: string; payload: CourseBrief; created_at: string }>(
    `select cache_key, payload, created_at from place_candidate_cache
      where left(cache_key, $1) = $2 and cache_key <> $3 and created_at > now() - ($4 || ' milliseconds')::interval
      order by created_at desc limit 5`,
    [prefix.length, prefix, current, String(PLACES_CONTENT_TTL_MS)],
  );
  for (const row of result.rows) {
    if (isFreshBriefPayload(row.payload)) return { brief: normalizeBriefPayload(row.payload), version: row.cache_key.slice(prefix.length) };
  }
  return null;
}

/**
 * 캐시에 있는 브리프만 읽는다(없으면 null) — 외부 호출을 하지 않는다. 현재 버전 캐시가 우선이고, 없으면 직전 버전(26시간 이내). course-open 이
 * 오래된 공유 일정을 교체할 때 Places 추가 호출 없이 쓰려는 용도다(작업지시서 2026-10-16 "#326 검증" §3①).
 */
export async function peekBrief(rawRegion: string, days: CourseDays): Promise<CourseBrief | null> {
  const region = resolveRegionAlias(rawRegion);
  if (!isSupportedRegion(region)) return null;
  const scope = resolveScope(region);
  const current = await readBriefCache(briefCacheKey(scope, region, days)).catch(() => null);
  if (current) return current;
  const previous = await readPreviousVersionBrief(scope, region, days).catch(() => null);
  return previous?.brief ?? null;
}

/**
 * 색인 대상 코스가 "오늘 워밍에서 밀렸을 때" 빈 화면 대신 지난 저장본을 내보내기 위한 읽기 —
 * 2026-12-14 "트레쥴 수익화·SEO 점검" 초안.
 *
 * 배경(실측): 워밍 크론은 하루 1회·페이싱 몫(health: 필요 131 / 몫 75) 안에서만 돌아
 * 2026-12-14 에는 오사카 3일·홍콩 3일이 "워밍 몫 소진(pacing)"으로 빠졌다. 두 코스의 마지막
 * 저장본은 26시간(BRIEF_CACHE_TTL_MS)을 넘겨 readBriefCache·readPreviousVersionBrief 둘 다
 * 걸러졌고, 페이지는 200 + "코스를 새로 고치는 중"(내용 0)으로 나갔다 — 색인된 돈 버는
 * 페이지가 하루씩 비는 셈이다. 사이트맵에는 그대로 남아 있어 구글에겐 soft 404 가 된다.
 *
 * 그래서 TTL 을 넘긴 저장본까지 연다(기본 72시간 = 워밍을 이틀 연속 놓쳐도 버팀).
 * 단, isFreshBriefPayload(현재 알고리즘 버전·필수 필드)를 통과한 것만 쓴다 — 옛 형식
 * 응답을 되살리지 않는다. Google Places 데이터 보관 상한(30일) 안이고 화면에
 * GoogleAttribution 이 그대로 남는다.
 *
 * ⚠️ 72시간은 "TTL 을 26시간으로 짧게 잡은 원래 정책(작업지시서 2026-10-14)"을 바꾸는
 * 결정이다 — 운영자가 더 짧게(48시간) 혹은 더 길게 조정하려면 이 상수만 바꾼다.
 */
export const STALE_BRIEF_MAX_AGE_MS = 72 * 60 * 60 * 1000;

export async function peekStaleBrief(rawRegion: string, days: CourseDays, maxAgeMs = STALE_BRIEF_MAX_AGE_MS): Promise<CourseBrief | null> {
  const region = resolveRegionAlias(rawRegion);
  if (!isSupportedRegion(region)) return null;
  const scope = resolveScope(region);
  const current = briefCacheKey(scope, region, days);
  const prefix = current.slice(0, current.lastIndexOf(":v") + 2);
  try {
    const result = await pool.query<{ payload: CourseBrief }>(
      `select payload from place_candidate_cache
        where left(cache_key, $1) = $2 and created_at > now() - ($3 || ' milliseconds')::interval
        order by created_at desc limit 5`,
      [prefix.length, prefix, String(maxAgeMs)],
    );
    for (const row of result.rows) {
      if (isFreshBriefPayload(row.payload)) return normalizeBriefPayload(row.payload);
    }
  } catch (err) {
    console.error("[courseBrief] stale-brief read failed:", err);
  }
  return null;
}

/** 72시간 안의 지난 저장본이 장소 수·해변 기준을 넘어 화면에 쓸 수 있으면 그것을, 아니면 null(읽기 1회, 외부 호출 없음). */
export async function peekUsableStaleBrief(rawRegion: string, days: CourseDays): Promise<CourseBrief | null> {
  const stale = await peekStaleBrief(rawRegion, days).catch(() => null);
  return stale && isCacheableBrief(stale.spots, styleForRegion(resolveRegionAlias(rawRegion)), days) ? stale : null;
}

export async function readBriefCache(key: string): Promise<CourseBrief | null> {
  const result = await pool.query<{ payload: CourseBrief; created_at: string }>(
    `select payload, created_at from place_candidate_cache where cache_key = $1`,
    [key],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (Date.now() - new Date(row.created_at).getTime() > BRIEF_CACHE_TTL_MS) return null;
  if (!isFreshBriefPayload(row.payload)) return null;
  return normalizeBriefPayload(row.payload);
}

/**
 * 사이트맵 후보 기록 — 작업지시서 2026-10-08 "#300 검증" §3①. 브리프 캐시 키에는 알고리즘 버전이 들어가
 * 버전이 오를 때마다 사이트맵 목록이 비었다. 이 기록은 버전과 무관한 별도 키(`course-sitemap:{지역}:{일수}`)로,
 * "이 (지역, 일수)가 한 번이라도 200(API 기준 + 페이지 기준)을 통과한 시각"만 남긴다 — created_at을
 * 통과할 때마다 갱신하고, place_candidate_cache의 30일 정리(courseRecommend.ts)가 곧 "최근 30일 내"
 * 기준이다. 페이지는 열릴 때 새 버전으로 만든다. 실패해도 브리프 생성에는 영향이 없다.
 */
export function courseSitemapKey(region: string, days: number): string {
  return `course-sitemap:${normalizeForMatch(region)}:${days}`;
}

export async function recordConfirmedCoursePage(brief: Pick<CourseBrief, "region" | "days" | "spots">, style: RegionStyle, days: CourseDays): Promise<void> {
  if (!isCacheableBrief(brief.spots, style, days)) return;
  if (isCourseBriefThin(brief.spots, minViableSpots(style, days))) return;
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, $2)
       on conflict (cache_key) do update set payload = excluded.payload, created_at = now()`,
      [courseSitemapKey(brief.region, days), JSON.stringify({ region: brief.region, days })],
    );
  } catch (err) {
    console.error("[courseBrief] sitemap record failed:", err);
  }
}

async function writeBriefCache(key: string, brief: CourseBrief): Promise<void> {
  await pool.query(
    `insert into place_candidate_cache (cache_key, payload) values ($1, $2)
     on conflict (cache_key) do update set payload = excluded.payload, created_at = now()`,
    [key, JSON.stringify(brief)],
  );
  await writeCourseSkeleton(key, brief); // 순서표(#702) — 실패는 안에서 삼킨다
}

/** 하버사인 거리(km) → mode 속도로 환산한 이동 시간(분), 반올림. */
function minutesForKm(km: number, mode: TravelMode): number {
  return Math.round((km / MODE_SPEED_KMH[mode]) * 60);
}

function round1(km: number): number {
  return Math.round(km * 10) / 10;
}

/** generateCourseV2 결과에서 실제 스톱(FinalStop[])만 뽑는다 — "mock"(빈 결과) 응답엔 course 필드가 아예 없다. */
function stopsOf(result: Awaited<ReturnType<typeof generateCourseV2>>): FinalStop[] {
  return "course" in result ? result.course : [];
}

// 구간 거리 기준 이동수단 분기(작업지시서 2026-09-01 §3 — 실측에서
// "황리단길 → 황남시장 1분 car"처럼 도보 거리인데 car로 나와 부자연스러운
// 문구가 나온 문제). 1km 미만은 반드시 walk, 그 위는 대중교통이 실질적인
// 국내 대비 해외에서만 transit을 쓰고 국내는 car로 — courseRecommendV2가
// mode="car"를 기본으로 코스를 짜는 국내 특성과 맞춘다.
const WALK_MAX_KM = 1;
const TRANSIT_OR_CAR_MAX_KM = 5;
export function modeForDistance(km: number, scope: CourseBriefScope): TravelMode {
  if (km < WALK_MAX_KM) return "walk";
  if (km <= TRANSIT_OR_CAR_MAX_KM) return scope === "overseas" ? "transit" : "car";
  return "car";
}

// ---------------------------------------------------------------- 실제 경로 조회
//
// 작업지시서 2026-09-08 "이동 거리·시간이 직선거리입니다": totalDistanceKm/
// toNextMinutes가 하버사인(직선) 거리를 고정 속도(MODE_SPEED_KMH)로 나눈
// 추정값이었다 — 통영 "사량도 → 중앙활어시장 21km, 차량 51분"처럼 실제로는
// 배로만 갈 수 있는 구간도 차로 갈 수 있다고 단언해버렸다(직선 21km ÷
// 24.8km/h). 국내는 카카오모빌리티 길찾기(자동차), 해외는 Google
// Directions API로 실제 경로의 거리·소요시간·폴리라인을 받는다.
//
// 도보 구간(WALK_MAX_KM 이하)은 실경로 조회 대상이 아니다 — 카카오
// 모빌리티는 자동차 경로만 제공하고, 짧은 도보 구간까지 매 요청마다
// API를 태우는 건 이 지시서의 핵심 문제(사량도류 오판)에 비해 비용
// 대비 효과가 낮다. 기존처럼 직선 ÷ 도보 속도 추정을 그대로 쓴다.

const ROUTE_CALL_TIMEOUT_MS = 4000;
// 한 코스(모든 날짜 합산) 전체의 실제 경로 조회에 쓸 수 있는 총 시간 —
// 이걸 넘기면 남은 구간은 실패로 보지 않고(스팟을 지우지 않고) 그냥
// 직선 추정으로 폴백한다. liveEnrichSpots의 enrichBudgetMs와 같은
// "예산 초과는 무응답이 아니라 조용한 성능 저하"원칙(작업지시서
// 2026-09-01 §2-1)을 여기도 적용한다 — 구조 캐시를 쓰기 전 단계라
// 여기서 무한정 기다리면 응답 자체가 늦어진다.
const ROUTING_BUDGET_MS = 15000;
// 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형 7일)" §5 —
// 위 고정값은 기존 최대 3일(약 10구간) 기준으로 실측·검증된 값이다.
// 최대 일수가 5·7일로 늘면 구간 수도 그만큼 늘어(도시형 5일 약 20구간,
// 휴양형 7일 약 14구간 — 지시서 §5 자체 추산) 같은 예산을 나눠 쓰면
// 뒤쪽 구간일수록 예산 초과로 직선 추정 폴백이 잦아진다. 구간 수에
// 비례해 늘리되, 기존 1~3일 실측 검증치(15초) 밑으로는 절대 줄지
// 않는다 — ROUTING_BUDGET_MS_PER_SEGMENT는 15000ms÷약 10구간(3일 기준)의
// 근사치다. 실제 늘어난 예산이 충분한지는 이 세션이 라이브로 확인하지
// 못했다(§7 "먼저 재보라"는 실측 지시를 배포 환경 접근 없이 수행할 수
// 없었다) — Cowork가 배포 후 확인해야 한다.
const ROUTING_BUDGET_MS_PER_SEGMENT = 1500;
// 작업지시서 §3 ★ "소요시간이 비정상적으로 큼(예: 3시간 초과)" — 실제
// 경로가 잡히더라도 이 이상이면 사실상 당일 코스에 못 낄 곳으로 보고
// 뺀다(예: 육로로 크게 돌아가야 하는 곳).
const MAX_SEGMENT_MINUTES = 180;

export interface RouteMeasurement {
  distanceKm: number;
  durationMinutes: number;
  /** 정적 지도 path= 파라미터 값(색상·굵기·좌표 전부 포함) — 실제 경로 폴리라인이 있으면 그걸, 없으면 두 지점을 잇는 직선을 쓴다. */
  mapPath: string;
  /**
   * 실제 도로를 따라가는 좌표열 — mapPath와 달리 Static Maps 전용 문자열이
   * 아니라 지도 SDK(Google/Kakao) Polyline에 바로 넘길 수 있는 배열이다.
   * 작업지시서 2026-09-11 "계획 탭 동선을 실제 경로로" §3 — /api/routes가
   * 이 필드를 그대로 클라이언트에 돌려준다. 실제 경로를 못 구해 직선으로
   * 폴백한 경우(straightRouteMeasurement)는 null — "이 거리·시간은 진짜
   * 경로 값이 아니다"를 이 필드 하나로 구분할 수 있게 한다.
   */
  points: { lat: number; lng: number }[] | null;
}
/**
 * 구간 이동수단 — TravelMode(도보·대중교통·자동차)에 "boat"를 더한다.
 * TravelMode 자체는 반경 계산·플래너 UI가 널리 쓰므로 넓히지 않고, 코스
 * 브리프 구간에만 배편을 표현한다(작업지시서 2026-09-29 "#282 검증" §2).
 */
export type LegMode = TravelMode | "boat";

export interface RouteResult extends RouteMeasurement {
  mode: LegMode;
  /** 대중교통 조회가 실패해 자동차 경로로 대신 구한 구간이면 "driving" — 작업지시서 2026-10-08 "#298 검증". */
  fallback?: "driving";
}

/**
 * 섬이 낀 구간 — 도로 경로가 없음이 확인됐을 때(routeDayStops) 자동차
 * 직선 추정을 채우던 것을 "배"로 정직하게 표시한다. 시간은 모른다(0으로
 * 채우고 assembleDaySpots가 toNextMinutes를 null로 낸다 — 배편 시간을
 * 지어내지 않는다), 거리는 합계에서 빠지도록 0으로 둔다, points가 null이라
 * 지도에는 추정(회색 직선)으로 그려진다.
 */
export function boatLegMeasurement(a: GeoPoint, b: GeoPoint): RouteResult {
  return { distanceKm: 0, durationMinutes: 0, mapPath: mapPathParam([a, b]), points: null, mode: "boat" };
}

type NamedPoint = GeoPoint & { category?: string; name: string };

/**
 * 두 스팟 중 하나가 섬이고 서로 1km 이상 떨어져 있으면 배 구간(boatLegMeasurement),
 * 아니면 null — routeDayStops의 섬 규칙을 순수 함수로 뽑은 것이다. 1km
 * 미만은 같은 섬 안의 이동으로 보고 기존 도보 규칙에 맡긴다.
 */
export function boatLegIfIslandCrossing(a: NamedPoint, b: NamedPoint): RouteResult | null {
  if (!isIsland(a) && !isIsland(b)) return null;
  if (haversineKm(a, b) < WALK_MAX_KM) return null;
  return boatLegMeasurement(a, b);
}

/**
 * 코스 단위 distanceSource — 구간(배편 제외)이 전부 실제 경로면 "route", 전부 직선 추정이면 "straight",
 * 섞여 있으면 "mixed". 구간별 출처(toNextSource)에서 계산하므로 평점 보강 단계의 1번 자리 맞바꿈으로
 * 구간이 바뀌어도 항상 최종 spots와 일치한다. 구간이 하나도 없으면(하루 1곳뿐) "route".
 */
export function computeDistanceSource(spots: readonly CourseBriefSpot[]): CourseBrief["distanceSource"] {
  const legs = spots.filter((s) => s.toNextMode != null && s.toNextMode !== "boat");
  const straight = legs.filter((s) => s.toNextSource === "straight").length;
  if (straight === 0) return "route";
  return straight === legs.length ? "straight" : "mixed";
}

/** 이 구간이 실제 경로가 아닌 추정인가 — 배편은 항상, 그 밖엔 직선 폴백(국내 도보의 의도된 직선은 제외). hadStraightFallback과 같은 판정이다. */
export function isEstimatedLeg(seg: Pick<RouteResult, "mode" | "points">, scope: CourseBriefScope): boolean {
  if (seg.mode === "boat") return true;
  return seg.points == null && !(seg.mode === "walk" && scope === "domestic");
}

// mapPathParam/mapPathParamEncoded가 세그먼트를 만드는 시점엔 아직 "몇
// 일차"인지 모른다(둘 다 leg 하나만 보고 호출되는 leg 단위 함수라서) —
// 일단 이 기본색으로 찍어두고, 날짜별로 다 모인 뒤(buildBrief의
// routedDays.forEach)에 recolorMapPathForDay가 실제 팔레트 색으로
// 되칠한다. 작업지시서 2026-09-15 "공유 품질 4건" §3 참고.
const DEFAULT_MAP_PATH_COLOR = "0x0000ffcc";

/** Static Maps path= 값 하나를 좌표 목록으로 만든다 — 점 2개짜리 직선 폴백(straightRouteMeasurement)처럼 애초에 짧은 경우에만 쓴다. */
export function mapPathParam(points: GeoPoint[]): string {
  const coords = points.map((p) => `${p.lat},${p.lng}`).join("|");
  return `color:${DEFAULT_MAP_PATH_COLOR}|weight:3|${coords}`;
}

/**
 * Static Maps path= 값을 인코딩된 폴리라인으로 만든다 — mapPathParam과
 * 달리 좌표를 그대로 나열하지 않아 점이 많아도 훨씬 짧다. 작업지시서
 * 2026-09-11 "해외 경로 해결 / 지도 이미지가 전부 사라졌습니다" §2:
 * 카카오 실제 경로(수십 점)가 raw 좌표 나열이라 URL 길이 상한(8,192자)을
 * 넘겨 지도 자체가 통째로 안 만들어지는 원인이었다. 구글 경로는
 * Directions API가 애초에 인코딩된 형태를 줘서 이 문제가 없었다.
 */
export function mapPathParamEncoded(points: GeoPoint[]): string {
  return `color:${DEFAULT_MAP_PATH_COLOR}|weight:3|enc:${encodePolyline(points)}`;
}

/**
 * mapPathParam(Encoded)가 찍어둔 기본색을 날짜 인덱스에 맞는 팔레트
 * 색으로 되칠한다 — 작업지시서 2026-09-15 "공유 품질 4건" §3: "날짜가
 * 다르면 색 계열도 다르게 해주세요. 3일 계획이면 하루씩 구분돼야
 * 합니다". 세그먼트를 만드는 leg 단위 함수들(mapPathParam 등)의
 * 시그니처를 바꿔 day 인덱스를 전달하는 대신(그 함수들은 여러 곳에서
 * leg 단위로 재사용되고 이미 단위 테스트로 고정돼 있다), 날짜별로 다
 * 모인 뒤 이 순수 함수 하나로 문자열을 치환하는 쪽이 훨씬 적은 변경으로
 * 같은 결과를 낸다.
 */
export function recolorMapPathForDay(mapPath: string, dayIndex: number): string {
  return mapPath.replace(DEFAULT_MAP_PATH_COLOR, routeLegColorStaticParam(dayIndex));
}

// 작업지시서 2026-09-15 "도보 구간이 직선으로 그려집니다" §5 — Static
// Maps는 점선을 못 그리니 색을 흐리게 해서 "이 구간은 추정"을 표시한다.
// 요일별 팔레트(recolorMapPathForDay)보다 우선한다 — 실제 경로인지
// 여부가 어느 날짜인지보다 더 중요한 신호라, 추정 구간은 날짜와
// 무관하게 항상 이 회색을 쓴다.
const ESTIMATED_MAP_PATH_COLOR = "0x9e9e9e88";

export function recolorMapPathAsEstimated(mapPath: string): string {
  return mapPath.replace(DEFAULT_MAP_PATH_COLOR, ESTIMATED_MAP_PATH_COLOR);
}

// 카카오 vertexes/구글 상세 경로는 도로 하나당 점이 수십~수백 개라
// 일정 간격으로 솎아낸다(양 끝은 항상 포함해 경로가 끊겨 보이지 않게
// 한다) — 인코딩(위 mapPathParamEncoded)으로 이미 짧아지지만, 여러 날짜·
// 여러 구간이 한 지도에 다 들어가는 course-brief 지도는 그래도 값이
// 몇 배로 쌓일 수 있어 상한을 더 보수적으로 낮춘다(작업지시서 §2:
// "그래도 길면 60 → 25로").
const MAX_MAP_PATH_POINTS = 25;
export function simplifyPath(points: GeoPoint[]): GeoPoint[] {
  if (points.length <= MAX_MAP_PATH_POINTS) return points;
  const step = (points.length - 1) / (MAX_MAP_PATH_POINTS - 1);
  return Array.from({ length: MAX_MAP_PATH_POINTS }, (_, i) => points[Math.round(i * step)]);
}

export function straightRouteMeasurement(a: GeoPoint, b: GeoPoint, mode: TravelMode): RouteResult {
  const km = haversineKm(a, b);
  return { distanceKm: km, durationMinutes: minutesForKm(km, mode), mapPath: mapPathParam([a, b]), points: null, mode };
}

/** 실측(거리·소요시간)에 §3 ★ "3시간 초과" 상한을 적용한다 — 넘으면 "no-route"(그 스팟을 코스에서 뺀다). */
export function applyDurationCap(measurement: RouteMeasurement, mode: TravelMode): RouteResult | "no-route" {
  if (measurement.durationMinutes > MAX_SEGMENT_MINUTES) return "no-route";
  return { ...measurement, mode };
}

const KAKAO_DIRECTIONS_URL = "https://apis-navi.kakaomobility.com/v1/directions";

/** 로그에 남길 "구간 좌표" 표기 — fetchKakaoDrivingRoute/fetchGoogleDirectionsRoute 실패 로그에서 공통으로 쓴다. */
function legCoordsLabel(a: GeoPoint, b: GeoPoint): string {
  return `${a.lat},${a.lng}->${b.lat},${b.lng}`;
}

/**
 * 국내 자동차 구간의 실제 경로 — 카카오모빌리티 길찾기(자동차 전용).
 * 응답이 없거나(네트워크 오류·타임아웃·API 키 미설정 등) result_code가
 * "이 장소 자체에 대한 판단이 아닌" 경우는 null을 돌려줘 호출부가 직선
 * 추정으로 폴백하게 한다(liveDomesticRatingFor와 같은 원칙 — "확인
 * 못 함"과 "확인했더니 안 됨"을 구분한다). result_code가 명확히
 * "경로 없음"(1: 경로 탐색 실패, 2: 그래프 생성 실패 — 사량도처럼
 * 도로망 자체가 없는 경우가 여기 해당)일 때만 "no-route"를 돌려줘
 * 그 스팟을 코스에서 빼도록 한다.
 */
export async function fetchKakaoDrivingRoute(a: GeoPoint, b: GeoPoint): Promise<RouteMeasurement | "no-route" | null> {
  const apiKey = process.env.KAKAO_REST_API_KEY;
  if (!apiKey) return null;
  const url = new URL(KAKAO_DIRECTIONS_URL);
  url.searchParams.set("origin", `${a.lng},${a.lat}`);
  url.searchParams.set("destination", `${b.lng},${b.lat}`);
  url.searchParams.set("priority", "RECOMMEND");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROUTE_CALL_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { Authorization: `KakaoAK ${apiKey}` }, signal: controller.signal });
    if (!res.ok) {
      // 작업지시서 2026-09-11 "해외 경로 해결 / 지도 이미지가 전부
      // 사라졌습니다" §3 — 실패해도 null만 돌아오고 왜 실패했는지
      // 아무 데도 안 남던 것을 고친다.
      console.warn(`[courseBrief] kakao directions http ${res.status} for ${legCoordsLabel(a, b)}`);
      return null;
    }
    const data = (await res.json()) as {
      routes?: Array<{
        result_code: number;
        result_msg?: string;
        summary?: { distance: number; duration: number };
        sections?: Array<{ roads?: Array<{ vertexes?: number[] }> }>;
      }>;
    };
    const route = data.routes?.[0];
    if (!route) return null;
    if (route.result_code !== 0) {
      if (route.result_code === 1 || route.result_code === 2) return "no-route"; // 확정적 "경로 없음" — 이건 실패가 아니라 정상적인 판정이라 로그 대상이 아니다
      console.warn(`[courseBrief] kakao directions result_code=${route.result_code} (${route.result_msg ?? "no result_msg"}) for ${legCoordsLabel(a, b)}`);
      return null;
    }
    if (!route.summary) return null;
    // vertexes는 [lng, lat, lng, lat, ...] 평면 배열이 도로(section.roads[])
    // 마다 나뉘어 있다 — 전부 이어 붙여 하나의 경로 좌표열로 만든다.
    const flatVertexes = (route.sections ?? []).flatMap((s) => (s.roads ?? []).flatMap((r) => r.vertexes ?? []));
    const points: GeoPoint[] = [];
    for (let i = 0; i + 1 < flatVertexes.length; i += 2) points.push({ lng: flatVertexes[i], lat: flatVertexes[i + 1] });
    const simplified = simplifyPath(points.length > 0 ? points : [a, b]);
    return {
      distanceKm: route.summary.distance / 1000,
      durationMinutes: Math.round(route.summary.duration / 60),
      mapPath: mapPathParamEncoded(simplified), // raw 나열(mapPathParam)이면 URL 길이 상한을 넘긴다 — §2 참고
      points: simplified,
    };
  } catch (err) {
    console.warn(`[courseBrief] kakao directions request failed for ${legCoordsLabel(a, b)}:`, err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const GOOGLE_DIRECTIONS_URL = "https://maps.googleapis.com/maps/api/directions/json";

/**
 * 해외 구간의 실제 경로 — Google Directions API. GOOGLE_MAPS_SERVER_KEY
 * (Static Maps 전용으로 이미 등록된, 리퍼러 제한 없는 서버 키 —
 * generateCourseMapImage 주석 참고)를 재사용한다.
 *
 * 이 키는 원래 GCP 콘솔에서 "Maps Static API만" 허용하도록 API 제한이
 * 걸려 있어 REQUEST_DENIED로 막혀 있었다 — 작업지시서 2026-09-11 "해외
 * 경로 해결 / 지도 이미지가 전부 사라졌습니다" §1: 그 허용 목록에
 * Directions API를 추가한 뒤(GCP 콘솔 작업, 코드 밖) 전파 완료 후
 * 정상 작동이 실측으로 확인됐다. REQUEST_DENIED를 포함해 상태가
 * OK/ZERO_RESULTS/NOT_FOUND가 아닌 모든 경우는 여전히 "이 장소 판단이
 * 아님"으로 처리해 직선 추정으로 폴백한다(조용히 저하될 뿐 응답 자체가
 * 깨지진 않는다) — 다만 이제 그 이유(status·error_message)를 로그로
 * 남긴다(§3: "그 한 줄만 로그에 있었으면 10분 만에 끝났을 일").
 */
export async function fetchGoogleDirectionsRoute(a: GeoPoint, b: GeoPoint, mode: "walking" | "transit" | "driving"): Promise<RouteMeasurement | "no-route" | null> {
  const apiKey = process.env.GOOGLE_MAPS_SERVER_KEY;
  if (!apiKey) return null;
  // 작업지시서 2026-10-14 "Places 호출 비용" §2① — 경로 조회는 월 무료 한도(90%)까지만. 닿으면 null(호출부가 직선 추정으로 폴백한다).
  if (!(await reserveMapsOp("routes")).allowed) return null;
  const url = new URL(GOOGLE_DIRECTIONS_URL);
  url.searchParams.set("origin", `${a.lat},${a.lng}`);
  url.searchParams.set("destination", `${b.lat},${b.lng}`);
  url.searchParams.set("mode", mode);
  url.searchParams.set("key", apiKey);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROUTE_CALL_TIMEOUT_MS);
  // 작업지시서 2026-10-14 "Google API 사용처 문서화" §1② — Directions 오류율(콘솔 30일 약 17%)의 원인을 로그로 가리기 위해 호출마다 응답 status 를 한 줄로 남긴다.
  // `[directions] status=OK|ZERO_RESULTS|NOT_FOUND|OVER_QUERY_LIMIT|REQUEST_DENIED|http_4xx|REQUEST_FAILED mode=… scope=…` — Vercel 로그에서 status 별로 센다.
  let directionsStatus = "REQUEST_FAILED";
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      directionsStatus = `http_${res.status}`;
      console.warn(`[courseBrief] route-fail ${legCoordsLabel(a, b)} mode=${mode} status=http_${res.status}`);
      return null;
    }
    const data = (await res.json()) as {
      status: string;
      error_message?: string;
      routes?: Array<{ legs?: Array<{ distance?: { value: number }; duration?: { value: number } }>; overview_polyline?: { points: string } }>;
    };
    directionsStatus = data.status;
    if (data.status === "ZERO_RESULTS" || data.status === "NOT_FOUND") {
      console.log(`[courseBrief] route-fail ${legCoordsLabel(a, b)} mode=${mode} status=${data.status}`);
      return "no-route";
    }
    if (data.status !== "OK") {
      // OVER_QUERY_LIMIT/REQUEST_DENIED/UNKNOWN_ERROR 등 — 이 장소
      // 판단이 아니다. error_message에 구글이 거부 이유를 정확히
      // 적어준다(예: "REQUEST_DENIED: API not authorized") — 이걸
      // 로그에 안 남겨 GCP 키 제한 문제를 추적하는 데 2시간 가까이
      // 걸렸다(§3).
      console.warn(`[courseBrief] route-fail ${legCoordsLabel(a, b)} mode=${mode} status=${data.status} (${data.error_message ?? "no error_message"})`);
      return null;
    }
    const route = data.routes?.[0];
    const leg = route?.legs?.[0];
    if (!route || !leg?.distance || !leg?.duration) {
      console.warn(`[courseBrief] route-fail ${legCoordsLabel(a, b)} mode=${mode} status=NO_LEGS`);
      return null;
    }
    const encoded = route.overview_polyline?.points;
    const points = simplifyPath(encoded ? decodePolyline(encoded) : [a, b]);
    return {
      distanceKm: leg.distance.value / 1000,
      durationMinutes: Math.round(leg.duration.value / 60),
      mapPath: encoded ? `color:${DEFAULT_MAP_PATH_COLOR}|weight:3|enc:${encoded}` : mapPathParam([a, b]),
      points,
    };
  } catch (err) {
    console.warn(`[courseBrief] route-fail ${legCoordsLabel(a, b)} mode=${mode} status=REQUEST_FAILED`, err);
    return null;
  } finally {
    clearTimeout(timer);
    console.log(`[directions] status=${directionsStatus} mode=${mode}`);
  }
}

/**
 * scope·mode에 맞는 실제 경로 조회로 라우팅하고, 확정적으로 "경로 없음"이면
 * "no-route"를, 그 외(타임아웃 등 판단 보류 포함)엔 직선 추정을 돌려준다.
 *
 * 도보(mode==="walk")는 원래 실경로 조회 대상이 아니었다(카카오모빌리티는
 * 자동차 전용, 국내는 애초에 API가 없다) — 그런데 이 가정을 해외에도
 * 그대로 적용해온 게 문제였다: 작업지시서 2026-09-15 "도보 구간이
 * 직선으로 그려집니다" §3 실측 — Google DirectionsService를 직접
 * 불러보니 해외(예: 후쿠오카)는 도보 경로가 정상적으로 나온다(한국만
 * ZERO_RESULTS — 구글이 한국 도보 길안내를 제공하지 않는다, 지도 데이터
 * 반출 제한). 그래서 해외 도보만 Google walking을 새로 태우고, 국내
 * 도보는 여전히 직선 추정(§4 "국내 도보는 직선일 수밖에 없다")을 쓴다.
 */
/** 이 거리(km) 이하로 대중교통이 비상식이면 도보로 바꾼다(그 위는 차량). */
const TRANSIT_SANITY_WALK_MAX_KM = 2;
/** 대중교통을 버리고 도보로 바꿀 때 실제 도보 경로가 이 시간(분)을 넘으면 차량으로 바꾼다. */
const TRANSIT_SANITY_WALK_MAX_MIN = 30;
/**
 * 대중교통 소요시간이 직선거리에 비해 비상식인가 — transit 분 > max(25, d×12) 이거나 transit 분 > 도보 추정(d×15).
 * 예: 3.1km 59분(한도 37) → 비상식, 1km 20분(도보 15분보다 길다) → 비상식, 5km 40분(한도 60) → 정상.
 */
export function isTransitImplausible(transitMinutes: number, km: number): boolean {
  return transitMinutes > Math.max(25, km * 12) || transitMinutes > km * 15;
}

async function routeSegment(scope: CourseBriefScope, a: GeoPoint, b: GeoPoint, plannedMode: TravelMode): Promise<RouteResult | "no-route"> {
  let mode = plannedMode;
  if (mode === "walk" && scope !== "overseas") return straightRouteMeasurement(a, b, mode); // 국내 도보 — 조회 대상 없음(위 설명)
  let outcome =
    mode === "walk"
      ? await fetchGoogleDirectionsRoute(a, b, "walking")
      : scope === "domestic"
        ? await fetchKakaoDrivingRoute(a, b)
        : await fetchGoogleDirectionsRoute(a, b, mode === "transit" ? "transit" : "driving");
  // 작업지시서 2026-10-07 "#297 검증" §3③ — 해외 대중교통 조회가 비거나(운행 없음) 실패하면 직선 추정으로
  // 곧장 떨어지지 않고 자동차 경로를 한 번 더 시도한다(일본에서 구간이 straight로 많이 떨어졌다). 이때 구간의
  // 이동수단은 실제로 값을 얻은 "car"로 표시한다. 걷기 구간은 이미 걷기로 조회했고(WALK_MAX_KM 이하), 국내는
  // 처음부터 자동차라 폴백이 없다.
  let effectiveMode = mode;
  let fallback: "driving" | undefined;
  if (mode === "transit" && scope === "overseas" && (outcome === "no-route" || outcome == null)) {
    const transitStatus = outcome === "no-route" ? "ZERO_RESULTS" : "FAILED";
    const driving = await fetchGoogleDirectionsRoute(a, b, "driving");
    if (driving != null && driving !== "no-route") {
      outcome = driving;
      effectiveMode = "car";
      fallback = "driving";
    }
    // 작업지시서 2026-10-08 "#298 검증" — 폴백이 성공해도 transit 실패 1줄을 남겨 실패 비율을 집계한다.
    console.log(`[courseBrief] route-fail ${legCoordsLabel(a, b)} mode=transit status=${transitStatus} fallback=driving ${fallback ? "ok" : "failed"}`);
  }
  mode = effectiveMode;
  // 대중교통 상식 검사 — 작업지시서 2026-10-21 "3km 구간 대중교통 59분": 직선거리 d(km)에 대해 transit 분이 max(25, d×12)보다 크거나 도보 추정(d×15)보다 크면
  // Directions 의 대중교통 결과를 버린다(2026-10-12 §3③ 의 "3km 이하 50분 이상" 이상치 규칙을 일반화 — 고쿠라쿠바시 → gogobebe 3.1km 59분이 3km 선 바로 밖이라 빠져나갔다).
  // 버린 뒤: d ≤ 2km 면 도보, 그 밖엔 차량(택시). 실제 경로를 못 구하면 직선 추정으로 대신한다. 차량으로 바뀐 구간은 toNextFallback="driving" 표기를 유지한다.
  if (mode === "transit" && scope === "overseas" && outcome != null && outcome !== "no-route") {
    const km = haversineKm(a, b);
    if (isTransitImplausible(outcome.durationMinutes, km)) {
      let replacementMode: TravelMode = km <= TRANSIT_SANITY_WALK_MAX_KM ? "walk" : "car";
      let real = await fetchGoogleDirectionsRoute(a, b, replacementMode === "walk" ? "walking" : "driving");
      // 작업지시서 2026-10-22 "#337 검증" §2③ — 직선은 가까워도 실제 도보 경로가 30분을 넘는 구간(홍콩 피크→센트럴 43분)은 도보로 두지 않고 차량으로 바꾼다.
      if (replacementMode === "walk" && real != null && real !== "no-route" && real.durationMinutes > TRANSIT_SANITY_WALK_MAX_MIN) {
        replacementMode = "car";
        real = await fetchGoogleDirectionsRoute(a, b, "driving");
      }
      const measurement: RouteMeasurement =
        real != null && real !== "no-route"
          ? real
          : (() => {
              const est = straightRouteMeasurement(a, b, replacementMode);
              return { distanceKm: est.distanceKm, durationMinutes: est.durationMinutes, mapPath: est.mapPath, points: est.points };
            })();
      console.log(`[courseBrief] transit-sanity from=${a.lat.toFixed(4)},${a.lng.toFixed(4)} to=${b.lat.toFixed(4)},${b.lng.toFixed(4)} km=${km.toFixed(1)} transit=${outcome.durationMinutes} → mode=${replacementMode} min=${measurement.durationMinutes}`);
      outcome = measurement;
      mode = replacementMode;
      if (replacementMode === "car") fallback = "driving";
    }
  }
  if (outcome === "no-route") return "no-route";
  if (outcome == null) return straightRouteMeasurement(a, b, mode); // 조회 실패/판단 보류 — 폴백, 스팟은 유지
  const capped = applyDurationCap(outcome, mode); // §3 ★ 비정상적으로 크면(3시간 초과) "no-route"
  return capped === "no-route" || !fallback ? capped : { ...capped, fallback };
}

export interface LegRouteResult {
  distanceM: number | null;
  durationMin: number | null;
  /**
   * null이면 실제 경로를 확인하지 못했다는 뜻 — 호출부(/api/routes,
   * 계획 탭 지도)는 두 점을 잇는 점선 직선으로 대체하고 시간은 보여주지
   * 않는다. 작업지시서 2026-09-11 "계획 탭 동선을 실제 경로로" §2 —
   * "사용자가 장소를 직접 추가하면 그 구간은 다시 추정값이 됩니다...
   * 한 일정 안에 실제값과 추정값이 섞입니다"가 바로 이 구분이 없어서
   * 생긴 문제였다.
   */
  path: { lat: number; lng: number }[] | null;
  /**
   * true면 이 값(거리·시간·path)이 실제 경로 조회 결과가 아니라 두 점을
   * 잇는 직선 추정이다 — 작업지시서 2026-09-15 "도보 구간이 직선으로
   * 그려집니다" §4: 예전엔 직선 폴백도 `path`에 좌표 2개를 채워 돌려줘서
   * `path !== null`만 보는 호출부가 실선으로 그려버렸다("path.length<=2로
   * 판별해도 되지만, 서버가 명시하는 쪽이 안전하다 — 실제 경로가 우연히
   * 2점일 수도 있다"). 호출부는 이 값이 true면 점선(추정 표시)으로
   * 그려야 한다.
   */
  estimated: boolean;
}

const NO_ROUTE: LegRouteResult = { distanceM: null, durationMin: null, path: null, estimated: true };

/**
 * 계획 탭 지도/일정 시각용 구간 조회(/api/routes가 그대로 노출) —
 * fetchKakaoDrivingRoute/fetchGoogleDirectionsRoute는 routeSegment와
 * 재사용하지만 폴백 정책이 다르다. routeSegment는 코스 "생성"용이라
 * 판단 보류 시에도 직선 추정치를 진짜 구간처럼 채워야 한다(값이 없으면
 * 스팟을 코스에서 지워야 하니까) — 반면 여기는 사용자가 실시간으로 보는
 * 화면이라 "확인 안 됨"과 "실제 값"을 섞으면 안 된다. 그래서 판단
 * 보류·실패·3시간 초과는 전부 동일하게 NO_ROUTE로 응답해, 실제 값이
 * 있을 때만 실제 값을 준다 — 나머지는 호출부가 알아서 직선/무표시로
 * 처리한다.
 *
 * 도보(모빌리티 API가 애초에 다루지 않는 구간)는 예외다 — 작업지시서
 * 2026-09-11 "해외 경로 해결 / 지도 이미지가 전부 사라졌습니다" §4:
 * "확인 안 됨"이 아니라 "확인할 필요가 없을 만큼 확실한" 케이스라
 * straightRouteMeasurement의 직선 추정치를 그대로 돌려준다 — 우메다
 * 일대처럼 가까운 스팟끼리는 대부분 도보권이라, 이걸 NO_ROUTE로
 * 두면 계획 지도에 선이 하나도 안 남는다.
 *
 * scope(국내/해외)·mode(도보/대중교통/자동차)는 클라이언트가 알 필요가
 * 없다 — 이미 courseBrief 코스 생성에 쓰는 것과 같은 규칙(좌표 기반
 * isDomesticCoordinate + 거리 기반 modeForDistance)으로 여기서 그대로
 * 정한다. 같은 좌표쌍이면 항상 같은 scope·mode로 재현되므로 클라이언트가
 * 캐시 키에 모드를 따로 넣을 필요도 없다.
 */
export async function fetchLegRoute(a: GeoPoint, b: GeoPoint): Promise<LegRouteResult> {
  const km = haversineKm(a, b);
  const scope: CourseBriefScope = isDomesticCoordinate(a.lat, a.lng) ? "domestic" : "overseas";
  const mode = modeForDistance(km, scope);
  if (mode === "walk") {
    // 작업지시서 2026-09-15 "도보 구간이 직선으로 그려집니다" §3 — 해외
    // 도보는 routeSegment와 같은 이유로 Google walking을 시도한다. 실패
    // (타임아웃 등 판단 보류)하면 직선으로 폴백하되 estimated:true로
    // 표시한다 — 국내는 애초에 시도하지 않는다(§4, Google도 ZERO_RESULTS).
    if (scope === "overseas") {
      const outcome = await fetchGoogleDirectionsRoute(a, b, "walking");
      if (outcome === "no-route") return NO_ROUTE; // 확정적으로 걸어갈 길이 없다
      if (outcome != null) {
        const capped = applyDurationCap(outcome, mode);
        if (capped !== "no-route") {
          return { distanceM: Math.round(capped.distanceKm * 1000), durationMin: capped.durationMinutes, path: capped.points, estimated: false };
        }
      }
      // outcome == null(조회 실패/타임아웃) 또는 3시간 초과 — 아래 직선 폴백으로.
    }
    const walk = straightRouteMeasurement(a, b, "walk");
    return { distanceM: Math.round(walk.distanceKm * 1000), durationMin: walk.durationMinutes, path: [a, b], estimated: true };
  }

  const outcome = scope === "domestic" ? await fetchKakaoDrivingRoute(a, b) : await fetchGoogleDirectionsRoute(a, b, mode === "transit" ? "transit" : "driving");
  if (outcome == null || outcome === "no-route") return NO_ROUTE;
  const capped = applyDurationCap(outcome, mode);
  if (capped === "no-route") return NO_ROUTE;
  return { distanceM: Math.round(capped.distanceKm * 1000), durationMin: capped.durationMinutes, path: capped.points, estimated: false };
}

/**
 * stops를 순서대로 resolveSegment(직전 구간)로 검증하며 잇는다 — 구간이
 * 확정적으로 "경로 없음"이면(예: 사량도처럼 배로만 갈 수 있는 섬) 그
 * 스팟을 코스에서 뺀다(작업지시서 2026-09-08 "이동 거리·시간이
 * 직선거리입니다" §3 ★). 실제 API 호출은 resolveSegment로 주입받는다 —
 * 이 함수 자체는 그 결과를 보고 "무엇을 남기고 무엇을 뺄지"만 결정하는
 * 순수 로직이라, 단위 테스트가 실제 네트워크(fetch)를 몰라도 된다.
 *
 * 이 날의 첫 스팟(kept[0])은 아직 어느 구간으로도 검증된 적이 없다 —
 * 사량도처럼 이 날의 시작점 자체가 문제일 수도 있으므로, 첫 구간이
 * 막히면 후보가 아니라 시작점 쪽을 버리고 후보를 새 시작점으로 삼는다.
 * 이미 한 구간 이상으로 도달 가능함이 확인된 뒤(kept.length ≥ 2)는
 * 새로 등장한 후보 쪽을 버린다 — kept의 마지막 스팟은 이미 검증됐으므로.
 */
export async function planRouteForDay<T extends GeoPoint>(
  stops: T[],
  resolveSegment: (a: T, b: T) => Promise<RouteResult | "no-route">,
): Promise<{ stops: T[]; segments: RouteResult[] }> {
  if (stops.length <= 1) return { stops, segments: [] };
  const kept: T[] = [stops[0]];
  const segments: RouteResult[] = [];
  for (let i = 1; i < stops.length; i++) {
    const candidate = stops[i];
    const outcome = await resolveSegment(kept[kept.length - 1], candidate);
    if (outcome !== "no-route") {
      kept.push(candidate);
      segments.push(outcome);
      continue;
    }
    if (kept.length === 1) {
      kept[0] = candidate; // 시작점 자체가 문제 — 후보를 새 시작점으로 삼는다
    }
    // kept.length >= 2: 마지막 스팟은 이미 도달 가능함이 검증됐다 — 이번 후보만 뺀다.
  }
  return { stops: kept, segments };
}

/**
 * 두 지점 사이 실제 경로를 조회한다 — 예산(deadline)을 넘기면 조회 자체를
 * 생략하고 직선 추정으로 채운다("시간이 없어서 확인을 못 했다"를 "경로가
 * 없다"로 오판하지 않는다). routeDayStops(하루 전체를 순서대로 조회)와
 * reorderRatedFirstStopAfterEnrichment(§3-b 재배치로 바뀐 구간 1~3개만
 * 다시 조회)가 같은 조회 규칙을 공유해야 해서 이 함수로 뽑아 뒀다.
 */
async function resolveRouteSegment(scope: CourseBriefScope, last: GeoPoint, candidate: GeoPoint, deadline: number): Promise<RouteResult | "no-route"> {
  const km = haversineKm(last, candidate);
  const mode = modeForDistance(km, scope);
  if (Date.now() > deadline) return straightRouteMeasurement(last, candidate, mode);
  return routeSegment(scope, last, candidate, mode);
}

/**
 * 하루치 스톱에 실제 경로 조회(routeSegment)를 적용한다 — planRouteForDay의
 * 실제 호출부.
 */
const ROUTE_FALLBACK_MAX_KM = 50;
/** 라우팅이 "경로 없음"이어도 절대 삭제하지 않는 스팟 — 선착장·섬·대표 명소 앵커·종일시설·해변. */
function isRouteProtected(s: FinalStop | GeoPoint): boolean {
  const f = s as Partial<FinalStop>;
  return f.slotKey === "jetty" || f.slotKey === "landmark-anchor" || (f.name != null && (isBoatTripStop(f as FinalStop) || isBeach(f as FinalStop) || isDayFacility(f as FinalStop)));
}

export async function routeDayStops(scope: CourseBriefScope, stops: FinalStop[], deadline: number): Promise<{ stops: FinalStop[]; segments: RouteResult[] }> {
  // 하루의 유일한 식사는 "경로 없음"이어도 빼지 않는다(직선 추정으로 둔다) — 마지막 식사 보강이 넣은 식당이 라우팅에서 지워져 식사 0끼가 되는 것을 막는다(작업지시서 2026-12-09).
  const meals = stops.filter(isRestaurantStop);
  const soleMeal = meals.length === 1 ? meals[0] : null;
  const routed = await planRouteForDay(stops, async (last, candidate) => {
    // 작업지시서 2026-09-29 "#282 검증: 섬이 들어왔습니다. 그런데 섬까지
    // '차로' 갑니다" §2 — 출발지나 도착지 중 하나가 섬이면 그 구간은 배다.
    // 사피 섬·카오하간 섬은 배로만 가는데, #281·#282가 섬을 "경로 없음이어도
    // 유지"하면서 그 구간을 자동차 직선 추정(car 19분·42분)으로 채워 블로그에
    // "차로 이동하며 약 42분"이 그대로 나갔다. 배편 시간은 모르므로 지어내지
    // 않는다(boatLegMeasurement). 도로 경로 조회는 건너뛴다(섬이 낀 구간엔
    // 의미가 없고 호출도 아낀다). 1km 미만은 같은 섬 안의 이동으로 보고
    // 기존 도보 규칙을 그대로 쓴다 — 섬 안에서 두 곳을 걷는 구간까지 배로
    // 만들면 안 된다.
    const boat = boatLegIfIslandCrossing(last, candidate);
    if (boat) return boat;
    const km = haversineKm(last, candidate);
    const outcome = await resolveRouteSegment(scope, last, candidate, deadline);
    // 작업지시서 2026-10-01 "Vercel 로그 판독 결과" ⑤⑥ — 코타키나발루에서 제셀톤
    // 선착장·Star Marina(항구 부지라 도로 경로 API가 실패)·필리피노 마켓이 "경로
    // 없음"으로 코스에서 삭제돼, 선착장이 빠진 "식당 →BOAT→ 섬"과 1곳짜리 날이
    // 나왔다(조립은 10곳으로 정상이었다). 선착장·섬·대표 명소 앵커·종일시설·해변은
    // 어떤 경우에도 삭제하지 않고 직선 추정 구간으로 둔다(이미 있는 "조용한 저하"
    // 표시 — distanceSource "straight", 회색 경로선, toNextEstimated — 가 그대로
    // 적용된다). 해외는 Google "경로 없음"이 확정적이지 않아(항구·도심 보행 불가 구역
    // 등) 50km 이내면 같은 방식으로 직선 추정으로 둔다 — 국내 비보호 스팟은 Kakao의
    // 확정 응답이라 기존 규칙(사량도처럼 삭제)을 유지한다.
    if (outcome === "no-route" && (isRouteProtected(last) || isRouteProtected(candidate) || (soleMeal != null && (last === soleMeal || candidate === soleMeal)) || (scope === "overseas" && km <= ROUTE_FALLBACK_MAX_KM))) {
      return straightRouteMeasurement(last, candidate, modeForDistance(km, scope));
    }
    // 작업지시서 2026-09-29 "#280 검증" §2 — 해변은 도로 경로가 "없음"
    // (ZERO_RESULTS)이거나 3시간을 넘겨도 휴양형 코스의 핵심 방문지다. 여기서
    // "no-route"로 빼면 "해변 최소 1곳"이 조립 마지막 단계(ensureResortBeachSpot)
    // 에서 채워진 뒤에도 라우팅에서 다시 사라진다. 해변이 낀 구간은 직선
    // 추정으로 남긴다 — 이미 있는 "조용한 저하" 표시(distanceSource
    // "straight", 회색 경로선, toNextEstimated)가 그대로 적용된다.
    if (outcome === "no-route" && (isBeach(last) || isBeach(candidate))) {
      return straightRouteMeasurement(last, candidate, modeForDistance(km, scope));
    }
    return outcome;
  });
  if (routed.stops.length < stops.length) {
    const keptIds = new Set(routed.stops.map((s) => s.id));
    const dropped = stops.filter((s) => !keptIds.has(s.id)).map((s) => s.name);
    console.warn(`[courseBrief] ${scope} 경로 없음으로 코스에서 빠진 스팟: ${dropped.join(", ")}`);
  }
  return routed;
}

function normalizeForMatch(s: string): string {
  return s.toLowerCase().replace(/[\s·・,，.\-–—!！?？'"|｜/()（）[\]【】「」]/g, "");
}

// Kakao/Google이 지역명을 상호 앞에 그대로 붙여 돌려주는 경우가 많아
// ("경주 황리단길") 카탈로그·중복 판정에 쓰는 이름 비교가 전부 어긋났다
// (작업지시서 2026-09-01 "중복 스팟" §1 — "황리단길"과 "경주 황리단길"이
// 다른 곳으로 판정됨). region 쿼리 파라미터를 선행 토큰으로 정확히
// 갖고 있을 때만 떼어낸다 — 이름 전체가 지역명뿐이면(예: region 자체가
// 상호로 검색된 경우) 빈 문자열이 되는 걸 막기 위해 뗀 나머지가 있을
// 때만 적용한다. 응답에 노출되는 spot.name 자체는 건드리지 않는다 —
// 매칭 비교에만 쓴다.
function stripRegionPrefix(name: string, region: string): string {
  const trimmedRegion = region.trim();
  const trimmedName = name.trim();
  if (!trimmedRegion || !trimmedName.startsWith(trimmedRegion)) return name;
  const rest = trimmedName.slice(trimmedRegion.length).trim();
  return rest || name;
}

// 작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만" — 평점 품질 게이트(qualityGate)·카탈로그 평점 조인(catalogRatingFor)을 없앴다. 코스 스팟은 평점·리뷰 수를 갖지 않는다.
// 아래 힌트는 예전 "평점 있는 쪽을 남긴다/하루를 평점 있는 곳으로 시작한다" 판단을 "Google 검색 상위(유명한 곳)" 기준으로 옮긴 것이다.
const POPULAR_RANK_MAX = 10;
function hasRatingHint(_scope: CourseBriefScope, _region: string, stop: FinalStop): boolean {
  return stop.searchRank != null && stop.searchRank < POPULAR_RANK_MAX;
}

// ------------------------------------------------------------------------------------------------
// 하루 안 방문 순서 — 작업지시서 2026-10-12 "하루 안 방문 순서가 지그재그입니다 (오사카·도쿄·서울)".
//
// 앵커·보충·재배분·선착장 삽입은 하루 배열의 끝에 붙이거나 자리만 바꿔, 날 안의 순서를 다시 계산하지 않았다
// (오사카 d3 2일차: 오사카 성 → 나가자키초 → 우메다 → 아베노 → 만국박람회 공원, 46.9km). 모든 삽입이 끝난 뒤
// 하루 단위로 순서를 다시 정한다: 스팟 ≤ 6이면 순열 전탐색, 그 이상은 최근접 이웃 + 2-opt. 고정 제약: 선착장 →
// 섬은 붙어 있는 한 묶음(순서 유지), 숙소는 그날 마지막, 종일시설은 그날 맨 앞.

const DAY_ORDER_EXHAUSTIVE_MAX = 6;
const DAY_ORDER_PREFER_FIRST_TOLERANCE = 1.1; // 평점 있는 스팟을 1번으로 두는 순서가 최적보다 10%(+0.3km) 이내로만 길면 그쪽을 택한다
const DAY_ORDER_PREFER_FIRST_SLACK_KM = 0.3;

/** 하루 스팟을 순서대로 이은 직선 거리 합(km) — 순서 재계산 비교와 로그용. */
export function pathKm(stops: readonly GeoPoint[]): number {
  let sum = 0;
  for (let i = 0; i < stops.length - 1; i++) sum += haversineKm(stops[i], stops[i + 1]);
  return sum;
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  const result: T[][] = [];
  items.forEach((item, i) => {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const perm of permutations(rest)) result.push([item, ...perm]);
  });
  return result;
}

/** 식당(식사 슬롯이거나 음식점 분류)인가 — 카페는 아니다. */
function isRestaurantStop(s: FinalStop): boolean {
  if (s.meal === true) return true;
  if (isCafeStop(s)) return false;
  // 작업지시서 2026-12-02 — 종류가 "기타"로 와도 이름에 음식 신호(분보·쌀국수·국수·식당 …)가 있으면 식사로 센다(하노이 '분보남보 박프엉'). health 표시 종류(courseSpotCategory)와 같은 기준.
  return liveCategoryBucket(s.category ?? "") === "음식점" || courseSpotCategory({ category: s.category ?? "", name: s.name ?? "" }) === "음식점";
}

/** 종일시설 날이 아닌데 식당이 0 인 날의 0-기반 인덱스 — health `lastAnchorReport.mealsPerDay`·`facilityDays` 와 같은 기준. */
export function zeroMealDayIndexes(mealsPerDay: readonly number[], facilityDays: readonly boolean[]): number[] {
  return mealsPerDay.flatMap((n, i) => (n === 0 && !facilityDays[i] ? [i] : []));
}

/**
 * 하루 순서 규칙 위반 수 — 작업지시서 2026-10-20 "#331 검증" §3⑦: ① 하루 첫 스팟이 식당·카페 ② 식당이 연속(바로 다음 스팟도 식당).
 * 거리만 보고 순서를 다시 잡으면(평점 기반 선호가 사라진 뒤) 식당→식당으로 시작하는 날이 생겼다. 위반이 적은 순서가 항상 우선하고, 같으면 짧은 쪽이다.
 * 숙소는 맨 뒤에 고정되므로 세지 않는다.
 */
export function dayOrderViolations(stops: readonly FinalStop[]): number {
  const body = stops.filter((s) => !isLodging(s));
  let v = 0;
  if (body.length > 0 && (isRestaurantStop(body[0]) || isCafeStop(body[0]))) v++;
  for (let i = 0; i < body.length - 1; i++) if (isRestaurantStop(body[i]) && isRestaurantStop(body[i + 1])) v++;
  // 작업지시서 2026-10-21 "#333 검증" §3 — 야간형(저녁 쇼·야시장·야경·루프탑 바)은 그날 마지막(마지막 max(2, 야간 수)곳 안)이어야 한다. 심포니 오브 라이트(저녁 8시)가 1일차 맨 앞에 왔다.
  const nightCount = body.filter(isNightStop).length;
  if (nightCount > 0) {
    const allowedFrom = body.length - Math.max(2, nightCount);
    body.forEach((s, i) => {
      if (isNightStop(s) && i < allowedFrom) v++;
    });
  }
  return v;
}

const NIGHT_PATTERN = /심포니\s?오브\s?라이트|symphony of lights|야시장|night\s?market|야경|night\s?view|루프탑|rooftop|light\s?show|레이저\s?쇼|라이트\s?쇼/i;
/** 야간형 스팟인가 — 야경 슬롯에서 온 것이거나, 이름이 저녁 쇼·야시장·야경·루프탑 바. 숙소·식사는 아니다. */
export function isNightStop(s: FinalStop): boolean {
  if (s.meal || isLodging(s)) return false;
  return s.nightView === true || s.slotKey === "night" || NIGHT_PATTERN.test(s.name ?? "");
}

/** 규칙 위반 1건을 이만큼의 거리(km)로 환산해 경로 비용에 더한다 — 하루 경로(수 km~수십 km)보다 훨씬 크다. */
const DAY_ORDER_VIOLATION_KM = 50;

/**
 * 하루 안 순서 재계산 — 총 직선 거리가 가장 짧은 열린 경로. 순서 제약은 위 설명 참고. 새 순서가 현재 순서보다
 * 짧지 않으면 현재 순서를 그대로 돌려준다(불필요한 재라우팅·순서 흔들림 방지). preferFirst(평점 있는 스팟 등)가 주어지면
 * 1번 자리가 그 조건을 만족하는 순서를 최적과 거의 같은 길이일 때(10% + 0.3km 이내) 우선한다 — 스팟이 ≤ 6일 때만.
 */
export function optimizeDayOrder(stopsIn: FinalStop[], opts: { preferFirst?: (s: FinalStop) => boolean } = {}): FinalStop[] {
  const stops = pairJettiesBeforeIslands(stopsIn);
  if (stops.length <= 2) return stops;
  const lodging = stops.filter(isLodging);
  const body = stops.filter((s) => !isLodging(s));
  const head = body.find(isDayFacility);
  const movable = body.filter((s) => s !== head);
  if (movable.length <= 1 && !head) return stops;

  // 선착장 → 섬(연속한 배 여행 스팟)은 한 묶음 — 내부 순서는 그대로 두고 묶음째 움직인다.
  const units: FinalStop[][] = [];
  for (const s of movable) {
    const last = units[units.length - 1];
    if (isBoatTripStop(s) && last && isBoatTripStop(last[last.length - 1])) last.push(s);
    else units.push([s]);
  }
  const entry = (u: FinalStop[]) => u[0];
  const exit = (u: FinalStop[]) => u[u.length - 1];
  // 작업지시서 2026-11-26 "제주 하루 span" §3 — 섬 묶음은 그날 마지막으로 고정하고, 나머지 순서를 "섬 묶음까지 이은 경로"가 가장 짧도록 고른다.
  // (예전엔 거리만 보고 순서를 정한 뒤 섬 묶음을 끝으로 옮겨, 만장굴 → 우도처럼 선착장(성산)에서 멀어졌다가 되돌아가는 경로가 나왔다.)
  const islandUnit = [...units].reverse().find((u) => u.some(isIsland));
  const searchUnits = islandUnit ? units.filter((u) => u !== islandUnit) : units;
  const unitCost = (orderIn: FinalStop[][]): number => {
    const order = islandUnit ? [...orderIn, islandUnit] : orderIn;
    let cost = 0;
    let prev: FinalStop | undefined = head;
    for (const u of order) {
      if (prev) cost += haversineKm(prev, entry(u));
      cost += pathKm(u);
      prev = exit(u);
    }
    // 순서 규칙(첫 스팟 식당·카페 금지 · 식당 연속 금지) 위반은 거리로 환산해 더한다 — 위반 없는 순서가 있으면 그쪽이 이긴다.
    return cost + DAY_ORDER_VIOLATION_KM * dayOrderViolations([...(head ? [head] : []), ...order.flat()]);
  };

  let best: FinalStop[][];
  const prefer = opts.preferFirst;
  if (searchUnits.length <= DAY_ORDER_EXHAUSTIVE_MAX) {
    const perms = permutations(searchUnits);
    let bestCost = Infinity;
    best = searchUnits;
    for (const perm of perms) {
      const c = unitCost(perm);
      if (c < bestCost - 1e-9) {
        bestCost = c;
        best = perm;
      }
    }
    if (prefer && !head && best.length > 0 && !prefer(entry(best[0]))) {
      let alt: FinalStop[][] | null = null;
      let altCost = Infinity;
      for (const perm of perms) {
        if (!prefer(entry(perm[0]))) continue;
        const c = unitCost(perm);
        if (c < altCost - 1e-9) {
          altCost = c;
          alt = perm;
        }
      }
      if (alt && altCost <= bestCost * DAY_ORDER_PREFER_FIRST_TOLERANCE + DAY_ORDER_PREFER_FIRST_SLACK_KM) best = alt;
    }
  } else {
    // 최근접 이웃(가장 좋은 시작점) + 2-opt — 구간 뒤집기로 더 짧아지지 않을 때까지.
    let nn: FinalStop[][] = searchUnits;
    let nnCost = Infinity;
    for (let start = 0; start < searchUnits.length; start++) {
      const remaining = searchUnits.filter((_, i) => i !== start);
      const order = [searchUnits[start]];
      while (remaining.length > 0) {
        const from = head && order.length === 0 ? head : exit(order[order.length - 1]);
        let bi = 0;
        let bd = Infinity;
        remaining.forEach((u, i) => {
          const d = haversineKm(from, entry(u));
          if (d < bd) {
            bd = d;
            bi = i;
          }
        });
        order.push(remaining.splice(bi, 1)[0]);
      }
      const c = unitCost(order);
      if (c < nnCost - 1e-9) {
        nnCost = c;
        nn = order;
      }
    }
    best = nn;
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < best.length - 1 && !improved; i++) {
        for (let j = i + 1; j < best.length && !improved; j++) {
          const candidate = [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)];
          if (unitCost(candidate) < unitCost(best) - 1e-9) {
            best = candidate;
            improved = true;
          }
        }
      }
    }
  }

  // 섬에서 돌아오는 배는 출발한 선착장으로 온다 — 섬 다음에 다른 스팟이 있으면 배편이 섬→그 스팟으로 잡힌다.
  // 작업지시서 2026-10-13 "#312 검증" §3: 선착장→섬 묶음(마지막 섬 묶음)은 그날 마지막(숙소 제외)에 둔다.
  if (islandUnit) best = [...best, islandUnit];
  const result = [...(head ? [head] : []), ...best.flat(), ...lodging];
  if (hasStopAfterIsland(stops) && !hasStopAfterIsland(result)) return result;
  // 규칙 위반이 줄면 거리가 늘어도 새 순서, 늘면 현재 순서 — 같을 때만 예전처럼 "더 짧을 때만" 바꾼다.
  const vBefore = dayOrderViolations(stops);
  const vAfter = dayOrderViolations(result);
  if (vAfter !== vBefore) return vAfter < vBefore ? result : stops;
  return pathKm(result) < pathKm(stops) - 1e-9 || (prefer != null && !head && !prefer(stops[0]) && prefer(result[0]) && pathKm(result) <= pathKm(stops) + 1e-9) ? result : stops;
}

/** 섬 뒤에 (섬이 아닌) 다른 방문 스팟이 이어지는가 — 숙소는 제외. 섬 복귀 배편이 어색한 순서. */
export function hasStopAfterIsland(stops: readonly FinalStop[]): boolean {
  const body = stops.filter((s) => !isLodging(s));
  const lastIslandIdx = body.map(isIsland).lastIndexOf(true);
  return lastIslandIdx >= 0 && body.slice(lastIslandIdx + 1).length > 0;
}

/**
 * 같은 날 선착장(marina·pier·ferry)이 있는데 섬 *뒤*나 다른 자리에 있으면, 가장 가까운 선착장을 섬 바로 앞으로 옮긴다 —
 * 작업지시서 2026-10-13 "새 대표 일수 코스 점검" §3(코타키나발루 d2 "사피 섬 → Star Marina": 배를 어디서 타는지 없음).
 * 섬 앞이 이미 선착장·섬이면 건드리지 않는다. 선착장이 없으면(삽입은 ensureJettyBeforeIslands 몫) 그대로.
 */
export function pairJettiesBeforeIslands(stops: FinalStop[]): FinalStop[] {
  if (!stops.some(isIsland)) return stops;
  const out = [...stops];
  const isJettyStop = (s: FinalStop) => s.slotKey === "jetty" || isJetty(s);
  for (const island of stops.filter(isIsland)) {
    const i = out.indexOf(island);
    const prev = out[i - 1];
    if (prev && (isJettyStop(prev) || isIsland(prev))) continue;
    const pick = out
      .map((s, j) => ({ s, j }))
      .filter(({ s, j }) => j !== i && isJettyStop(s) && !(out[j + 1] && isIsland(out[j + 1])))
      .sort((a, b) => haversineKm(a.s, island) - haversineKm(b.s, island))[0];
    if (!pick) continue;
    out.splice(pick.j, 1);
    out.splice(out.indexOf(island), 0, pick.s);
  }
  return out.every((s, k) => s === stops[k]) ? stops : out;
}

/** 하루별 순서 재계산 + 로그 `path=day-order day=N before=[…] after=[…] km a→b` — 바뀐 날만 남긴다. */
function orderDaysWithLog(label: string, groups: FinalStop[][], preferFirst?: (s: FinalStop) => boolean): FinalStop[][] {
  return groups.map((stops, i) => {
    const ordered = moveLodgingLast(optimizeDayOrder(stops, { preferFirst }));
    if (ordered.some((s, k) => s !== stops[k])) {
      console.log(
        `[courseBrief] path=day-order ${label} day=${i + 1} before=[${stops.map((s) => s.name).join(" → ")}] after=[${ordered.map((s) => s.name).join(" → ")}] km ${pathKm(stops).toFixed(1)}→${pathKm(ordered).toFixed(1)}`,
      );
    }
    return ordered;
  });
}

/**
 * 숙소는 그날 마지막 순서로 — 작업지시서 2026-10-06 "#294 검증" §4(세부 d6의 "웰컴 호텔"이
 * 식당 앞에 끼어 있었다). 나머지 스팟의 상대 순서는 그대로 두는 안정 정렬이다. 반드시 라우팅
 * *이전*(구간 이동시간이 이웃한 두 스팟 쌍을 가리키므로)에 하고, 라우팅 뒤 재배분이 날을 바꿨을
 * 때도 재라우팅 전에 다시 한다. 라우팅 이후 평점 보강 단계의 1번 자리 맞바꿈은
 * findRatedFirstStopSwapIndex가 숙소를 건드리지 않는다.
 */
export function moveLodgingLast(stops: FinalStop[]): FinalStop[] {
  const lodging = stops.filter(isLodging);
  if (lodging.length === 0 || stops.length < 2) return stops;
  const rest = stops.filter((s) => !isLodging(s));
  const reordered = [...rest, ...lodging];
  return reordered.every((s, i) => s === stops[i]) ? stops : reordered;
}

/**
 * 작업지시서 2026-09-23 "404 결정적 단서 + 후보 급감 실측 데이터" §3-b —
 * 하루의 첫 스팟(방문자가 페이지에서 가장 먼저 보는 곳)이 평점 신호
 * 없이 시작하지 않도록, 같은 날짜 안에서 평점 신호가 있는 스팟을
 * 앞으로 옮긴다. 스팟을 빼지 않는다(§3-a 제외는 여전히 보류) — 순서만
 * 바꾼다.
 *
 * 반드시 routeDayStops(구간 이동시간 계산) **이전에** 불러야 한다 —
 * 이동시간은 "순서상 이웃한 두 스톱" 사이만 조회하므로, 순서를 먼저
 * 정하면 그 다음 조회가 항상 실제 순서와 맞는다. 라우팅 뒤에 순서만
 * 바꾸면 구간 이동시간이 엉뚱한 스팟 쌍을 가리키게 된다.
 *
 * hasRatingHint(기존 중복 제거 로직이 쓰는 것과 같은 힌트)만으로
 * 판단한다 — 이 시점엔 아직 buildBrief 후반부의 liveEnrichSpots(라이브
 * Google 평점 보강)가 돌기 전이라, "완전히 확정된 최종 평점"은 알 수
 * 없다. 그래도 카탈로그 매칭(사전에 실측으로 확인해둔 값)은 이미 쓸 수
 * 있어, 완벽하지 않아도 의미 있는 개선이다.
 */
export function preferRatedFirstStop(scope: CourseBriefScope, region: string, stops: FinalStop[]): FinalStop[] {
  if (stops.length < 2 || hasRatingHint(scope, region, stops[0])) return stops;
  const ratedIndex = stops.findIndex((s, i) => i > 0 && hasRatingHint(scope, region, s));
  if (ratedIndex === -1) return stops;
  // 선착장·섬은 서로 붙어 있어야 하므로(배 구간) 1번 자리와 맞바꾸지 않는다
  // — 작업지시서 2026-09-29 "#283 검증" §2.
  if (isBoatTripStop(stops[0]) || isBoatTripStop(stops[ratedIndex])) return stops;
  const reordered = [...stops];
  [reordered[0], reordered[ratedIndex]] = [reordered[ratedIndex], reordered[0]];
  return reordered;
}

// 중복 스팟 제거(작업지시서 2026-09-01 "중복 스팟" §1, 이어서 "PR #223
// 검증 결과" §2) — 날짜를 넘나드는 중복(1일차 vs 2일차)뿐 아니라 같은
// 날짜 안에서도 courseRecommendV2 자체의 중복 방지가 못 잡는 사례
// ("경주 황리단길" / "황리단길")가 나와, 날짜 구분 없이 적용 가능한
// 두 함수(dedupeWithinList, dedupeCrossDay)로 나눴다.
const DEDUPE_MAX_KM = 0.3;
/** 지역명 접두어만 다른 같은 이름("보문관광단지" / "경주보문관광단지")은 넓은 지역(관광단지 등)이라 좌표가 300m 넘게 어긋난다 — 이 거리(km) 안이면 같은 곳으로 본다. */
const DEDUPE_PREFIX_VARIANT_MAX_KM = 3;
/** 이름 사전 별칭 묶음(다낭 오행산 ↔ 마블마운틴)의 두 장소는 이 거리(km) 안이면 같은 곳으로 본다. */
const DEDUPE_ALIAS_MAX_KM = 1;
export function isDuplicateStop(a: FinalStop, b: FinalStop, region: string): boolean {
  if (a.placeId && b.placeId && a.placeId === b.placeId) return true;
  const distKm = haversineKm({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng });
  if (distKm <= DEDUPE_ALIAS_MAX_KM && isSameAliasGroup(a.name, b.name)) return true;
  const sa = stripRegionPrefix(a.name, region);
  const sb = stripRegionPrefix(b.name, region);
  const na = normalizeForMatch(sa);
  const nb = normalizeForMatch(sb);
  if (!na || !nb) return false;
  // 작업지시서 2026-10-28 §1⑦ — 한쪽만 지역명 접두어가 붙은 같은 이름은 3km 안이면 1곳으로.
  const prefixVariant = (sa !== a.name.trim() && sa !== a.name) !== (sb !== b.name.trim() && sb !== b.name);
  if (prefixVariant && na === nb && distKm <= DEDUPE_PREFIX_VARIANT_MAX_KM) return true;
  if (distKm > DEDUPE_MAX_KM) return false;
  return na.includes(nb) || nb.includes(na);
}
/** 같은 날짜 안의 중복을 걸러낸다 — 뒤에 나온 쪽이 rating을 가질 가능성이 있으면(hasRatingHint) 그쪽으로 교체하고, 아니면 먼저(순서가 앞선) 것을 남긴다. */
function dedupeWithinList(stops: FinalStop[], scope: CourseBriefScope, region: string): FinalStop[] {
  const kept: FinalStop[] = [];
  for (const stop of stops) {
    const dupIndex = kept.findIndex((k) => isDuplicateStop(k, stop, region));
    if (dupIndex === -1) {
      kept.push(stop);
      continue;
    }
    if (!hasRatingHint(scope, region, kept[dupIndex]) && hasRatingHint(scope, region, stop)) {
      kept[dupIndex] = stop;
    }
  }
  return kept;
}
/** 이후 날짜 스톱 중 이전 날짜들과 겹치는 곳을 걸러낸다 — 이전 날짜(순서가 앞선 쪽)를 남긴다. 3일차는 1·2일차 전체를 합쳐 비교한다. */
function dedupeCrossDay(priorDays: FinalStop[][], candidate: FinalStop[], region: string): FinalStop[] {
  const priorStops = priorDays.flat();
  return candidate.filter((b) => !priorStops.some((a) => isDuplicateStop(a, b, region)));
}

// ---------------------------------------------------------------- 다일정 지리 배분
//
// 작업지시서 2026-09-06 "일자 배분이 지리적으로 나뉘지 않습니다"의 진단:
// 날짜별로 generateCourseV2를 독립 호출(avoidCentroid로 약한 페널티만
// 줌)하다 보니, 실측(오사카 3일 코스)에서 하루 안에 도시 반대편(키타↔
// 미나미)을 세 번 왕복하거나 같은 구역(예: 도톤보리/신세카이)이 여러
// 날에 흩어지는 문제가 나왔다 — order를 균등 3분할한 결과가 곧 날짜
// 배정이 되는 구조라, order 자체가 지리 순서를 반영하지 않으면 이렇게
// 된다. 스팟 "선정"(어떤 곳을 고를지 — generateDay/generateCourseV2 몫,
// 그대로 둔다)과 "배정"(그 스팟들을 어느 날·어느 순서로 방문할지)을
// 분리해, 배정만 좌표 기준으로 사후에 다시 정한다.

/** 클러스터링/동선 정렬 헬퍼가 필요로 하는 최소 형태 — FinalStop 전체가 아니라 이 형태로 짜야 순수 함수로 단위 테스트하기 쉽다. */
interface GeoPoint {
  lat: number;
  lng: number;
}

function centroidOf<T extends GeoPoint>(points: T[]): GeoPoint {
  return {
    lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
    lng: points.reduce((sum, p) => sum + p.lng, 0) / points.length,
  };
}

/**
 * centroidOf(좌표 평균)와 달리 실제 점들 중 나머지 전체와의 거리 합이
 * 가장 작은 하나를 돌려준다 — 작업지시서 2026-09-08 "PR #238 프로덕션
 * 검증" §3-2: 평균은 "허공"(실제로 아무것도 없는 좌표)에 찍힐 수 있고,
 * 그 허공이 이상치(예: 다자이후, 도심에서 15km 밖) 때문에 진짜 이웃
 * 스팟보다 오히려 더 가깝게 계산돼 소속 판정을 그르쳤다. medoid는
 * 항상 "실제로 존재하는 자리"라 이상치 하나가 있어도 나머지 다수가
 * 모여 있는 진짜 중심(예: 하카타)에 그대로 남는다.
 */
export function medoidOf<T extends GeoPoint>(points: T[]): T {
  if (points.length === 1) return points[0];
  let best = points[0];
  let bestSum = Infinity;
  for (const candidate of points) {
    let sum = 0;
    for (const other of points) sum += haversineKm(candidate, other);
    if (sum < bestSum) {
      bestSum = sum;
      best = candidate;
    }
  }
  return best;
}

/** n개를 groups개로 최대한 고르게(각 그룹 floor(n/groups) 또는 그보다 1개 많게) 순서 그대로 나눈다 — 클러스터링이 극단적으로 쏠린 경우의 안전한 대체 수단. groups <= n일 때만 모든 그룹이 비지 않는다(호출부가 보장). */
function evenSplit<T>(items: T[], groups: number): T[][] {
  const base = Math.floor(items.length / groups);
  const remainder = items.length % groups;
  const result: T[][] = [];
  let idx = 0;
  for (let i = 0; i < groups; i++) {
    const size = base + (i < remainder ? 1 : 0);
    result.push(items.slice(idx, idx + size));
    idx += size;
  }
  return result;
}

/**
 * k-메도이드 군집화(Lloyd's algorithm의 PAM 변형)로 좌표만 보고
 * stops를 k개 그룹으로 나눈다. 초기 중심은 farthest-point sampling
 * (서로 가장 멀리 떨어진 점부터 고름)으로 결정론적으로 고른다 —
 * k-means++ 같은 무작위 시드를 쓰면 같은 입력이 매번 다른 결과를 내
 * 캐시 재현성·테스트 안정성이 깨진다.
 *
 * 반복마다 그룹 중심을 좌표 평균(k-means)이 아니라 medoidOf(k-medoids)
 * 로 재계산한다 — 작업지시서 2026-09-08 "PR #238 프로덕션 검증" §3-2:
 * 평균은 이상치(예: 다자이후) 때문에 "허공"에 찍힐 수 있고, 그 허공이
 * 진짜 이웃 스팟(모모치 해변)보다 가깝게 계산돼 소속 판정을 그르쳤다.
 *
 * weightOf(기본값 1)로 각 항목의 "무게"를 매길 수 있다 — 이 함수를
 * 개별 스팟이 아니라 소구역(청크, 500m 이내로 이어진 스팟 묶음) 단위로
 * 돌릴 때, 청크 개수가 아니라 청크가 담은 실제 스팟 수를 기준으로
 * 그룹 크기를 맞추기 위함이다(reallocateStopsByDay 참고).
 *
 * k-메도이드만으로는 지리적으로 한쪽에 쏠린 도시에서 극단적으로
 * 불균등한 그룹(예: 12/5/2)이 나올 수 있어, 이후 균형 잡기 패스로
 * 그룹 가중치 합을 목표치(±1)에 맞춘다.
 */
export function clusterByLocation<T extends GeoPoint>(stops: T[], k: number, weightOf: (item: T) => number = () => 1): T[][] {
  const n = stops.length;
  const groups = Math.max(1, Math.min(k, n));
  if (groups <= 1 || n === 0) return [stops];

  const centers: GeoPoint[] = [{ lat: stops[0].lat, lng: stops[0].lng }];
  while (centers.length < groups) {
    let farthest = { index: 0, dist: -1 };
    stops.forEach((s, i) => {
      const minDist = Math.min(...centers.map((c) => haversineKm(s, c)));
      if (minDist > farthest.dist) farthest = { index: i, dist: minDist };
    });
    centers.push({ lat: stops[farthest.index].lat, lng: stops[farthest.index].lng });
  }

  let assignment = stops.map((s) => {
    let best = 0;
    let bestDist = Infinity;
    centers.forEach((c, ci) => {
      const d = haversineKm(s, c);
      if (d < bestDist) {
        bestDist = d;
        best = ci;
      }
    });
    return best;
  });
  const MAX_ITERATIONS = 20;
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    for (let ci = 0; ci < groups; ci++) {
      const members = stops.filter((_, i) => assignment[i] === ci);
      if (members.length > 0) centers[ci] = medoidOf(members);
    }
    let changed = false;
    const next = stops.map((s, i) => {
      let best = 0;
      let bestDist = Infinity;
      centers.forEach((c, ci) => {
        const d = haversineKm(s, c);
        if (d < bestDist) {
          bestDist = d;
          best = ci;
        }
      });
      if (best !== assignment[i]) changed = true;
      return best;
    });
    assignment = next;
    if (!changed) break;
  }

  // 균형 잡기 — 그룹 "가중치 합"을 target(≈ 전체 가중치/groups)에
  // 가깝게 맞춘다(weightOf 기본값 1이면 기존과 동일하게 "개수" 기준).
  // 가장 무거운 그룹에서, 가장 가벼운 그룹의 중심에 제일 가까운
  // 멤버(청크 단위로 쓰일 땐 청크 하나 전체)를 옮기는 걸 반복한다.
  // n·groups 회로 상한을 둬 무한루프를 막는다(작은 입력이라 실제로는
  // 훨씬 일찍 끝난다).
  const totalWeight = stops.reduce((sum, s) => sum + weightOf(s), 0);
  const target = Math.floor(totalWeight / groups);
  for (let move = 0; move < n * groups; move++) {
    const sizes = Array.from({ length: groups }, (_, ci) =>
      stops.reduce((sum, s, i) => (assignment[i] === ci ? sum + weightOf(s) : sum), 0),
    );
    const overIdx = sizes.findIndex((s) => s > target + 1);
    const underIdx = sizes.findIndex((s) => s < target);
    if (overIdx === -1 || underIdx === -1) break;
    let bestI = -1;
    let bestDist = Infinity;
    stops.forEach((s, i) => {
      if (assignment[i] !== overIdx) return;
      const d = haversineKm(s, centers[underIdx]);
      if (d < bestDist) {
        bestDist = d;
        bestI = i;
      }
    });
    if (bestI === -1) break;
    assignment[bestI] = underIdx;
  }

  const result = Array.from({ length: groups }, (_, ci) => stops.filter((_, i) => assignment[i] === ci));
  // 극단적으로 쏠린 지리 분포 등으로 빈 그룹이 남으면(드묾) 안전하게
  // 균등 분할로 대체한다 — 빈 날짜가 있는 코스보다 낫다.
  return result.some((g) => g.length === 0) ? evenSplit(stops, groups) : result;
}

const CHUNK_LINK_MAX_KM = 0.5; // 작업지시서 2026-09-08 "PR #238 프로덕션 검증" §3-1 "500m 이내로 이어지는 스팟들을 하나의 묶음으로"

/**
 * 500m 이내로 사슬처럼 이어지는 스팟들을 하나의 소구역(청크)으로
 * 묶는다 — A-B 500m, B-C 500m이면 A·B·C가 한 묶음(전이적 연결,
 * union-find). 작업지시서 §3-1: 개별 스팟을 배정한 뒤 소속을 재검사
 * 하는 방식(reassignByCentroid)은 "옮길 자리가 없으면" 무력하다(실측:
 * 도톤보리가 옮겨지지 않고 그대로 남음 — 3~8곳 가드 도입 이후 옆
 * 날짜에 빈자리가 없었을 뿐). 애초에 배정 단계에서 소구역을 쪼개지
 * 않으면 이 문제 자체가 구조적으로 생기지 않는다.
 */
export function chunkByProximity<T extends GeoPoint>(stops: T[], maxLinkKm: number): T[][] {
  const parent = stops.map((_, i) => i);
  function find(i: number): number {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  function union(a: number, b: number): void {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  }
  for (let i = 0; i < stops.length; i++) {
    for (let j = i + 1; j < stops.length; j++) {
      if (haversineKm(stops[i], stops[j]) <= maxLinkKm) union(i, j);
    }
  }
  const chunks = new Map<number, T[]>();
  stops.forEach((s, i) => {
    const root = find(i);
    if (!chunks.has(root)) chunks.set(root, []);
    chunks.get(root)!.push(s);
  });
  return [...chunks.values()];
}

/** 청크(소구역)를 clusterByLocation에 그대로 먹일 수 있는 하나의 GeoPoint로 감싼다 — 대표 좌표는 medoid(실제 스팟)를 쓴다. members는 이후 그룹을 다시 스팟 배열로 펼칠 때 쓴다. */
interface ChunkPoint<T> extends GeoPoint {
  members: T[];
}

function toChunkPoint<T extends GeoPoint>(chunk: T[]): ChunkPoint<T> {
  const rep = medoidOf(chunk);
  return { lat: rep.lat, lng: rep.lng, members: chunk };
}

/**
 * clusterByLocation의 균형 잡기는 "그룹 가중치를 target±1에 맞춘다"는
 * 느슨한 목표라(개별 스팟 단위일 땐 ±1 정도는 자연스럽다), 청크(소구역)
 * 단위로 돌리면 목표를 살짝 넘는 것("target+1까지 허용")과 하드
 * 상한(DAY_SIZE_MAX)이 어긋날 수 있다 — 실측(자체 단위 테스트)에서
 * 18곳/3일(target=6)에 +1 허용이 그대로 적용돼 7·9곳짜리 날이 나왔다.
 * 이 함수가 그 뒤에 한 번 더, 하드 상한을 절대 넘지 않도록 정리한다:
 * 초과한 날에서 그 날 중심(medoid)에서 가장 먼 청크를 통째로(쪼개지
 * 않고) 자리 있는 가장 가까운 날로 옮긴다. 자리가 전혀 없으면(청크
 * 하나가 상한보다 큰 경우 등) 어쩔 수 없이 그대로 둔다 — 소구역을
 * 쪼개는 것보다는 상한을 살짝 넘기는 쪽이 낫다.
 */
function enforceChunkCap<T extends GeoPoint>(chunkGroups: ChunkPoint<T>[][], maxWeight: number): ChunkPoint<T>[][] {
  // 그룹이 하나뿐이면(시설 날을 뺀 일반 날이 1일 — 예: 시설 1곳인 2일 코스) 옮길 곳이
  // 없다. 이 가드가 없으면 ranked[0]이 undefined가 된다. 초과분은 이후 단계
  // (rebalanceCityDays — 시설 날 동반 자리)가 처리한다.
  if (chunkGroups.length <= 1) return chunkGroups;
  const groups = chunkGroups.map((g) => [...g]);
  const weightOf = (g: ChunkPoint<T>[]): number => g.reduce((sum, c) => sum + c.members.length, 0);
  const groupMedoid = (g: ChunkPoint<T>[]): T => medoidOf(g.flatMap((c) => c.members));

  const MAX_GUARD_ITERATIONS = 100;
  for (let iter = 0; iter < MAX_GUARD_ITERATIONS; iter++) {
    const overIdx = groups.findIndex((g) => weightOf(g) > maxWeight);
    if (overIdx === -1) break;
    const overGroup = groups[overIdx];
    if (overGroup.length <= 1) break; // 청크가 하나뿐이면(그 자체가 상한보다 큼) 더 못 뺀다 — 쪼개지 않는다.

    const dayMedoid = groupMedoid(overGroup);
    let farIndex = 0;
    let farDist = -1;
    overGroup.forEach((c, i) => {
      const d = haversineKm(c, dayMedoid);
      if (d > farDist) {
        farDist = d;
        farIndex = i;
      }
    });
    const [moved] = overGroup.splice(farIndex, 1);

    const ranked = groups
      .map((g, gi) => ({ gi, dist: gi === overIdx ? Infinity : haversineKm(moved, groupMedoid(g)) }))
      .filter(({ gi }) => gi !== overIdx)
      .sort((a, b) => a.dist - b.dist);
    const withRoom = ranked.find(({ gi }) => weightOf(groups[gi]) + moved.members.length <= maxWeight);
    const target = withRoom ?? ranked[0];
    groups[target.gi].push(moved);
  }
  return groups;
}

/** 그룹 안에서 최근접 이웃 순으로 이어 붙인다 — 왕복(지그재그) 없이 한 방향으로 훑도록 한다. 시작점은 입력 순서의 첫 번째(결정론적). */
export function orderByNearestNeighbor<T extends GeoPoint>(stops: T[]): T[] {
  if (stops.length <= 2) return stops;
  const remaining = [...stops];
  const ordered: T[] = [remaining.shift()!];
  while (remaining.length > 0) {
    const current = ordered[ordered.length - 1];
    let bestIndex = 0;
    let bestDist = Infinity;
    remaining.forEach((s, i) => {
      const d = haversineKm(current, s);
      if (d < bestDist) {
        bestDist = d;
        bestIndex = i;
      }
    });
    ordered.push(remaining.splice(bestIndex, 1)[0]);
  }
  return ordered;
}

const PROXIMITY_DEDUPE_HARD_KM = 0.1; // 카테고리 무관하게 사실상 같은 자리로 본다(실측: 하루카스300↔아베노하루카스 30m).
const PROXIMITY_DEDUPE_SOFT_KM = 0.3; // 이 안이면서 카테고리(liveCategoryBucket)까지 같을 때만 같은 자리로 본다(실측: 쓰텐카쿠 전망대↔신세카이 105m, 둘 다 관광지).

/**
 * 작업지시서 2026-12-02 — 사전(requiredLandmarkNames)에 적힌 "같은 장소 다른 이름"과 "단지 안 건물"만 뺀다.
 * 별칭: 같은 대표 이름 그룹은 1곳만(대표 이름과 일치하는 쪽 우선, 없으면 먼저 나온 쪽).
 * 단지: 단지 대표 명소 반경 안의 비(非)식음·숙소 스팟은 제외(날짜 무관 — 호출부가 코스 전체를 넘긴다).
 * 일반 거리 규칙이 아니라 사전 전용이라 호찌민 묘소↔못꼿 사원 같은 정상 쌍은 건드리지 않는다.
 */
export function dedupeSamePlaceByDictionary<T extends GeoPoint & { name: string; category: string }>(stops: T[]): T[] {
  const bestByAlias = new Map<string, T>();
  for (const s of stops) {
    const canon = aliasCanonical(s.name);
    if (!canon) continue;
    const cur = bestByAlias.get(canon);
    const isCanon = (x: T) => x.name.replace(/\s+/g, "") === canon || x.name.replace(/\s+/g, "") === `다낭${canon}`;
    if (!cur || (!isCanon(cur) && isCanon(s))) bestByAlias.set(canon, s);
  }
  const afterAlias = stops.filter((s) => {
    const canon = aliasCanonical(s.name);
    return !canon || bestByAlias.get(canon) === s;
  });
  const anchors = afterAlias.filter((s) => complexOf(s.name));
  if (anchors.length === 0) return afterAlias;
  const NON_SIGHT = new Set(["음식점", "카페", "술집", "숙소"]);
  return afterAlias.filter((s) => {
    if (complexOf(s.name)) return true;
    if (NON_SIGHT.has(liveCategoryBucket(s.category))) return true;
    return !anchors.some((a) => haversineKm(a, s) <= (complexOf(a.name)?.radiusKm ?? 0));
  });
}

/**
 * 작업지시서 2026-12-05 — 날 단위로 나뉜 최종 코스에 사전 기준 중복을 한 번 더 건다(앵커 보강·식사 보장·재배치 뒤에 들어온 스팟까지).
 * ① 사전 대표 명소 본 장소가 코스에 있으면 그 "부분 지점"(왓아룬 조망 골목 등)을 뺀다 ② 별칭 묶음·단지 경내 건물(보롬피만 궁전)을 뺀다(dedupeSamePlaceByDictionary).
 * 하루가 통째로 비게 되는 제거는 하지 않는다. 새 후보 조회는 없다 — 빈 자리는 호출부의 기존 채우기 단계가 메운다.
 */
export function dedupeFinalDayGroupsByDictionary<T extends GeoPoint & { name?: string; category: string }>(dayGroups: T[][], region: string): T[][] {
  const named = dayGroups.map((g) => g.filter((s): s is T & { name: string } => typeof s.name === "string"));
  const flat = named.flat();
  const keep = new Set<T>(dedupeSamePlaceByDictionary(flat));
  const dict = REQUIRED_LANDMARK_NAMES[region] ?? [];
  const presentLandmarks = dict.filter((d) => flat.some((s) => matchesLandmarkName(s.name, d)));
  // 식당·카페(음식점 분류)는 이름에 "입구"·"주차" 가 있어도 부분 지점이 아니라 식사 자리다 — 하루 식사 0끼 방지(작업지시서 2026-12-09).
  const isPart = (s: T & { name: string }) => liveCategoryBucket(s.category) !== "음식점" && presentLandmarks.some((d) => isPartOfLandmark(s.name, d));
  return dayGroups.map((g) => {
    const kept = g.filter((s) => typeof s.name !== "string" || (keep.has(s) && !isPart(s as T & { name: string })));
    return kept.length > 0 ? kept : g;
  });
}

/**
 * 이름은 달라도 좌표상 사실상 같은 장소를 걸러낸다 — 작업지시서
 * 2026-09-06 "일자 배분" §4-2: dedupeWithinList/dedupeCrossDay는 이름
 * 겹침이 있어야만 중복으로 보는데, "하루카스 300"(전망대)과 "아베노
 * 하루카스"(건물)처럼 이름이 전혀 안 겹치는 같은 장소는 못 잡았다.
 * 카테고리가 다르면(예: 전망대 vs 식당) 300m 안이어도 중복으로 보지
 * 않는다 — 실제로 다른 방문 목적이니 둘 다 남기고, 대신 지리
 * 클러스터링(clusterByLocation)이 자연히 같은 날로 묶어준다. 100m
 * 안쪽은 카테고리 무관하게 사실상 같은 자리로 본다. 남길 쪽은 리뷰
 * 수가 더 많은 쪽(더 신뢰할 수 있는 데이터).
 */
export function dedupeByProximity<T extends GeoPoint & { category: string; searchRank?: number }>(stops: T[]): T[] {
  const kept: T[] = [];
  for (const stop of stops) {
    const dupIndex = kept.findIndex((k) => {
      const distKm = haversineKm(k, stop);
      if (distKm <= PROXIMITY_DEDUPE_HARD_KM) return true;
      if (distKm > PROXIMITY_DEDUPE_SOFT_KM) return false;
      return liveCategoryBucket(k.category) === liveCategoryBucket(stop.category);
    });
    if (dupIndex === -1) {
      kept.push(stop);
      continue;
    }
    if (popularityOf(stop) > popularityOf(kept[dupIndex])) kept[dupIndex] = stop;
  }
  return kept;
}

// 상호명 앞에 붙는 일반적인 수식어 — 작업지시서 2026-09-07 "PR #237
// 프로덕션 검증" §3: 같은 체인의 다른 지점이 "원조 ○○ 텐진본점"처럼
// 접두 수식어까지 붙어 있으면, courseRecommend.ts의 brandKey(접미
// 지점 표기를 뗀 뒤 "앞 2어절"을 키로 삼음)가 그 수식어를 어절로
// 세는 바람에 같은 브랜드끼리 다른 키가 나온다(예: "모츠나베
// 라쿠텐치 이마이즈미 총본점"→"모츠나베라쿠텐치" vs "원조 모츠나베
// 라쿠텐치 텐진본점"→"원조모츠나베" — 브랜드는 같은데 키가 다름).
// 접미 지점 표기와 같은 방식으로 접두 수식어도 떼고 비교한다.
const BRAND_PREFIX_RE = /^(원조|정통|명물|본가)\s*/u;

/**
 * courseRecommend.ts의 brandKey와 같은 원리(접미 지점 표기를 뗀 뒤
 * "앞 2어절"만 브랜드로 본다)를 쓰되, 그 2어절을 정렬해서 합친다 —
 * 작업지시서 2026-09-08 "PR #238 프로덕션 검증" §4: "모토무라 규카츠"
 * (day1)와 "규카츠 모토무라 후쿠오카 파르코점"(day1)이 어순만 달라
 * 접미 표기 제거 방식만으로는 못 잡혔다("모토무라규카츠" vs
 * "규카츠모토무라" — 다른 문자열). 정렬하면 둘 다 "규카츠모토무라"로
 * 같아진다.
 *
 * 로직을 courseRecommend.ts의 brandKey에 얹지 않고 여기 로컬로 따로
 * 둔다 — brandKey는 sameShop을 거쳐 실시간 코스 생성(라이브 트래픽)
 * 경로에도 쓰이는데, 정렬을 더하면 그쪽 동작까지 바뀌는 위험을 감수하게
 * 된다. 여기는 "코스 전체 브랜드 하나만" 판정 전용이라 별도로 둬도
 * 됨(stripBranchSuffix만 재사용).
 */
// 작업지시서 2026-12-02 "same-chain-branches": 지점 번호·약호 토큰
// ("101", "2호", "B1") — 이름 "끝"에 붙었을 때만 지점으로 본다.
// 이름 중간의 "타이베이101 전망대" 같은 명소 이름은 건드리지 않는다.
const BRANCH_NUMBER_WORD_RE = /^[a-z]?\d+(호|호점)?$/iu;
// 끝이 "점"/"店"으로 끝나면 마지막 어절은 지점명일 수 있다.
const BRANCH_MARK_RE = /(점|店)$/u;

function courseWideBrandKey(name: string): string {
  const trimmed = name.trim().replace(BRAND_PREFIX_RE, "");
  const hadBranchMark = BRANCH_MARK_RE.test(trimmed);
  let words = stripBranchSuffix(trimmed.replace(/店$/u, ""))
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  // "딘타이펑 101점"·"Taipei 101 branch" → 끝의 지점 번호 어절 제거
  while (words.length > 1 && BRANCH_NUMBER_WORD_RE.test(words[words.length - 1])) {
    words = words.slice(0, -1);
  }
  // "딘타이펑 신셩점"·"鼎泰豐 信義店" — 두 어절이고 끝이 "점"이면 뒤는 지점명,
  // 앞 한 어절이 브랜드(너무 짧은 한두 글자 어절은 오탐 위험이라 제외)
  if (hadBranchMark && words.length === 2 && words[0].length >= 3) {
    words = words.slice(0, 1);
  }
  return words.slice(0, 2).sort().join("");
}

/**
 * 같은 체인의 다른 지점이 코스 하나에 여러 곳 들어가는 걸 막는다 —
 * 작업지시서 §3: 후쿠오카 3일 코스에 "모츠나베 라쿠텐치"가 이마이즈미
 * 총본점(1일차)·텐진본점(1일차)·니시나카스점(2일차) 세 지점으로
 * 들어간 사례. 니시나카스점은 텐진본점과 364m 떨어져 있어
 * dedupeByProximity(100~300m, 카테고리 일치 조건)도 못 잡았다 — 거리
 * 조건 자체가 없는 별도 판정이 필요하다. 거리와 무관하게 코스 전체
 * (여러 날에 걸쳐서도)에서 같은 브랜드 키는 하나만 남기고, 평점×
 * 리뷰수가 더 높은 지점을 남긴다.
 */
export function dedupeByBrand<T extends { name: string; searchRank?: number }>(stops: T[]): T[] {
  const kept: T[] = [];
  const indexByBrandKey = new Map<string, number>();
  const score = (s: T) => popularityOf(s);
  for (const stop of stops) {
    const key = courseWideBrandKey(stop.name);
    const existingIndex = key ? indexByBrandKey.get(key) : undefined;
    if (existingIndex == null) {
      if (key) indexByBrandKey.set(key, kept.length);
      kept.push(stop);
      continue;
    }
    if (score(stop) > score(kept[existingIndex])) kept[existingIndex] = stop;
  }
  return kept;
}

// 하루 스팟 수 제약(종일시설 없는 날 기준) — 234→235→236→237을 거치며
// 거리/비율 지표만 최적화하면 이 제약이 조용히 깨질 수 있다는 게
// 반복 확인됐다(§236: capAllDayFacilityDays의 초과분이 한 날로만 쏠려
// 15곳; §237: rebalanceByDistance가 크기 제한 없이 거리만 줄이려다
// 한 날을 다시 15곳까지 불렸다) — 그래서 capAllDayFacilityDays의
// 초과분 분산과 rebalanceByDistance의 이동 둘 다 이 상한/하한을 하드
// 가드로 건다(목표가 아니라 제약으로 다룬다).
//
// 상한은 원래 8이었는데, 작업지시서 2026-09-08 "PR #238 프로덕션
// 검증" §2: days=3에서 (시설 3곳 + 일반 2일 × 8곳 =) 19곳까지 여유가
// 생겨 오히려 자리가 "딱 맞아" 떨어지는 스팟을 옮길 공간이 없었다
// (도톤보리가 난바 그룹으로 못 옮겨진 원인 — 7+8=15로 빈자리가 0).
// "하루 8곳"은 실제 여행자 기준으로도 과하다는 지적을 받아들여 6으로
// 낮췄다 — 3(시설)+6+6=15로 소구역 묶음(chunkByProximity)이 옮길
// 여유 칸이 생긴다.
const DAY_SIZE_MAX = 6;
const DAY_SIZE_MIN = 3;

// §3-1(소구역 묶음)은 "청크는 절대 안 쪼갠다"가 핵심인데, enforceChunkCap이
// DAY_SIZE_MAX(6)를 그대로 하드 상한으로 쓰면 꽉 찬 날에 들어가야 할
// 청크를 억지로 다른(지리적으로 안 맞는) 날로 떠민다 — 작업지시서
// 2026-09-08 "PR #239 프로덕션 검증" §3 실측: 난바 날이 6곳으로 꽉 차서
// `구로몬 시장`이 엉뚱한 우메다 날로 밀림. "청크를 쪼개는 것보다 한
// 곳 더 많은 게 낫다"는 지시서 원칙대로, 청크를 통째로 배정하는
// enforceChunkCap 단계에서만 상한을 7까지 허용한다. rebalanceByDistance/
// reassignByCentroid처럼 스팟을 하나씩 옮기는 단계는 청크를 쪼갤 위험이
// 없으므로 그대로 DAY_SIZE_MAX(6)를 쓴다 — 그래서 최종 결과가 7을 넘는
// 일은 없다(이 상수로 만들어진 7곳짜리 날에서 더 늘어날 방법이 없다).
const CHUNK_ASSIGN_MAX = DAY_SIZE_MAX + 1;

// 시설이 있는 날은 시설 "단독" 1곳만 둔다 — 작업지시서 2026-09-08
// "PR #239 프로덕션 검증" §2. 예전엔 동반 스팟을 1~2곳 붙였다
// (작업지시서 2026-09-06 §4-3: 시설 단독 날짜의 이동거리 0km가 편차
// 계산을 왜곡한다는 문제 때문) — 하지만 rebalanceByDistance/
// reassignByCentroid가 이미 종일시설 날짜를 편차 계산·재배정 후보
// 양쪽에서 전부 제외하도록 고쳐져(두 함수 참고) 그 문제는 해소됐다.
// 반대로 동반 스팟을 붙이면 그 스팟이 속한 소구역(청크)을 스팟 단위로
// 갈라내야 해서(청크 중 시설과 가장 가까운 것만 골라 나머지를 버림)
// §3-1의 "청크는 절대 안 쪼갠다"를 어기게 된다(실측: 난바 청크에서
// COLONY·규카츠 모토무라 난바 분점이 뽑혀 나와 도톤보리·신사이바시스지와
// 239~421m로 겹침). 시설 하나만으로 하루가 다 차는 게 여행 실감에도
// 맞다("USJ와 마린월드는 그것만으로 하루가 찹니다").
const FACILITY_DAY_SIZE = 1;

/**
 * 유니버설 스튜디오 같은 종일 시설(isLargeFacility, courseRecommend.ts —
 * 대형 테마파크·워터파크·아쿠아리움·동물원)이 배정된 날은 시설만 남기고
 * 다른 스팟은 전부 뺀다(FACILITY_DAY_SIZE 참고).
 *
 * reallocateStopsByDay가 이제 시설 몫 날짜를 소구역(청크) 배정 전에
 * 아예 따로 떼어 놓아(아래 참고) 이 함수가 실제로 손댈 동반 스팟이
 * 생기지 않는다 — 이 함수는 그 구성이 깨지지 않았는지 확인하는
 * 안전망으로 남는다. 안전망이 실제로 발동하는 드문 경우, 빠진 스팟은
 * 청크 정보 없이(이 함수는 개별 스팟만 보고 청크 경계를 모른다) 자리
 * 있는 가장 가까운 다른 날로 보낸다 — 전부 찼으면 그래도 가장 가까운
 * 곳으로(자리 없다고 스팟을 버릴 수는 없다). groups가 1개뿐이면 옮길
 * 다른 날이 없어 그대로 둔다.
 */
export function capAllDayFacilityDays<T extends GeoPoint>(groups: T[][], isFacility: (s: T) => boolean): T[][] {
  if (groups.length <= 1) return groups;
  const next = groups.map((g) => [...g]);
  groups.forEach((group, dayIndex) => {
    const facilities = group.filter(isFacility);
    if (facilities.length === 0) return;
    const others = group.filter((s) => !isFacility(s));
    if (others.length === 0) return;

    next[dayIndex] = facilities;

    others.forEach((stop) => {
      const rankedByDistance = next
        .map((g, gi) => ({ gi, g }))
        .filter(({ gi }) => gi !== dayIndex)
        .sort((a, b) => haversineKm(stop, medoidOf(a.g.length > 0 ? a.g : group)) - haversineKm(stop, medoidOf(b.g.length > 0 ? b.g : group)));
      const target = rankedByDistance.find(({ g }) => g.length < DAY_SIZE_MAX) ?? rankedByDistance[0];
      const bestDay = target ? target.gi : (dayIndex + 1) % next.length;
      next[bestDay] = [...next[bestDay], stop];
    });
  });
  return next;
}

/** 그룹 하나를 최근접 이웃 순으로 이었을 때의 총 구간 거리(km). 균형 재검사가 "이동거리" 기준으로 판단해야 해서(§5 검증 기준 자체가 거리) 개수가 아니라 이 값을 쓴다. */
function totalDistanceOf<T extends GeoPoint>(group: T[]): number {
  const ordered = orderByNearestNeighbor(group);
  let sum = 0;
  for (let i = 0; i < ordered.length - 1; i++) sum += haversineKm(ordered[i], ordered[i + 1]);
  return sum;
}

const REBALANCE_MAX_ITERATIONS = 20; // 매 반복이 개선을 확인한 뒤에만 적용되므로(아래) 넉넉히 잡아도 안전하다 — 개선이 없으면 그 전에 멈춘다.
// 자기 날짜 중심(centroid)에서 이 이상 떨어진 단독 스팟은 재균형 후보
// (옮길 스팟)에서 제외한다 — 작업지시서 2026-09-07 "PR #235 프로덕션
// 검증" §1: 다자이후(하카타에서 15km)처럼 "어느 날에 붙여도 비싼" 이상치는
// 옮겨도 그 거리가 그대로 목적지로 따라간다. 옮기지 않고 원래 클러스터가
// (차선책으로) 판단한 자리에 그대로 둔다.
const OUTLIER_MIN_KM = 10;

/** group에서 자기 날짜 중심 기준 OUTLIER_MIN_KM 이상 떨어진 스팟들의 인덱스 — 재균형 후보(옮길 스팟)에서 제외할 대상. */
function outlierIndexesOf<T extends GeoPoint>(group: T[]): Set<number> {
  if (group.length <= 1) return new Set();
  const centroid = centroidOf(group);
  const outliers = new Set<number>();
  group.forEach((s, i) => {
    if (haversineKm(s, centroid) >= OUTLIER_MIN_KM) outliers.add(i);
  });
  return outliers;
}

/**
 * capAllDayFacilityDays가 스팟을 옮기면서 깨뜨린 균형을 이동거리 기준으로
 * 다시 맞춘다 — 작업지시서 2026-09-07 "PR #234 프로덕션 검증 결과" §2가
 * 지적한 문제(clusterByLocation의 균형 잡기는 "스팟 개수"만 보는데, 그
 * 뒤 종일시설 캡이 초과분을 다른 날로 밀어내면 그 균형이 다시 깨지고
 * 아무도 재검사하지 않음)에서 출발했다.
 *
 * ⚠️ 이전 구현("가장 긴 날에서 그 날 중심에서 가장 먼 스팟 1곳을 가장
 * 짧은 날로, 무조건 옮김")은 실측(후쿠오카)에서 편차를 2.33배→11.82배로
 * 악화시켰다(작업지시서 2026-09-07 "PR #235 프로덕션 검증" §1) — 그
 * "가장 먼 스팟"이 다자이후 같은 이상치였고, 이동 거리는 스팟에 딸려
 * 다니므로 옮긴 자리에서 그 긴 거리가 그대로 재현됐다.
 *
 * ⚠️ 그다음 버전(최장/최단 "비율"이 가장 많이 줄어드는 조합을 그대로
 * 채택)도 자체 검증에서 함정이 드러났다: 두 날을 "똑같이 나쁘게" 만드는
 * 이동이, 비율만 놓고 보면 한쪽만 멀쩡하고 한쪽만 나쁜 이동보다 숫자상
 * 더 낮게(더 좋게) 나올 수 있다(예: 9.3km/9.4km ≈ 1.01배가 0.8km/0.5km
 * ≈ 1.6배보다 "비율은" 낮다 — 하지만 후자가 명백히 더 나은 결과다).
 * 그래서 목표를 "비율 최소화"가 아니라 "가장 긴 날의 절대 이동거리(최댓값)
 * 최소화"로 바꿨다 — §5 검증 기준 자체가 "가장 긴 날이 너무 길다"는
 * 문제(후쿠오카 day2 15.36km, 재배분 후 day1 25.06km)였지, 비율 자체가
 * 목적은 아니었다. 최댓값을 실제로 줄이는 이동만 채택하므로 "둘 다
 * 나쁘게 만들어 비율만 맞추는" 이동은 최댓값이 그대로거나 오히려 커져
 * 자연히 걸러진다.
 *
 * "옮기고 본다"가 아니라 "시뮬레이션해서 나아질 때만 옮긴다"이므로,
 * 결과가 시작보다 나빠지는 일은 구조적으로 불가능하다. 매 반복마다:
 * (옮길 날의 이상치 아닌 스팟) × (받을 수 있는 날 — 종일시설 있는 날
 * 제외) 전 조합을 시뮬레이션해, 그 이동을 적용했을 때 전체 날짜 중
 * 최댓값이 가장 낮아지는 조합 하나만 고른다. 그 조합조차 지금 최댓값보다
 * 나아지지 않으면(=더 줄일 방법이 없으면) 그대로 두고 멈춘다.
 *
 * ⚠️ 종일시설 날짜를 재균형 대상에서 완전히 제외한다 — 작업지시서
 * 2026-09-07 "PR #236 프로덕션 검증" §2/§3: 종일시설 날짜의 이동거리
 * 0km는 "정상"인데(하루 종일 그 시설만 도는 게 맞다), 그걸 최댓값
 * 계산에 섞으면(이전에는 안 섞었지만 최소/최댓값을 같이 보던 초기
 * 설계에서는 실제로 이 문제가 있었다) 오지도 않을 "완벽한 균형"을
 * 쫓다가 코스를 망가뜨리게 된다. 그래서 종일시설이 있는 날은 (1) 옮길
 * 대상(fromDay)에서도, (2) 받는 대상(toDay)에서도, (3) 최댓값 계산
 * 자체에서도 전부 제외한다 — 시설이 있는 날의 구성(이제 시설 하나뿐,
 * FACILITY_DAY_SIZE)을 재균형이 절대 건드리지 않는다.
 */
export function rebalanceByDistance<T extends GeoPoint>(groups: T[][], isFacility: (s: T) => boolean): T[][] {
  if (groups.length <= 1) return groups;
  const current = groups.map((g) => [...g]);

  // 종일시설이 있는 날의 거리는 편차 계산에서 아예 뺀다 — 시설 날짜
  // 구성은 이 함수 내내 바뀌지 않으므로(위 두 가드) current로 매번
  // 판정해도 항상 최신값이다.
  function nonFacilityMax(distances: number[]): number {
    const relevant = distances.filter((_, i) => !current[i].some(isFacility));
    return relevant.length > 0 ? Math.max(...relevant) : 0;
  }

  for (let iter = 0; iter < REBALANCE_MAX_ITERATIONS; iter++) {
    const distances = current.map(totalDistanceOf);
    const currentMax = nonFacilityMax(distances);

    // best를 객체 프로퍼티로 감싼다 — 중첩 클로저 안에서 재대입되는 지역
    // 변수는 TypeScript의 흐름 분석이 타입을 제대로 못 좁혀 이후 참조가
    // never로 좁혀지는 경우가 있다(실제로 겪음).
    const state: { best: { fromDay: number; stopIndex: number; toDay: number; max: number } | null } = { best: null };
    current.forEach((fromGroup, fromDay) => {
      if (fromGroup.some(isFacility)) return; // 종일시설 날짜는 구성을 그대로 지킨다 — 옮길 대상에서 제외
      // DAY_SIZE_MIN 이하로는 줄이지 않는다 — "최댓값을 아주 조금이라도
      // 줄이면 채택"하는 그리디가, 이상치가 낀 날의 나머지 동반 스팟들
      // 까지 하나씩 다 빼내 그 날을 이상치 단독(거리 0)으로 만들어버리는
      // 걸 실제로 겪었다(비율이 3000배 이상으로 폭발 — min이 0에
      // 가까워져 비율 자체가 무의미해짐). 하루 스팟 수 제약(§3, 3~8곳)의
      // 하한이기도 하다.
      if (fromGroup.length <= DAY_SIZE_MIN) return;
      const outliers = outlierIndexesOf(fromGroup);
      fromGroup.forEach((stop, stopIndex) => {
        if (outliers.has(stopIndex)) return; // 이상치는 후보에서 제외 — 어디로 옮겨도 그 거리가 따라온다
        current.forEach((toGroup, toDay) => {
          if (toDay === fromDay) return;
          if (toGroup.some(isFacility)) return; // 종일시설 날짜는 받는 쪽에서 제외 — 안 그러면 캡을 되돌리게 된다
          // DAY_SIZE_MAX 이상인 날은 더 받지 않는다 — 이 가드가 없으면
          // "거리만 줄이면 채택"하는 그리디가 한 날에 스팟을 계속
          // 몰아넣어 다시 15곳까지 불릴 수 있다(자체 검증에서 실제로
          // 재현됨 — capAllDayFacilityDays가 막아준 과밀을 재균형이
          // 다른 날에서 그대로 재현했다). 이미 그 이상인 날(생성 단계의
          // 편차)에서 더 빼내는 건 막지 않는다 — fromDay 쪽엔 이 제한이
          // 없다.
          if (toGroup.length >= DAY_SIZE_MAX) return;
          const simFrom = fromGroup.filter((_, i) => i !== stopIndex);
          const simTo = [...toGroup, stop];
          const simDistances = current.map((g, i) => (i === fromDay ? totalDistanceOf(simFrom) : i === toDay ? totalDistanceOf(simTo) : distances[i]));
          const simMax = nonFacilityMax(simDistances);
          if (!state.best || simMax < state.best.max) state.best = { fromDay, stopIndex, toDay, max: simMax };
        });
      });
    });

    if (!state.best || state.best.max >= currentMax) break; // 최댓값을 더 줄이는 조합이 없다 — 이게 핵심 안전장치.

    const { fromDay, stopIndex, toDay } = state.best;
    const [moved] = current[fromDay].splice(stopIndex, 1);
    current[toDay] = [...current[toDay], moved];
  }
  return current;
}

const MEMBERSHIP_RECHECK_MAX_ITERATIONS = 5;

/**
 * days=3처럼 종일시설 날이 하나 끼는 코스에서 전체 스팟 수가 담을 수
 * 있는 그릇보다 많으면(작업지시서 2026-09-08 "PR #238 프로덕션 검증" §2:
 * 18곳 = 시설 날 3곳 + 나머지 2일 × 8곳 = "딱 맞음") 뒤 단계(캡·재균형·
 * 소속 재검사)가 옮길 자리(자유도)를 하나도 못 만든다. 그릇 크기를
 * 넘는 만큼 평점×리뷰수가 낮은 스팟부터 뺀다(§2 "스팟을 줄일 때는
 * 평점 × 리뷰수가 낮은 것부터 빼세요").
 *
 * 시설이 있는 날은 이제 시설 하나만 담는다(FACILITY_DAY_SIZE — 작업지시서
 * 2026-09-08 "PR #239 프로덕션 검증" §2 "시설 날은 시설만 두세요") —
 * 일반 스팟이 담길 그릇은 시설 날을 뺀 나머지 날 수 × DAY_SIZE_MAX뿐이다.
 * §238 때는 시설 날에도 동반 스팟 최대 2곳(당시 FACILITY_DAY_MAX=3)이
 * 들어갈 여지가 있어 공식에 "시설 날 수 × 3 − 시설 수"라는 보정항이
 * 있었는데, 이제 시설 날의 비-시설 몫이 항상 0이라 그 보정항이 사라진다
 * (§2 각주 "trimToCapacity 공식도 시설 날 수 × 1 + 일반 날 수 × 6으로
 * 맞춰주세요"와 동치 — 시설 날 수 × 1은 시설 자신이 그대로 채우므로
 * 일반 스팟 몫에는 기여가 없다).
 *
 * 시설이 여러 날에 나뉠 수도 있지만(드묾) 흔한 경우(시설 1개, 또는
 * 날짜 수보다 시설이 많아 어쩔 수 없이 한 날에 여럿이 몰리는 극단적
 * 경우)를 가정해 시설 날 수를 min(시설 수, 날짜 수)로 잡는다 — 후자의
 * 경우 일반 스팟 몫이 0(또는 그에 가깝게)까지 줄어들 수 있는데, 이는
 * reallocateStopsByDay가 실제로 그런 날짜 구성을 만들 때(시설이 날짜
 * 수만큼 혹은 그보다 많을 때)와 정확히 같은 가정이라 어긋나지 않는다.
 */
function maxNonFacilityCapacity(dayCount: number, facilityCount: number): number {
  const facilityDayCount = Math.min(facilityCount, dayCount);
  const normalDayCount = dayCount - facilityDayCount;
  // 작업지시서 2026-10-01 "Vercel 로그 판독 결과" 원인 A — 시설 날에도 동반 스팟을
  // 최대 2곳(CITY_FACILITY_DAY_MAX 3 = 시설 + 동반 2) 둘 수 있으므로 그 자리도 그릇에
  // 포함한다. 이전 공식은 시설 날의 몫을 0으로 봐서 3일 코스에 시설이 2곳이면
  // 일반 날 1일(6곳)만 남기고 나머지 13곳을 trimToCapacity가 통째로 버렸고(시드니
  // d3 21→8), 오사카 d2는 시설 2곳 = 일반 날 0일 = 용량 0이라 [1,1]이 됐다.
  return normalDayCount * DAY_SIZE_MAX + facilityDayCount * CITY_FACILITY_COMPANIONS;
}

/**
 * 종일시설 날 상한 — 코스 일수의 절반 이하(2일→1, 3일→1, 4일→2, 5일→2). 작업지시서
 * 2026-10-01 "Vercel 로그 판독 결과" 원인 A②. 초과분은 리뷰(인기)가 낮은 시설부터 **코스에서
 * 제외**한다 — 처음엔 일반 스팟으로 강등해 다른 날에 넣었는데(오사카 가이유칸), 도쿄 d2에
 * 디즈니씨가 5번째 스팟으로 들어갔다(반나절로 못 보는 곳 — 작업지시서 2026-10-06 "#295 검증"
 * §2). 종일시설은 시설 날이 아니면 어느 날에도 넣지 않는다.
 */
export function maxFacilityDays(dayCount: number): number {
  return Math.floor(dayCount / 2);
}

/** 종일시설 날을 만드는 시설인가(isLargeFacility와 같다 — 상한 초과 시설은 코스에서 빠지므로 남은 시설은 전부 시설 날의 시설이다). */
export function isDayFacility(s: FinalStop): boolean {
  return isLargeFacility(s);
}

/**
 * 날 단위 구조를 유지한 채 시설 날 상한(maxFacilityDays)을 지킨다 — 앵커 배치 등 reallocateStopsByDay *이후*
 * 단계가 시설을 들여오더라도 "시설 날 ≤ 코스 일수의 절반"이 항상 성립하게 하는 마지막 안전망이다
 * (작업지시서 2026-10-07 "#296 검증" §2: facilityDay 표시·시설 날 상한·동반 규칙이 같은 판정을 쓰는지의
 * 단언). 뺀 시설을 함께 돌려준다(로그용).
 */
export function enforceFacilityDayLimit(dayGroups: FinalStop[][]): { days: FinalStop[][]; dropped: FinalStop[] } {
  const { dropped } = dropExcessFacilities(dayGroups.flat(), dayGroups.length);
  if (dropped.length === 0) return { days: dayGroups, dropped };
  const droppedSet = new Set(dropped);
  return { days: dayGroups.map((d) => d.filter((s) => !droppedSet.has(s))), dropped };
}

/** 종일시설이 상한(maxFacilityDays)을 넘으면 인기 낮은 시설을 코스에서 뺀다. 뺀 시설을 함께 돌려준다(로그용). */
export function dropExcessFacilities(allStops: FinalStop[], dayCount: number): { stops: FinalStop[]; dropped: FinalStop[] } {
  const maxDays = maxFacilityDays(dayCount);
  const facilities = allStops.filter(isDayFacility);
  if (facilities.length <= maxDays) return { stops: allStops, dropped: [] };
  const ranked = [...facilities].sort((a, b) => popularity(b) - popularity(a));
  const droppedSet = new Set(ranked.slice(maxDays));
  return { stops: allStops.filter((s) => !droppedSet.has(s)), dropped: [...droppedSet] };
}

/** 넘치는 스팟을 평점×리뷰수 오름차순(낮은 것부터)으로 제거해 capacity 이내로 줄인다. 평점/리뷰수가 없으면 0으로 취급해 가장 먼저 빠진다. */
function trimToCapacity<T extends { searchRank?: number }>(stops: T[], capacity: number): T[] {
  const overflow = stops.length - capacity;
  if (overflow <= 0) return stops;
  const score = (s: T) => popularityOf(s);
  const drop = new Set(
    [...stops]
      .sort((a, b) => score(a) - score(b))
      .slice(0, overflow),
  );
  return stops.filter((s) => !drop.has(s));
}

/**
 * 모든 배분(클러스터링·캡·초과분 분산·재균형)이 끝난 뒤, 각 스팟을
 * 자기 날의 클러스터 중심보다 다른 날의 중심이 더 가까우면 그쪽으로
 * 옮긴다 — 작업지시서 2026-09-07 "PR #237 프로덕션 검증" §2: 캡과
 * 초과분 분산·재균형을 거치며 스팟이 여러 번 옮겨다니는데, 그 뒤에
 * "이 스팟이 지금 자리가 맞는지"를 한 번도 다시 안 봤다. 실측(도톤보리가
 * 우메다 날에 남아 난바 날의 스팟 4곳과 137~587m로 겹침, 후쿠오카 시
 * 박물관이 하카타·다자이후 날에 남아 후쿠오카 타워와 415m로 겹침)이
 * 이 문제였다.
 *
 * k-메도이드의 "배정" 단계를 캡 이후에 한 번 더 도는 것뿐이다 — 새
 * 알고리즘이 아니라 이미 있는 클러스터링 원리의 재적용. 날짜 "중심"은
 * 좌표 평균이 아니라 medoidOf(실제 스팟)로 잡는다 — 작업지시서
 * 2026-09-08 "PR #238 프로덕션 검증" §3-2: 평균은 이상치(다자이후 등)
 * 때문에 허공에 찍힐 수 있고, 그 허공이 진짜 이웃(모모치 해변)보다
 * 가깝게 계산되는 사고가 실측으로 확인됐다. 종일시설 자체(닻)는 절대
 * 옮기지 않는다 — 시설 날짜는 이제 시설 하나뿐이라(FACILITY_DAY_SIZE)
 * 옮길 동반 스팟 자체가 없다. 매 반복마다 "이동하면 나아지는 폭"이
 * 가장 큰 조합 하나만 적용하고, 그런 조합이 없으면 멈춘다(최대 5회) —
 * 3~6곳(시설 날짜는 정확히 1곳) 하드 가드를 항상 지킨다.
 */
export function reassignByCentroid<T extends GeoPoint>(groups: T[][], isFacility: (s: T) => boolean): T[][] {
  if (groups.length <= 1) return groups;
  const current = groups.map((g) => [...g]);

  for (let iter = 0; iter < MEMBERSHIP_RECHECK_MAX_ITERATIONS; iter++) {
    const centers = current.map((g) => medoidOf(g));

    const state: { best: { fromDay: number; stopIndex: number; toDay: number; improvement: number } | null } = { best: null };
    current.forEach((fromGroup, fromDay) => {
      const fromMin = fromGroup.some(isFacility) ? FACILITY_DAY_SIZE : DAY_SIZE_MIN;
      if (fromGroup.length <= fromMin) return;
      fromGroup.forEach((stop, stopIndex) => {
        if (isFacility(stop)) return; // 시설 자체는 그 날의 닻 — 절대 옮기지 않는다
        const ownDist = haversineKm(stop, centers[fromDay]);
        current.forEach((toGroup, toDay) => {
          if (toDay === fromDay) return;
          const toMax = toGroup.some(isFacility) ? FACILITY_DAY_SIZE : DAY_SIZE_MAX;
          if (toGroup.length >= toMax) return; // 받을 자리가 없다
          const improvement = ownDist - haversineKm(stop, centers[toDay]);
          if (improvement > 0 && (!state.best || improvement > state.best.improvement)) {
            state.best = { fromDay, stopIndex, toDay, improvement };
          }
        });
      });
    });

    if (!state.best) break; // 지금보다 더 가까운 날이 없다 — 소속이 안정됐다.

    const { fromDay, stopIndex, toDay } = state.best;
    const [moved] = current[fromDay].splice(stopIndex, 1);
    current[toDay] = [...current[toDay], moved];
  }
  return current;
}

/**
 * 날짜별로 독립 생성된 스팟들을 지리 기준으로 재배분한다 — 위 헬퍼들의
 * 조합. 스팟 "선정"(generateDay/generateCourseV2 몫)은 건드리지 않고,
 * 이미 뽑힌 스팟들을 날짜 경계 없이 모아 다시 나눈다. days===1이면
 * 재배분할 대상(비교할 다른 날)이 없으니 브랜드·근접 중복 제거만
 * 적용한다.
 *
 * 종일시설 몫 날짜는 소구역(청크) 배정 전에 아예 따로 떼어 놓는다 —
 * 작업지시서 2026-09-08 "PR #239 프로덕션 검증" §2: 예전엔(PR #238)
 * 시설을 이미 청크 배정이 끝난 날에 나중에 얹고 capAllDayFacilityDays가
 * 스팟 단위로 동반 1~2곳만 골라 남겼는데, 그 과정에서 소구역이 스팟
 * 단위로 갈라졌다(실측: 난바 청크에서 COLONY·규카츠 모토무라 난바
 * 분점이 뽑혀 나와 도톤보리·신사이바시스지와 239~421m로 겹침). 시설
 * 몫 날짜(facilityDayCount개)를 먼저 떼어 놓고 일반 스팟은 나머지
 * 날짜에만 청크 단위로 클러스터링하면, 시설의 날에는 애초에 아무
 * 청크도 배정되지 않아 이 문제 자체가 생기지 않는다.
 */
export function reallocateStopsByDay(dayStops: FinalStop[][]): FinalStop[][] {
  if (dayStops.length === 0) return [];
  const generated = dayStops.flat();
  const deduped = dedupeByProximity(dedupeByBrand(dedupeSamePlaceByDictionary(generated)));
  if (dayStops.length === 1 || deduped.length < dayStops.length) {
    // 재배분엔 그룹당 최소 1개가 필요하다 — 중복 제거로 스팟이 날짜
    // 수보다 적어지면(드묾) 그냥 하루로 합친다. 빈 날짜가 있는 것보다 낫다.
    return [deduped];
  }

  const dayCount = dayStops.length;
  const { stops: allStops, dropped: facilityDropped } = dropExcessFacilities(deduped, dayCount);
  const facilities = allStops.filter(isDayFacility);
  const nonFacilityAll = allStops.filter((s) => !isDayFacility(s));
  const nonFacility = trimToCapacity(nonFacilityAll, maxNonFacilityCapacity(dayCount, facilities.length));
  // 작업지시서 2026-10-01 "Vercel 로그 판독 결과" ④ — 재배치 단계가 스팟을 얼마나 어떤
  // 이유로(중복 제거 / 용량 초과) 잃었는지 이름까지 남긴다. 용량 초과로 잃는 것은
  // 위 그릇 공식이 맞다면 일어나지 않아야 한다(일어나면 오류로 로그).
  const keptIds = new Set(nonFacility.map((s) => s.id));
  const dedupeDropped = generated.filter((g) => !deduped.some((d) => d.id === g.id));
  const trimmedNames = nonFacilityAll.filter((s) => !keptIds.has(s.id)).map((s) => s.name);
  console.log(
    `[courseBrief] path=city-realloc in=[${dayStops.map((d) => d.length).join(",")}] generated=${generated.length} deduped=${deduped.length} facilities=[${facilities.map((f) => f.name).join(", ")}] facilityDropped=[${facilityDropped.map((f) => f.name).join(", ")}] dedupeDropped=[${dedupeDropped.map((d) => d.name).join(", ")}] trimmed=[${trimmedNames.join(", ")}]`,
  );
  if (trimmedNames.length > 0) {
    // 작업지시서 2026-10-07 "#297 검증" §4 — 용량(일반 날 상한 × 날 수)을 넘는 만큼 버리는 건 정상이다. 남은
    // 총량이 도시형 최소(일수 × 3)에 못 미칠 때만 그릇 공식 오류로 본다.
    const remaining = nonFacility.length + facilities.length;
    const message = `[courseBrief] city-realloc 용량 초과로 스팟 ${trimmedNames.length}곳을 뺐습니다(남은 ${remaining}곳): ${trimmedNames.join(", ")}`;
    if (remaining < dayCount * 3) console.error(`${message} — 도시형 최소(${dayCount * 3}곳) 미달, 그릇 공식 점검 필요`);
    else console.log(message);
  }

  let groups: FinalStop[][];
  if (nonFacility.length === 0) {
    groups = evenSplit(facilities, dayCount);
  } else if (facilities.length === 0) {
    const chunkPoints = chunkByProximity(nonFacility, CHUNK_LINK_MAX_KM).map(toChunkPoint);
    const chunkGroups = clusterByLocation(chunkPoints, dayCount, (c) => c.members.length);
    const cappedChunkGroups = enforceChunkCap(chunkGroups, CHUNK_ASSIGN_MAX);
    groups = cappedChunkGroups.map((cs) => cs.flatMap((c) => c.members));
    while (groups.length < dayCount) groups.push([]);
  } else {
    // maxNonFacilityCapacity와 같은 식으로 시설 몫 날짜 수를 잡는다
    // (그쪽 주석 참고) — 두 곳에서 다르게 계산하면 trimToCapacity가
    // 허용한 개수와 여기서 실제로 마련하는 자리 수가 어긋날 수 있다.
    const facilityDayCount = Math.min(facilities.length, dayCount);
    const normalDayCount = dayCount - facilityDayCount;

    const chunkPoints = chunkByProximity(nonFacility, CHUNK_LINK_MAX_KM).map(toChunkPoint);
    const chunkGroups = clusterByLocation(chunkPoints, normalDayCount, (c) => c.members.length);
    const cappedChunkGroups = enforceChunkCap(chunkGroups, CHUNK_ASSIGN_MAX);
    const normalGroups = cappedChunkGroups.map((cs) => cs.flatMap((c) => c.members));
    // clusterByLocation이 min(k, 청크 수)개 그룹만 만들 수 있다 — 청크
    // 수가 일반 날짜 수보다 적으면(드묾) 남는 날짜는 일단 빈 채로
    // 시작한다. rebalanceByDistance/reassignByCentroid가 빈 날짜도
    // 받을 자리로 보므로 이후 단계에서 채워질 수 있다.
    while (normalGroups.length < normalDayCount) normalGroups.push([]);

    // 시설끼리 가까우면(드묾) 한 날에 묶이지만, 보통(시설 1개)은 그
    // 자체로 독립된 한 날이 된다 — clusterByLocation(facilities, k=facilities.length)면
    // farthest-point 시딩 특성상 항상 1개씩 나뉜다.
    const facilityGroups = clusterByLocation(facilities, facilityDayCount);
    while (facilityGroups.length < facilityDayCount) facilityGroups.push([]);

    groups = [...normalGroups, ...facilityGroups];
  }

  // 안전망 — 위 구성상 시설이 있는 날엔 이미 시설만 있어야 한다(둘
  // 이상의 시설이 한 날에 묶인 경우는 예외로 남지만, 그것도 동반
  // 일반 스팟은 없으므로 여기서 손댈 게 없다).
  const capped = capAllDayFacilityDays(groups, isDayFacility);
  const balanced = rebalanceByDistance(capped, isDayFacility);
  const reassigned = reassignByCentroid(balanced, isDayFacility);
  return reassigned.map((group) => orderByNearestNeighbor(group));
}

/** 배열을 최대 limit개씩 동시에 처리한다 — Promise.all의 무제한 동시성 대신 쓴다(작업지시서 §2-3, 동시성 3~5 권장). 워밍 크론(warm-course-brief)도 지역 배치를 이 함수로 병렬 처리한다. */
export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

/**
 * 표시용 장소명 정리 — 작업지시서 2026-09-29 "#280 검증" §3: Google
 * 공식명 그대로("대한불교조계종 제11교구 본사 불국사")라 블로그·페이지
 * 표에 길게 찍힌다. "대한불교조계종 제N교구 (본사|말사) " 접두를 떼면
 * "불국사"가 된다. 뗀 나머지가 비면 원래 이름을 그대로 둔다. 원래
 * 이름은 assembleDaySpots가 originalName으로 보존한다.
 */
// 작업지시서 2026-10-30 §2⑤ — 종단 접두어: "대한불교조계종 석굴암" · "대한불교조계종 제11교구 본사 불국사" · "대한불교조계종 (제11교구 본사) 불국사" · "대한불교천태종 …" 모두 떼면 장소 이름만 남는다.
const ORDER_PREFIX = /^\s*(?:대한불교\s?[가-힣]{1,4}종|한국불교\s?[가-힣]{1,4}종)\s*(?:\(?\s*제\s*\d+\s*교구\s*(?:본사|말사)\s*\)?\s*)?/;
// 작업지시서 2026-12-21 — 끝의 소재지 괄호 "(경주)": 국내 지역명 한 단어일 때만, 앞 이름이 2글자 이상 남을 때만 뗀다("석굴암(경주)"→"석굴암").
const LOCATION_PAREN_TAIL = /^(.{2,}?)\s*[(（]\s*(?:서울|부산|제주|경주|강릉|속초|여수|전주|대구|인천|대전|광주|울산|수원|춘천|통영|거제|남해|포항|목포|순천|안동|양양|평창|가평|고성|삼척|태안|군산|담양|보령)(?:시|군)?\s*[)）]\s*$/;
export function cleanDisplayName(name: string): string {
  const noOrder = name.replace(ORDER_PREFIX, "").trim();
  const stripped = stripOverseasRegionTail(stripKeywordStuffing(noOrder.replace(LOCATION_PAREN_TAIL, "$1")));
  return stripped || name;
}

/** 작업지시서 2026-12-05 — 끝의 " - {해외 지역명}" 꼬리("3D 아트 인 파래다이스 뮤지엄 - 다낭")를 뗀다. 해외 지역명일 때만, 앞부분이 남을 때만. */
export function stripOverseasRegionTail(name: string): string {
  const m = name.match(/^(.*\S)\s+[-–—]\s+(\S+)\s*$/);
  return m && OVERSEAS_LOCALITY_NAMES.has(m[2]) ? m[1] : name;
}

// 작업지시서 2026-10-13 Search Console "리뷰 스니펫" §4 — 검색어를 이어 붙인 상호명("경주 용황 광 옛날통닭 치킨 맥주 호프 저녁 야식")이
// 공개 페이지와 구조화된 데이터에 그대로 나간다. 이름 *끝*에 일반 검색어(메뉴·시간대·홍보 단어)가 3개 이상 연달아 붙어 있으면 그 꼬리를 뗀다.
// 1~2개는 진짜 상호의 일부일 수 있어("OO 치킨", "OO 맥주") 건드리지 않고, 앞부분이 2토큰 아래로 줄면 원래 이름을 둔다.
const STUFFING_KEYWORDS = new Set(["치킨", "맥주", "호프", "저녁", "야식", "맛집", "추천", "가성비", "점심", "브런치", "술집", "안주", "회식", "데이트", "혼술", "분위기", "인기", "최고"]);
const STUFFING_MIN_TAIL = 3;
export function stripKeywordStuffing(name: string): string {
  const tokens = name.split(/\s+/).filter(Boolean);
  let tail = 0;
  while (tail < tokens.length && STUFFING_KEYWORDS.has(tokens[tokens.length - 1 - tail])) tail++;
  if (tail < STUFFING_MIN_TAIL || tokens.length - tail < 2) return name;
  return tokens.slice(0, tokens.length - tail).join(" ");
}

/**
 * 하루치 스톱 배열을 API 응답의 spots 조각(순서·구간 이동시간·이동수단
 * 포함)으로 변환한다. order는 baseOrder부터 이어서 매긴다(2일치를
 * 이어붙일 때 order가 1..N으로 연속되도록) — 스펙엔 날짜 구분 필드가
 * 없어(계약 그대로 유지) 이렇게 이어붙이는 것 외엔 표현할 방법이 없다.
 * 그래서 "하루" 단위의 총 이동거리·구간 이동시간만 정확히 계산하고,
 * 날짜가 바뀌는 경계(예: 1일차 마지막 → 2일차 첫 곳)는 실제로 연속된
 * 동선이 아니므로 toNextMinutes를 null로 두고 totalDistanceKm 합산에서도
 * 제외한다.
 *
 * 구간 거리·소요시간·이동수단은 이미 routeDayStops가 실제 경로로 구해
 * 왔다(segments, stops와 같은 순서로 stops.length-1개) — 이 함수는 그
 * 결과를 스팟 형태로 옮겨 담고 카탈로그 평점을 조인하는 로컬/동기
 * 작업만 한다. 실제 경로 조회(외부 I/O)는 이 함수를 부르기 전에 이미
 * 끝나 있어야 한다 — 라이브 평점 보강(liveEnrichSpots, 이후 단계)과
 * 마찬가지로, 이 함수의 결과만으로도 완결된 코스 구조를 즉시 캐시에
 * 쓸 수 있어야 한다.
 */
/** Google Places (New) place id 모양인가 — details 라우트의 looksLikeLiveGoogleId 와 같은 기준(Kakao id·큐레이션 시드 id 는 걸러낸다). */
export function isLiveGooglePlaceId(id: string | undefined | null): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{20,}$/.test(id);
}

export function assembleDaySpots(stops: FinalStop[], segments: RouteResult[], baseOrder: number, scope: CourseBriefScope, region: string, day: CourseDays): { spots: CourseBriefSpot[]; distanceKm: number; hadStraightFallback: boolean } {
  let distanceKm = 0;
  let hadStraightFallback = false;
  const spots: CourseBriefSpot[] = stops.map((stop, i) => {
    let toNextMinutes: number | null = null;
    let toNextMode: LegMode | null = null;
    let toNextEstimated = false;
    let toNextSource: "route" | "straight" | undefined;
    let toNextFallback: "driving" | undefined;
    if (i < stops.length - 1) {
      const seg = segments[i];
      distanceKm += seg.distanceKm; // 배편 구간은 0이라 합계에서 자연히 빠진다(boatLegMeasurement)
      toNextMode = seg.mode;
      toNextMinutes = seg.mode === "boat" ? null : seg.durationMinutes;
      toNextEstimated = isEstimatedLeg(seg, scope);
      toNextSource = toNextEstimated ? "straight" : "route";
      toNextFallback = seg.fallback;
      // 국내 도보는 애초에 실경로 조회 대상이 아니다(routeSegment 위
      // 설명 참고) — 의도된 직선 추정이라 "실패"로 세지 않는다. 해외
      // 도보는 작업지시서 2026-09-15 "도보 구간이 직선으로 그려집니다"
      // §3 이후로 Google walking을 실제로 시도하므로, 그게 실패해서
      // 직선으로 떨어진 경우는 다른 모드와 마찬가지로 "조용한 저하"로
      // 센다 — distanceSource가 이걸 놓치면 §1의 재발("그걸 아무도
      // 모르게 만든 게 코드 문제")과 같은 사고가 된다.
      // 배편은 의도된 추정이라 "실패"로 세지 않는다 — distanceSource가
      // "straight"가 되면 AutoPipeline이 직선거리 기준 표기를 붙인다.
      if (seg.mode !== "boat" && !(seg.mode === "walk" && scope === "domestic") && seg.points == null) hadStraightFallback = true;
    }

    const displayName = cleanDisplayName(stop.name);
    return {
      name: displayName,
      ...(isLiveGooglePlaceId(stop.placeId) ? { placeId: stop.placeId } : {}),
      ...(stop.landmarkRank != null ? { landmarkRank: stop.landmarkRank } : {}),
      ...(displayName !== stop.name ? { originalName: stop.name } : {}),
      category: courseSpotCategory({ category: stop.category, name: stop.name, beach: isBeach(stop) }),
      ...(isBeach(stop) ? { beach: true as const } : {}),
      ...(isDayFacility(stop) ? { facilityDay: true as const } : {}),
      ...(isLodging(stop) ? { lodging: true as const } : {}),
      lat: stop.lat,
      lng: stop.lng,
      order: baseOrder + i,
      day,
      toNextMinutes,
      toNextMode,
      ...(toNextEstimated ? { toNextEstimated: true as const } : {}),
      ...(toNextSource ? { toNextSource } : {}),
      ...(toNextFallback ? { toNextFallback } : {}),
    };
  });
  return { spots, distanceKm, hadStraightFallback };
}

// 코스 동선이 그려진 정적 지도(작업지시서 2026-09-05 "트레쥴 다음 작업"
// §2, 2026-09-06 "지도 제공자 변경") — 블로그 글에 코스와 무관한 Pexels
// 스톡 사진 대신 이 코스만의 지도를 넣는다.
//
// 처음엔 Naver 지도 오픈API로 만들었는데, 그 API(openapi.naver.com)는
// 2019년에 서비스 종료돼 NCP(Naver Cloud Platform) Maps로 이관됐고,
// NCP Maps마저 2025-07-01부로 무료 티어가 폐지되고 신규 신청이 막혀
// 있어(사용자 확인) 쓸 수 없다. Google Static Maps로 교체 — 이미 쓰고
// 있는 GOOGLE_PLACES_API_KEY를 그대로 재사용해 새 환경변수가 필요
// 없다(Maps Static API가 같은 GCP 프로젝트에 활성화돼 있어야 하는데,
// 이건 이 세션에서 확인할 수 없다 — 아래 "검증 못 한 것" 참고).
//
// 키가 없거나 Blob 저장소가 준비 안 됐으면 조용히 null로 남긴다 —
// course-brief는 애초에 imageUrl을 선택 필드로 정의했고(작업지시서
// 2026-08-27 §1), 지도가 없다고 API 응답 자체가 막히면 안 된다.
//
// 라이브 평점 보강과 같은 이유로 이것도 "구조" 캐시 이후, 시간 예산 안의
// best-effort 단계다 — 외부 호출(Google + Blob 업로드) 하나가
// course-brief 전체를 다시 무응답으로 되돌리면 안 된다(2026-09-01
// "응답 시간" 사고를 반복하지 않는다).
const MAP_CALL_TIMEOUT_MS = 5000;
// 작업지시서 2026-09-15 "OG 이미지 구도 3건" §3-③: 기존 800×500(scale 2)은
// "실제 픽셀 1600×1000"이라는 옆 주석과 달리 실측 1280×1000으로 나왔다 —
// Google Static Maps 무료 등급은 과금 연결 없이는 가로/세로 각각 640px
// 상한이라, scale 곱하기 전 요청값 800이 640으로 조용히 잘린 뒤(640×2=1280)
// scale이 적용된 것. 600×315는 상한(640) 밑이라 잘리지 않고, scale:2를
// 곱하면 정확히 1200×630(카카오·페이스북이 기준으로 삼는 1.91:1)이 된다.
const MAP_WIDTH = 600;
const MAP_HEIGHT = 315;
const MAP_SCALE = 2; // 레티나 대응 — 실제 픽셀은 1200×630

// 이미지 자체에는 브랜드 표식을 넣지 않는다 — 작업지시서 2026-09-06
// "정정 및 실측" §4-5: sharp로 픽셀에 굽던 "tradule.co.kr" 워터마크를
// 제거한다. Google Static Maps 호출 자체가 프로덕션에서 403(Maps
// Static API 미활성 추정)으로 막혀 있어 워터마크 코드가 실제로 한 번도
// 실행돼 보지 못한 채 sharp 네이티브 바이너리 리스크만 지고 있었다 —
// 403이 풀려도, 브랜드 표기는 이미지 밖(블로그 HTML의 캡션 등)에서
// AutoPipeline이 붙이는 쪽이 더 단순하고 안전하다.
// Static Maps의 공식 URL 길이 상한은 8,192자 — 여유를 두고 이보다 낮게 잡는다.
const STATIC_MAPS_URL_LIMIT = 8000;

export interface MapViewport {
  center: { lat: number; lng: number };
  zoom: number;
}

function median(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// 작업지시서 2026-09-15 "OG 지도 잔여 2건" §2: "중앙값 거리의 3배 초과"를
// 그대로 기준으로 쓴다.
const OUTLIER_MEDIAN_DISTANCE_MULTIPLIER = 3;

/**
 * 좌표들의 중앙 지점(median lat/lng)에서 크게(중앙값 거리의 3배 초과)
 * 벗어난 점을 뺀 "핵심 군집"을 돌려준다 — 대표 하루 안에도 멀리 떨어진
 * 단독 방문지가 섞이면(후쿠오카 예: 도심 6곳 + 15km 밖 다자이후 1곳)
 * 그 하나 때문에 화면 축척 전체가 무너진다. 이 함수는 "화면을 어디에
 * 맞출지"만 정하는 용도라, 결과에서 빠진 점도 markers=에는 그대로
 * 남는다(buildStaticMapUrl 호출부 책임) — 화면 밖이면 안 보일 뿐이다.
 */
export function excludeOutlierSpots<T extends { lat: number; lng: number }>(points: T[]): T[] {
  if (points.length <= 2) return points; // 점이 2개 이하면 "중앙값에서 벗어남"이 정의되지 않는다
  const medianLat = median(points.map((p) => p.lat));
  const medianLng = median(points.map((p) => p.lng));
  const distances = points.map((p) => haversineKm(p, { lat: medianLat, lng: medianLng }));
  const medianDistance = median(distances);
  if (medianDistance === 0) return points; // 전부 같은 지점 — 배제할 대상이 없다
  const threshold = medianDistance * OUTLIER_MEDIAN_DISTANCE_MULTIPLIER;
  const core = points.filter((_, i) => distances[i] <= threshold);
  return core.length > 0 ? core : points; // 방어적 — 극단적 분포로 전부 빠지면 원본을 그대로 쓴다
}

const VIEWPORT_WORLD_DIM = 256; // Web Mercator 타일 한 변(줌 0 기준) — Google Maps의 표준 bounds-to-zoom 계산 상수
const VIEWPORT_MAX_ZOOM = 20;
const VIEWPORT_MIN_ZOOM = 2;
const VIEWPORT_PADDING = 0.9; // 마커가 화면 가장자리에 딱 붙지 않도록 10% 여백을 둔다

function mercatorY(lat: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  const rad = Math.log((1 + sin) / (1 - sin)) / 2;
  return Math.max(Math.min(rad, Math.PI), -Math.PI) / 2;
}

function zoomForFraction(pixelDim: number, fraction: number): number {
  if (fraction <= 0) return VIEWPORT_MAX_ZOOM;
  return Math.floor(Math.log2(pixelDim / VIEWPORT_WORLD_DIM / fraction));
}

/**
 * 주어진 좌표들이 MAP_WIDTH×MAP_HEIGHT 프레임 안에 여유 있게 들어오는
 * center/zoom을 계산한다 — Google Maps JS SDK의 표준 bounds-to-zoom
 * 알고리즘(위도는 Web Mercator 투영, 경도는 선형)을 그대로 옮긴 것.
 * excludeOutlierSpots로 걸러낸 "핵심 군집"에 적용해야
 * 의도한 효과(이상치 제외한 화면)가 난다.
 */
export function computeViewport(points: { lat: number; lng: number }[]): MapViewport {
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
  if (points.length <= 1) return { center, zoom: 15 };

  const latFraction = (mercatorY(maxLat) - mercatorY(minLat)) / Math.PI;
  const lngDiffRaw = maxLng - minLng;
  const lngFraction = (lngDiffRaw < 0 ? lngDiffRaw + 360 : lngDiffRaw) / 360;

  const latZoom = zoomForFraction(MAP_HEIGHT * VIEWPORT_PADDING, latFraction);
  const lngZoom = zoomForFraction(MAP_WIDTH * VIEWPORT_PADDING, lngFraction);
  const zoom = Math.min(latZoom, lngZoom, VIEWPORT_MAX_ZOOM);
  return { center, zoom: Math.max(zoom, VIEWPORT_MIN_ZOOM) };
}

/**
 * Static Maps 요청 URL을 조립한다 — generateCourseMapImage에서 분리한
 * 순수 함수라(네트워크 없음) 단위 테스트로 길이 방어 로직을 직접
 * 검증할 수 있다. 작업지시서 2026-09-11 "해외 경로 해결 / 지도 이미지가
 * 전부 사라졌습니다" §2 ★: 마커·경로선을 다 넣은 URL이 상한을 넘기면
 * 요청 자체가 실패해 지도가 통째로 안 만들어졌다(카카오 실제 경로가
 * raw 좌표 나열이라 특히 잘 넘쳤다 — mapPathParamEncoded로 대부분
 * 예방되지만, 그래도 넘치면 경로선만 빼고 마커는 남긴다 — "지도가
 * 아예 없는 것보다 낫다").
 */
export function buildStaticMapUrl(
  apiKey: string,
  spots: { order: number; lat: number; lng: number }[],
  mapPaths: string[],
  viewport?: MapViewport,
  options: { numbered?: boolean } = {},
): URL {
  const url = new URL("https://maps.googleapis.com/maps/api/staticmap");
  url.searchParams.set("size", `${MAP_WIDTH}x${MAP_HEIGHT}`);
  url.searchParams.set("scale", String(MAP_SCALE));
  // viewport가 주어지면 center/zoom을 명시해 Google의 기본 동작(마커+경로
  // 전부를 감싸는 자동 축척)을 대신한다 — 작업지시서 2026-09-15 "OG 지도
  // 잔여 2건" §2: 이상치 스팟(예: 도심에서 15km 떨어진 단독 방문지) 하나
  // 때문에 축척이 무너져 나머지 스팟들이 한 점으로 뭉치는 문제. 이상치도
  // markers=에는 그대로 남아 좌표는 정확하지만, 보이는 화면(center/zoom)은
  // 핵심 군집(excludeOutlierSpots가 걸러낸 코어) 기준으로 맞춘다 — 화면
  // 밖으로 벗어난 마커는 단순히 안 보일 뿐이다.
  if (viewport) {
    url.searchParams.set("center", `${viewport.center.lat},${viewport.center.lng}`);
    url.searchParams.set("zoom", String(viewport.zoom));
  }
  url.searchParams.set("key", apiKey);
  // 작업지시서 2026-09-15 "OG 이미지 구도 3건" §3-②: Google Static Maps의
  // label은 A-Z/0-9 단일 문자만 받아, 순서 10부터 A/B/C…로 넘어가면서
  // 방문 순서를 읽을 수 없게 됐다("E, I, J …"). 썸네일 크기에서는 어차피
  // 번호가 읽히지 않으니, 번호 라벨은 완전히 없애고 시작점만 다른
  // 색+"S" 라벨로 구분한다 — 동선의 시작/방향만 보이면 충분하다.
  // 작업지시서 2026-09-15 "OG 지도 잔여 2건" §4: 나머지 마커는 기본
  // 크기 그대로면 스팟이 몰린 도심에서 서로 겹쳐 안 보인다 — size:small로
  // 줄이고, 시작점만 기본 크기로 남겨 대비를 준다.
  // 작업지시서 2026-09-29 "일자별 동선 지도" §1 — 하루치 지도는 스팟이
  // 많아야 예닐곱이라 번호 라벨이 읽힌다("번호 마커는 그날 순서대로
  // 1부터"). numbered일 때는 1~9번에 그 숫자 라벨을 단다(Static Maps
  // label은 단일 문자 — 10번부터는 라벨 없이 small 마커, 위 A-Z 문제와
  // 같은 한계). 전체 코스·OG 지도는 기존 그대로(numbered 없음).
  for (const spot of spots) {
    let marker: string;
    if (options.numbered && spot.order >= 1 && spot.order <= 9) {
      marker = `color:${spot.order === 1 ? "blue" : "red"}|label:${spot.order}|${spot.lat},${spot.lng}`;
    } else {
      marker = spot.order === 1 ? `color:blue|label:S|${spot.lat},${spot.lng}` : `size:small|color:red|${spot.lat},${spot.lng}`;
    }
    url.searchParams.append("markers", marker);
  }
  // 동선을 잇는 경로선 — path=는 반복 가능한 파라미터라(Static Maps
  // 스펙) 구간마다 하나씩 따로 그린다. 작업지시서 2026-09-08 "이동
  // 거리·시간이 직선거리입니다" §4: 기존엔 스톱 좌표만 이어 하나의
  // 측지선(직선)으로 그렸는데("①→④가 시가지·하천을 가로질러 일직선"),
  // 이제 각 구간의 실제 경로 폴리라인(routeDayStops/RouteResult.mapPath —
  // 실경로가 없으면 그 구간만 직선으로 폴백)을 그대로 넘긴다. 날짜가
  // 바뀌는 경계는 여기 안 들어 있다(routeDayStops가 하루 안의 구간만
  // 계산) — 서로 다른 날 방문지를 선으로 잇는 게 애초에 의미가 없다.
  for (const path of mapPaths) {
    url.searchParams.append("path", path);
  }
  const urlLength = url.toString().length;
  if (urlLength > STATIC_MAPS_URL_LIMIT) {
    console.warn(`[courseBrief] static map url too long (${urlLength} chars, limit ${STATIC_MAPS_URL_LIMIT}) — dropping route lines, keeping ${spots.length} markers only`);
    url.searchParams.delete("path");
  }
  return url;
}

function courseMapPathname(cacheKey: string): string {
  return `course-maps/${cacheKey.replace(/^content-brief:/, "").replace(/:/g, "/")}.png`;
}

/**
 * 일자별 지도가 저장될 자리 — 전체 지도 경로(…/7/v14.png)의 버전 세그먼트
 * 바로 앞에 일자(d3)를 끼운다(…/7/d3/v14.png). 작업지시서 2026-09-29
 * "일자별 동선 지도" §1 "캐시 키에 day 포함" 그대로다. 버전(vN)이 여전히
 * 마지막 세그먼트라 COURSE_ALGO_VERSION이 오르면 자동으로 새 경로가 된다.
 */
export function dayMapPathname(cacheKey: string, day: number): string {
  return courseMapPathname(cacheKey).replace(/\/(v\d+)\.png$/, `/d${day}/$1.png`);
}

/**
 * 전체 코스의 스팟·경로 조각 배열을 일자별로 자른다 — 하루치 지도 입력용.
 * dayLengths는 날짜별 스팟 수(routedDays[d].stops.length)이고, 스팟은
 * 날짜 순서대로 이어붙은 배열, 경로 조각은 하루 안의 구간(스팟 수 - 1)만
 * 날짜 순서대로 이어붙은 배열이다(buildBrief의 mapPathOffset과 같은
 * 규칙 — 날짜 경계엔 경로가 없다). 번호(order)는 그날 순서대로 1부터
 * 다시 매긴다("번호 마커는 그날 순서대로 1부터").
 */
export function sliceDayMapInputs(
  spots: { lat: number; lng: number }[],
  mapPaths: string[],
  dayLengths: number[],
): { spots: { order: number; lat: number; lng: number }[]; mapPaths: string[] }[] {
  let spotOffset = 0;
  let pathOffset = 0;
  return dayLengths.map((len) => {
    const daySpots = spots.slice(spotOffset, spotOffset + len).map((s, i) => ({ order: i + 1, lat: s.lat, lng: s.lng }));
    const dayPaths = mapPaths.slice(pathOffset, pathOffset + Math.max(0, len - 1));
    spotOffset += len;
    pathOffset += Math.max(0, len - 1);
    return { spots: daySpots, mapPaths: dayPaths };
  });
}

/**
 * 코스 지도는 이제 Blob에 올리지 않는다 — 작업지시서 2026-10-13 "긴급: Vercel Blob 한도 초과" §3①②.
 * COURSE_ALGO_VERSION 이 오를 때마다 지역 × 일수 × (전체 + 일자별 N장)을 새 경로로 put 해 Blob Advanced Operations(월 2,000회)를 다 썼다.
 * 대신 ① 지도 입력(스팟 좌표·구간 경로선·일자 묶음)을 Postgres(place_candidate_cache, 버전과 무관한 키)에 한 줄 저장하고,
 * ② imageUrl·dayImageUrls 는 `/api/content/course-map?region=&days=[&day=]&v={내용 해시}` URL 로 둔다.
 * course-map 라우트가 요청 때 Static Maps 로 PNG 를 만들어 CDN 캐시 헤더(s-maxage 30일)와 해시 ETag 로 내려준다 — 코스가 같으면
 * 해시가 같아 재생성·재업로드가 없고, Blob 저장은 필요 없다.
 */
export interface CourseMapInput {
  hash: string;
  spots: { order: number; lat: number; lng: number }[];
  mapPaths: string[];
  dayLengths: number[];
}

const MAP_RENDER_VERSION = 1; // 지도 그리는 방식(크기·마커·축척)을 바꾸면 올린다 — 해시에 들어가 CDN 캐시가 갈린다.

export function courseMapInputKey(region: string, days: number): string {
  return `course-map-input:${normalizeForMatch(resolveRegionAlias(region))}:${days}`;
}

/** 지도 내용 해시 — 스팟 좌표(소수 5자리)·순서·구간 경로선·일자 묶음. 코스가 같으면 COURSE_ALGO_VERSION 이 올라도 같다. */
export function computeMapHash(spots: { order: number; lat: number; lng: number }[], mapPaths: string[], dayLengths: number[]): string {
  const payload = JSON.stringify({ v: MAP_RENDER_VERSION, s: spots.map((p) => [p.order, Number(p.lat.toFixed(5)), Number(p.lng.toFixed(5))]), p: mapPaths, d: dayLengths });
  return createHash("sha1").update(payload).digest("hex").slice(0, 16);
}

/** 지도 URL — 전체(day 생략) 또는 일자별. v 는 내용 해시(캐시 무효화용; 서버는 값을 검증하지 않고 최신 지도를 낸다). */
export function courseMapUrl(region: string, days: number, hash: string, day?: number): string {
  const q = `region=${encodeURIComponent(region)}&days=${days}${day != null ? `&day=${day}` : ""}&v=${hash.slice(0, 10)}`;
  return `https://www.tradule.co.kr/api/content/course-map?${q}`;
}

/** 지도 입력을 저장하고 URL 을 돌려준다 — 네트워크 호출 없음(DB 한 줄). Static Maps 키가 없거나 스팟이 없으면 지도 없음(null). */
async function prepareCourseMaps(region: string, days: number, spots: CourseBriefSpot[], mapPaths: string[], dayLengths: number[]): Promise<{ imageUrl: string | null; dayImageUrls: (string | null)[] }> {
  const none = { imageUrl: null, dayImageUrls: dayLengths.map(() => null) };
  if (spots.length === 0 || !process.env.GOOGLE_MAPS_SERVER_KEY) return none;
  if (await isMapsBudgetExhausted("static")) return none; // 한도에 닿았으면 지도 없이(imageUrl null) — 작업지시서 2026-10-14 §2①
  const input: CourseMapInput = { hash: "", spots: spots.map((p) => ({ order: p.order, lat: p.lat, lng: p.lng })), mapPaths, dayLengths };
  input.hash = computeMapHash(input.spots, input.mapPaths, input.dayLengths);
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, $2)
       on conflict (cache_key) do update set payload = excluded.payload, created_at = now()`,
      [courseMapInputKey(region, days), JSON.stringify(input)],
    );
  } catch (err) {
    console.error("[courseBrief] map input save failed:", err);
    return none;
  }
  return {
    imageUrl: courseMapUrl(region, days, input.hash),
    dayImageUrls: dayLengths.map((len, i) => (len > 0 ? courseMapUrl(region, days, input.hash, i + 1) : null)),
  };
}

/** 저장된 지도 입력 — 없거나 형식이 다르면 null. */
export async function loadCourseMapInput(region: string, days: number): Promise<CourseMapInput | null> {
  try {
    const r = await pool.query<{ payload: unknown; created_at: string }>(`select payload, created_at from place_candidate_cache where cache_key = $1`, [courseMapInputKey(region, days)]);
    // 좌표는 최대 30일(Places 약관) — 지난 행은 없는 것으로 보고 코스를 다시 만든다(작업지시서 2026-10-14 "Google Places 데이터 보관 기간 점검" §2②).
    if (r.rows[0] && Date.now() - new Date(r.rows[0].created_at).getTime() > PLACES_LATLNG_TTL_MS) return null;
    const p = r.rows[0]?.payload as Partial<CourseMapInput> | undefined;
    if (!p || typeof p.hash !== "string" || !Array.isArray(p.spots) || !Array.isArray(p.mapPaths) || !Array.isArray(p.dayLengths)) return null;
    return p as CourseMapInput;
  } catch (err) {
    console.error("[courseBrief] map input load failed:", err);
    return null;
  }
}

/** 지도 PNG 를 Static Maps 에서 가져온다(day 가 있으면 그날만, 번호 마커·핵심 군집 축척). 실패하면 null — 로그에 상태를 남긴다. */
export async function renderCourseMapPng(input: CourseMapInput, day: number | null): Promise<Buffer | null> {
  const apiKey = process.env.GOOGLE_MAPS_SERVER_KEY; // 사유는 buildStaticMapUrl 위 주석 참고 — Static Maps 전용 서버 키
  if (!apiKey) return null;
  // 작업지시서 2026-10-14 "Places 호출 비용" §2① — Static Maps 는 월 무료 10,000회(상한 90%). 닿으면 지도를 그리지 않는다(CDN HIT 은 여기까지 오지 않는다).
  if (!(await reserveMapsOp("static")).allowed) return null;
  let spots = input.spots;
  let mapPaths = input.mapPaths;
  let viewport: MapViewport | undefined;
  let options: { numbered?: boolean } = {};
  if (day != null) {
    const slice = sliceDayMapInputs(input.spots, input.mapPaths, input.dayLengths)[day - 1];
    if (!slice || slice.spots.length === 0) return null;
    spots = slice.spots;
    mapPaths = slice.mapPaths;
    viewport = computeViewport(excludeOutlierSpots(slice.spots));
    options = { numbered: true };
  }
  if (spots.length === 0) return null;
  const url = buildStaticMapUrl(apiKey, spots, mapPaths, viewport, options);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MAP_CALL_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      console.error(`[courseBrief] google staticmap ${res.status} (url ${url.toString().length} chars)`);
      return null;
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    // Google Static Maps 호출 1회 — Vercel 로그에서 이 줄을 세면 월 사용량을 볼 수 있다(CDN HIT 은 여기까지 오지 않는다).
    console.log(`[courseMap] rendered hash=${input.hash} day=${day ?? "all"} bytes=${bytes.length}`);
    return bytes;
  } catch (err) {
    console.error("[courseBrief] course map render failed:", err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 사용자 요청 경로의 기본 예산 — 6초는 지시서 예시값을 그대로 따랐다.
// 워밍 크론은 사용자 대기가 없으므로 더 넉넉한 값(30초, 크론 라우트에서
// 지정)을 따로 준다.
export const DEFAULT_ENRICH_BUDGET_MS = 6000;

/**
 * 하루치를 생성한다 — priorDays가 비어있으면(1일차) 옵션 없이 원본 호출
 * 그대로, 아니면(2·3일차) fetchMultiDayCourse(src/lib/api.ts)와 같은
 * 원리로 이전 날짜들의 장소 id/이름/좌표 중심/음식종류를 넘겨 같은 곳이
 * 반복되지 않게 한다. 이 API엔 숙소·도착/출발 앵커 개념이 없으므로(스펙에
 * 그런 입력이 없다) 시작·종료 위치 고정 없이 매일 새로 짠다.
 *
 * 2일차부터 skipLlm을 켠다(GenerateCourseOptions.skipLlm 참고) — 작업지시서
 * 2026-09-06 "PR #231 검증" §3: 날짜 수만큼 LLM 큐레이션(Anthropic 호출,
 * 실측 8~14초/건)이 순차로 쌓이는 게 다일정 지연의 실제 원인이었다(스팟
 * 후보 조회 자체는 candidateCacheKey가 dayIndex 무관이라 이미 day 간
 * 캐시가 공유된다 — "날짜마다 스팟 조회를 처음부터 다시 한다"는 최초
 * 가설은 코드상 근거가 없었다). 블로그 글의 대표 코스인 1일차만 LLM
 * 큐레이션 품질을 유지한다.
 */
/** 1일차 LLM 큐레이션 결과가 너무 적을 때, skipLlm 재시도 결과와 비교해 더 나은(스팟이 더 많은) 쪽을 고른다 — 재시도도 실패하면 원본을 그대로 쓴다(둘 다 나쁘더라도 최소한 원본만큼은 보장). */
export function pickBetterDayResult(original: FinalStop[], retry: FinalStop[]): FinalStop[] {
  return retry.length > original.length ? retry : original;
}

async function generateDay(
  scope: CourseBriefScope,
  region: string,
  dayIndex: number,
  priorDays: FinalStop[][],
  theme: CourseTheme,
  onCandidateFetchFailure?: (status: number) => void,
  onLlmFallback?: () => void,
): Promise<FinalStop[]> {
  // 작업지시서 2026-09-26 "일수 확장 실측: 비단조 버그 + 휴양지 스팟 풀
  // 부족" §1 — 실측: 유후인 days=1(count=3, threshold=4)은 422인데
  // days=2(spots=9)는 200이었다. 원인: 이 날짜의 재시도 여부를 정하던
  // 옛 고정값(MIN_DAY0_STOPS=3)이, 작업지시서 2026-09-23 "자동 코스
  // 일수 확장"이 도입한 실제 통과 기준(minViableSpots — city 하루 4곳)과
  // 완전히 분리돼 있었다. 하루 3곳은 옛 기준(3)보다 작지 않아 재시도가
  // 아예 일어나지 않았는데, 정작 진짜 통과 기준(4)에는 못 미쳐 그대로
  // 422로 떨어졌다 — "더 쉬운 요청(1일)이 더 어려운 요청(2일)보다 먼저
  // 실패"하는 비단조 동작의 직접 원인이다. 이 날짜 하나가 채워야 할
  // "공정한 몫"을 minViableSpots(style, 1)로 재정의해 재시도 기준으로
  // 쓴다 — city는 4(기존 3보다 엄격해짐), resort는 3(기존과 동일, 회귀
  // 없음). 지시서 §1 "최소 조건"(전면 재구조화 대신 재시도만으로 단조성
  // 근접) 그대로다 — threshold 공식(minViableSpots) 자체는 손대지 않는다.
  const style: RegionStyle = theme === "resort" ? "resort" : "city";
  const perDayTarget = minViableSpots(style, 1);
  const priorStops = priorDays.flat();
  let result: GenerateResultV2 | { course: []; source: "mock"; theme: CourseTheme };
  try {
    result =
      priorDays.length === 0
        ? await generateCourseV2(scope, region, theme, DEFAULT_RADIUS, { onCandidateFetchFailure, onLlmFallback })
        : await generateCourseV2(scope, region, theme, DEFAULT_RADIUS, {
            excludeIds: new Set(priorStops.map((s) => s.id)),
            excludeNames: priorStops.map((s) => s.name),
            avoidCentroid: { lat: priorStops.reduce((sum, s) => sum + s.lat, 0) / priorStops.length, lng: priorStops.reduce((sum, s) => sum + s.lng, 0) / priorStops.length },
            avoidCuisines: [...new Set(priorStops.map((s) => cuisineKeyword(s.name)).filter((c): c is string => Boolean(c)))],
            dayIndex,
            skipLlm: true,
            onCandidateFetchFailure,
          });
  } catch (err) {
    console.error(`[courseBrief] day${dayIndex + 1} generateCourseV2 threw:`, err);
    result = { course: [], source: "mock", theme };
  }
  // 같은 날짜 안의 중복(예: "경주 황리단길"/"황리단길")도 여기서 한 번 거른다.
  const deduped = dedupeWithinList(stopsOf(result), scope, region);
  if (priorDays.length === 0) {
    // 작업지시서 2026-09-23 "404 결정적 단서 + 후보 급감 실측 데이터" §2 —
    // 1일차만 LLM 취향 큐레이션을 쓰는데(위 주석 참고), 그 결과가 가끔
    // 지나치게 적을 수 있다(실측: 오사카 2일 요청의 1일차, 교토 1일
    // 요청 — 둘 다 2곳 안팎). getCourseBrief의 캐시는 이 결과를 그대로
    // 26시간 박아두므로, 한 번의 나쁜 LLM 응답이 그 지역·일수 조합
    // 전체를 하루 종일 얇은 코스로 고정시킨다. 1일차가 이 날짜의 공정한
    // 몫(perDayTarget, 위 주석 참고)에 못 미치면 2·3일차에서 이미
    // 안정적으로 쓰고 있는 결정론 경로(skipLlm:true)로 한 번 더 시도해,
    // 둘 중 더 나은 쪽을 쓴다 — deterministicTaste 자체는 건드리지
    // 않는다(지시서 §3 — 공유 함수라 라이브 검증 없이 손대지 않기로 한
    // 결정 유지).
    if (deduped.length < perDayTarget) {
      const retryResult: GenerateResultV2 | { course: []; source: "mock"; theme: CourseTheme } = await generateCourseV2(scope, region, theme, DEFAULT_RADIUS, {
        skipLlm: true,
        onCandidateFetchFailure,
      }).catch((err) => {
        console.error(`[courseBrief] day1 skipLlm 재시도 실패:`, err);
        return { course: [], source: "mock", theme };
      });
      const retryDeduped = dedupeWithinList(stopsOf(retryResult), scope, region);
      return pickBetterDayResult(deduped, retryDeduped);
    }
    return deduped;
  }
  // excludeIds/excludeNames는 정확히 같은 id/문자열일 때만 걸러 날짜를
  // 넘나드는 "이름만 다른 같은 곳"까지는 못 잡는다 — 여기서 한 번 더 거른다.
  const crossDayDeduped = dedupeCrossDay(priorDays, deduped, region);

  // 작업지시서 2026-09-23 "코스 페이지가 열립니다 + 남은 4건" §4 — 실측:
  // 고베 d1(1일 단독 요청)은 5곳인데, 같은 지역 d2(2일 요청) 호출은 총
  // 2곳으로 끝났다. COURSE_ALGO_VERSION을 올려 캐시를 강제로 비운 뒤에도
  // 재현돼 캐시 탓이 아니다. excludeIds는 "정확히 같은 장소"만 거르는
  // 안전한 필터지만, excludeNames는 sameShop(같은 브랜드) 기준으로 훨씬
  // 넓게 거른다 — 고베처럼 후보 풀이 원래 작은 지역은 이전 날짜가 쓴 몇
  // 곳의 "브랜드"까지 통째로 빠지면 이 날짜의 후보가 급격히 줄어들 수
  // 있다(1일차 자체가 LLM 비결정성으로 이미 적게 나온 경우 특히 더).
  // 이 날짜가 너무 적으면 excludeNames를 뺀(excludeIds만 유지 — 완전히
  // 같은 장소 반복은 여전히 막는다) 재시도로 더 나은 쪽을 고른다.
  // avoidCentroid/avoidCuisines는 후보를 제거하지 않고 점수만 깎는 연성
  // 페널티라(clusterPenalty·cuisinePenalty, courseRecommendV2.ts) 후보 수
  // 감소의 원인이 될 수 없어 그대로 둔다 — deterministicTaste 등 공유
  // 스코어링 자체는 여전히 손대지 않는다(2026-09-23 §2, 라이브 검증 없이
  // 손대지 않기로 한 결정 유지).
  if (crossDayDeduped.length < perDayTarget) {
    const retryResult: GenerateResultV2 | { course: []; source: "mock"; theme: CourseTheme } = await generateCourseV2(scope, region, theme, DEFAULT_RADIUS, {
      excludeIds: new Set(priorStops.map((s) => s.id)),
      avoidCentroid: { lat: priorStops.reduce((sum, s) => sum + s.lat, 0) / priorStops.length, lng: priorStops.reduce((sum, s) => sum + s.lng, 0) / priorStops.length },
      avoidCuisines: [...new Set(priorStops.map((s) => cuisineKeyword(s.name)).filter((c): c is string => Boolean(c)))],
      dayIndex,
      skipLlm: true,
      onCandidateFetchFailure,
    }).catch((err) => {
      console.error(`[courseBrief] day${dayIndex + 1} excludeNames 완화 재시도 실패:`, err);
      return { course: [], source: "mock", theme };
    });
    const retryDeduped = dedupeWithinList(stopsOf(retryResult), scope, region);
    const retryCrossDayDeduped = dedupeCrossDay(priorDays, retryDeduped, region);
    return pickBetterDayResult(crossDayDeduped, retryCrossDayDeduped);
  }
  return crossDayDeduped;
}

// /api/content/course-brief가 "insufficient_spots"(422)로 거절하는
// 기준과 같은 값이다 — buildBrief가 캐시를 쓸지 말지도 같은 기준을
// 봐야 한다(아래 writeBriefCache 가드 참고). 한 곳에만 두고 라우트가
// 이 상수를 가져다 쓴다.
export const MIN_VIABLE_SPOTS = 3;

/**
 * 작업지시서 2026-09-23 "#266 검증: 둘은 됐고, 404는 라우트 미실행이
 * 거의 확실합니다" §3 — 실패(스팟 부족) 결과까지 26시간 캐시했더니
 * "고쳤는데 그대로"가 반복됐다. buildBrief가 캐시를 쓸지 판단하는
 * 조건을 순수 함수로 뽑아 단위 테스트로 고정한다.
 *
 * 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형 7일)" §4 —
 * 고정값(MIN_VIABLE_SPOTS) 대신 스타일·일수별 기준(minViableSpots)을
 * 쓴다 — 휴양형은 하루 스팟이 적은 게 정상이라 고정 기준을 그대로 쓰면
 * 정상 결과까지 "캐시할 가치 없음"으로 오판한다.
 */
export function isCacheableBrief(spots: CourseBriefSpot[], style: RegionStyle, days: CourseDays, region?: string): boolean {
  return spots.length >= minViableSpots(style, days) && meetsResortBeachRequirement(spots, style) && (region === undefined || meetsLandmarkRequirement(spots, region));
}

export type BriefUnsavedReason = string; // `spots(n<min)` · `beach` · `landmark` · `format` · `degraded(landmarks n<m)` · `unknown`

/**
 * 작업지시서 2026-12-20 warm-unsaved-course — 쓰기 경로(isCacheableBrief)가 이 결과를 거르는 이유를 짧은 라벨로 돌려준다(측정 전용, 판정 기준은 그대로).
 * isCacheableBrief 와 같은 순서(스팟 수 → 해변 → 대표 명소)로 본다. 셋 다 통과하는데 저장이 안 됐으면 읽기 기준(isFreshBriefPayload)이면 format, 아니면 unknown.
 */
export function briefUnsavedReason(brief: CourseBrief, style: RegionStyle, days: CourseDays, region: string): BriefUnsavedReason {
  const min = minViableSpots(style, days);
  if (brief.spots.length < min) return `spots(${brief.spots.length}<${min})`;
  if (!meetsResortBeachRequirement(brief.spots, style)) return "beach";
  if (!meetsLandmarkRequirement(brief.spots, region)) return "landmark";
  if (!isFreshBriefPayload(brief)) return "format";
  // 작업지시서 2027-01-01 warm-unsaved-reason-degraded — 위 기준은 다 통과했는데 안 저장됐다면 degraded 가드(검색 실패 + 대표 명소 부족)가 거른 것이다. 사유 기록 전용, 저장 기준은 그대로.
  const shortfall = landmarkShortfallReason(brief.spots, region, days);
  if (shortfall) return shortfall;
  return "unknown";
}

/** 현재 버전 브리프 캐시 행의 created_at(없으면 null) — 워밍이 방금 저장했는지 확인하는 읽기 1회(Google 호출 없음). */
export async function readBriefSavedAt(rawRegion: string, days: CourseDays): Promise<Date | null> {
  const region = resolveRegionAlias(rawRegion);
  const result = await pool.query<{ created_at: string }>(`select created_at from place_candidate_cache where cache_key = $1`, [briefCacheKey(resolveScope(region), region, days)]);
  const row = result.rows[0];
  return row ? new Date(row.created_at) : null;
}

/** 워밍 한 건의 저장 확인 — 스타일·지역 별칭을 풀어 briefUnsavedReason 까지 한 번에. saved 는 created_at 이 실행 시작 이후인지로 판정한다. */
export async function checkWarmSaved(rawRegion: string, days: CourseDays, brief: CourseBrief, sinceMs: number): Promise<{ saved: boolean; unsavedReason?: BriefUnsavedReason }> {
  const region = resolveRegionAlias(rawRegion);
  const savedAt = await readBriefSavedAt(region, days);
  if (isSavedSince(savedAt, sinceMs)) return { saved: true };
  return { saved: false, unsavedReason: briefUnsavedReason(brief, styleForRegion(region), days, region) };
}

/** created_at 이 since(ms) 이후면 이번 실행에서 저장된 것 — 순수 함수. */
export function isSavedSince(createdAt: Date | null, sinceMs: number): boolean {
  return !!createdAt && createdAt.getTime() >= sinceMs;
}

/** 이 개수 이상의 사전 대표 명소가 정의된 지역만 "명소 0곳" 가드를 건다. */
export const LANDMARK_GUARD_MIN_DICT = 3;

/**
 * 작업지시서 2026-12-18 — 사전 대표 명소가 3곳 이상 정의된 지역(제주 등)인데 결과에 사전 명소가 한 곳도 없으면 저장하지 않는다
 * (제주 2박3일이 시장·국수집뿐인 채 26시간 저장본이 된 사례). 사전이 없거나 3곳 미만인 지역은 항상 통과한다.
 *
 * 쓰기 경로(isCacheableBrief)에만 건다. 읽기 경로(isFreshBriefPayload)에 같은 기준을 넣으면 이미 저장된 명소 0곳 저장본(제주)이
 * 한꺼번에 캐시 미스가 되어 "준비 중" 화면이 늘고 재생성 몫을 쓰므로, 이번에는 일부러 넣지 않는다 — 기존 저장본은 TTL 까지 그대로 보여 준다.
 */
export function meetsLandmarkRequirement(spots: { name: string }[], region: string): boolean {
  const dict = REQUIRED_LANDMARK_NAMES[region] ?? [];
  if (dict.length < LANDMARK_GUARD_MIN_DICT) return true;
  return spots.some((s) => dict.some((d) => matchesLandmarkName(s.name ?? "", d)));
}

/** 결과에 들어 있는 사전 대표 명소의 수(사전 항목 기준 — 같은 명소가 두 번 있어도 1곳). */
export function countDictLandmarks(spots: { name: string }[], region: string): number {
  const dict = REQUIRED_LANDMARK_NAMES[region] ?? [];
  return dict.filter((d) => spots.some((s) => matchesLandmarkName(s.name ?? "", d))).length;
}

/**
 * 작업지시서 2026-12-21 degraded-brief-guard — 사전 대표 명소 수가 min(일수, 사전 명소 수) 에 못 미치면 사유 라벨(`degraded(landmarks 1<3)`), 아니면 null.
 * 사전 명소가 LANDMARK_GUARD_MIN_DICT 미만인 지역은 항상 null. 순수 함수.
 */
export function landmarkShortfallReason(spots: { name: string }[], region: string, days: number): string | null {
  const dictSize = (REQUIRED_LANDMARK_NAMES[region] ?? []).length;
  if (dictSize < LANDMARK_GUARD_MIN_DICT) return null;
  const need = Math.min(days, dictSize);
  const found = countDictLandmarks(spots, region);
  return found < need ? `degraded(landmarks ${found}<${need})` : null;
}

/** 검색(후보·명소·식사)이 하나라도 실패한 빌드에서만 landmarkShortfallReason 을 적용한다 — 검색 실패가 없던 정상 빌드의 저장 기준은 그대로. */
export function degradedBriefReason(spots: { name: string }[], region: string, days: number, searchFailed: boolean): string | null {
  return searchFailed ? landmarkShortfallReason(spots, region, days) : null;
}

/**
 * 작업지시서 2026-09-29 "#277 검증: 세 가지는 됐고, 7일 코스에서 해변이
 * 사라졌습니다" §2 — 지시서 원문: "세부 7일인데 섬도 해변도 없는 코스는
 * 휴양 코스로 성립하지 않는다." 스팟 수(minViableSpots)와 별개의 축이라
 * — 스팟이 충분해도 해변이 하나도 없으면 통과시키지 않는다. 도시형은
 * 검사하지 않는다(해변이 없는 게 당연함). isCacheableBrief(쓰기)·
 * isFreshBriefPayload(읽기)·route.ts(422 응답) 셋 다 같은 기준을 써야
 * 한다는 원칙(작업지시서 2026-09-28 §2②)을 그대로 따른다.
 */
export function meetsResortBeachRequirement(spots: { category: string; name: string; beach?: boolean }[], style: RegionStyle): boolean {
  // beach 플래그는 assembleDaySpots가 raw primaryType으로 정한 값이다 —
  // 최종 스팟의 category는 한글 버킷이라 그것만으론 이름에 해변 단어가
  // 없는 진짜 해변을 못 알아본다(CourseBriefSpot.beach 주석 참고).
  return style !== "resort" || spots.some((s) => s.beach === true || isBeach(s));
}

// 평점*리뷰수 — 이 파일의 다른 두 곳(중복 스팟 중 더 나은 쪽 고르기,
// dedupeWithinList/dedupeCrossDay 근처)이 이미 쓰는 것과 같은 단순
// 공식이다. courseRecommend.ts의 로그가중(score)을 새로 export해 쓰기보다
// 이 파일의 기존 관례를 그대로 따른다.
/**
 * "볼거리" 스팟 — 식사·스파·식당·숙소·선착장이 아닌 곳. 작업지시서 2026-09-29
 * "#284 검증" §3: 코타키나발루 3일차가 스파·식당뿐이었다("하루에 식당·
 * 스파가 아닌 곳 최소 1곳").
 */
export function isSightStop(s: FinalStop): boolean {
  return !s.meal && s.slotKey !== "jetty" && !isSpa(s) && !isNonAttractionVenue(s) && !isJetty(s);
}

/** 배 여행 묶음(선착장 → 배 → 섬)에 속한 스팟 — 다른 날·다른 순서로 옮기면 인접이 깨진다. */
function isBoatTripStop(s: FinalStop): boolean {
  return s.slotKey === "jetty" || isJetty(s) || isIsland(s);
}

function popularity(s: { searchRank?: number }): number {
  return popularityOf(s);
}

/**
 * 작업지시서 2026-09-29 "세부 7일이 열렸는데, 여행사 사무실과 스파로
 * 채워졌습니다" §3-③ — 휴양형 relax 슬롯(THEME_SLOTS.resort)이 매일
 * "스파 마사지"를 검색하므로, 방치하면 days만큼(최대 7일) 스파로만
 * 채워진다(실측: 세부 7일 코스에 스파 5~6곳). 코스 전체 ⌈days/2⌉곳
 * 이하로 캡한다. 초과분은 다른 곳으로 채워 넣지 않고 그냥 뺀다 —
 * courseRecommend.ts의 applyQualityGate와 같은 원칙("필터를 통과 못
 * 하면 그 슬롯은 빈 채로 둔다"). `days`는 실제로 채워진 날짜 수가
 * 아니라 요청한 일수를 쓴다 — 지시서 원문("코스 전체 ⌈days/2⌉ 곳
 * 이하")이 사용자가 요청한 일정 기준이다.
 *
 * 작업지시서 2026-09-29 "#276 검증: 여행사는 빠졌고, 공항이 방문지로
 * 들어갑니다" §3 — 처음엔 이 함수가 "하루 1곳" 상한도 여기서 같이
 * 걸었는데, reallocateStopsByDay(지리적 재배치)가 이 함수보다 나중에
 * 돌아 실측(세부 2박3일 1일차에 스파 2곳)에서 상한이 깨졌다 — 재배치가
 * "어느 날"을 다시 정하므로, 재배치 *이전*에 건 하루 상한은 재배치
 * *이후*엔 의미가 없다. 하루 상한은 아래 capResortSpaSpotsPerDay로
 * 분리해 재배치 *이후*에 건다 — 이 함수는 코스 전체 총량만 이 시점에
 * 줄인다(재배치가 후보로 삼을 스파 자체를 미리 줄여두는 효과는 여전히
 * 있다).
 */
export function capResortSpaSpotsTotal(dayStops: FinalStop[][], days: number): FinalStop[][] {
  const cap = Math.max(0, Math.ceil(days / 2));
  const allSpas = dayStops.flat().filter(isSpa);
  if (allSpas.length <= cap) return dayStops;
  const dropIds = new Set(
    [...allSpas]
      .sort((a, b) => popularity(a) - popularity(b))
      .slice(0, allSpas.length - cap)
      .map((s) => s.id),
  );
  return dayStops.map((stops) => stops.filter((s) => !dropIds.has(s.id)));
}

/**
 * 위 capResortSpaSpotsTotal 주석 참고 — reallocateStopsByDay 직후(최종
 * 날짜 배정이 확정된 시점)에 하루 1곳 상한을 다시 건다. 초과분은 그날
 * 안에서 가장 인기 있는(평점*리뷰수) 하나만 남기고 뺀다(대체하지 않음 —
 * 위와 같은 원칙).
 */
/** 한글이 하나도 없는 이름(영문 업체·지점명) — 작업지시서 2026-12-07: 세부 "Thai Royale Spa Cebu City Branch" 가 장소로 노출됐다. */
export function isLatinOnlyName(name: string | undefined): boolean {
  return !/[\uAC00-\uD7A3\u3131-\u318E]/.test(name ?? "");
}

/** 한글 없는 일반 경치 지점("Beautiful scenery Point for Sapporo")은 명소 후보에서 뺀다(대체하지 않음). 하루가 비게 되는 제거는 하지 않는다. 지시서 2026-12-22. */
export function dropGenericSceneryStops<T extends { name?: string }>(dayGroups: T[][]): T[][] {
  return dayGroups.map((stops) => {
    const kept = stops.filter((s) => !isGenericSceneryName(s.name));
    return kept.length === 0 ? stops : kept;
  });
}

/** 한 날 식사가 2곳 이상이고 한글 이름 식사가 있으면, 한글 없고 한글 대안도 없는 식사는 뺀다(하루 식사 ≥1 유지). 새 검색 없음. 지시서 2026-12-22. */
export function dropNoAltLatinMeals(dayGroups: FinalStop[][], pool: readonly Place[], region: string): FinalStop[][] {
  return dayGroups.map((stops) => {
    const meals = stops.filter((s) => isRestaurantStop(s) && !isDayFacility(s));
    if (meals.length < 2 || !meals.some((m) => !isLatinOnlyName(m.name))) return stops;
    const drop = new Set(meals.filter((m) => isLatinOnlyName(m.name) && !findHangulMealAlternative(m, pool, dayGroups.flat(), region)));
    return drop.size === 0 ? stops : stops.filter((s) => !drop.has(s));
  });
}

const CHAIN_SWAP_KM = 3;

/** 표시 이름·원래 이름 둘 다의 브랜드 키(둘 중 하나라도 겹치면 같은 체인). */
function chainKeysOf(s: { name?: string }): string[] {
  const raw = String(s.name ?? "");
  return [...new Set([courseWideBrandKey(raw), courseWideBrandKey(cleanDisplayName(raw))].filter(Boolean))];
}

/**
 * 식사·한글 표기 단계가 끝난 뒤 코스 전체에서 같은 체인의 식당·카페를 한 번 더 거른다(지시서 2026-12-23).
 * 뒤 날짜·인기 낮은 쪽을 먼저 뺀다. 빼면 그날 식사가 0이 되는 식당은 이미 받은 풀의 다른 브랜드 식당으로 바꾸고, 마땅한 후보가 없으면 그대로 둔다.
 * 명소는 건드리지 않는다. 새 검색 없음.
 */
export function dedupeSameChainFinal(dayGroups: FinalStop[][], pool: readonly Place[], region: string, overseas: boolean): FinalStop[][] {
  const days = dayGroups.map((d) => [...d]);
  const eligible = (s: FinalStop) => (isRestaurantStop(s) || isCafeStop(s)) && !isDayFacility(s) && !isLodging(s);
  const entries = days.flatMap((d, di) => d.map((s) => ({ s, di })));
  const byKey = new Map<string, FinalStop[]>();
  for (const { s } of entries.filter((e) => eligible(e.s))) for (const k of chainKeysOf(s)) byKey.set(k, [...(byKey.get(k) ?? []), s]);
  const dayOf = (s: FinalStop) => days.findIndex((d) => d.includes(s));
  const toDrop = new Set<FinalStop>();
  for (const group of byKey.values()) {
    const live = [...new Set(group)].filter((s) => !toDrop.has(s));
    if (live.length < 2) continue;
    // 남길 하나: 앞 날짜 → 인기 높은 쪽
    const keeper = [...live].sort((a, b) => dayOf(a) - dayOf(b) || popularityOf(b) - popularityOf(a))[0];
    for (const s of live) if (s !== keeper) toDrop.add(s);
  }
  let removed = 0;
  let replaced = 0;
  let kept = 0;
  for (const s of toDrop) {
    const di = dayOf(s);
    const day = days[di];
    const idx = day.indexOf(s);
    const mealsLeft = day.filter((x) => x !== s && !toDrop.has(x) && isRestaurantStop(x)).length;
    if (!isRestaurantStop(s) || mealsLeft >= 1) {
      day.splice(idx, 1);
      removed++;
      console.log(`[chain-dedupe] region=${region} day=${di + 1} name=${s.name} reason=same-chain-dropped`);
      continue;
    }
    const all = days.flat().filter((x) => x !== s);
    const usedKeys = new Set(all.flatMap((x) => (eligible(x) ? chainKeysOf(x) : [])));
    const alt = pool
      .filter((p) => {
        const food = isEatingPlaceType((p.category ?? "").toLowerCase()) || liveCategoryBucket(p.category ?? "") === "음식점" || courseSpotCategory({ category: p.category ?? "", name: p.name ?? "" }) === "음식점";
        if (!food || isCafePlace(p) || isLodging(p) || (overseas && isKoreanRestaurant(p))) return false;
        if (haversineKm(s, p) > CHAIN_SWAP_KM) return false;
        if (chainKeysOf(p).some((k) => usedKeys.has(k))) return false;
        return !isAlreadyInCourse(p, all) && !all.some((o) => isDuplicateStop(o, p as FinalStop, region));
      })
      .sort((a, b) => Number(isLatinOnlyName(a.name)) - Number(isLatinOnlyName(b.name)) || haversineKm(s, a) - haversineKm(s, b) || popularityOf(b) - popularityOf(a))[0];
    if (alt) {
      day[idx] = { ...alt, slotKey: s.slotKey, slotLabel: s.slotLabel, hour: s.hour, meal: true } as FinalStop;
      replaced++;
      console.log(`[chain-dedupe] region=${region} day=${di + 1} name=${s.name} reason=same-chain-replaced-with=${alt.name}`);
    } else {
      kept++;
      console.log(`[chain-dedupe] region=${region} day=${di + 1} name=${s.name} reason=same-chain-kept-no-alt(meal>=1)`);
    }
  }
  if (toDrop.size > 0) console.log(`[chain-dedupe] region=${region} removed=${removed} replaced=${replaced} kept=${kept}`);
  return days;
}

/** 영문만인 스파·마사지 업체는 관광 장소 칸에서 뺀다(대체하지 않음 — 뒤 단계가 빈 자리를 채운다). 하루에 다른 스팟이 없으면 그대로 둔다. */
export function dropLatinOnlySpas(dayGroups: FinalStop[][]): FinalStop[][] {
  return dayGroups.map((stops) => {
    const kept = stops.filter((s) => !(isSpa(s) && isLatinOnlyName(s.name)));
    return kept.length === 0 ? stops : kept;
  });
}

export function capResortSpaSpotsPerDay(dayGroups: FinalStop[][]): FinalStop[][] {
  return dayGroups.map((stops) => {
    const spaIdxs = stops.reduce<number[]>((acc, s, idx) => (isSpa(s) ? [...acc, idx] : acc), []);
    if (spaIdxs.length <= 1) return stops;
    const bestIdx = spaIdxs.reduce((best, idx) => (popularity(stops[idx]) > popularity(stops[best]) ? idx : best));
    return stops.filter((_, idx) => !spaIdxs.includes(idx) || idx === bestIdx);
  });
}

/**
 * 작업지시서 2026-09-29 "#276 검증: 여행사는 빠졌고, 공항이 방문지로
 * 들어갑니다" §4 — 해외 코스는 현지 음식이 목적인데, 한국어 검색이
 * 한국인 대상 업소를 상위에 올리는 경향이 실측(세부 7일 음식점 7곳 중
 * 한식 3곳)에서 나왔다. 코스 전체 한식당을 1곳 이하로 캡한다 — 호출부가
 * scope==="overseas"일 때만 부른다(국내 코스는 당연히 한식이 대부분이라
 * 이 캡을 적용하면 안 된다). 초과분은 대체하지 않고 그냥 뺀다(위
 * capResortSpaSpotsTotal과 같은 원칙) — 테마·스타일과 무관하게 해외
 * 전체에 적용한다(지시서 §4가 "휴양형"이 아니라 "해외 코스"로 표현).
 */
export function capOverseasKoreanRestaurants(dayStops: FinalStop[][], maxKeep: number = 1): FinalStop[][] {
  const all = dayStops.flat().filter(isKoreanRestaurant);
  if (all.length <= maxKeep) return dayStops;
  const keepIds = new Set([...all].sort((a, b) => popularity(b) - popularity(a)).slice(0, maxKeep).map((s) => s.id));
  const dropIds = new Set(all.filter((s) => !keepIds.has(s.id)).map((s) => s.id));
  const result = dayStops.map((stops) => stops.filter((s) => !dropIds.has(s.id)));
  if (maxKeep > 0) return result;
  // 작업지시서 2026-12-02 — 한식당을 다 빼서 식사가 0이 된 날은, 식사가 2곳 이상인 다른 날의 현지 음식점(이미 코스에 있는 후보)을 가까운 순으로 옮겨 채운다. 없으면 그냥 둔다.
  dayStops.forEach((orig, i) => {
    if (!orig.some(isRestaurantStop) || result[i].some(isRestaurantStop)) return;
    const center = centroidOf(orig);
    const donors = result
      .map((d, j) => ({ d, j }))
      .filter(({ d, j }) => j !== i && d.filter(isRestaurantStop).length >= 2)
      .flatMap(({ d }) => d.filter(isRestaurantStop).map((s) => ({ d, s })))
      .sort((a, b) => haversineKm(a.s, center) - haversineKm(b.s, center));
    const pick = donors[0];
    if (!pick) return;
    pick.d.splice(pick.d.indexOf(pick.s), 1);
    result[i].push(pick.s);
  });
  return result;
}

/**
 * 작업지시서 2026-09-29 §3-④ — 휴양형 코스 전체에 해변이 하나도 없는
 * 사례(세부 d3 실측: 액티비티 0·해변 0·스파 0, 관광지·음식점뿐)가 있었다.
 * activity 슬롯 검색어에 "해변"을 넣어(courseRecommend.ts §3-② 참고)
 * 자연히 섞여 들어오길 기대하되, 그래도 코스 전체에 해변이 하나도 없으면
 * "해변" 전용 검색을 한 번 더 해서 채운다. 후보를 못 찾으면 그대로
 * 둔다 — 억지로 만들어내지 않는다는 이 코드베이스의 기존 원칙(§3-③
 * capResortSpaSpots 주석 참고) 그대로다.
 *
 * 작업지시서 2026-09-29 "#277 검증: 세 가지는 됐고, 7일 코스에서 해변이
 * 사라졌습니다" §2 — 처음엔 이 함수를 reallocateStopsByDay(지리적
 * 재배치) *이전*에 불렀는데, 실측(세부 d7)에서 어제(#276) 있던 해변
 * 2곳이 오늘(#277) 0곳으로 사라졌다. 해변(섬 등)은 다른 스팟들과
 * 지리적으로 멀리 떨어진 경우가 흔해, 재배치 파이프라인(거리 기반
 * 재균형·이상치 제거를 포함)이 "지리적으로 덜 어울리는 후보"로 보고
 * 빼버렸을 가능성이 크다 — 정확한 단계는 특정하지 못했지만(라이브
 * 검증 불가), 지시서의 처방("모든 필터·상한·일자 배분이 끝난 마지막
 * 단계에서 검사")이 원인 규명 없이도 문제를 구조적으로 없앤다: 재배치·
 * 스파 하루 상한·하루 최소 2곳 재배분이 전부 끝난 뒤에 이 함수를
 * 불러(buildBrief 참고), 그 이후엔 이 결과를 건드리는 단계가 없으므로
 * 재배치가 다시 해변을 밀어낼 수 없다.
 */
/**
 * 새 스팟(해변·대표 명소 앵커)을 그날 저녁 식사 앞에 끼운다 — 저녁이
 * 없으면 맨 뒤. 뒤에 그냥 붙이면 "저녁 먹고 나서 해변"이 되기 쉽다.
 */
export function insertBeforeDinner(stops: FinalStop[], newStop: FinalStop): FinalStop[] {
  const dinnerIdx = stops.findIndex((s) => s.meal && s.hour >= 17);
  if (dinnerIdx === -1) return [...stops, newStop];
  return [...stops.slice(0, dinnerIdx), newStop, ...stops.slice(dinnerIdx)];
}

// 작업지시서 2026-09-29 "#281 검증: 코타키나발루가 열렸습니다. 휴양지에도
// 대표 명소를" §2② — "앵커 2곳(서로 다른 날)". 섬은 해안에서 떨어져 있어
// 도시형(20km)보다 넓게 본다(코타키나발루 마누칸·사피 섬 약 5~10km,
// 세부 카오하간 섬은 더 멀다).
const RESORT_ANCHOR_COUNT = 2;
const RESORT_ANCHOR_MAX_DISTANCE_KM = 30;

/**
 * 휴양형 앵커 배치 — 도시형(placeLandmarkAnchors)은 하루 스팟 수를 그대로
 * 유지하려고 가장 인기 낮은 스팟과 "교체"하지만, 휴양형은 하루가 원래
 * 얇아(3슬롯, 스팟 1곳뿐인 날도 나온다) 교체하면 얇은 날이 더 얇아진다.
 * 그래서 "추가"하되, 아직 앵커를 못 받은 날 중 스팟이 가장 적은 날(동점이면
 * 앞 날짜)에 넣는다 — 서로 다른 날 분산(§2)과 하루 최소 2곳(§2①)을 함께
 * 돕는다.
 */
export function placeResortAnchors(dayStops: FinalStop[][], anchors: Place[]): FinalStop[][] {
  const result = dayStops.map((stops) => [...stops]);
  const usedDayIdx = new Set<number>();
  for (const anchor of anchors) {
    // 볼거리가 없는 날(식당·스파뿐)을 먼저, 그다음 스팟이 가장 적은 날 —
    // 작업지시서 2026-09-29 "#284 검증" §3 "하루에 식당·스파가 아닌 곳
    // 최소 1곳". 점수: 볼거리 있는 날은 +1000(뒤로 밀림), 그다음 스팟 수.
    const dayScore = (stops: FinalStop[]) => (stops.some(isSightStop) ? 1000 : 0) + stops.length;
    let target = -1;
    result.forEach((stops, idx) => {
      if (usedDayIdx.has(idx)) return;
      if (target === -1 || dayScore(stops) < dayScore(result[target])) target = idx;
    });
    if (target === -1) break;
    usedDayIdx.add(target);
    const anchorStop: FinalStop = { ...anchor, slotKey: "landmark-anchor", slotLabel: "대표 명소", hour: 11, meal: false };
    result[target] = insertBeforeDinner(result[target], anchorStop);
  }
  return result;
}

/**
 * 작업지시서 2026-09-29 "#281 검증" §2② — 휴양형에도 대표 명소·섬 앵커.
 * 도시형과 같은 전용 후보 검색(fetchLandmarkCandidates)에 "{도시} island"
 * 검색을 더해 리뷰 상위 5 중 코스에 없는 2곳을 서로 다른 날에 넣는다
 * (pickLandmarkAnchors 재사용, 반경은 30km). 섬이 라우팅에서 "경로
 * 없음"으로 빠지지 않고 배 구간으로 표시되는 것은 routeDayStops의 섬 규칙이
 * 맡는다.
 */
async function ensureResortLandmarkAnchors(
  label: string,
  dayStops: FinalStop[][],
  fetchLandmarks: () => Promise<Place[]>,
): Promise<FinalStop[][]> {
  const flat = dayStops.flat();
  if (flat.length === 0) return dayStops;
  const candidates = await fetchLandmarks();
  // 볼거리 없는 날이 앵커 기본 개수(2)보다 많으면 그만큼 더 뽑는다 —
  // 앵커는 하루에 하나씩만 들어가고, 볼거리 없는 날을 먼저 채운다.
  // 작업지시서 2026-09-29 "#285 검증" §3③ — 하루 2곳 미만인 날도 같이 센다:
  // 선착장 제거로 생긴 빈 자리를 "기존 스팟 이동"만으로는 못 채워 KK
  // 3일차가 1곳이 됐다. 앵커 후보 풀에서 새로 채운다.
  const needyDays = dayStops.filter((stops) => !stops.some(isSightStop) || stops.length < 2).length;
  const anchorCount = Math.max(RESORT_ANCHOR_COUNT, needyDays);
  const anchors = pickResortAnchors(candidates, flat, anchorCount, Math.max(CITY_ANCHOR_POOL_SIZE, anchorCount + 3));
  // 작업지시서 2026-09-29 "#286 검증" §2 — 앵커 후보 상위와 선택 결과를
  // 남겨 "앵커가 왜 안 들어갔는지"(후보 0건인지, 상위가 이미 코스에 있는지)를
  // 로그만으로 가른다.
  const top = rankAnchorCandidates(candidates, flat, RESORT_ANCHOR_MAX_DISTANCE_KM)
    .slice(0, 8)
    .map((p) => `${p.name}(#${p.searchRank ?? "-"}${isAlreadyInCourse(p, flat) ? ",in-course" : ""}${isIsland(p) ? ",island" : ""})`)
    .join(" | ");
  console.log(`[courseBrief] ensureResortLandmarkAnchors ${label}: candidates=${candidates.length} needyDays=${needyDays} top=[${top}] anchors=${anchors.map((a) => a.name).join(", ") || "none"}`);
  if (anchors.length === 0) return dayStops;
  return placeResortAnchors(dayStops, anchors);
}

// 섬 앞 선착장 검색어 — 한글 먼저, 해외는 영문도(작업지시서 2026-09-29
// "#283 검증" §2 "{도시} jetty / 선착장 / ferry terminal"). 국내(Kakao)는 한글뿐.
const JETTY_QUERY_KEYWORDS_OVERSEAS = ["선착장", "jetty"];
const JETTY_QUERY_KEYWORDS_DOMESTIC = ["선착장"];
// 선착장이 섬에서 이 거리 안이어야 "섬 바로 앞"으로 본다(코타키나발루
// 제셀톤 선착장→사피 섬 약 3~5km).
const JETTY_MAX_DISTANCE_KM = 30;

/**
 * 섬 없는 선착장을 뺀다 — 작업지시서 2026-09-29 "#284 검증" §2: 코타키나발루
 * d3 2일차가 "식당 → 제셀톤 선착장"으로 끝났다(그날 섬이 없다 — 기존 후보
 * 풀의 선착장이 일반 스팟으로 남은 것). 선착장(isPier)은 같은 날 바로 뒤가
 * 섬일 때만 남긴다. 이 함수가 #284의 섬 앞 선착장 삽입(placeJettiesBeforeIslands)
 * 보다 먼저 돌아야 뺀 선착장이 다시 후보로 살아나 섬 앞에 쓰일 수 있다.
 * "한 코스에 선착장은 섬 1곳당 1개"도 이 규칙이 보장한다(섬 바로 앞이
 * 아닌 선착장은 전부 빠진다). 빈 자리 재배분은 이어지는 rebalanceResortDays가
 * 가진 스팟으로 맡는다(새 후보를 찾지 않는다).
 */
export function removeOrphanJetties(dayStops: FinalStop[][]): FinalStop[][] {
  return splitOrphanJetties(dayStops).kept;
}

/**
 * removeOrphanJetties + 빠진 선착장 목록. 작업지시서 2026-09-29 "#285 검증"
 * §3 — 빠진 선착장은 섬 앞 삽입(ensureJettyBeforeIslands)의 후보로 다시
 * 쓸 수 있어야 한다. 기존 후보 풀(슬롯 검색)에서 온 선착장(마누칸·제셀톤)이
 * 선착장 전용 검색("선착장"/"jetty") 결과에 없으면, 그냥 지워서는 삽입
 * 단계가 쓸 후보를 잃는다 — v20에서 "선착장 → 배 → 섬"이 "식당 → 배 →
 * 섬"으로 되돌아간 원인으로 본다.
 */
export function splitOrphanJetties(dayStops: FinalStop[][]): { kept: FinalStop[][]; removed: FinalStop[] } {
  const removed: FinalStop[] = [];
  const kept = dayStops.map((stops) =>
    stops.filter((s, i) => {
      if (!(s.slotKey === "jetty" || isPier(s))) return true;
      const next = stops[i + 1];
      const keep = next != null && isIsland(next);
      if (!keep) removed.push(s);
      return keep;
    }),
  );
  return { kept, removed };
}

/** 앞이 선착장·섬이 아닌 섬 스팟의 수 — 섬 앞 선착장이 아직 필요한 곳. */
export function islandsLackingJetty(dayStops: FinalStop[][]): number {
  let count = 0;
  for (const stops of dayStops) {
    stops.forEach((s, i) => {
      if (!isIsland(s)) return;
      const prev = stops[i - 1];
      if (prev && (prev.slotKey === "jetty" || isJetty(prev) || isIsland(prev))) return;
      count++;
    });
  }
  return count;
}

/**
 * 섬 앞에 선착장을 끼운다 — 작업지시서 2026-09-29 "#283 검증" §2: v18에서
 * "KK Garden Seafood Restaurant →boat→ 사피 섬"처럼 식당에서 배를 탔다
 * (배는 선착장에서 탄다). 각 날짜에서 섬 스팟의 바로 앞 스팟이 선착장이
 * 아니면, 아직 코스에 없는(id·같은 브랜드) 선착장 후보 중 그 섬에서 가장
 * 가까운 곳(30km 이내)을 섬 바로 앞에 끼운다. 후보가 없으면 섬은 그대로
 * 둔다("못 찾으면 섬을 빼지 말고 boat 그대로").
 */
export function placeJettiesBeforeIslands(dayStops: FinalStop[][], candidates: Place[]): FinalStop[][] {
  const jetties = candidates.filter((p) => isJetty(p));
  const inCourse = dayStops.flat();
  return dayStops.map((stops) => {
    const result = [...stops];
    for (let i = 0; i < result.length; i++) {
      const island = result[i];
      if (!isIsland(island)) continue;
      if (i > 0 && (result[i - 1].slotKey === "jetty" || isJetty(result[i - 1]))) continue; // 이미 선착장이 바로 앞이다
      if (i > 0 && isIsland(result[i - 1])) continue; // 섬에서 섬으로 — 배를 이미 타고 있다(선착장을 또 끼우지 않는다)
      const pick = jetties
        .filter((j) => !isAlreadyInCourse(j, inCourse))
        .map((j) => ({ j, km: haversineKm(island, j) }))
        .filter((x) => x.km <= JETTY_MAX_DISTANCE_KM)
        .sort((a, b) => a.km - b.km)[0]?.j;
      if (!pick) continue;
      const jettyStop: FinalStop = { ...pick, slotKey: "jetty", slotLabel: "선착장", hour: Math.max(0, island.hour - 1), meal: false };
      result.splice(i, 0, jettyStop);
      inCourse.push(jettyStop);
      i++; // 방금 끼운 선착장 다음(=섬)으로 넘어간다
    }
    return result;
  });
}

async function ensureJettyBeforeIslands(
  label: string,
  overseas: boolean,
  dayStops: FinalStop[][],
  fetchSlot: (slot: RecommendSlot) => Promise<Place[]>,
  reusableJetties: FinalStop[] = [],
): Promise<FinalStop[][]> {
  if (!dayStops.flat().some(isIsland)) return dayStops;
  // 앞서 코스에서 뺀 선착장(splitOrphanJetties)을 먼저 후보로 쓴다 — 검색
  // 비용 없이 섬 앞을 채울 수 있으면 검색하지 않는다.
  let current = placeJettiesBeforeIslands(dayStops, reusableJetties);
  const islandNames = dayStops.flat().filter(isIsland).map((s) => s.name).join(", ");
  console.log(`[courseBrief] ensureJettyBeforeIslands ${label}: islands=[${islandNames}] lacking=${islandsLackingJetty(dayStops)} reusable=[${reusableJetties.map((s) => s.name).join(", ")}] afterReuse=${islandsLackingJetty(current)}`);
  if (islandsLackingJetty(current) === 0) return current;
  const keywords = overseas ? JETTY_QUERY_KEYWORDS_OVERSEAS : JETTY_QUERY_KEYWORDS_DOMESTIC;
  for (const keyword of keywords) {
    const slot: RecommendSlot = { key: "jetty", label: "선착장", keyword, hour: 9 };
    const candidates = await fetchSlot(slot);
    const before = current.flat().length;
    current = placeJettiesBeforeIslands(current, [...candidates, ...reusableJetties]);
    // 작업지시서 2026-09-29 "#286 검증" §2 — 후보 이름·선착장 판정·삽입 수를
    // 남긴다(jetties=0이면 검색어/판정 문제, placed=0이고 jetties>0이면 배치 문제).
    console.log(
      `[courseBrief] ensureJettyBeforeIslands ${label} "${keyword}": candidates=${candidates.length} jetties=${candidates.filter(isJetty).length} names=[${candidates.slice(0, 8).map((p) => `${p.name}${isJetty(p) ? "*" : ""}`).join(" | ")}] placed=${current.flat().length - before}`,
    );
    if (islandsLackingJetty(current) === 0) break;
  }
  return current;
}

// 해변 전용 검색어 — 한글 먼저, 해외는 영문도 함께(작업지시서 2026-09-29
// "#280 검증" §2 "영문 질의('beach')도 함께"). 국내(Kakao)는 한글뿐이라
// 영문 질의를 쓰지 않는다.
const BEACH_QUERY_KEYWORDS_OVERSEAS = ["해변", "beach"];
const BEACH_QUERY_KEYWORDS_DOMESTIC = ["해변"];

/**
 * ensureResortBeachSpot의 "누구를 해변으로 넣을지" 부분만 뽑은 순수 함수 —
 * 해변으로 판정되고(isBeach), 이미 코스에 없는(id·같은 브랜드) 첫 후보.
 */
export function pickBeachCandidate(candidates: Place[], existingStops: { id: string; name: string }[]): Place | undefined {
  const existingIds = new Set(existingStops.map((s) => s.id));
  const existingNames = existingStops.map((s) => s.name);
  return candidates.find((p) => isBeach(p) && !existingIds.has(p.id) && !existingNames.some((n) => sameShop(n, p.name)));
}

async function ensureResortBeachSpot(
  label: string,
  overseas: boolean,
  dayStops: FinalStop[][],
  fetchSlot: (slot: RecommendSlot) => Promise<Place[]>,
): Promise<FinalStop[][]> {
  const flat = dayStops.flat();
  if (flat.length === 0 || flat.some(isBeach)) return dayStops;

  const keywords = overseas ? BEACH_QUERY_KEYWORDS_OVERSEAS : BEACH_QUERY_KEYWORDS_DOMESTIC;
  for (const keyword of keywords) {
    const beachSlot: RecommendSlot = { key: "beach", label: "해변", keyword, hour: 11 };
    const candidates = await fetchSlot(beachSlot);
    const pick = pickBeachCandidate(candidates, flat);
    // 검색어별 후보 수와 선택 결과를 남긴다 — "해변 0곳"이 검색 자체의
    // 문제인지 판정의 문제인지 Vercel 로그만으로 갈리게 한다(작업지시서
    // 2026-09-29 "#280 검증" §2).
    console.log(`[courseBrief] ensureResortBeachSpot ${label} "${keyword}": candidates=${candidates.length} pick=${pick?.name ?? "none"}`);
    if (!pick) continue;

    // 스팟이 가장 적은 날에 넣는다 — 리조트 하루 템플릿(3슬롯)은 애초에
    // 여유가 있고, 이미 꽉 찬 날보다 빈 날에 넣는 게 하루 스팟 수 편차도
    // 줄인다.
    const targetIdx = dayStops.reduce((minIdx, stops, idx, arr) => (stops.length < arr[minIdx].length ? idx : minIdx), 0);
    const beachStop: FinalStop = { ...pick, slotKey: "beach", slotLabel: "해변", hour: 11, meal: false };
    return dayStops.map((stops, idx) => (idx === targetIdx ? insertBeforeDinner(stops, beachStop) : stops));
  }
  return dayStops;
}

const MEAL_SPREAD_MAX_KM = 15;

/**
 * 식사 분산 — 작업지시서 2026-10-13 "새 대표 일수 코스 점검" §3(코타키나발루 1일차에 해산물 식당 2곳이 연속인데 2일차는 식사 0곳).
 * 식사가 2곳 이상인 날의 식사 하나를, 식사가 0곳이고 자리(하루 최대 미만)가 있는 날로 옮긴다(그날 스팟들과 15km 이내일 때만 —
 * 갈 곳이 없으면 그대로 둔다). 식사가 하루 1~2곳인 정상 분포는 건드리지 않는다. 스팟을 빼거나 새로 만들지 않는다.
 */
export function spreadMealsAcrossDays(dayGroups: FinalStop[][]): FinalStop[][] {
  const result = dayGroups.map((d) => [...d]);
  for (const recipient of result) {
    if (recipient.length === 0 || recipient.length >= CITY_DAY_MAX || recipient.some((s) => s.meal) || recipient.some(isDayFacility)) continue;
    const donors = result.filter((d) => d !== recipient && d.filter((s) => s.meal).length >= 2).sort((a, b) => b.filter((s) => s.meal).length - a.filter((s) => s.meal).length);
    for (const donor of donors) {
      const nearest = (m: FinalStop) => recipient.reduce((best, o) => Math.min(best, haversineKm(m, o)), Infinity);
      const pick = donor.filter((s) => s.meal && !isLodging(s)).map((m) => ({ m, km: nearest(m) })).filter((x) => x.km <= MEAL_SPREAD_MAX_KM).sort((a, b) => a.km - b.km)[0];
      if (!pick) continue;
      donor.splice(donor.indexOf(pick.m), 1);
      recipient.push(pick.m);
      break;
    }
  }
  return result;
}

/**
 * 휴양형 조립의 재배치 이후 단계 전체 — 스파 하루 상한 → 섬 없는 선착장 분리 →
 * 대표 명소·섬 앵커 → 하루 최소 2곳·볼거리 재배분 → 해변 보장 → 섬 앞 선착장
 * (빠진 선착장 재사용) → 고아 선착장 정리. 순서는 각 단계 주석(작업지시서
 * 2026-09-29 "#276"~"#285 검증")의 이유 그대로다. 후보 검색을 fetchLandmarks·
 * fetchSlot으로 주입받는 이유는 이 파이프라인 전체를 라이브 Places 호출
 * 없이 fixture로 돌려볼 수 있게 하기 위해서다(작업지시서 2026-09-29 "#286
 * 검증" §2 "KK 전용 회귀 테스트").
 */
export async function composeResortDays(
  geoOrdered: FinalStop[][],
  deps: { label: string; overseas: boolean; fetchLandmarks: () => Promise<Place[]>; fetchSlot: (slot: RecommendSlot) => Promise<Place[]> },
): Promise<FinalStop[][]> {
  const snapshot = (stage: string, groups: FinalStop[][]) =>
    console.log(`[courseBrief] resort compose ${deps.label} ${stage}: ${groups.map((d) => `[${d.map((s) => `${s.name}(${s.category})`).join(" / ")}]`).join(" ")}`);
  const minTotal = Math.max(MIN_VIABLE_SPOTS, 2 * geoOrdered.length);
  const spaCapped = capResortSpaSpotsPerDay(dropLatinOnlySpas(geoOrdered));
  const { kept: jettyPruned, removed } = splitOrphanJetties(spaCapped);
  // 작업지시서 2026-10-06 "#293 검증" §3 — 원거리 스팟(카와산 폭포)은 앵커·재배분이 얇아진 날을 채우기 전에 뺀다.
  const { days: kept, dropped: remote } = dropRemoteResortStops(jettyPruned, minTotal);
  snapshot("start", kept);
  if (remote.length > 0) console.log(`[courseBrief] path=resort-remote ${deps.label} 원거리로 뺀 스팟: ${remote.map((s) => s.name).join(", ")}`);
  const anchored = await ensureResortLandmarkAnchors(deps.label, kept, deps.fetchLandmarks);
  const redistributed = rebalanceResortDays(anchored);
  const beachEnsured = await ensureResortBeachSpot(deps.label, deps.overseas, redistributed, deps.fetchSlot);
  const jettyEnsured = removeOrphanJetties(await ensureJettyBeforeIslands(deps.label, deps.overseas, beachEnsured, deps.fetchSlot, removed));
  // 휴양형도 하루 최대 5곳 — 선착장·섬·앵커·코스 유일의 해변은 빼지 않고, 숙소부터 뺀다. 해변·선착장
  // 삽입이 모두 끝난 마지막 단계에서 해야 방금 넣은 스팟이 상한을 다시 넘기지 않는다.
  const { days: capped, trimmed } = capResortDaySizes(spreadMealsAcrossDays(jettyEnsured), minTotal);
  if (trimmed.length > 0) console.log(`[courseBrief] path=resort-cap ${deps.label} 하루 최대 초과로 뺀 스팟: ${trimmed.map((s) => s.name).join(", ")}`);
  snapshot("end", capped);
  return capped;
}

/**
 * 하루 카페 최대 1곳 — 작업지시서 2026-10-20 "#331 검증" §3⑦. 카페 슬롯은 하루 1개인데 명소 슬롯에 카페가 섞이면 한 날에 2곳이 된다(홍콩 1일차 "카페 → … → 카페").
 * 후보 단계(명소 슬롯에서 먹고 마시는 유형 제외)가 먼저 막고, 그래도 남은 초과분은 그날 인기(검색 순위) 낮은 카페부터 뺀다. 카페가 아닌 스팟은 건드리지 않는다.
 */
export function capCafesPerDay(dayGroups: FinalStop[][], minTotal: number = 0): FinalStop[][] {
  let total = dayGroups.reduce((n, d) => n + d.length, 0);
  return dayGroups.map((day) => {
    const cafes = day.filter((s) => !s.meal && isCafeStop(s));
    if (cafes.length <= 1) return day;
    const keep = [...cafes].sort((a, b) => popularity(b) - popularity(a))[0];
    // 총량이 최소(minTotal) 아래로 내려가면 더 빼지 않는다 — 얇은 코스를 만들지 않는다.
    const drop = cafes.filter((c) => c !== keep).sort((a, b) => popularity(a) - popularity(b)).slice(0, Math.max(0, total - minTotal));
    total -= drop.length;
    return day.filter((s) => !drop.includes(s));
  });
}

const isDaySight = (s: FinalStop) => isSightStop(s) && !isCafeStop(s) && !isEatingPlaceType(s.category ?? "") && !isLodging(s);
const DAY_MAX_RESTAURANTS = 2;
const DAY_MIN_SIGHTS = 2;

/**
 * 국내 하루 구성 규칙 — 작업지시서 2026-10-28 §1⑦: 식당 최대 2(카페는 capCafesPerDay 가 1), 명소 최소 2. 종일시설 날은 건드리지 않는다.
 * 식당 초과분은 식당이 모자란 다른 날로 옮기고(자리가 없으면 총량이 minTotal 이상일 때만 인기 낮은 것부터 뺀다), 명소가 모자란 날은 명소가 3곳 이상인 날에서
 * 가장 가까운 명소를 받는다(배 여행 묶음·종일시설은 옮기지 않는다). 새 장소를 만들지 않는다.
 */
export function enforceDayComposition(dayGroups: FinalStop[][], minTotal: number = 0, maxSpreadKm: number = Infinity, opts: { dropLodging?: boolean } = {}): FinalStop[][] {
  const days = dayGroups.map((d) => [...d]);
  const eligible = (d: FinalStop[]) => !d.some(isDayFacility);
  let total = days.reduce((n, d) => n + d.length, 0);
  // 작업지시서 2026-10-29 §2⑤ — 숙소는 하루 중간에 두지 않는다(코스 글에 숙소 추천을 넣지 않으므로 제외). 총량이 모자라면 그대로 둔다(순서 규칙이 마지막으로 보낸다).
  for (const day of opts.dropLodging === false ? [] : days) {
    for (const lodging of day.filter((s) => isLodging(s) || courseSpotCategory(s) === "숙소")) {
      if (total - 1 < minTotal) break;
      day.splice(day.indexOf(lodging), 1);
      total -= 1;
    }
  }
  const nearAll = (day: FinalStop[], s: FinalStop) => day.every((o) => haversineKm(o, s) <= maxSpreadKm);
  days.forEach((day) => {
    if (!eligible(day)) return;
    for (;;) {
      const restaurants = day.filter(isRestaurantStop);
      if (restaurants.length <= DAY_MAX_RESTAURANTS) break;
      const worst = [...restaurants].sort((a, b) => popularity(a) - popularity(b))[0];
      const target = days
        .filter((d) => d !== day && eligible(d) && d.filter(isRestaurantStop).length < DAY_MAX_RESTAURANTS && nearAll(d, worst))
        .sort((a, b) => haversineKm(worst, centroidOf(a.length > 0 ? a : [worst])) - haversineKm(worst, centroidOf(b.length > 0 ? b : [worst])))[0];
      day.splice(day.indexOf(worst), 1);
      if (target) target.push(worst);
      else if (total - 1 >= minTotal) total -= 1;
      else {
        day.push(worst); // 총량이 모자라 뺄 수 없다 — 그대로 둔다
        break;
      }
    }
  });
  days.forEach((day) => {
    if (!eligible(day)) return;
    while (day.filter(isDaySight).length < DAY_MIN_SIGHTS) {
      const center = day.length > 0 ? centroidOf(day) : null;
      const donor = days.filter((d) => d !== day && eligible(d) && d.filter(isDaySight).length > DAY_MIN_SIGHTS);
      const candidates = donor.flatMap((d) => d.filter((s) => isDaySight(s) && !isBoatTripStop(s) && nearAll(day, s)).map((s) => ({ d, s })));
      if (candidates.length === 0) break;
      const best = center ? candidates.sort((a, b) => haversineKm(a.s, center) - haversineKm(b.s, center))[0] : candidates[0];
      best.d.splice(best.d.indexOf(best.s), 1);
      day.push(best.s);
    }
  });
  return days;
}

/** 배로 가는 국내 섬(제주 우도 등) — 그날 전체가 배 왕복이라 하루에 이 섬 + 가까운 명소 1 + 식사 1까지만 둔다. */
const FERRY_ISLAND_PATTERN = /(^|\s)(우도|가파도|마라도|비양도)(\s|$|\()/;
export function isFerryIsland(s: { name?: string; meal?: boolean }): boolean {
  return !s.meal && FERRY_ISLAND_PATTERN.test(s.name ?? "");
}
const ANCHORS_PER_DAY_MAX = 4;
const FERRY_ISLAND_DAY_MAX = 3;
const DICT_REGION_MIN_PER_DAY = 4;

/**
 * 코스 전체에서 같은 곳을 하나로 — 날 배정·채우기 단계가 후보 풀에서 가져온 장소가 이미 있는 장소의 지역명 접두어 변형("보문관광단지" / "경주보문관광단지")으로 다시 들어오는 경로를 막는다
 * (작업지시서 2026-10-29 "#343 검증" §3⑥). 대표 명소 앵커를 먼저 남긴다.
 */
export function dedupeStopsAcrossDays(days: FinalStop[][], region: string): FinalStop[][] {
  const flat = days.flat();
  // 별칭 묶음은 사전 대표 이름 쪽을 먼저 남기고, 그 밖에는 대표 명소 앵커를 먼저 남긴다.
  const aliasRank = (s: FinalStop) => Number(aliasCanonical(s.name ?? "") != null && isCanonicalAliasName(s.name ?? ""));
  const priority = [...flat].sort((a, b) => aliasRank(b) - aliasRank(a) || Number(b.slotKey === "landmark-anchor") - Number(a.slotKey === "landmark-anchor"));
  const kept: FinalStop[] = [];
  const drop = new Set<FinalStop>();
  for (const s of priority) {
    if (kept.some((k) => isDuplicateStop(k, s, region))) drop.add(s);
    else kept.push(s);
  }
  return drop.size === 0 ? days : days.map((d) => d.filter((s) => !drop.has(s)));
}

/**
 * 작업지시서 2026-12-02 — 색인 코스(일수 ≥3)에서 종일시설 날이 마지막 날(출발일)이 되지 않게, 시설 날을 앞쪽 일반 날과 맞바꾼다(날 순서만 — 새 검색 없음).
 * 맞바꿀 자리는 2일차~(마지막-1)일차 중 시설이 없는 날 가운데 마지막에 가장 가까운 날. 1일차(도착일)와는 바꾸지 않는다 —
 * 그런 날이 없으면(3일 코스에서 2일차도 시설 날 등) 그대로 둔다.
 */
export function moveFacilityDayOffLast(days: FinalStop[][]): FinalStop[][] {
  const last = days.length - 1;
  if (days.length < 3 || !days[last].some(isDayFacility)) return days;
  for (let i = last - 1; i >= 1; i--) {
    if (days[i].length > 0 && !days[i].some(isDayFacility)) {
      const out = [...days];
      out[i] = days[last];
      out[last] = days[i];
      return out;
    }
  }
  return days;
}

const isCafePlace = (p: { category?: string }) => /cafe|coffee/i.test(p.category ?? "");

/**
 * 하루가 minPerDay 곳 미만이면 그 날 군집 중심 주변(locationBias)에서 종류별(명소 · 식당 · 카페)로 1회씩 검색해 권역 안 후보로 채운다 — 작업지시서 2026-10-29 "#343 검증" §2①.
 * 후보는 그 날 모든 스팟과 maxKm 안이어야 하고, 이미 코스에 있는 장소(접두어 변형 포함)는 쓰지 않는다. 종일시설 날·배 섬 날은 채우지 않는다. 검색은 날마다 최대 3회.
 */
export async function topUpDaysFromAreas(
  dayGroups: FinalStop[][],
  region: string,
  maxKm: number,
  minPerDay: number,
  fetchArea: (center: { lat: number; lng: number }, kind: "attraction" | "restaurant" | "cafe") => Promise<Place[]>,
): Promise<FinalStop[][]> {
  const days = dayGroups.map((d) => [...d]);
  const inCourse = () => days.flat();
  for (const day of days) {
    if (day.length >= minPerDay || day.length === 0 || day.some(isDayFacility) || day.some(isFerryIsland)) continue;
    const center = centroidOf(day);
    const lists = new Map<string, Place[]>();
    const get = async (kind: "attraction" | "restaurant" | "cafe") => {
      if (!lists.has(kind)) lists.set(kind, await fetchArea(center, kind).catch(() => []));
      return lists.get(kind)!;
    };
    while (day.length < Math.min(minPerDay, CITY_DAY_MAX)) {
      const sights = day.filter(isDaySight).length;
      const restaurants = day.filter(isRestaurantStop).length;
      const cafes = day.filter((s) => !s.meal && isCafeStop(s)).length;
      const kind: "attraction" | "restaurant" | "cafe" =
        sights < 2 ? "attraction" : restaurants < 1 ? "restaurant" : sights < 3 ? "attraction" : cafes < 1 ? "cafe" : restaurants < 2 ? "restaurant" : "attraction";
      const all = inCourse();
      const pick = (await get(kind))
        .filter((p) => {
          if (isLargeFacility(p) || isLodging(p) || isFerryIsland(p)) return false;
          if (kind === "attraction" && isEatingPlaceType((p.category ?? "").toLowerCase())) return false;
          if (kind === "restaurant" && (!isEatingPlaceType((p.category ?? "").toLowerCase()) || isCafePlace(p))) return false;
          if (kind === "cafe" && !isCafePlace(p)) return false;
          if (isAlreadyInCourse(p, all) || all.some((o) => isDuplicateStop(o, p as FinalStop, region))) return false;
          return day.every((o) => haversineKm(o, p) <= maxKm);
        })
        .sort((a, b) => haversineKm(a, center) - haversineKm(b, center) || popularityOf(b) - popularityOf(a))[0];
      if (!pick) {
        // 이 종류는 더 없다 — 다른 종류로 한 번 더 시도하되 무한 루프를 막는다
        lists.set(kind, []);
        const others = (["attraction", "restaurant", "cafe"] as const).filter((k) => (lists.get(k)?.length ?? 1) > 0);
        if (others.length === 0) break;
        const fallback = others[0];
        const alt = (await get(fallback)).find((p) => !isLargeFacility(p) && !isLodging(p) && !isAlreadyInCourse(p, all) && !all.some((o) => isDuplicateStop(o, p as FinalStop, region)) && day.every((o) => haversineKm(o, p) <= maxKm));
        if (!alt) {
          lists.set(fallback, []);
          if ((["attraction", "restaurant", "cafe"] as const).every((k) => (lists.get(k)?.length ?? 1) === 0)) break;
          continue;
        }
        day.push(areaStop(alt, fallback, restaurants));
        continue;
      }
      day.push(areaStop(pick, kind, restaurants));
    }
  }
  return days;
}

/** 해외 색인 코스 마지막 안전망 — 식사 채우기 직전에 한식당 식사 스톱을 한 번 더 뺀다(0끼가 된 날은 뒤따르는 ensureDayMeals 가 현지 후보로 채운다). */
export function dropOverseasKoreanMeals(dayGroups: FinalStop[][]): FinalStop[][] {
  return dayGroups.map((d) => d.filter((s) => !(isRestaurantStop(s) && isKoreanRestaurant(s))));
}

/** 식당 후보 판정 — 영문 primaryType 뿐 아니라 한글 분류("음식점")·이름 음식 신호도 식당으로 본다(ensureDayMeals·풀 미리 채우기 공통). */
const isFoodPlace = (p: Place) =>
  isEatingPlaceType((p.category ?? "").toLowerCase()) || liveCategoryBucket(p.category ?? "") === "음식점" || courseSpotCategory({ category: p.category ?? "", name: p.name ?? "" }) === "음식점";

const mealPoolKey = (p: Place) => p.id ?? `${p.name}|${p.lat}|${p.lng}`;

/**
 * 식사 후보 풀을 처음 코스 생성 단계에서 이미 받은 후보(메모리에 있는 스톱) 중 식당으로 미리 채운다 — 새 Places 호출 없음.
 * 식사 보강 검색이 하루 몫(503)에 막혀 풀이 비어도 보강 단계가 이 후보를 쓴다(작업지시서 2026-12-21, 방콕 4일차 식당 0곳).
 * 한식당·카페 제외는 ensureDayMeals 의 eligible 필터가 그대로 맡는다.
 */
export function seedMealPool(pool: Map<string, Place>, candidates: readonly Place[]): void {
  for (const p of candidates) {
    if (!isFoodPlace(p) || isLodging(p)) continue;
    const key = mealPoolKey(p);
    if (!pool.has(key)) pool.set(key, p);
  }
}

/** 식사 보강 검색의 실패 상태를 onCandidateFetchFailure 콜백에서 받아 ensureDayMeals 가 읽어 가게 한다(상태 코드만 — 본문·키 없음). */
export function makeMealFetchTracker(onFailure?: (status: number) => void): { onFailure: (status: number) => void; take: () => number | undefined } {
  let last: number | undefined;
  return {
    onFailure: (status) => {
      last = status;
      onFailure?.(status);
    },
    take: () => {
      const s = last;
      last = undefined;
      return s;
    },
  };
}

/**
 * 하루 식사 최소 1 — 식당이 없는 날(종일시설 날 제외)은 그 날 권역 후보(#344 권역 검색)에서 가까운 식당 1곳을 넣는다. 섬 날도 섬 근처 1곳. 날이 가득(5곳)이면 앵커·사전이 아닌 가장 인기 낮은 명소를
 * 대신 뺀다(명소가 2곳 이하면 넣지 않는다). 작업지시서 2026-10-30 §3⑥.
 */
export async function ensureDayMeals(
  dayGroups: FinalStop[][],
  region: string,
  maxKm: number,
  fetchArea: (center: { lat: number; lng: number }, kind: "restaurant") => Promise<Place[]>,
  diag?: MealDiag,
  opts?: { overseas?: boolean; pool?: Map<string, Place>; /** 직전 fetchArea 가 콜백으로 알린 실패 상태(없으면 undefined) — 읽으면 비운다. */ takeFetchFailure?: () => number | undefined },
): Promise<FinalStop[][]> {
  const days = dayGroups.map((d) => [...d]);
  const seenPool = opts?.pool ?? new Map<string, Place>(); // 이미 받은 식당 후보 — 다른 날·앞선 단계 검색 결과도 재사용한다(새 검색 없음)
  for (const [dayIdx, day] of days.entries()) {
    if (day.length === 0 || day.some(isRestaurantStop)) continue;
    // 종일시설 날은 "시설 + 저녁 1곳" — 시설에서 3km 안 식당 1곳(작업지시서 2026-10-30 §3 경주월드). 그 밖의 날은 그 날 권역 안.
    const facility = day.find(isDayFacility);
    const radiusKm = facility ? FACILITY_COMPANION_MAX_KM : maxKm;
    const all = days.flat();
    const center = facility ? { lat: facility.lat, lng: facility.lng } : mealSearchCenter(day, maxKm);
    // 실패(503 등)를 삼키지 않고 분류 문자열로 진단에 남긴다 — 풀에 이미 받은 후보가 있으면 그걸로 계속 채운다.
    let failStatus: string | undefined;
    opts?.takeFetchFailure?.(); // 이전 호출의 잔여 상태 비우기
    const fetched = await fetchArea(center, "restaurant").catch(() => {
      failStatus = classifyLandmarkFailure(null);
      return [] as Place[];
    });
    const failedCode = opts?.takeFetchFailure?.();
    if (failedCode !== undefined && !failStatus) failStatus = classifyLandmarkFailure(failedCode);
    for (const p of fetched) seenPool.set(mealPoolKey(p), p);
    const list = [...seenPool.values()];
    // 해외는 현지 음식이 목적 — 한식당은 후보에서 뺀다(capOverseasKoreanRestaurants 뒤에 도는 이 단계가 한식당을 다시 들이던 문제, 작업지시서 2026-12-08). 국내는 그대로.
    const eligible = list.filter((p) => isFoodPlace(p) && !(opts?.overseas && isKoreanRestaurant(p)) && !isCafePlace(p) &&!isAlreadyInCourse(p, all) && !all.some((o) => isDuplicateStop(o, p as FinalStop, region)));
    // 해외는 같은 반경 안 후보끼리 한글 이름이 있는 쪽을 먼저(영문뿐인 후보는 한글 후보가 없을 때만 — 식사 0끼 방지, 작업지시서 2026-12-08). 추가 호출 없음.
    const latinRank = (p: Place) => (opts?.overseas && isLatinOnlyName(p.name) ? 1 : 0);
    let pick = eligible
      .filter((p) => day.every((o) => haversineKm(o, p) <= radiusKm))
      .sort((a, b) => latinRank(a) - latinRank(b) || haversineKm(a, center) - haversineKm(b, center) || popularityOf(b) - popularityOf(a))[0];
    // 스팟끼리 radiusKm 보다 멀리 떨어진 날(제주형) — "모든 스팟 이내" 후보가 없으면 가장 가까운 스팟 radiusKm 이내로 완화하고 그 인접 스팟 사이에 넣는다. 종일시설 날도 같은 3km 완화를 한 번 한다(시설 또는 같은 날 다른 스팟 중 가장 가까운 곳 기준 — 해양공원 + 4.5km 밖 피크 날, 2026-12-05).
    const nearestKm = (p: Place) => Math.min(...day.map((o) => haversineKm(o, p)));
    let relaxed = false;
    if (!pick) {
      pick = eligible.filter((p) => nearestKm(p) <= radiusKm).sort((a, b) => latinRank(a) - latinRank(b) || nearestKm(a) - nearestKm(b) || popularityOf(b) - popularityOf(a))[0];
      relaxed = !!pick;
      // 그래도 없으면 식사 분산과 같은 한도(MEAL_SPREAD_MAX_KM)까지 — 이미 받은 후보 목록 안에서만(새 검색 없음). 시설 날은 아래에서 다른 날 식당 옮기기를 먼저 해 본 뒤 같은 한도를 쓴다.
      if (!pick && !facility) {
        pick = eligible.filter((p) => nearestKm(p) <= MEAL_SPREAD_MAX_KM).sort((a, b) => latinRank(a) - latinRank(b) || nearestKm(a) - nearestKm(b) || popularityOf(b) - popularityOf(a))[0];
        relaxed = !!pick;
      }
    }
    if (!pick && day.length < CITY_DAY_MAX) {
      // 후보 풀에서도 못 찾았다 — 식사가 2곳 이상인 다른 날의 식당(이미 코스에 있는 후보)을 가까운 순으로 하나 옮긴다. 코스 전체 식당이 0이면 옮길 곳이 없다.
      const nearestToDay = (m: FinalStop) => Math.min(...day.map((o) => haversineKm(o, m)));
      const donor = days
        .filter((d) => d !== day && d.filter(isRestaurantStop).length >= 2)
        .flatMap((d) => d.filter((m) => isRestaurantStop(m) && !isLodging(m)).map((m) => ({ d, m, km: nearestToDay(m) })))
        .filter((x) => x.km <= MEAL_SPREAD_MAX_KM)
        .sort((a, b) => a.km - b.km)[0];
      if (donor) {
        donor.d.splice(donor.d.indexOf(donor.m), 1);
        day.push({ ...donor.m, slotKey: "lunch", slotLabel: "점심", hour: 12, meal: true });
        console.log(`[day-meals] region=${region} day=${dayIdx + 1} action=borrowed name=${donor.m.name} (candidate pool empty)`);
        continue;
      }
    }
    // 시설 날 — 3km 후보도, 옮길 식당도 없으면 이미 받은 후보 풀에서 시설에 가장 가까운 식당을 MEAL_SPREAD_MAX_KM 이내로 넣는다(새 검색 없음, 2026-12-05).
    if (!pick && facility) {
      const toFacility = (p: Place) => haversineKm(facility, p);
      pick = eligible.filter((p) => toFacility(p) <= MEAL_SPREAD_MAX_KM).sort((a, b) => latinRank(a) - latinRank(b) || toFacility(a) - toFacility(b) || popularityOf(b) - popularityOf(a))[0];
      relaxed = !!pick;
    }
    if (!pick) {
      if (diag) {
        const nearest = eligible.length > 0 ? Math.min(...eligible.map(nearestKm)) : null;
        diag.gaps.push({
          day: dayIdx + 1,
          facility: !!facility,
          candidatesWithin3km: eligible.filter((p) => nearestKm(p) <= FACILITY_COMPANION_MAX_KM).length,
          nearestRestaurantKm: nearest === null ? null : Math.round(nearest * 10) / 10,
          donorDays: days.filter((d) => d !== day && d.filter(isRestaurantStop).length >= 2).length,
          poolSize: list.length,
          eligible: eligible.length,
          ...(failStatus ? { fetchFailed: true, failStatus } : {}),
          excluded: {
            notFood: list.filter((p) => !isFoodPlace(p)).length,
            korean: list.filter((p) => isFoodPlace(p) && !!opts?.overseas && isKoreanRestaurant(p)).length,
            cafe: list.filter((p) => isFoodPlace(p) && isCafePlace(p)).length,
            inCourse: list.filter((p) => isFoodPlace(p) && (isAlreadyInCourse(p, all) || all.some((o) => isDuplicateStop(o, p as FinalStop, region)))).length,
          },
        });
        // 시설 날은 식사 0끼로 두지 않고 "시설 안 식당 이용"으로 표시한다(코스 페이지 머리 한 줄).
        if (facility) diag.facilityMealDays.push(dayIdx + 1);
      }
      console.log(`[day-meals] region=${region} day=${dayIdx + 1} action=none reason=no-candidate candidates=${list.length} eligible=${eligible.length} (식당 후보 없음 또는 한도·검색 실패)`);
      continue;
    }
    let overflow = false;
    if (day.length >= CITY_DAY_MAX && !facility) {
      const sights = day.filter(isDaySight);
      const removable = sights.filter((x) => x.slotKey !== "landmark-anchor" && !matchesRequiredLandmark(region, x.name ?? ""));
      const victim = sights.length > 2 ? removable.sort((a, b) => popularity(a) - popularity(b))[0] : undefined;
      if (victim) {
        day.splice(day.indexOf(victim), 1);
      } else if (removable.length === 0) {
        // 뺄 비앵커·비사전 명소가 하나도 없다 — 대표 명소는 지키고 한도를 1곳 넘겨(6곳) 식당을 넣는다.
        overflow = true;
      } else {
        console.log(`[day-meals] region=${region} day=${dayIdx + 1} action=skip-full reason=few-sights`);
        diag?.gaps.push({ day: dayIdx + 1, facility: false, candidatesWithin3km: 0, nearestRestaurantKm: null, donorDays: 0, poolSize: list.length, eligible: eligible.length, reason: "full-few-sights" });
        continue;
      }
    }
    if (relaxed) {
      // 인접 스팟 사이 중 우회가 가장 적은 자리
      let bestAt = day.length;
      let bestCost = Infinity;
      for (let i = 0; i <= day.length; i++) {
        const prev = day[i - 1];
        const next = day[i];
        const cost = prev && next ? haversineKm(prev, pick) + haversineKm(pick, next) - haversineKm(prev, next) : haversineKm((prev ?? next)!, pick);
        if (cost < bestCost) {
          bestCost = cost;
          bestAt = i;
        }
      }
      day.splice(bestAt, 0, areaStop(pick, "restaurant", 0));
    } else {
      day.push(areaStop(pick, "restaurant", facility ? 1 : 0));
    }
    console.log(`[day-meals] region=${region} day=${dayIdx + 1} action=added name=${pick.name}${facility ? " (facility-dinner)" : ""}${relaxed ? " (relaxed-near-spot)" : ""}${overflow ? " (over-limit-6)" : ""}`);
  }
  return days;
}

/**
 * 식당 검색 중심 — 보통은 하루 스팟의 무게중심. 섬+본섬 날처럼 무게중심이 바다 한가운데(어느 스팟과도 maxKm/2 보다 멀다)면 검색 반경 안에 식당이 없으므로
 * 무게중심에 가장 가까운 스팟 위치를 쓴다. 무게중심이 스팟 근처인 날은 기존 그대로(캐시 키 불변).
 */
export function mealSearchCenter(day: FinalStop[], maxKm: number): { lat: number; lng: number } {
  const c = centroidOf(day);
  const nearest = [...day].sort((a, b) => haversineKm(a, c) - haversineKm(b, c))[0];
  return nearest && haversineKm(nearest, c) > maxKm / 2 ? { lat: nearest.lat, lng: nearest.lng } : c;
}

/** ensureDayMeals 진단 — 식사를 못 채운 날의 이유(숫자만)와 "시설 안 식사"로 표시한 날(1-기반). */
export interface MealGapReason {
  day: number;
  facility: boolean;
  candidatesWithin3km: number;
  nearestRestaurantKm: number | null;
  donorDays: number;
  /** 받아 둔 식당 후보 수(공유 풀) · 걸러낸 이유별 수 — 국내·해외 공통 진단(작업지시서 2026-12-09). */
  poolSize?: number;
  eligible?: number;
  excluded?: { notFood: number; korean: number; cafe: number; inCourse: number };
  /** 후보 문제가 아니라 자리 문제로 못 넣은 경우("full-few-sights": 하루가 가득인데 뺄 명소가 2곳 이하). */
  reason?: string;
  /** 식사 보강 검색(fetchArea)이 실패(한도·페이싱 503 등)했는지 — 작업지시서 2026-12-21. */
  fetchFailed?: boolean;
  /** 분류 문자열만("paced"·"status-500"·"exception") — 응답 본문·키는 싣지 않는다. */
  failStatus?: string;
}
export interface MealDiag {
  gaps: MealGapReason[];
  facilityMealDays: number[];
}

const HANGUL_MEAL_SWAP_KM = 2;

/** 같은 자리(2km 안)에서 바꿀 수 있는 한글 이름 식당 후보 — 이미 받은 풀만 쓴다(추가 호출 없음). */
export function findHangulMealAlternative(stop: FinalStop, pool: readonly Place[], all: readonly FinalStop[], region: string): Place | undefined {
  return pool
    .filter((p) => {
      if (isLatinOnlyName(p.name)) return false;
      const food = isEatingPlaceType((p.category ?? "").toLowerCase()) || liveCategoryBucket(p.category ?? "") === "음식점" || courseSpotCategory({ category: p.category ?? "", name: p.name ?? "" }) === "음식점";
      if (!food || isCafePlace(p) || isKoreanRestaurant(p) || isLodging(p)) return false;
      if (haversineKm(stop, p) > HANGUL_MEAL_SWAP_KM) return false;
      return !isAlreadyInCourse(p, [...all]) && !all.some((o) => isDuplicateStop(o, p as FinalStop, region));
    })
    .sort((a, b) => haversineKm(stop, a) - haversineKm(stop, b) || popularityOf(b) - popularityOf(a))[0];
}

/**
 * 해외 코스 — 처음 고르기 등 어느 단계에서 들어왔든 한글이 하나도 없는 식당(영문·한자만)을, 같은 자리(2km)에 한글 이름 후보가 있으면 그 후보로 바꾼다.
 * 한글 후보가 없으면 그대로 둔다(식사 0끼 방지). 슬롯(점심/저녁)은 그대로 이어받는다.
 */
export function preferHangulMeals(dayGroups: FinalStop[][], pool: readonly Place[], region: string): FinalStop[][] {
  const days = dayGroups.map((d) => [...d]);
  for (const day of days) {
    day.forEach((s, i) => {
      if (!isRestaurantStop(s) || !isLatinOnlyName(s.name) || isDayFacility(s)) return;
      const alt = findHangulMealAlternative(s, pool, days.flat(), region);
      if (alt) day[i] = { ...alt, slotKey: s.slotKey, slotLabel: s.slotLabel, hour: s.hour, meal: true } as FinalStop;
    });
  }
  return days;
}

function areaStop(p: Place, kind: "attraction" | "restaurant" | "cafe", restaurantsInDay: number): FinalStop {
  if (kind === "restaurant") {
    const dinner = restaurantsInDay >= 1;
    return { ...p, slotKey: dinner ? "dinner" : "lunch", slotLabel: dinner ? "저녁" : "점심", hour: dinner ? 19 : 12, meal: true } as FinalStop;
  }
  if (kind === "cafe") return { ...p, slotKey: "cafe", slotLabel: "카페", hour: 16, meal: false } as FinalStop;
  return { ...p, slotKey: "pm-sight", slotLabel: "오후 명소", hour: 14, meal: false } as FinalStop;
}

/**
 * 이름 사전이 있는 국내 지역의 날 배정 — 작업지시서 2026-10-29 "#342 검증" §2①③④. 앵커(대표 명소)를 먼저 일수 개 군집(좌표, 하루 한도 maxKm)으로 나눠 군집마다 날을 주고,
 * 나머지 스팟(식당 포함)을 가장 가까운 군집(날)에 채운 뒤 하루가 4곳 미만이면 후보 풀에서 그 날 권역(한도 안)의 명소로 채운다. 앵커도 하루 한도를 지킨다(한 군집 앵커가
 * 4곳을 넘으면 가까운 날로 넘김). 우도처럼 배로 가는 섬이 있는 날은 섬 + 가까운 명소 1 + 식사 1(최대 3곳)이다. 종일시설이 있는 날은 건드리지 않고 그 시설의 날로 둔다.
 */
export function assignDaysByAnchorClusters(
  dayStops: FinalStop[][],
  anchors: FinalStop[],
  region: string,
  maxKm: number,
  fillPool: readonly Place[] = [],
  opts: { isLandmark?: (s: { name?: string }) => boolean; forceSplit?: boolean } = {},
): FinalStop[][] {
  const isCore = opts.isLandmark ?? ((s: { name?: string }) => matchesRequiredLandmark(region, s.name ?? ""));
  const k = dayStops.length;
  const flat = dayStops.flat();
  const facilityDays = dayStops.filter((d) => d.some(isDayFacility));
  const free = flat.filter((s) => !facilityDays.some((d) => d.includes(s)));
  // 핵심 대표 명소(이름 사전/추적 대상)만 군집의 뼈대가 된다. 이미 코스에 있던 핵심 명소는 앵커 표시를 달아 이후 단계(상한·정리)에서 보호한다. 핵심이 아닌 앵커(보문관광단지 등)는 일반 스팟처럼 가까운 날에만 붙는다.
  const existingAnchors = free.filter((s) => isCore(s)).map((s) => ({ orig: s, marked: { ...s, slotKey: "landmark-anchor" } as FinalStop }));
  const anchorSet = new Set<FinalStop>([...existingAnchors.map((e) => e.marked), ...anchors.filter((a) => isCore(a) && !existingAnchors.some((e) => e.orig.id === a.id))]);
  const allAnchors = [...anchorSet].filter((a) => !isDayFacility(a));
  const swapped = new Set(existingAnchors.map((e) => e.orig));
  const others = [...free.filter((s) => !swapped.has(s)), ...anchors.filter((a) => !isCore(a) && !free.some((f) => f.id === a.id))];
  const clusterCount = Math.max(1, k - facilityDays.length);
  if (allAnchors.length === 0 || clusterCount < 2) return dayStops;
  // 1) 앵커를 farthest-point 시드로 군집
  const clusters: FinalStop[][] = [];
  const seeds: FinalStop[] = [];
  const ordered = [...allAnchors].sort((a, b) => popularity(b) - popularity(a));
  seeds.push(ordered[0]);
  // 시드는 하루 한도(maxKm)를 넘게 떨어진 앵커만 새 군집이 된다 — 가까운 앵커(첨성대·대릉원·동궁과 월지)를 일수만큼 쪼개지 않는다.
  while (seeds.length < Math.min(clusterCount, ordered.length)) {
    const next = ordered.filter((a) => !seeds.includes(a)).sort((a, b) => Math.min(...seeds.map((sd) => haversineKm(b, sd))) - Math.min(...seeds.map((sd) => haversineKm(a, sd))))[0];
    if (!next || (!opts.forceSplit && Math.min(...seeds.map((sd) => haversineKm(next, sd))) <= maxKm)) break;
    seeds.push(next);
  }
  seeds.forEach(() => clusters.push([]));
  while (clusters.length < clusterCount) clusters.push([]); // 앵커가 없는 날도 둔다(앵커 초과분이 넘어갈 자리)
  for (const a of ordered) {
    const i = seeds.reduce((best, sd, idx) => (haversineKm(a, sd) < haversineKm(a, seeds[best]) ? idx : best), 0);
    clusters[i].push(a);
  }
  // 2) 한도·군집당 앵커 수·섬 날 제한을 지키도록 앵커를 넘긴다(가까운 날로; 못 넘기면 그대로)
  const capOf = (c: FinalStop[]) => (c.some(isFerryIsland) ? 2 : ANCHORS_PER_DAY_MAX);
  const fits = (c: FinalStop[], s: FinalStop) => c.every((o) => haversineKm(o, s) <= maxKm);
  for (let guard = 0; guard < 40; guard++) {
    const over = clusters.findIndex((c) => c.length > capOf(c) || c.some((a) => !fits(c.filter((o) => o !== a), a)));
    if (over < 0) break;
    const c = clusters[over];
    const candidates = [...c].sort((a, b) => c.reduce((n, o) => n + haversineKm(b, o), 0) - c.reduce((n, o) => n + haversineKm(a, o), 0));
    let moved = false;
    for (const a of candidates) {
      const target = clusters.filter((t, i) => i !== over && t.length < capOf([...t, a]) && fits(t, a)).sort((x, y) => haversineKm(a, centroidOf(x.length ? x : [a])) - haversineKm(a, centroidOf(y.length ? y : [a])))[0];
      if (target) {
        c.splice(c.indexOf(a), 1);
        target.push(a);
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }
  // 앵커가 없는 날에는 나머지 스팟 중 기존 군집에서 가장 먼(하루 한도의 절반 넘게) 비식사 스팟 하나를 씨앗으로 둔다 — 보문관광단지·경주월드처럼 시내와 떨어진 곳이 자기 날을 갖게(작업지시서 §3⑦).
  const seeded = new Set<FinalStop>();
  for (const c of clusters) {
    if (c.length > 0) continue;
    const centers = clusters.filter((x) => x.length > 0).map((x) => centroidOf(x));
    if (centers.length === 0) break;
    const cand = others
      .filter((o) => !o.meal && !seeded.has(o))
      .map((o) => ({ o, d: Math.min(...centers.map((ct) => haversineKm(o, ct))) }))
      .sort((a, b) => b.d - a.d)[0];
    if (!cand || cand.d <= maxKm / 2) break;
    c.push(cand.o);
    seeded.add(cand.o);
  }
  // 3) 나머지 스팟을 가장 가까운 군집(날)에 — 하루 한도 안·자리(섬 날은 3곳) 있는 곳 우선
  const dayMaxOf = (c: FinalStop[]) => (c.some(isFerryIsland) ? FERRY_ISLAND_DAY_MAX : CITY_DAY_MAX);
  const leftovers: FinalStop[] = [];
  for (const s of [...others].filter((o) => !seeded.has(o)).sort((a, b) => popularity(b) - popularity(a))) {
    const scored = clusters
      // 핵심 명소가 있는 날(시내 날)에는 핵심이 아닌 스팟이 하루 한도의 절반 안일 때만 붙는다 — 시내와 6km 넘는 보문관광단지가 시내 날에 끼지 않게(작업지시서 2026-10-30 §3③)
      .map((c, i) => ({ c, i, d: c.length ? haversineKm(s, centroidOf(c)) : 1000, ok: c.length < dayMaxOf(c) && fits(c, s) && (!c.some(isCore) || c.length === 0 || haversineKm(s, centroidOf(c)) <= maxKm / 2) })) // 빈 날은 마지막 선택지
      .sort((x, y) => Number(y.ok) - Number(x.ok) || x.d - y.d);
    const best = scored[0];
    if (best && best.ok) best.c.push(s);
    else leftovers.push(s); // 갈 날이 없는 스팟은 뺀다(하루 한도를 지킨다)
  }
  // 4) 하루 4곳 미만이면 후보 풀(사전 명소 우선)에서 그 날 권역 안의 명소로 채운다 — 섬 날은 제외
  const used = new Set<string>([...clusters.flat(), ...leftovers, ...facilityDays.flat()].map((s) => s.id));
  const usedNames = [...clusters.flat(), ...facilityDays.flat()];
  for (const c of clusters) {
    if (c.some(isFerryIsland)) continue;
    while (c.length < DICT_REGION_MIN_PER_DAY) {
      const center = c.length ? centroidOf(c) : null;
      const pick = fillPool
        .filter((p) => !used.has(p.id) && !isLargeFacility(p) && !isEatingPlaceType((p.category ?? "").toLowerCase()) && !isFerryIsland(p) && !isAlreadyInCourse(p, usedNames) && (!center || fits(c, p as FinalStop)))
        .sort((a, b) => (center ? haversineKm(a, center) - haversineKm(b, center) : 0) || popularityOf(b) - popularityOf(a))[0];
      if (!pick) break;
      if (usedNames.some((u) => isDuplicateStop(u, pick as FinalStop, region))) {
        used.add(pick.id); // 이미 있는 장소의 접두어 변형 — 쓰지 않는다
        continue;
      }
      const stop: FinalStop = { ...pick, slotKey: "landmark-anchor", slotLabel: "대표 명소", hour: 14, meal: false } as FinalStop;
      c.push(stop);
      used.add(pick.id);
      usedNames.push(stop);
    }
  }
  // 종일시설 날은 그대로 두고, 군집 날을 그 사이 자리에 채운다
  const result: FinalStop[][] = [];
  let ci = 0;
  for (const d of dayStops) result.push(d.some(isDayFacility) ? d : (clusters[ci++] ?? []));
  return dedupeStopsAcrossDays(result, region);
}

/** 야경 명소(NIGHT_VIEW_NAMES)에 nightView 표시를 단다 — 하루 순서 규칙이 이를 그날 마지막 명소로 둔다(작업지시서 2026-10-30 §2①). 표시만 바꾼 새 객체를 돌려준다. */
export function markNightViewStops(dayGroups: FinalStop[][], region: string): FinalStop[][] {
  return dayGroups.map((d) => d.map((s) => (!s.meal && !s.nightView && isNightViewLandmark(region, s.name ?? "") ? { ...s, nightView: true } : s)));
}

/** 색인 코스 앵커 보고 — `/api/health` courseBuild.lastAnchorReport (마지막 재생성 1건). */
export interface AnchorReport {
  region: string;
  days: number;
  /** 추적 대상 대표 명소(이름 사전 또는 랜드마크 풀 상위 days+2 중 종일시설 제외). */
  accepted: string[];
  /** 최종 코스에 있는 것. */
  placed: string[];
  dropped: Array<{ name: string; stage: string; reason: string; nearPool?: string[] }>;
  /** 최종 코스의 날별 식사(식당) 수 — 하루 식사 최소 1 이 지켜졌는지 확인용(카페는 세지 않는다). */
  mealsPerDay?: number[];
  /** 날별 종일시설 포함 여부 — mealsPerDay 0 이 시설 날(정상)인지 식당 후보 부족인지 구분용. */
  facilityDays?: boolean[];
  /** 종일시설 날이 아닌데 식당이 0 인 날(1-기반) — 없으면 필드 자체가 없다. */
  zeroMealDays?: number[];
  /** 식사 0끼로 남은 날마다 이유(숫자만) — 후보 3km 안 개수·가장 가까운 식당 km·옮길 수 있는 다른 날 수. */
  mealGapReasons?: MealGapReason[];
  /** 단계별 장소 수·빠진 이름과 사유·채운 이름 — 최소 개수에 모자라거나 채운 코스에만(작업지시서 2026-12-21). */
  spotFlow?: SpotFlowReport;
}
export interface SpotFlowReport {
  stages: Array<{ stage: string; count: number }>;
  lost: Array<{ name: string; reason: string }>;
  filled: string[];
}

const compactLandmark = (s: string) => s.replace(/\s+/g, "").toLowerCase();
const landmarkNameMatches = (name: string, tracked: string) => {
  const a = compactLandmark(name);
  const b = compactLandmark(tracked);
  if (a.length === 0 || b.length === 0) return false;
  if (a.includes(b) || b.includes(a)) return true;
  // 작업지시서 2026-12-05 — 별칭 사전(만모 사원 ↔ 문무묘·Man Mo Temple)도 같은 장소로 본다.
  return (LANDMARK_ALIASES[tracked] ?? []).some((alias) => matchesLandmarkName(name, alias));
};

const landmarkNameMatchesDirect = (name: string, tracked: string) => {
  const a = compactLandmark(name);
  const b = compactLandmark(tracked);
  return a.length > 0 && b.length > 0 && (a.includes(b) || b.includes(a));
};

/** 사전 좌표(있는 곳만) — 진단용. 홍콩 만모 사원(문무묘). */
const LANDMARK_COORDS: Readonly<Record<string, Readonly<Record<string, { lat: number; lng: number }>>>> = {
  홍콩: { "만모 사원": { lat: 22.2841, lng: 114.1502 } },
};

/** 풀에서 사전 이름과 비슷한 후보(이름 일부 포함 또는 좌표 반경 안) 최대 3개 — not-in-landmark-pool 진단용(추가 API 호출 없음). */
export function nearPoolCandidates(pool: readonly Place[], name: string, center?: { lat: number; lng: number }, radiusKm = 0.3): string[] {
  const key = compactLandmark(name);
  const words = name.split(/\s+/).map(compactLandmark).filter((w) => w.length >= 2);
  const out: string[] = [];
  for (const c of pool) {
    const n = c.name ?? "";
    if (!n) continue;
    const cn = compactLandmark(n);
    const similar = cn.includes(key) || key.includes(cn) || words.some((w) => cn.includes(w));
    const near = center != null && typeof c.lat === "number" && typeof c.lng === "number" && haversineKm(center, c) <= radiusKm;
    if ((similar || near) && !out.includes(n)) out.push(n);
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * 대표 명소(이름 사전 또는 랜드마크 풀 상위)가 단계 사이에서 사라지는 곳을 잡는다 — 작업지시서 2026-10-29 "#343 검증" §3⑤ · 2026-10-30 §3④. 단계마다 현재 코스에 있는 추적 대상을 기록하고,
 * 이전 단계에 있었는데 지금 없으면 `[anchor-drop] name= stage= reason=` 로그와 보고(dropped)에 남긴다. finish() 가 마지막 보고를 돌려준다.
 */
export function makeLandmarkTrace(region: string, days: number = 0) {
  let tracked: string[] = [...(REQUIRED_LANDMARK_NAMES[region] ?? [])];
  let previous: string[] | null = null;
  const dropped: AnchorReport["dropped"] = [];
  let firstStage: string | null = null;
  const noted = new Set<string>();
  /** 단계가 이름을 직접 못 넣거나 뺀 사유를 기록한다(ensureMinLandmarks 가 못 넣은 경우 등). */
  const note = (name: string, stageName: string, reason: string, nearPool?: string[]) => {
    if (noted.has(name)) return;
    noted.add(name);
    dropped.push({ name, stage: stageName, reason, ...(nearPool && nearPool.length > 0 ? { nearPool } : {}) });
    console.log(`[anchor-drop] region=${region} name=${name} stage=${stageName} reason=${reason}`);
  };
  const stage = (stageName: string, names: string[], reason = "removed-by-stage") => {
    firstStage ??= stageName;
    if (tracked.length === 0) return;
    const present = tracked.filter((t) => names.some((n) => landmarkNameMatches(n, t)));
    if (previous) {
      for (const name of previous.filter((n) => !present.includes(n))) {
        note(name, stageName, reason);
      }
    }
    console.log(`[anchor-trace] region=${region} stage=${stageName} present=[${present.join(",")}] missing=[${tracked.filter((t) => !present.includes(t)).join(",")}]`);
    previous = present;
  };
  return {
    stage,
    setTracked(names: string[]) {
      tracked = [...new Set(names)];
      previous = null;
    },
    tracked: () => [...tracked],
    note,
    finish(names: string[]): AnchorReport {
      stage("final", names, "removed-before-final");
      // 불변식: 추적 대상 = 최종 코스에 있는 것 ∪ 사라진 것(사유 기록). 처음부터 코스에 없던 것(앵커로 뽑히지 못함 등)도 빠짐없이 기록한다 — 작업지시서 2026-10-30 "#348 검증" §2①.
      for (const name of tracked) {
        if (!(previous ?? []).includes(name) && !noted.has(name)) {
          note(name, firstStage ?? "never-seen", "never-present-before-first-stage(앵커로 뽑히지 않았거나 그 앞 단계에서 빠짐)");
          console.warn(`[anchor-drop] invariant: region=${region} name=${name} 는 한 번도 코스에 없었다`);
        }
      }
      return { region, days, accepted: [...tracked], placed: [...(previous ?? [])], dropped: [...dropped] };
    },
  };
}

/** 명소 풀 조회 결과 + 계측(작업지시서 2026-12-19). 예외·Places 호출 실패(503 한도·페이싱 포함)를 삼키되 사유를 분류 문자열로 남긴다 — 동작(빈 풀로 계속)은 그대로. */
export interface LandmarkPoolFetch {
  pool: Place[];
  namedFound: number;
  namedFailed: Array<{ name: string; reason: string }>;
  fetchFailed: boolean;
  failStatus?: string;
}
export async function fetchLandmarkPoolTraced(
  fetcher: (onFailure: (status: number) => void, onNamedReport: (r: { namedFound: number; namedFailed: Array<{ name: string; reason: string }> }) => void) => Promise<Place[]>,
  label: string,
  onCandidateFetchFailure?: (status: number) => void,
): Promise<LandmarkPoolFetch> {
  let status: number | null = null;
  let named = { namedFound: 0, namedFailed: [] as Array<{ name: string; reason: string }> };
  let threw = false;
  const pool = await fetcher(
    (s) => {
      status ??= s;
      onCandidateFetchFailure?.(s);
    },
    (r) => {
      named = r;
    },
  ).catch(() => {
    threw = true;
    return [] as Place[];
  });
  const fetchFailed = threw || status != null;
  const failStatus = fetchFailed ? (threw ? "exception" : status === 503 ? "paced" : `status-${status}`) : undefined;
  if (fetchFailed) console.warn(`[courseBrief] landmark-pool fetchFailed ${label} reason=${failStatus} poolSize=${pool.length}`);
  return { pool, ...named, fetchFailed, ...(failStatus ? { failStatus } : {}) };
}

/**
 * 추적 대표 명소가 코스에 최소 minCount 곳(전부 넣을 수 있으면 전부) 있도록 마지막으로 확인해 빠진 것을 넣는다 — 작업지시서 2026-10-30 §3①②. 라우팅 전 마지막 단계에서 부른다.
 * 빠진 명소는 후보 풀에서 좌표를 찾아, 하루 한도(maxKm) 안에서 가장 가까운 날(종일시설·배 섬 날 제외)에 넣고, 그날이 가득(5곳)이면 앵커·사전·식사가 아닌 가장 인기 낮은 스팟을 뺀다.
 */
export function ensureMinLandmarks(
  dayGroups: FinalStop[][],
  trackedNames: readonly string[],
  pool: readonly Place[],
  minCount: number,
  maxKm: number,
  region: string,
  onSkip?: (name: string, reason: string, nearPool?: string[]) => void,
): FinalStop[][] {
  const strict = isStrictSpanRegion(region);
  const days = dayGroups.map((d) => [...d]);
  const present = (name: string) => days.flat().some((s) => landmarkNameMatches(s.name ?? "", name));
  let have = trackedNames.filter(present).length;
  for (const name of trackedNames) {
    if (have >= Math.min(minCount, trackedNames.length)) break;
    if (present(name)) continue;
    const p = pool.find((c) => landmarkNameMatches(c.name ?? "", name) && !isLargeFacility(c));
    if (!p) {
      onSkip?.(name, "not-in-landmark-pool", nearPoolCandidates(pool, name, LANDMARK_COORDS[region]?.[name]));
      continue;
    }
    if (days.flat().some((o) => isDuplicateStop(o, p as FinalStop, region))) {
      onSkip?.(name, "duplicate-of-existing-stop");
      continue;
    }
    // 별칭으로만 맞은 이름(문무묘 등)은 화면에 사전 이름으로 표시한다.
    const aliasOnly = !landmarkNameMatchesDirect(p.name ?? "", name);
    const stop = { ...p, ...(aliasOnly ? { name } : {}), slotKey: "landmark-anchor", slotLabel: "대표 명소", hour: 14, meal: false } as FinalStop;
    const open = days.filter((d) => !d.some(isDayFacility) && !d.some(isFerryIsland));
    const near = open.filter((d) => d.length === 0 || d.every((o) => haversineKm(o, stop) <= maxKm));
    // 엄격 지역(제주)은 한도 안의 날이 없으면 넣지 않는다 — 가까운 날로 억지로 넣어 하루 폭이 15km 를 넘기던 문제(작업지시서 2026-11-26).
    if (strict && near.length === 0) {
      onSkip?.(name, "no-day-within-span-limit");
      continue;
    }
    const target = (near.length > 0 ? near : open).sort((a, b) => haversineKm(stop, centroidOf(a.length ? a : [stop])) - haversineKm(stop, centroidOf(b.length ? b : [stop])))[0];
    if (!target) {
      onSkip?.(name, "no-open-day");
      continue;
    }
    if (target.length >= CITY_DAY_MAX) {
      const tracked = (s: FinalStop) => trackedNames.some((t) => landmarkNameMatches(s.name ?? "", t));
      // 가득 찬 날: 앵커·추적 명소가 아닌 인기 낮은 명소를 먼저, 없으면 식당이 2곳 이상일 때 인기 낮은 식당 1곳을 뺀다(식당은 최소 1 유지).
      const sightVictim = target.filter((s) => s.slotKey !== "landmark-anchor" && !s.meal && !tracked(s)).sort((a, b) => popularity(a) - popularity(b))[0];
      const meals = target.filter(isRestaurantStop);
      const victim = sightVictim ?? (meals.length >= 2 ? [...meals].sort((a, b) => popularity(a) - popularity(b))[0] : undefined);
      if (!victim) {
        onSkip?.(name, "day-full-no-removable-stop");
        continue;
      }
      target.splice(target.indexOf(victim), 1);
    }
    target.push(stop);
    have += 1;
  }
  return days;
}

/** 총 개수 채우기가 한 번에 시도하는 "경로 없음" 실패 상한(작업지시서 2026-12-21) — 이 횟수까지만 다음 후보를 본다. */
export const SHORTFALL_FILL_MAX_ROUTE_FAILURES = 2;

/**
 * 색인 코스가 모든 정리·라우팅 뒤에도 최소 개수(minViable)에 모자랄 때 채울 장소 1곳을 고른다 — 작업지시서 2026-12-21(다낭 3박4일 11<12).
 * 후보는 이번 생성에서 이미 받은 것만(호출부가 명소 풀 → 처음 생성한 스팟 순으로 넘긴다). 새 검색·LLM 호출 없음. 기존 규칙 그대로:
 * 같은 곳·같은 단지 중복 금지, 하루 카페 1·식당 2 상한, 종일시설·배 섬 날에는 넣지 않음, 그날 다른 장소 모두와 maxKm 이내,
 * 해외 한식당·숙소·투어업체 제외, 하루 CITY_DAY_MAX 곳 상한. 장소가 가장 적은 날부터. 맞는 후보·날이 없으면 null(억지로 채우지 않는다).
 */
export function pickShortfallStop(
  dayGroups: readonly (readonly FinalStop[])[],
  candidates: readonly Place[],
  exclude: ReadonlySet<string>,
  maxKm: number,
  region: string,
  overseas: boolean,
): { dayIdx: number; stop: FinalStop } | null {
  const all = dayGroups.flat();
  for (const c of candidates) {
    if (exclude.has(c.id)) continue;
    if (isLodging(c) || isTravelAgency(c) || isDayFacility(c as FinalStop)) continue;
    const food = isFoodPlace(c);
    const cafe = food && isCafePlace(c);
    if (food && overseas && isKoreanRestaurant(c)) continue;
    const base = c as Partial<FinalStop>;
    const stop = { ...c, slotKey: base.slotKey ?? (food ? "lunch" : "landmark-fill"), slotLabel: base.slotLabel ?? (food ? "점심" : "추가 명소"), hour: base.hour ?? (food ? 12 : 14), meal: food && !cafe } as FinalStop;
    if (!food && (isLargeFacility(c) || isBoatTripStop(stop) || !isSightStop(stop) || courseSpotCategory({ category: c.category ?? "", name: c.name ?? "" }) === "숙소")) continue;
    if (isAlreadyInCourse(c, all) || all.some((o) => isDuplicateStop(o, stop, region))) continue;
    const days = dayGroups
      .map((d, dayIdx) => ({ d, dayIdx }))
      .filter(({ d }) => d.length > 0 && d.length < CITY_DAY_MAX && !d.some(isDayFacility) && !d.some(isFerryIsland) && d.every((o) => haversineKm(o, stop) <= maxKm))
      .filter(({ d }) => (cafe ? d.filter((s) => !s.meal && isCafeStop(s)).length < 1 : true) && (stop.meal ? d.filter(isRestaurantStop).length < DAY_MAX_RESTAURANTS : true))
      .sort((a, b) => a.d.length - b.d.length || haversineKm(stop, centroidOf([...a.d])) - haversineKm(stop, centroidOf([...b.d])));
    for (const { d, dayIdx } of days) {
      // 같은 단지·사전 부분 지점(왓아룬 조망 골목 등)이면 마지막 정리에서 다시 빠질 곳 — 미리 걸러 헛수고를 줄인다.
      const kept = dedupeFinalDayGroupsByDictionary([[...d, stop]], region)[0];
      if (!kept.includes(stop)) continue;
      return { dayIdx, stop };
    }
  }
  return null;
}

/** 하루 한도를 못 지키면 대표 명소라도 뺄 만큼 한도를 엄격히 지키는 지역 — 작업지시서 2026-11-26 "제주 하루 span". 그 밖의 지역은 기존 동작 그대로. */
export function isStrictSpanRegion(region: string | undefined): boolean {
  return region === "제주";
}

/** 하루 안 스팟 간 최대 직선거리(km). */
export function daySpanKm(stops: readonly GeoPoint[]): number {
  let m = 0;
  for (let i = 0; i < stops.length; i++) for (let j = i + 1; j < stops.length; j++) m = Math.max(m, haversineKm(stops[i], stops[j]));
  return m;
}

/** 하루 한도(maxKm)를 넘는 날을 `[day-span]` 로그로 남긴다(지역·일차·km). 넘는 날 수를 돌려준다. */
export function logDaySpan(region: string, dayGroups: readonly (readonly FinalStop[])[], maxKm: number): number {
  let over = 0;
  dayGroups.forEach((d, i) => {
    if (d.some(isDayFacility)) return;
    const km = daySpanKm(d);
    if (km > maxKm + 1e-9) {
      over += 1;
      console.warn(`[day-span] region=${region} day=${i + 1} km=${km.toFixed(1)} limit=${maxKm} stops=[${d.map((x) => x.name).join(" → ")}]`);
    }
  });
  return over;
}

/** 국내 하루 스팟 간 최대 직선거리(km) — 작업지시서 2026-10-29 §2④. 제주는 섬이 넓어 15km. */
export function daySpreadLimitKm(region: string): number {
  return region === "제주" ? 15 : 8;
}

/**
 * 하루 안의 두 스팟이 maxKm 를 넘지 않게 한다 — 가장 멀리 떨어진 스팟(다른 스팟들과의 거리 합이 큰 것)을, 그 스팟과 모두 maxKm 안에 있는 다른 날로 옮기고(자리: CITY_DAY_MAX 미만),
 * 갈 날이 없으면 대표 명소 앵커·배 여행 묶음이 아닐 때 총량이 minTotal 이상인 경우에만 뺀다. 종일시설 날은 건드리지 않는다. 시 전역 지그재그(영도→광안리→서면→온천장)를 권역별 날로 가른다.
 */
export function enforceDayCompactness(dayGroups: FinalStop[][], maxKm: number, minTotal: number = 0, region?: string): FinalStop[][] {
  const days = dayGroups.map((d) => [...d]);
  const eligible = (d: FinalStop[]) => !d.some(isDayFacility);
  const spread = (d: FinalStop[]) => d.reduce((m, a) => d.reduce((n, b) => Math.max(n, haversineKm(a, b)), m), 0);
  let total = days.reduce((n, d) => n + d.length, 0);
  for (let guard = 0; guard < 60; guard++) {
    const idx = days.findIndex((d) => eligible(d) && spread(d) > maxKm);
    if (idx < 0) break;
    const day = days[idx];
    const ranked = day.map((s) => ({ s, sum: day.reduce((n, o) => n + haversineKm(s, o), 0) })).sort((a, b) => b.sum - a.sum);
    let handled = false;
    for (const { s: out } of ranked) {
      const target = days
        .filter((d, i) => i !== idx && eligible(d) && d.length < CITY_DAY_MAX && d.every((o) => haversineKm(o, out) <= maxKm))
        .sort((a, b) => haversineKm(out, centroidOf(a.length > 0 ? a : [out])) - haversineKm(out, centroidOf(b.length > 0 ? b : [out])))[0];
      if (target) {
        day.splice(day.indexOf(out), 1);
        target.push(out);
        handled = true;
        break;
      }
      if (out.slotKey !== "landmark-anchor" && !(region && matchesRequiredLandmark(region, out.name ?? "")) && !isBoatTripStop(out) && total - 1 >= minTotal) {
        day.splice(day.indexOf(out), 1);
        total -= 1;
        handled = true;
        break;
      }
    }
    // 작업지시서 2026-11-26 "제주 하루 span" §2 — 옮길 날도 없고 뺄 수 있는 일반 스팟도 없으면(남은 게 전부 앵커·사전 명소) 예전엔 여기서 멈춰 한도 초과(오설록~용두암 31km)가 그대로 남았다.
    // 엄격 지역은 배 여행 묶음이 아닌 명소 중 "뺐을 때 하루 폭이 가장 크게 줄고(같으면 인기 낮은)" 것을 뺀다. 하루 2곳은 남기고 총량 minTotal 은 지킨다.
    if (!handled && isStrictSpanRegion(region) && day.length > 2 && total - 1 >= minTotal) {
      const without = (s: FinalStop) => daySpanKm(day.filter((o) => o !== s));
      const victim = day
        .filter((s) => !isBoatTripStop(s) && !s.meal)
        .sort((a, b) => without(a) - without(b) || popularity(a) - popularity(b))[0];
      if (victim && without(victim) < spread(day)) {
        console.log(`[day-span] region=${region} day=${idx + 1} 한도 ${maxKm}km 초과(${spread(day).toFixed(1)}km) — 옮길 날이 없어 ${victim.name} 제외`);
        day.splice(day.indexOf(victim), 1);
        total -= 1;
        handled = true;
      }
    }
    if (!handled) {
      if (isStrictSpanRegion(region)) console.warn(`[day-span] region=${region} day=${idx + 1} km=${spread(day).toFixed(1)} limit=${maxKm} — 옮기거나 뺄 스팟이 없어 한도 초과로 남김`);
      break;
    }
  }
  return days;
}

/**
 * 작업지시서 2026-09-29 "#277 검증" §3-② — 휴양형 activity/relax
 * 슬롯이 category 제한 없이 검색해(작업지시서 2026-09-28 §3), 스파를
 * 갖춘 호텔 자체가 "스파 마사지" 검색에 걸리는 사례(세부 d5 "웰컴
 * 호텔")가 생겼다. 숙소는 리조트 앵커 하나(예: 샹그릴라 막탄 세부)만
 * 남기고 나머지는 뺀다 — 대체하지 않는다(다른 캡 함수와 같은 원칙).
 * 코스 전체 총량 캡이라 capResortSpaSpotsTotal과 같은 자리(재배치
 * 이전)에서 부른다 — "리조트 앵커"라는 개념 자체가 날짜와 무관하다.
 */
export function capLodgingToOne(dayStops: FinalStop[][]): FinalStop[][] {
  const all = dayStops.flat().filter(isLodging);
  if (all.length <= 1) return dayStops;
  const keepId = [...all].sort((a, b) => popularity(b) - popularity(a))[0].id;
  const dropIds = new Set(all.filter((s) => s.id !== keepId).map((s) => s.id));
  return dayStops.map((stops) => stops.filter((s) => !dropIds.has(s.id)));
}

/**
 * 작업지시서 2026-09-29 "#277 검증" §3-① — 휴양형도 하루 최소 2곳은
 * 있어야 "하루"가 성립한다(실측: 스파 1곳뿐인 날, 작은 동물원 1곳뿐인
 * 날). 새 후보를 검색하지 않고 이미 확보한 스팟만 재배치한다 — 스팟이
 * 3곳 이상(옮겨도 2곳 이상 남는) 날 중 가장 여유로운 날에서, 식사가
 * 아닌 스팟 중 가장 인기 낮은 것을 옮긴다. reallocateStopsByDay(지리적
 * 재배치)·capResortSpaSpotsPerDay(하루 스파 상한) *이후*에 불러야 한다
 * — 그 전에 부르면 이후 단계가 다시 분포를 흐트러뜨릴 수 있다.
 *
 * 스팟 총량 자체가 부족하면(예: 하루 이상이 도저히 2곳을 못 채움) 일부
 * 날은 여전히 1곳으로 남을 수 있다 — 새로 만들어내지 않는다는 원칙상
 * 이 함수가 보장할 수 있는 건 "가진 걸 최대한 고르게 나누는 것"까지다.
 */
export function redistributeThinResortDays(dayGroups: FinalStop[][]): FinalStop[][] {
  const result = dayGroups.map((stops) => [...stops]);
  for (const recipient of result) {
    if (recipient.length >= 2) continue;
    // 작업지시서 2026-09-29 "#286 검증" §2 — 가장 여유로운 날 *하나*만 보고
    // 옮길 게 없으면 포기하던 것이 코타키나발루 3일차가 1곳으로 남은 실제
    // 원인이었다(1일차: 해변[유일한 볼거리]·식당·식당이라 옮길 스팟이
    // 없었는데, 옮길 수 있는 스파가 있는 2일차는 아예 보지 않았다). 후보
    // donor를 여유 순으로 전부 훑어 옮길 스팟이 있는 첫 날에서 옮긴다.
    const donors = result.filter((d) => d !== recipient && d.length > 2).sort((a, b) => b.length - a.length);
    for (const donor of donors) {
      // 식사는 옮기지 않고, 섬·선착장도 옮기지 않는다 — "선착장 → 배 → 섬"이
      // 한 묶음이라 하나만 다른 날로 가면 식당에서 배를 타던 v18 문제가
      // 되살아난다(작업지시서 2026-09-29 "#283 검증" §2). 그날의 유일한
      // 볼거리도 옮기지 않는다("#284 검증" §3 — 옮기면 그날이 스파·식당뿐이
      // 된다).
      const donorSightCount = donor.filter(isSightStop).length;
      const movableIdx = donor.reduce<number[]>(
        (acc, s, idx) => (!s.meal && !isBoatTripStop(s) && !(isSightStop(s) && donorSightCount <= 1) ? [...acc, idx] : acc),
        [],
      );
      if (movableIdx.length === 0) continue;
      const pickIdx = movableIdx.reduce((best, idx) => (popularity(donor[idx]) < popularity(donor[best]) ? idx : best));
      const [moved] = donor.splice(pickIdx, 1);
      recipient.push(moved);
      break;
    }
  }
  return result;
}

/**
 * 작업지시서 2026-09-29 "#284 검증" §3 — 볼거리가 하나도 없는 날(식당·스파뿐)
 * 마다, 볼거리가 2곳 이상인 날(옮겨도 1곳 이상 남는 날)에서 볼거리 1곳을
 * 옮긴다(식사·섬·선착장은 옮기지 않는다, 가장 인기 낮은 볼거리부터).
 * "후보가 있으면"이라는 지시서 조건 그대로, 옮길 볼거리가 없으면 그날은
 * 그대로 둔다 — 새 후보는 여기서 찾지 않는다(휴양형 앵커 단계가 볼거리 없는
 * 날을 먼저 채우는 쪽을 맡는다, placeResortAnchors).
 */
export function balanceSightsAcrossDays(dayGroups: FinalStop[][], maxSpanKm?: number): FinalStop[][] {
  const result = dayGroups.map((stops) => [...stops]);
  for (const recipient of result) {
    if (recipient.some(isSightStop)) continue;
    // redistributeThinResortDays와 같은 이유(작업지시서 2026-09-29 "#286 검증"
    // §2) — 후보 donor를 볼거리 많은 순으로 전부 훑어 옮길 볼거리가 있는
    // 첫 날에서 옮긴다.
    const donors = result
      .filter((d) => d !== recipient && d.filter(isSightStop).length >= 2)
      .sort((a, b) => b.filter(isSightStop).length - a.filter(isSightStop).length);
    for (const donor of donors) {
      const movableIdx = donor.reduce<number[]>(
        (acc, s, idx) =>
          isSightStop(s) && !isBoatTripStop(s) && !isDayFacility(s) && s.slotKey !== "landmark-anchor" && (maxSpanKm == null || recipient.every((o) => haversineKm(o, s) <= maxSpanKm)) ? [...acc, idx] : acc,
        [],
      );
      if (movableIdx.length === 0) continue;
      const pickIdx = movableIdx.reduce((best, idx) => (popularity(donor[idx]) < popularity(donor[best]) ? idx : best));
      const [moved] = donor.splice(pickIdx, 1);
      recipient.splice(0, recipient.length, ...insertBeforeDinner(recipient, moved));
      break;
    }
  }
  return result;
}

/** 하루 최소 2곳(redistributeThinResortDays) + 하루 볼거리 최소 1곳(balanceSightsAcrossDays). 라우팅 전·후 두 곳에서 같은 순서로 쓴다. */
function rebalanceResortDays(dayGroups: FinalStop[][]): FinalStop[][] {
  return balanceSightsAcrossDays(redistributeThinResortDays(dayGroups));
}

// 작업지시서 2026-09-30 "도시형 코스가 앞 이틀에 몰립니다 (시드니 6·6·1·1·1)"
// §2 — 도시형 하루 상한과 하루 최소. 종일시설(동물원·아쿠아리움·테마파크)
// 날은 "시설 하나만"(FACILITY_DAY_SIZE)이던 규칙이 시드니 5일에서 시설 3곳 =
// 하루 1곳짜리 날 3개를 만들었다 — 시설 날에도 가까운 동반 스팟을 최대
// 2곳까지 허용한다(시설 + 동반 2 = 3곳). 시설 자체는 절대 옮기지 않는다.
const CITY_DAY_MIN = 2;
const CITY_DAY_MAX = 5;
const CITY_FACILITY_DAY_MAX = 3;
const CITY_FACILITY_COMPANIONS = CITY_FACILITY_DAY_MAX - 1;
const CITY_REBALANCE_MAX_KM = 15; // 받는 날 중심에서 이 이상 먼 스팟은 옮기지 않는다(지리 클러스터 유지)

/**
 * 도시형 하루 스팟 수 재배분 — 작업지시서 2026-09-30 "도시형 코스가 앞
 * 이틀에 몰립니다" §2. reallocateStopsByDay는 지리 클러스터로 날을 나누기
 * 때문에 종일시설이 있으면 그 날들이 1곳으로 남고 나머지가 앞 날들에
 * 6·6으로 몰렸다(시드니 5일 6·6·1·1·1 → AutoPipeline이 "부족"으로 보고
 * 5일을 2일로 강등). 휴양형 redistributeThinResortDays와 같은 방식(큰 날부터
 * 기증일을 전부 순회 — #287)으로, 스팟이 가장 적은 날 ↔ 가장 많은 날 사이
 * 차이가 2 이상이면 한 곳씩 옮긴다. 하루 최대 5곳(시설 날 3곳), 하루 최소
 * 2곳(후보가 있으면).
 *
 * 무엇을 옮길지: 식사가 아니고 종일시설이 아닌 스팟 중, 받는 날 중심까지의
 * 거리 − 기증일 안에서 가장 가까운 이웃까지의 거리 가 가장 작은 것 — 즉 "받는 날에
 * 가깝고 기증일에서는 이미 외따로 있는" 스팟을 우선해 도보권 묶음을 깨지
 * 않는다. 받는 날 중심에서 CITY_REBALANCE_MAX_KM 넘게 먼 스팟은 옮기지
 * 않는다. 기증일은 항상 CITY_DAY_MIN(2)곳을 남긴다. 각 이동은 표 제곱합을
 * 줄이므로 반드시 끝난다. 바뀐 날만 최근접 이웃 순으로 다시 정렬한다.
 */
export function rebalanceCityDays(dayGroups: FinalStop[][], maxSpanKm?: number): FinalStop[][] {
  const moved = moveCityStops(dayGroups, maxSpanKm);
  // 작업지시서 2026-09-30 "#290 검증" §2 — 재배분은 스팟을 "옮기기만" 해야
  // 한다. 총합이나 구성이 달라지면 결과를 버리고 입력을 그대로 돌려준다
  // (스팟을 조용히 잃는 것보다 재배분을 포기하는 쪽이 안전하다).
  const ids = (groups: FinalStop[][]) => groups.flat().map((s) => s.id).sort().join("|");
  if (moved.flat().length !== dayGroups.flat().length || ids(moved) !== ids(dayGroups)) {
    console.error(`[courseBrief] rebalanceCityDays 총합 불변 위반 — 입력 ${dayGroups.flat().length}곳 → ${moved.flat().length}곳, 재배분을 취소합니다`);
    return dayGroups;
  }
  return moved;
}

const CAFE_PATTERN = /cafe|coffee|bakery|dessert|카페|커피|베이커리|디저트/i;
function isCafeStop(s: FinalStop): boolean {
  return CAFE_PATTERN.test(s.category ?? "") || CAFE_PATTERN.test(s.slotKey ?? "");
}

interface DayCapOptions {
  dayMax: number;
  facilityDayMax: number;
  /** 코스 전체에 해변이 1곳뿐이면 그 해변은 빼지 않는다(휴양형 "해변 최소 1곳"). */
  keepLastBeach?: boolean;
}

/**
 * 하루 최대치를 넘는 날에서 스팟을 뺀다 — 작업지시서 2026-09-30 "#290 검증" §4,
 * 2026-10-01 "#291 검증" §2, 2026-10-06 "#293 검증" §3. rebalanceCityDays는
 * 차이 ≥2일 때 먼저 옮기므로(= "버리기 전에 옆 날로 옮기기") 받을 자리가 없는
 * 분포만 여기까지 온다.
 *
 * 처음엔 "같은 날 가장 외딴 스팟"을 뺐는데, 대표 명소는 대개 식당 묶음에서 떨어져 있어
 * 경복궁·오페라 하우스·하버 브리지가 먼저 잘렸다(#291 실측). 제외 우선순위:
 *   0) 숙소(코스 중간에 넣을 이유가 없다 — 세부 d6 "웰컴 호텔")
 *   1) 같은 날 식사가 2곳 이상이면 리뷰가 가장 적은 식사
 *   2) 카페
 *   3) 일반 스팟 — 그날 인기(평점×리뷰) 상위 2곳은 지킨다. 그중 인기가 가장 낮은 것
 * 절대 빼지 않는다: 대표 명소 앵커(slotKey landmark-anchor)·선착장/섬·종일시설
 * (그리고 keepLastBeach면 코스 유일의 해변). 뺄 수 있는 게 없으면 상한을 넘긴 채 둔다
 * (명소를 자르느니 6곳이 낫다). 총량 minTotal 아래로는 내려가지 않는다.
 */
function capDaySizes(dayGroups: FinalStop[][], minTotal: number, opts: DayCapOptions): { days: FinalStop[][]; trimmed: FinalStop[] } {
  const result = dayGroups.map((d) => [...d]);
  const trimmed: FinalStop[] = [];
  const capOf = (day: FinalStop[]) => (day.some(isDayFacility) ? opts.facilityDayMax : opts.dayMax);
  for (;;) {
    if (result.flat().length <= minTotal) break;
    const beachCount = result.flat().filter(isBeach).length;
    const isProtected = (s: FinalStop) =>
      s.slotKey === "landmark-anchor" || isBoatTripStop(s) || isDayFacility(s) || (opts.keepLastBeach === true && beachCount <= 1 && isBeach(s));
    const pickRemovable = (day: FinalStop[]): number => {
      const lowest = (idxs: number[], key: (s: FinalStop) => number) => idxs.reduce((best, i) => (best < 0 || key(day[i]) < key(day[best]) ? i : best), -1);
      const all = day.map((_, i) => i).filter((i) => !isProtected(day[i]));
      const lodging = all.filter((i) => isLodging(day[i]));
      if (lodging.length > 0) return lowest(lodging, popularity);
      const meals = all.filter((i) => day[i].meal);
      if (meals.length >= 2) return lowest(meals, popularity);
      const cafes = all.filter((i) => !day[i].meal && isCafeStop(day[i]));
      if (cafes.length > 0) return lowest(cafes, popularity);
      const regular = all.filter((i) => !day[i].meal);
      const keep = new Set([...regular].sort((a, b) => popularity(day[b]) - popularity(day[a])).slice(0, 2));
      return lowest(regular.filter((i) => !keep.has(i)), popularity);
    };
    let removed = false;
    // 가장 많이 넘친 날부터, 뺄 수 있는 스팟이 있는 날을 찾는다(없는 날은 상한을 넘긴 채 둔다).
    const overDays = result.map((day, i) => ({ i, over: day.length - capOf(day) })).filter((d) => d.over > 0).sort((a, b) => b.over - a.over);
    for (const { i } of overDays) {
      const idx = pickRemovable(result[i]);
      if (idx < 0) continue;
      trimmed.push(...result[i].splice(idx, 1));
      removed = true;
      break;
    }
    if (!removed) break;
  }
  return { days: result, trimmed };
}

/** 도시형 하루 최대(일반 5곳, 종일시설 날 3곳) 정리 — capDaySizes 참고. */
export function capCityDaySizes(dayGroups: FinalStop[][], minTotal: number): { days: FinalStop[][]; trimmed: FinalStop[] } {
  return capDaySizes(dayGroups, minTotal, { dayMax: CITY_DAY_MAX, facilityDayMax: CITY_FACILITY_DAY_MAX });
}

/**
 * 휴양형 하루 최대 5곳 정리 — 작업지시서 2026-10-06 "#293 검증" §3(세부 d6 6곳 · 숙소 포함).
 * 도시형과 같은 보호 규칙에 코스 유일의 해변까지 보호한다.
 */
export function capResortDaySizes(dayGroups: FinalStop[][], minTotal: number): { days: FinalStop[][]; trimmed: FinalStop[] } {
  return capDaySizes(dayGroups, minTotal, { dayMax: CITY_DAY_MAX, facilityDayMax: CITY_FACILITY_DAY_MAX, keepLastBeach: true });
}

const RESORT_REMOTE_CENTER_KM = 80;
const RESORT_REMOTE_NEIGHBOR_KM = 50;
const CITY_REMOTE_CENTER_KM = 60;
const CITY_REMOTE_NEIGHBOR_KM = 40;

/**
 * 휴양형 원거리 스팟 제외 — 작업지시서 2026-10-06 "#293 검증" §3. 세부 d2의 카와산 폭포는
 * 세부시에서 왕복 수시간인데 그날의 다른 스팟(수바-배즈바스 해변)과도 100km 가까이
 * 떨어져 있었다. 코스 중심(medoid)에서 80km를 넘고 + 그날 다른 모든 스팟과 50km 이상
 * 떨어진 스팟은 뺀다(하루에 그 스팟 하나뿐이면 "단독 날"로 두고, 선착장·섬은 배 여행
 * 묶음이라 대상이 아니다). 총량 minTotal 아래로는 내려가지 않는다. 뺀 스팟이 있던 날이
 * 얇아지면 뒤의 재배분이 채운다 — 그래서 앵커·재배분보다 앞에서 부른다.
 */
export function dropRemoteResortStops(
  dayGroups: FinalStop[][],
  minTotal: number,
  opts: { centerKm?: number; neighborKm?: number; protect?: (s: FinalStop) => boolean } = {},
): { days: FinalStop[][]; dropped: FinalStop[] } {
  const centerKm = opts.centerKm ?? RESORT_REMOTE_CENTER_KM;
  const neighborKm = opts.neighborKm ?? RESORT_REMOTE_NEIGHBOR_KM;
  const result = dayGroups.map((d) => [...d]);
  const dropped: FinalStop[] = [];
  const all = result.flat();
  if (all.length <= minTotal || all.length === 0) return { days: result, dropped };
  const center = medoidOf(all);
  const candidates = all
    .filter((s) => !isBoatTripStop(s) && !opts.protect?.(s) && haversineKm(s, center) > centerKm)
    .sort((a, b) => haversineKm(b, center) - haversineKm(a, center));
  for (const stop of candidates) {
    if (result.flat().length <= minTotal) break;
    const day = result.find((d) => d.includes(stop));
    if (!day || day.length < 2) continue; // 단독 날은 그대로 둔다
    const nearestInDay = day.reduce((m, o) => (o === stop ? m : Math.min(m, haversineKm(stop, o))), Infinity);
    if (nearestInDay < neighborKm) continue;
    day.splice(day.indexOf(stop), 1);
    dropped.push(stop);
  }
  return { days: result, dropped };
}

// 작업지시서 2026-10-22 "#336 검증" §2⑥ — 종일시설 날은 "시설 + 저녁 1곳"까지: 시설에서 3km 이내의 식당(카페 포함) 또는 야간형 1곳. 관광지·전망대·시장은 붙이지 않는다.
const FACILITY_COMPANION_MAX_KM = 3;
const VIEWPOINT_PATTERN = /전망대|스카이|sky\s?(terrace|deck|tower)|observ|타워|tower|테라스|terrace/i;

/** 종일시설 날에 함께 둘 수 있는 동반인가 — 시설과 3km 이내의 식사(식당·카페) 또는 야간형(전망대는 제외)이고 시설·대형 명소(앵커)가 아닌 것. */
export function isValidFacilityCompanion(stop: FinalStop, facility: FinalStop): boolean {
  if (isLargeFacility(stop) || stop.slotKey === "landmark-anchor" || haversineKm(stop, facility) > FACILITY_COMPANION_MAX_KM) return false;
  return Boolean(stop.meal) || (isNightStop(stop) && !VIEWPOINT_PATTERN.test(stop.name ?? ""));
}

/**
 * 종일시설 날 동반 정리 — 작업지시서 2026-10-06 "#293 검증" §4. 오사카 USJ 날에 가이유칸
 * (또 하나의 시설)·오사카 성·도톤보리(9km 이상)가 붙던 것을 막는다. 동반이 조건
 * (isValidFacilityCompanion)을 못 채우면 시설이 없는 날 중 자리(CITY_DAY_MAX 미만)가 있는
 * 가장 가까운 날로 옮긴다. 갈 곳이 없으면 총량 minTotal이 허용하는 만큼 뺀다(시설 단독
 * 날 허용). 둘 다 안 되면 그대로 둔다 — 스팟을 지어내거나 조용히 잃지 않는다.
 */
export function enforceFacilityDayCompanions(dayGroups: FinalStop[][], minTotal: number): { days: FinalStop[][]; moved: FinalStop[]; dropped: FinalStop[] } {
  const result = dayGroups.map((d) => [...d]);
  const moved: FinalStop[] = [];
  const dropped: FinalStop[] = [];
  result.forEach((day, dayIdx) => {
    const facility = day.find(isDayFacility);
    if (!facility) return;
    const others = day.filter((s) => s !== facility);
    // 동반은 1곳까지 — 조건을 채운 것 중 야간형(저녁) 우선, 그다음 앞선 것을 남기고 나머지는 다른 날로 옮긴다.
    const validOnes = others.filter((s) => isValidFacilityCompanion(s, facility));
    const keep = validOnes.find(isNightStop) ?? validOnes[0];
    const invalid = others.filter((s) => s !== keep);
    for (const stop of invalid) {
      // 다른 종일시설이 시설 날의 동반으로 남았다면(정상 흐름에선 dropExcessFacilities가 이미 뺀다) 일반
      // 날로 옮기지 않고 뺀다 — 종일시설은 일반 날에 넣지 않는다(작업지시서 2026-10-06 "#295 검증" §2).
      if (isLargeFacility(stop)) {
        day.splice(day.indexOf(stop), 1);
        dropped.push(stop);
        continue;
      }
      const targets = result
        .map((d, i) => ({ i, d }))
        .filter(({ i, d }) => i !== dayIdx && !d.some(isDayFacility) && d.length < CITY_DAY_MAX)
        .sort((a, b) => haversineKm(stop, centroidOf(a.d.length > 0 ? a.d : [stop])) - haversineKm(stop, centroidOf(b.d.length > 0 ? b.d : [stop])));
      day.splice(day.indexOf(stop), 1);
      if (targets.length > 0) {
        targets[0].d.push(stop);
        moved.push(stop);
      } else if (result.flat().length >= minTotal) {
        dropped.push(stop);
      } else {
        day.push(stop); // 총량이 모자라 뺄 수 없다 — 그대로 둔다
      }
    }
  });
  return { days: result.map((d, i) => (d.length === dayGroups[i].length && d.every((s, k) => s === dayGroups[i][k]) ? d : orderByNearestNeighbor(d))), moved, dropped };
}

function moveCityStops(dayGroups: FinalStop[][], maxSpanKm?: number): FinalStop[][] {
  if (dayGroups.length < 2) return dayGroups;
  const result = dayGroups.map((d) => [...d]);
  const changed = new Set<number>();
  const capOf = (day: FinalStop[]) => (day.some(isDayFacility) ? CITY_FACILITY_DAY_MAX : CITY_DAY_MAX);
  const maxMoves = result.flat().length * 2;
  for (let move = 0; move < maxMoves; move++) {
    // 받을 수 있는 날(자리 있음)을 적은 순으로, 기증할 수 있는 날을 많은 순으로 짝지어 첫 유효 이동을 적용한다.
    const recipients = result.map((d, i) => i).filter((i) => result[i].length < capOf(result[i])).sort((a, b) => result[a].length - result[b].length);
    let applied = false;
    for (const r of recipients) {
      const recipient = result[r];
      const center = centroidOf(recipient.length > 0 ? recipient : result.flat());
      const donors = result.map((d, i) => i).filter((i) => i !== r && result[i].length > CITY_DAY_MIN && result[i].length - recipient.length >= 2).sort((a, b) => result[b].length - result[a].length);
      for (const d of donors) {
        const donor = result[d];
        let bestIdx = -1;
        let bestScore = Infinity;
        donor.forEach((stop, idx) => {
          if (stop.meal || isDayFacility(stop)) return;
          // 시설 날로 옮길 땐 동반 조건(시설 5km 이내 · 시설/대형 명소 아님)을 지킨다 — 작업지시서
          // 2026-10-06 "#293 검증" §4.
          const facility = recipient.find(isDayFacility);
          if (facility && (recipient.length >= 2 || !isValidFacilityCompanion(stop, facility))) return; // 시설 날 동반은 1곳까지
          const toRecipient = haversineKm(stop, center);
          if (toRecipient > CITY_REBALANCE_MAX_KM) return;
          // 하루 한도(maxSpanKm)가 있으면 받는 날의 모든 스팟과 한도 안이어야 한다 — 지키지 못하면 옮기지 않는다.
          if (maxSpanKm != null && !recipient.every((o) => haversineKm(o, stop) <= maxSpanKm)) return;
          const nearestInDonor = donor.reduce((m, o) => (o === stop ? m : Math.min(m, haversineKm(stop, o))), Infinity);
          const score = toRecipient - (Number.isFinite(nearestInDonor) ? nearestInDonor : 0);
          if (score < bestScore) {
            bestScore = score;
            bestIdx = idx;
          }
        });
        if (bestIdx < 0) continue;
        const [moved] = donor.splice(bestIdx, 1);
        recipient.push(moved);
        changed.add(d);
        changed.add(r);
        applied = true;
        break;
      }
      if (applied) break;
    }
    if (!applied) break;
  }
  return result.map((d, i) => (changed.has(i) ? orderByNearestNeighbor(d) : d));
}

const CITY_REMOTE_REGION_KM = 40;
const CITY_REMOTE_CLUSTER_KM = 15;
const CITY_SUBURB_MIN_DAYS = 4;

/**
 * 도시형 원거리 스팟 처리 — 작업지시서 2026-10-13 "#312 검증" §2. 지역 좌표에서 40km 이상인 스팟은
 *  ① 코스가 4일 이상이고 아직 근교 날이 없으면, 가장 인기 있는 원거리 스팟(+같은 방향 15km 이내 동반 1곳)만으로 "근교 날"을 만든다
 *     (그 날의 시내 스팟은 자리 있는 옆 날로 옮긴다 — 옮길 자리·옮길 수 없는 보호 스팟이 있으면 분리를 포기하고 제외).
 *  ② 그 밖의 원거리 스팟은 총량 minTotal 이 허용하는 만큼 제외한다. 시내 스팟과 같은 날에 섞어 두지 않는다.
 * 앵커·종일시설·배 여행 묶음·숙소는 건드리지 않는다. 이미 근교 날인 날(시내 스팟 ≤1)은 그대로 둔다(두 번 불러도 같은 결과).
 */
export function separateRemoteCityStops(
  dayGroups: FinalStop[][],
  anchor: { lat: number; lng: number },
  minTotal: number,
): { days: FinalStop[][]; log: { name: string; km: number; action: "split" | "drop" | "keep" }[] } {
  const days = dayGroups.map((d) => [...d]);
  const log: { name: string; km: number; action: "split" | "drop" | "keep" }[] = [];
  const km = (s: FinalStop) => haversineKm(s, anchor);
  const isRemote = (s: FinalStop) => km(s) >= CITY_REMOTE_REGION_KM;
  const isProtected = (s: FinalStop) => s.slotKey === "landmark-anchor" || isDayFacility(s) || isBoatTripStop(s) || isLodging(s);
  const isSuburbDay = (d: FinalStop[]) => d.some(isRemote) && d.filter((s) => !isRemote(s)).length <= 1;
  let suburbExists = days.some(isSuburbDay);
  const remoteStops = (): FinalStop[] => days.filter((d) => !isSuburbDay(d)).flat().filter((s) => isRemote(s) && !isProtected(s));
  if (remoteStops().length === 0) return { days, log };

  const total = () => days.flat().length;
  const dayOf = (s: FinalStop) => days.find((d) => d.includes(s))!;
  const dropStop = (s: FinalStop) => {
    if (total() <= minTotal || dayOf(s).length < 2) {
      log.push({ name: s.name, km: km(s), action: "keep" });
      return;
    }
    const d = dayOf(s);
    d.splice(d.indexOf(s), 1);
    log.push({ name: s.name, km: km(s), action: "drop" });
  };

  if (days.length >= CITY_SUBURB_MIN_DAYS && !suburbExists) {
    const seed = [...remoteStops()].sort((a, b) => popularity(b) - popularity(a))[0];
    const seedDay = dayOf(seed);
    const nearOnes = seedDay.filter((s) => !isRemote(s));
    const movable = nearOnes.every((s) => !isProtected(s));
    const receivers = days.filter((d) => d !== seedDay && !isSuburbDay(d));
    const capOf = (d: FinalStop[]) => (d.some(isDayFacility) ? CITY_FACILITY_DAY_MAX : CITY_DAY_MAX);
    const centroid = (d: FinalStop[]) => ({ lat: d.reduce((a, s) => a + s.lat, 0) / d.length, lng: d.reduce((a, s) => a + s.lng, 0) / d.length });
    // 옮길 자리 계획(실제로 옮기기 전에 모두 들어가는지 먼저 본다)
    const plan: { stop: FinalStop; to: FinalStop[] }[] = [];
    const room = new Map(receivers.map((d) => [d, capOf(d) - d.length]));
    let feasible = movable && receivers.length > 0;
    if (feasible) {
      for (const n of nearOnes) {
        const target = receivers
          .filter((d) => (room.get(d) ?? 0) > 0)
          .sort((a, b) => haversineKm(n, centroid(a)) - haversineKm(n, centroid(b)))[0];
        if (!target) {
          feasible = false;
          break;
        }
        room.set(target, (room.get(target) ?? 0) - 1);
        plan.push({ stop: n, to: target });
      }
    }
    if (feasible) {
      const companion = remoteStops()
        .filter((s) => s !== seed && haversineKm(s, seed) <= CITY_REMOTE_CLUSTER_KM)
        .sort((a, b) => popularity(b) - popularity(a))[0];
      for (const { stop, to } of plan) {
        seedDay.splice(seedDay.indexOf(stop), 1);
        to.push(stop);
      }
      if (companion && dayOf(companion) !== seedDay) {
        const cd = dayOf(companion);
        cd.splice(cd.indexOf(companion), 1);
        seedDay.push(companion);
      }
      log.push({ name: seed.name, km: km(seed), action: "split" });
      if (companion) log.push({ name: companion.name, km: km(companion), action: "split" });
      suburbExists = true;
      // 근교 날에는 같은 방향 동반 1곳까지만 — 다른 방향의 원거리 스팟은 아래에서 제외한다.
      for (const extra of seedDay.filter((s) => isRemote(s) && s !== seed && s !== companion && !isProtected(s))) dropStop(extra);
    }
  }
  // 근교 날에 들어가지 못한 원거리 스팟은 제외(총량 하한 안에서)
  for (const s of remoteStops()) dropStop(s);
  return { days, log };
}

/** 재배분(옮기기만) → 하루 최대 초과 정리(외딴 스팟 제외, 최소 총량 유지). buildBrief의 도시형 두 지점(라우팅 전·후)이 같은 순서로 쓴다. */
function balanceCityDayGroups(dayGroupsIn: FinalStop[][], minTotal: number, region: string): FinalStop[][] {
  // 작업지시서 2026-10-13 "새 대표 일수 코스 점검" §2 → "#312 검증" §2 — 도시형 외곽 스팟(치앙마이 와치라탄 폭포 · 상하이 주자자오).
  // 기준점은 코스 중심(medoid)이 아니라 지역 좌표다 — 원거리 스팟이 코스 중심을 끌어당겨 스스로 "가깝게" 보이던 문제.
  // 지역 좌표를 모르면(국내 등) 예전처럼 코스 중심 60/40km 규칙으로 뺀다.
  const anchorPoint = regionCoords(region);
  let dayGroups: FinalStop[][];
  if (anchorPoint) {
    const sep = separateRemoteCityStops(dayGroupsIn, anchorPoint, minTotal);
    for (const r of sep.log) console.log(`[courseBrief] path=city-remote region=${region} name=${r.name} km=${r.km.toFixed(1)} action=${r.action}`);
    dayGroups = sep.days;
  } else {
    const { days, dropped: remote } = dropRemoteResortStops(dayGroupsIn, minTotal, {
      centerKm: CITY_REMOTE_CENTER_KM,
      neighborKm: CITY_REMOTE_NEIGHBOR_KM,
      protect: (s) => s.slotKey === "landmark-anchor" || isDayFacility(s),
    });
    if (remote.length > 0) console.log(`[courseBrief] path=city-remote region=${region} 코스 중심 기준 원거리로 뺀 스팟: ${remote.map((s) => s.name).join(", ")}`);
    dayGroups = days;
  }
  const spanKm = isStrictSpanRegion(region) ? daySpreadLimitKm(region) : undefined;
  const moved = rebalanceCityDays(dayGroups, spanKm);
  // 작업지시서 2026-10-01 "#292 검증" §2 — 도시형도 하루 볼거리(식사·카페·스파·숙소 아님)
  // 1곳 이상. 볼거리 2곳 이상인 날에서 가장 덜 인기 있는 것을 옮긴다(balanceSightsAcrossDays
  // 재사용 — 선착장·섬·종일시설은 옮기지 않는다).
  // 작업지시서 2026-10-06 "#293 검증" §4 — 종일시설 날의 동반은 시설 5km 이내의 가벼운
  // 스팟만(그 밖은 옆 날로 옮기거나 뺀다). 볼거리 균형·상한 정리보다 먼저 한다.
  const companions = enforceFacilityDayCompanions(moved, minTotal);
  if (companions.moved.length > 0 || companions.dropped.length > 0) {
    console.log(`[courseBrief] path=city-facility ${region} 시설 날 동반 정리 moved=[${companions.moved.map((s) => s.name).join(", ")}] dropped=[${companions.dropped.map((s) => s.name).join(", ")}]`);
  }
  const { days, trimmed } = capCityDaySizes(balanceSightsAcrossDays(companions.days, spanKm), minTotal);
  if (trimmed.length > 0) console.log(`[courseBrief] path=city-cap ${region} 하루 최대 초과로 뺀 스팟: ${trimmed.map((s) => s.name).join(", ")}`);
  return days;
}

/** 도시형 앵커 배치 뒤 시설 날 상한을 다시 확인한다(enforceFacilityDayLimit) — 뺀 시설은 로그 `path=city-facility-limit`로 남긴다. */
function enforceCityFacilityLimit(dayGroups: FinalStop[][], region: string): FinalStop[][] {
  const { days, dropped } = enforceFacilityDayLimit(dayGroups);
  if (dropped.length > 0) console.log(`[courseBrief] path=city-facility-limit ${region} 시설 날 상한 초과로 뺀 시설: ${dropped.map((s) => s.name).join(", ")}`);
  return days;
}

const CITY_ANCHOR_COUNT = 3;
// 작업지시서 2026-09-29 "일자별 동선 지도 · #279가 경주에서 효과 없음"
// §2 — "리뷰 수 정렬 상위 5 → 여기서 앵커 3곳 선정".
const CITY_ANCHOR_POOL_SIZE = 5;
// 같은 지시서 §2 "반경을 일반 슬롯보다 넓게 (예: 15~20km)" — 코스 스팟
// 중심에서 이 거리 안의 후보만 앵커가 될 수 있다(경주: 시내→석굴암 약
// 16km). Text Search 자체엔 좌표 제한을 걸지 못하므로(fetchLandmarkCandidates
// 주석 참고) 여기서 거른다 — 같은 이름 검색어가 엉뚱한 먼 곳의 명소를
// 돌려줘도 앵커가 되지 않게 하는 안전장치이기도 하다.
const CITY_ANCHOR_MAX_DISTANCE_KM = 20;
/** 이름 사전이 있는 국내 지역(제주 등)의 앵커 반경 — 섬 전체에 퍼진 대표 명소(성산일출봉·협재 등)가 코스 중심에서 20km 넘게 떨어져 있다. */
const DICT_REGION_ANCHOR_MAX_KM = 70;

/**
 * 위 ensureCityLandmarkAnchors의 "누구를 앵커로 뽑을지" 부분만 뽑은
 * 순수 함수 — 평점 없는 후보 제외(§3 "평점 없는 곳이 앵커 자리를
 * 차지하지 않게"), 코스 스팟 중심 반경(기본 20km) 밖 제외, 리뷰 수
 * 내림차순 상위 poolSize(기본 5)곳 중에서, 이미 코스에 있는 곳(id·같은
 * 브랜드)을 뺀 앞의 count(기본 3)곳을 앵커로 뽑는다. 코스에 스팟이
 * 없으면(중심을 못 구함) 반경 검사는 건너뛴다.
 */
export function pickLandmarkAnchors(
  candidates: Place[],
  existingStops: FinalStop[],
  count: number = CITY_ANCHOR_COUNT,
  poolSize: number = CITY_ANCHOR_POOL_SIZE,
  maxDistanceKm: number = CITY_ANCHOR_MAX_DISTANCE_KM,
): Place[] {
  return rankAnchorCandidates(candidates, existingStops, maxDistanceKm)
    .slice(0, poolSize)
    .filter((p) => !isAlreadyInCourse(p, existingStops))
    .slice(0, count);
}

function isAlreadyInCourse(p: Place, existingStops: { id: string; name: string }[]): boolean {
  return existingStops.some((s) => s.id === p.id || sameShop(s.name, p.name) || isSameAliasGroup(s.name, p.name));
}

/** 앵커 후보 자격(평점 있음 · 코스 스팟 중심 반경 안)을 통과한 후보를 리뷰 수 내림차순으로. 코스에 스팟이 없으면 반경 검사는 건너뛴다. */
function rankAnchorCandidates(candidates: Place[], existingStops: FinalStop[], maxDistanceKm: number): Place[] {
  const center =
    existingStops.length > 0
      ? {
          lat: existingStops.reduce((sum, s) => sum + s.lat, 0) / existingStops.length,
          lng: existingStops.reduce((sum, s) => sum + s.lng, 0) / existingStops.length,
        }
      : null;
  // 작업지시서 2026-10-07 "#296 검증" §2 — 종일시설(테마파크)은 앵커가 될 수 없다. 앵커는 "대표 명소"를
  // 기존 날에 끼워 넣는 것이라, 테마파크가 앵커로 들어오면 시설 날 상한(코스 일수의 절반)·동반 규칙을
  // 거치지 않고 일반 날을 시설 날로 만든다(오사카 d2·d3에서 시설 날이 2일이 된 경로로 의심).
  return candidates
    .filter((p) => !isLargeFacility(p) && (!center || haversineKm(center, p) <= maxDistanceKm))
    .sort((a, b) => popularityOf(b) - popularityOf(a)); // 평점이 없으니 Google 검색 순위가 높은(유명한) 순 — 작업지시서 2026-10-20
}

/**
 * 휴양형 앵커 선정 — 작업지시서 2026-09-29 "#283 검증" §3: 리뷰 상위 5 중
 * 2곳을 그대로 뽑으면 세부 7일에서 명소 둘(마젤란의 십자가·레아신전)이
 * 뽑히고 카오하간 섬이 밀려났다 — "세부 휴양의 핵심은 섬 투어입니다.
 * 명소만 두 곳이면 도시 여행이 됩니다." 앵커 2곳 중 1곳은 섬으로
 * 예약한다: 코스에 아직 섬이 없고 자격 있는 섬 후보가 있으면 "섬 1 +
 * 명소 1"(섬은 리뷰 순위가 낮아도 전체 자격 후보 중 리뷰 수 최상위를
 * 뽑는다 — 상위 5 안에 든다는 보장이 없다), 이미 섬이 있거나 섬 후보가
 * 없으면 "명소 2"(기존과 같은 상위 5 규칙). 나머지 명소 자리에는 섬을
 * 또 뽑지 않는다.
 */
export function pickResortAnchors(
  candidates: Place[],
  existingStops: FinalStop[],
  count: number = RESORT_ANCHOR_COUNT,
  poolSize: number = CITY_ANCHOR_POOL_SIZE,
  maxDistanceKm: number = RESORT_ANCHOR_MAX_DISTANCE_KM,
): Place[] {
  const ranked = rankAnchorCandidates(candidates, existingStops, maxDistanceKm);
  const island = existingStops.some(isIsland) ? undefined : ranked.find((p) => isIsland(p) && !isAlreadyInCourse(p, existingStops));
  const others = ranked
    .slice(0, poolSize)
    .filter((p) => !isAlreadyInCourse(p, existingStops) && p !== island && !(island && isIsland(p)));
  return island ? [island, ...others.slice(0, Math.max(0, count - 1))] : others.slice(0, count);
}

/**
 * 위 ensureCityLandmarkAnchors의 "어느 날 어디에 넣을지" 부분만 뽑은
 * 순수 함수 — §2 "서로 다른 날로 분산"을 구현한다. 아직 앵커를 못 받은
 * 날 중, 식사가 아닌 스팟 중 가장 인기(평점×리뷰수) 낮은 것과 교체한다
 * (추가가 아니라 교체 — 하루 스팟 수를 그대로 유지). 교체할 자리가
 * 없으면(모든 날이 이미 앵커를 받았거나 식사 스팟뿐이면) 남은 앵커는
 * 넣지 않는다 — 억지로 만들어내지 않는다는 이 코드베이스의 기존 원칙.
 */
export function placeLandmarkAnchors(dayStops: FinalStop[][], anchors: Place[]): FinalStop[][] {
  const result = dayStops.map((stops) => [...stops]);
  const usedDayIdx = new Set<number>();
  for (const anchor of anchors) {
    // 작업지시서 2026-10-12 "하루 안 방문 순서가 지그재그입니다" §2② — 앵커의 "날"은 그날 스팟들의 중심과 가장 가까운
    // 날(빈자리 많은 날·인기 낮은 스팟이 있는 날 우선이 아님). 서로 다른 날에 분산하는 규칙(사용한 날 제외)은 그대로다.
    let targetDayIdx = -1;
    let nearest = Infinity;
    result.forEach((stops, dayIdx) => {
      if (usedDayIdx.has(dayIdx)) return;
      // 종일시설 날에는 대형 명소 앵커를 넣지 않는다(작업지시서 2026-10-06 "#293 검증" §4).
      if (stops.some(isDayFacility)) return;
      if (!stops.some((s) => !s.meal)) return; // 바꿀 스팟이 없다
      const d = haversineKm(anchor, centroidOf(stops));
      if (d < nearest) {
        nearest = d;
        targetDayIdx = dayIdx;
      }
    });
    if (targetDayIdx === -1) break;
    // 그날 안에서는 식사가 아닌 스팟 중 가장 인기 낮은 것과 교체한다(하루 스팟 수 유지).
    let targetSpotIdx = -1;
    let lowestPopularity = Infinity;
    result[targetDayIdx].forEach((s, spotIdx) => {
      if (s.meal) return;
      const p = popularity(s);
      if (p < lowestPopularity) {
        lowestPopularity = p;
        targetSpotIdx = spotIdx;
      }
    });
    usedDayIdx.add(targetDayIdx);
    const replaced = result[targetDayIdx][targetSpotIdx];
    result[targetDayIdx][targetSpotIdx] = { ...anchor, slotKey: "landmark-anchor", slotLabel: "대표 명소", hour: replaced.hour, meal: false };
  }
  return result;
}

/**
 * 도시형 앵커 배치 — deficit이 0이면 기존대로 "교체"(placeLandmarkAnchors). 총량이 최소에
 * 못 미치면(deficit>0) 앞의 deficit곳은 가장 스팟이 적고 상한에 여유 있는 날에 "추가"하고
 * (시설 날은 시설 + 동반 최대 2), 남는 앵커만 교체에 쓴다. 작업지시서 2026-10-01
 * "Vercel 로그 판독 결과" ③.
 */
export function placeCityAnchors(dayStops: FinalStop[][], anchors: Place[], deficit: number): FinalStop[][] {
  if (deficit <= 0) return placeLandmarkAnchors(dayStops, anchors);
  const toAdd = anchors.slice(0, deficit);
  const toReplace = anchors.slice(deficit);
  const added = dayStops.map((stops) => [...stops]);
  for (const anchor of toAdd) {
    // 작업지시서 2026-10-12 "하루 안 방문 순서가 지그재그입니다" §2② — 자리가 남은 날 중 그날 스팟들의 중심과 가장 가까운 날(빈자리 많은 날 우선 X).
    const target = added
      .map((stops, i) => ({ i, size: stops.length, cap: CITY_DAY_MAX, facilityDay: stops.some(isDayFacility), dist: stops.length > 0 ? haversineKm(anchor, centroidOf(stops)) : Infinity }))
      .filter((d) => !d.facilityDay && d.size < d.cap) // 시설 날은 앵커(대형 명소)를 받지 않는다 — "#293 검증" §4
      .sort((a, b) => a.dist - b.dist || a.size - b.size)[0];
    if (!target) break;
    const anchorStop: FinalStop = { ...anchor, slotKey: "landmark-anchor", slotLabel: "대표 명소", hour: 14, meal: false };
    added[target.i] = insertBeforeDinner(added[target.i], anchorStop);
  }
  return toReplace.length > 0 ? placeLandmarkAnchors(added, toReplace) : added;
}

const LANDMARK_RANK_EXCLUDED = new Set<string>(["음식점", "술집", "카페", "숙소", "스파"]);
const LANDMARK_RANK_MATCH_KM = 0.3;

/**
 * 랜드마크 풀(응답 순서)에서 최종 스팟의 순위(1부터)를 매긴다 — 작업지시서 2026-10-22 "#337 검증" §2①②. 매칭은 장소 id 일치가 먼저, 그 밖에는 이름 "전체"(정규화) 일치 + 300m 이내만
 * (이름 부분일치는 "도톤보리"가 "규카츠 … 도톤보리점"에 붙었다). 음식점·술집·카페·숙소·스파에는 달지 않고, 풀 항목 하나는 최대 1 스팟에만 붙는다.
 * 스팟 객체에 직접 쓰고 매긴 수를 돌려준다.
 */
export function assignLandmarkRanks(pool: readonly Place[], stops: readonly FinalStop[]): number {
  const eligible = stops.filter((s) => !s.meal && !isLodging(s) && !isSpa(s) && !LANDMARK_RANK_EXCLUDED.has(courseSpotCategory(s)));
  const usedPool = new Set<number>();
  const rankedStops = new Set<FinalStop>();
  const take = (stop: FinalStop, idx: number) => {
    usedPool.add(idx);
    rankedStops.add(stop);
    stop.landmarkRank = idx + 1;
  };
  for (const stop of eligible) {
    const idx = pool.findIndex((p, i) => !usedPool.has(i) && p.id === stop.id);
    if (idx >= 0) take(stop, idx);
  }
  for (const stop of eligible) {
    if (rankedStops.has(stop)) continue;
    const name = normalizeForMatch(stop.name ?? "");
    if (!name) continue;
    const idx = pool.findIndex((p, i) => !usedPool.has(i) && normalizeForMatch(p.name ?? "") === name && haversineKm(p, stop) <= LANDMARK_RANK_MATCH_KM);
    if (idx >= 0) take(stop, idx);
  }
  return rankedStops.size;
}

/** 최종 스팟에 landmarkRank 를 단다 — 그 지역 랜드마크 풀(`fetchLandmarkCandidates`, 이미 이 빌드에서 가져와 후보 캐시에 있어 보통 DB 읽기만 한다) 기준. 풀을 못 가져오면 순위 없이 둔다. */
async function annotateLandmarkRanks(scope: CourseBriefScope, region: string, dayGroups: FinalStop[][], onCandidateFetchFailure?: (status: number) => void): Promise<void> {
  try {
    const pool = await fetchLandmarkCandidates(scope, region, onCandidateFetchFailure);
    const matched = assignLandmarkRanks(pool, dayGroups.flat());
    console.log(`[courseBrief] path=landmark-rank ${scope}/${region} pool=${pool.length} matched=${matched}`);
  } catch (err) {
    console.error("[courseBrief] landmark rank annotate failed:", err);
  }
}

/**
 * 작업지시서 2026-09-29 "경주 2박3일에 불국사·석굴암·대릉원·첨성대가
 * 없습니다" §2·§3 — 도시형 코스는 "그 도시에서 가장 많이 가는 곳"이
 * 먼저 확정돼야 하는데, 실측(경주 2박3일)에서 전부 빠져 있었다. 테마
 * 슬롯의 정상 선정 로직(courseRecommendV2.ts)은 거리 기반 감점
 * (proximityScore, courseRecommend.ts)을 쓰는데, 이 지시서가 요구하는
 * "압도적으로 유명한 곳"(석굴암처럼 시내에서 먼 경우도 있음)은 그
 * 감점 때문에 밀려날 수 있다 — 그래서 정상 슬롯 채우기와는 별개로,
 * 리뷰 수만으로 상위 N곳을 뽑아(pickLandmarkAnchors) 코스에 없으면
 * 끼워 넣는다(placeLandmarkAnchors). 리조트(휴양형)에는 적용하지 않는다
 * — 호출부(buildBrief)가 style==="city"일 때만 부른다.
 *
 * 작업지시서 2026-09-29 "일자별 동선 지도 · #279가 경주에서 효과 없음"
 * §2 — 후보는 슬롯 후보 풀이 아니라 앵커 전용 검색(fetchLandmarkCandidates,
 * courseRecommend.ts)으로 가져온다. 슬롯 풀은 국내에서 Kakao 결과라
 * 평점·리뷰 수가 없어 앵커가 한 곳도 안 뽑혔다(#279가 경주에서 효과가
 * 없던 실제 원인 — 코드로 확인).
 */
async function ensureCityLandmarkAnchors(
  scope: CourseBriefScope,
  region: string,
  dayStops: FinalStop[][],
  onCandidateFetchFailure?: (status: number) => void,
  minTotal: number = 0,
  days: number = 0,
  trace?: ReturnType<typeof makeLandmarkTrace>,
): Promise<FinalStop[][]> {
  const flat = dayStops.flat();
  if (flat.length === 0) return dayStops;
  const candidates = await fetchLandmarkCandidates(scope, region, onCandidateFetchFailure);
  // 작업지시서 2026-10-30 §3① — 사전이 없는 색인 코스(해외 도시형 등)는 랜드마크 풀 상위 days+2 중 종일시설을 뺀 것이 추적·보장 대상이다.
  const indexed = days > 0 && isIndexedCourse(region, days);
  const trackedPool = indexed && !REQUIRED_LANDMARK_NAMES[region] ? [...candidates].filter((p) => !isLargeFacility(p)).sort((a, b) => popularityOf(b) - popularityOf(a)).slice(0, days + 2) : [];
  if (trackedPool.length > 0) trace?.setTracked(trackedPool.map((p) => p.name));
  // 작업지시서 2026-10-01 "Vercel 로그 판독 결과" ③ — 재배치 뒤 총량이 도시형 최소
  // (minTotal)에 못 미치면 앵커 후보(오사카는 19곳이 있었다)로 모자란 만큼 채운다.
  // 평소 앵커(CITY_ANCHOR_COUNT곳)는 기존대로 "교체", 모자란 만큼의 추가분은 "추가".
  const deficit = Math.max(0, minTotal - flat.length);
  // 작업지시서 2026-10-20 "#331 검증" §3⑥ — 평점이 없으니 랜드마크 질의 순위(tourist_attraction 관련도·인지도)가 인기 신호다. 대표 랜드마크를 코스 전체에 최소 days 곳(하루 1곳씩) 포함한다.
  // 작업지시서 2026-10-29 §2③ — 이름 사전이 있는 국내 색인 지역은 하루 2곳꼴(사전 수 + 1 이하)로 늘리고, 섬·동서로 퍼진 지역(제주)을 위해 반경을 넓힌다.
  // 작업지시서 2026-11-25 — 해외 색인 코스(타이베이)도 이름 사전을 쓴다. 사전 이름 검색은 fetchLandmarkCandidates 가 scope 와 무관하게 캐시(26시간)·페이싱 안에서 한다.
  const dictLen = REQUIRED_LANDMARK_NAMES[region]?.length ?? 0;
  const domesticDict = scope === "domestic" && dictLen > 0;
  const anchorCount = dictLen > 0 ? Math.max(CITY_ANCHOR_COUNT, Math.min(days * 2, dictLen + 1)) : trackedPool.length > 0 ? Math.max(CITY_ANCHOR_COUNT, days + 2) : Math.max(CITY_ANCHOR_COUNT, days);
  const rankedPicks = pickLandmarkAnchors(candidates, flat, anchorCount + deficit, Math.max(CITY_ANCHOR_POOL_SIZE, anchorCount + deficit + 3), domesticDict ? DICT_REGION_ANCHOR_MAX_KM : CITY_ANCHOR_MAX_DISTANCE_KM);
  // 이름 사전 지역은 사전의 명소를 사전 순서로 먼저 뽑는다 — 사전 명소의 searchRank(사전 순서)가 일반 랜드마크 검색 순위와 섞여 일부(월정교)가 앵커 수 안에 못 드는 일이 있었다(작업지시서 2026-10-30 "#348 검증" §2①).
  const dictPicks =
    dictLen > 0
      ? (REQUIRED_LANDMARK_NAMES[region] ?? [])
          .map((n) => candidates.find((c) => landmarkNameMatches(c.name ?? "", n) && !isLargeFacility(c)))
          .filter((c): c is Place => c != null && !isAlreadyInCourse(c, flat))
      : [];
  const picked = dictPicks.length > 0 ? [...dictPicks, ...rankedPicks.filter((a) => !dictPicks.some((d) => d.id === a.id))].slice(0, anchorCount + deficit) : rankedPicks;
  console.log(`[courseBrief] path=city-anchors ${region} before=${flat.length} minTotal=${minTotal} deficit=${deficit} candidates=${candidates.length} anchors=${picked.map((a) => a.name).join(", ") || "none"} pool=[${candidates.slice(0, 10).map((p, i) => `${i + 1}:${p.name}`).join(" | ")}]`);
  if (picked.length === 0) return dayStops;
  // 작업지시서 2026-10-29 "#342 검증" §2① — 이름 사전이 있는 국내 지역은 앵커를 먼저 권역(군집)별 날에 배정한다(날마다 따로 얹으면 하루 거리 한도를 앵커가 무시한다).
  if (domesticDict && dayStops.length >= 2) {
    const anchorStops = picked.map((a) => ({ ...a, slotKey: "landmark-anchor", slotLabel: "대표 명소", hour: 14, meal: false }) as FinalStop);
    const maxKm = daySpreadLimitKm(region);
    const assigned = assignDaysByAnchorClusters(dayStops, anchorStops, region, maxKm, candidates);
    // 권역(날 군집 중심)별 후보로 하루 최소 4곳까지 채운다 — 날마다 종류별 1회 이내(+days×3 호출 이내)
    return topUpDaysFromAreas(assigned, region, maxKm, DICT_REGION_MIN_PER_DAY, (center, kind) => fetchAreaCandidates(region, center, (maxKm * 1000) / 2, kind, onCandidateFetchFailure));
  }
  // 해외 색인 코스: 같은 권역의 앵커는 같은 날(종일시설 날 제외) — 일수만큼 군집으로 강제로 나눈다(작업지시서 2026-10-30 §3①).
  if ((trackedPool.length > 0 || dictLen > 0) && dayStops.length >= 2) {
    const anchorStops = picked.map((a) => ({ ...a, slotKey: "landmark-anchor", slotLabel: "대표 명소", hour: 14, meal: false }) as FinalStop);
    const trackedNames = dictLen > 0 ? [...(REQUIRED_LANDMARK_NAMES[region] ?? [])] : trackedPool.map((p) => p.name);
    return assignDaysByAnchorClusters(dayStops, anchorStops, region, 8, [], { isLandmark: (x) => trackedNames.some((t) => landmarkNameMatches(x.name ?? "", t)), forceSplit: true });
  }
  return placeCityAnchors(dayStops, picked, deficit);
}

export async function buildBrief(
  scope: CourseBriefScope,
  region: string,
  days: CourseDays,
  cacheKey: string,
  enrichBudgetMs: number = DEFAULT_ENRICH_BUDGET_MS,
  onCandidateFetchFailureOuter?: (status: number) => void,
  onDegraded?: (reason: string) => void,
): Promise<CourseBrief> {
  // 작업지시서 2026-12-21 degraded-brief-guard — 이번 빌드에서 후보·명소·식사 검색이 하나라도 실패했는지 기억한다(저장 가드가 쓴다).
  let searchFailed = false;
  const onCandidateFetchFailure = (status: number) => {
    searchFailed = true;
    onCandidateFetchFailureOuter?.(status);
  };
  const appUrl = appUrlFor(region, days);
  // 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형 7일)" §3·§4 —
  // RESORT_REGIONS 소속이면 "resort" 테마(하루 3슬롯 — 액티비티·휴식·
  // 저녁)로, 아니면 기존 그대로 DEFAULT_THEME(balanced, 하루 7슬롯)으로
  // 생성한다. 최소 스팟 기준도 이 style을 따른다(minViableSpots).
  const style = styleForRegion(region);
  const theme: CourseTheme = style === "resort" ? "resort" : DEFAULT_THEME;
  const counts = (groups: { length: number }[]) => `[${groups.map((g) => g.length).join(",")}]`;
  console.log(`[courseBrief] path=buildBrief scope=${scope} region=${region} days=${days} style=${style} theme=${theme} version=${COURSE_ALGO_VERSION}`);

  // 실패해도 절대 던지지 않는다(스펙 §1 "에러를 던지지 말 것") — 빈
  // spots로 조용히 폴백해 AutoPipeline이 그 지역을 건너뛰게 한다. 어느
  // 날짜든 비면(특히 1일차) 그 다음 날짜는 시도하지 않는다 — 기존
  // 2일차 로직(day1Stops.length===0이면 2일차 생략)의 일반화.
  //
  // onCandidateFetchFailure는 이 계약을 바꾸지 않는다 — buildBrief는
  // 여전히 항상 CourseBrief를 반환한다. 호출부(getCourseBrief)가 이
  // 콜백으로 "이번 생성 중 Places 호출이 실패했는지"를 전달받아, 결과가
  // 그런데도 얇으면 422 대신 503을 내야 하는지 스스로 판단한다(작업지시서
  // 2026-09-27 "Places API 비용 절감" A-6).
  const dayStops: FinalStop[][] = [];
  let llmFellBack = false;
  for (let i = 0; i < days; i++) {
    const stops = await generateDay(scope, region, i, dayStops, theme, onCandidateFetchFailure, () => {
      llmFellBack = true;
    });
    if (stops.length === 0) break;
    dayStops.push(stops);
  }

  // 작업지시서 2026-12-20 — LLM 이 실패해 규칙 기반으로 만든 코스는 오늘(KST) 코스 키별로 센다(충전 후 다시 만들 대상 — 자동 재생성은 하지 않는다).
  if (llmFellBack) await recordLlmFallback(`${region}/${daysToLabel(days)}`);

  console.log(`[courseBrief] path=days-generated ${scope}/${region} counts=${counts(dayStops)}`);
  // 작업지시서 2026-09-29 §3-③·§4, "#277 검증" §3-② — 후보 "구성"을
  // 후처리한다(스파 총량 상한 + 해외 한식당 상한 + 숙소 1곳). 셋 다
  // "코스 전체 총량" 캡이라 날짜 배정과 무관해, reallocateStopsByDay
  // 이전에 해도 안전하다 — reallocateStopsByDay/routeDayStops 이전에
  // 해야 한다는 원칙(이후엔 순서·구간 이동시간이 이미 확정돼 스팟을
  // 넣거나 빼면 다시 어긋난다)은 그대로 유지.
  const minViable = minViableSpots(style, days);
  const spreadKm = daySpreadLimitKm(region);
  const indexedCourse = isIndexedCourse(region, days);
  // 해외 색인 도시형도 식당 최대 2 · 명소 최소 2 규칙을 쓴다(거리 한도·숙소 제외는 국내만) — 작업지시서 2026-10-30 §3⑥⑦.
  const capDayRules = (groups: FinalStop[][], minTotal: number) =>
    scope === "domestic"
      ? enforceDayComposition(enforceDayCompactness(capCafesPerDay(dedupeStopsAcrossDays(groups, region), minTotal), spreadKm, minTotal, region), minTotal, spreadKm)
      : indexedCourse && style !== "resort"
        ? enforceDayComposition(capCafesPerDay(dedupeStopsAcrossDays(groups, region), minTotal), minTotal, Infinity, { dropLodging: false })
        : capCafesPerDay(groups, minTotal);
  let composedDayStops = capDayRules(scope === "overseas" ? capOverseasKoreanRestaurants(dayStops, indexedCourse ? 0 : 1) : dayStops, scope === "domestic" ? minViable : 0);
  if (style === "resort") {
    composedDayStops = capLodgingToOne(capResortSpaSpotsTotal(composedDayStops, days));
  }

  // 스팟 선정은 위까지 끝났다 — 이제 "어느 날·어느 순서로 방문할지"만
  // 좌표 기준으로 다시 정한다(작업지시서 2026-09-06 "일자 배분이
  // 지리적으로 나뉘지 않습니다" 참고, reallocateStopsByDay 주석).
  const geoOrderedDayGroups = reallocateStopsByDay(composedDayStops);
  // 작업지시서 2026-09-29 "#276 검증" §3 — 스파 하루 1곳 상한은 반드시
  // reallocateStopsByDay *이후*(최종 날짜 배정이 확정된 시점)에 걸어야
  // 한다 — 위 capResortSpaSpotsTotal 주석 참고. 실측(세부 2박3일 1일차에
  // 스파 2곳)이 이 순서 문제였다.
  // 휴양형은 재배치 이후 단계 전체를 composeResortDays가 맡는다(스파 하루
  // 상한·선착장 정리·앵커·재배분·해변 보장·섬 앞 선착장 — 순서와 이유는 그
  // 함수 주석 참고). 도시형은 재배치 이후 대표 명소 앵커만 끼운다 — 그래야
  // 앵커가 "서로 다른 날"에 배정된 뒤 reallocateStopsByDay가 흐트러뜨리는 일이
  // 없다(작업지시서 2026-09-29 "경주 2박3일에 불국사·석굴암·대릉원·첨성대가
  // 없습니다" §2, "#277 검증" §2).
  console.log(`[courseBrief] path=${style === "resort" ? "resort-compose" : "city-anchors"} ${scope}/${region} before=${counts(geoOrderedDayGroups)}`);
  const landmarkTrace = makeLandmarkTrace(region, days);
  const anchoredDayGroups =
    style === "resort"
      ? await composeResortDays(geoOrderedDayGroups, {
          label: `${scope}/${region}`,
          overseas: scope === "overseas",
          fetchLandmarks: () => fetchLandmarkCandidates(scope, region, onCandidateFetchFailure, { includeIslands: true }),
          fetchSlot: (slot) => fetchSlotCandidates(scope, region, slot, false, onCandidateFetchFailure),
        })
      : enforceCityFacilityLimit(
          await ensureCityLandmarkAnchors(scope, region, balanceCityDayGroups(geoOrderedDayGroups, minViableSpots(style, days), region), onCandidateFetchFailure, minViableSpots(style, days), days, landmarkTrace),
          region,
        );
  // 작업지시서 2026-09-23 §3-b — 각 날짜의 첫 스팟이 평점 신호 없이
  // 시작하지 않도록 순서를 조정한다. 반드시 라우팅(바로 아래
  // routeDayStops) 이전에 해야 한다 — 이후에 순서만 바꾸면 구간
  // 이동시간(toNextMinutes)이 실제와 다른 스팟 쌍을 가리키게 된다
  // (routeDayStops는 "순서상 이웃한 두 스톱" 사이만 조회하므로, 순서를
  // 정한 뒤에 조회해야 항상 맞는다). preferRatedFirstStop 주석 참고 —
  // 스팟을 빼지 않고 순서만 바꾼다(§3-a 제외는 여전히 보류).
  // 작업지시서 2026-10-12 "하루 안 방문 순서가 지그재그입니다" §2① — 앵커·보충·재배분·선착장 삽입이 모두 끝난 지금
  // 하루 단위로 순서를 다시 계산한다(평점 있는 스팟을 1번으로 두는 선호(§3-b)는 최적 길이와 거의 같을 때만 반영).
  // 작업지시서 2026-10-21 "#333 검증" §3 — 하루 카페 최대 1을 재배치·앵커·보충이 끝난 뒤 한 번 더 건다(앞선 캡 뒤에 다른 날 카페가 옮겨 와 같은 날 카페가 둘이 된다: 칭다오 2일차).
  landmarkTrace.stage("anchored", anchoredDayGroups.flat().map((x) => x.name ?? ""));
  // 작업지시서 2026-12-05 — 앵커 보강 뒤 부분 지점(왓아룬 조망 골목)·단지 경내 건물(보롬피만 궁전)을 먼저 걸러, 아래 채우기 단계(최소 랜드마크·식사)가 빈 자리를 메우게 한다.
  let capped = dropGenericSceneryStops(dedupeFinalDayGroupsByDictionary(capDayRules(markNightViewStops(anchoredDayGroups, region), minViable), region));
  landmarkTrace.stage("day-rules(dedupe·compactness·composition)", capped.flat().map((x) => x.name ?? ""), "dedupe|compactness|composition");
  let lmFetch: LandmarkPoolFetch | null = null; // 작업지시서 2026-12-19 — health landmarksByRegion 용
  const mealPool = new Map<string, Place>(); // 식당 후보 공유 풀 — 식사 보강 단계들이 같은 후보를 다시 쓴다(새 유료 호출 없음)
  seedMealPool(mealPool, dayStops.flat()); // 처음 생성 단계에서 이미 받은 식당 후보로 미리 채운다(2026-12-21) — 보강 검색이 503 으로 막혀도 쓸 후보가 남는다
  const mealTracker = makeMealFetchTracker(onCandidateFetchFailure);
  if (indexedCourse) {
    // 색인 코스 마무리 — 대표 명소 최소 보장(도시형) → 하루 식사 최소 1. 라우팅 전 마지막 단계다.
    if (style !== "resort") {
      lmFetch = await fetchLandmarkPoolTraced((onFail, onNamedReport) => fetchLandmarkCandidates(scope, region, onFail, { onNamedReport }), `${scope}/${region}`, onCandidateFetchFailure);
      const lmPool = lmFetch.pool;
      const tracked = landmarkTrace.tracked();
      capped = markNightViewStops(
        ensureMinLandmarks(capped, tracked, lmPool, REQUIRED_LANDMARK_NAMES[region] ? Math.min(tracked.length, days * 2) : days, scope === "domestic" ? spreadKm : 8, region, (name, reason, nearPool) =>
          landmarkTrace.note(name, "ensure-min-landmarks", reason, nearPool),
        ),
        region,
      );
      landmarkTrace.stage("ensure-min-landmarks", capped.flat().map((x) => x.name ?? ""), "ensure-min-landmarks");
    }
    if (scope === "overseas") capped = dropOverseasKoreanMeals(capped);
    capped = await ensureDayMeals(capped, region, scope === "domestic" ? spreadKm : 8, (center, kind) =>
      fetchAreaCandidates(region, center, ((scope === "domestic" ? spreadKm : 8) * 1000) / 2, kind, mealTracker.onFailure),
      undefined,
      { overseas: scope === "overseas", pool: mealPool, takeFetchFailure: mealTracker.take },
    );
    if (scope === "overseas") capped = dropNoAltLatinMeals(preferHangulMeals(capped, [...mealPool.values()], region), [...mealPool.values()], region);
    capped = dedupeSameChainFinal(capped, [...mealPool.values()], region, scope === "overseas");
  }
  capped = dropGenericSceneryStops(dedupeFinalDayGroupsByDictionary(capped, region)); // 채우기 단계가 들인 스팟까지 마지막으로 한 번 더
  const finalDayGroups = orderDaysWithLog(`${scope}/${region}`, markNightViewStops(indexedCourse ? moveFacilityDayOffLast(capped) : capped, region), (s) => hasRatingHint(scope, region, s));
  console.log(`[courseBrief] path=composed ${scope}/${region} counts=${counts(finalDayGroups)}`);
  await annotateLandmarkRanks(scope, region, finalDayGroups, onCandidateFetchFailure);

  // 하루 안의 구간(순서상 이웃한 두 스톱)마다 실제 경로를 조회한다 —
  // 작업지시서 2026-09-08 "이동 거리·시간이 직선거리입니다" §3. 경로가
  // 확정적으로 없으면(예: 사량도) 그 스팟은 빠진 채로 stops가 돌아온다
  // (routeDayStops 주석 참고) — 그래서 reallocateStopsByDay가 정한
  // "어느 날"은 그대로 두되, 실제로 갈 수 있는 곳만 남긴 뒤에야 스팟
  // 형태로 조립한다. 날짜별로 서로 독립이라 병렬로 돌린다 — deadline은
  // 코스 전체(모든 날짜 합산) 공유 예산이다. 구간 수(총 스팟 수 - 날짜
  // 수)에 비례해 예산을 늘린다 — 위 ROUTING_BUDGET_MS_PER_SEGMENT 주석 참고.
  const estimatedSegments = finalDayGroups.reduce((sum, stops) => sum + Math.max(0, stops.length - 1), 0);
  const routingBudgetMs = Math.max(ROUTING_BUDGET_MS, estimatedSegments * ROUTING_BUDGET_MS_PER_SEGMENT);
  const routingDeadline = Date.now() + routingBudgetMs;
  let routedDays = await Promise.all(finalDayGroups.map((stops) => routeDayStops(scope, stops, routingDeadline)));
  const mealDiag: MealDiag = { gaps: [], facilityMealDays: [] }; // 마지막 식사 보강(라우팅 뒤)의 진단 — 날 순서가 routedDays 와 같다
  // 작업지시서 2026-09-29 "#281 검증" §2① — 라우팅이 스팟을 "경로 없음"으로
  // 빼면(위 routeDayStops) 위에서 맞춘 하루 최소 2곳이 다시 깨진다(코타키나
  // 발루 d2에 1곳만 남은 실측 — 재배분은 라우팅 이전에 돌아 이 제거를 못
  // 본다). 휴양형은 라우팅 *이후*의 분포로 한 번 더 재배분하고, 스팟이
  // 바뀐 날만 다시 라우팅한다(구간 이동시간·경로가 새 스팟 순서와 맞도록).
  const routedDaysBeforeRebalance = routedDays.reduce((sum, d) => sum + d.stops.length, 0);
  landmarkTrace.stage("routed", routedDays.flatMap((d) => d.stops.map((x) => x.name ?? "")), "no-route");
  {
    const before = routedDays.map((d) => d.stops);
    let rebalanced = capDayRules(style === "resort" ? rebalanceResortDays(before) : balanceCityDayGroups(before, minViable, region), minViable);
    // 재배치·상한 정리가 식사를 빼서 식당이 0 인 날이 다시 생길 수 있다 — 색인 코스는 마지막으로 한 번 더 채운다(구성이 바뀐 날은 아래에서 다시 순서·경로를 잡는다). 작업지시서 2026-10-30 §2④.
    if (indexedCourse) {
      if (scope === "overseas") rebalanced = dropOverseasKoreanMeals(rebalanced);
      rebalanced = markNightViewStops(
        await ensureDayMeals(rebalanced, region, scope === "domestic" ? spreadKm : 8, (center, kind) => fetchAreaCandidates(region, center, ((scope === "domestic" ? spreadKm : 8) * 1000) / 2, kind, mealTracker.onFailure), mealDiag, { overseas: scope === "overseas", pool: mealPool, takeFetchFailure: mealTracker.take }),
        region,
      );
      if (scope === "overseas") rebalanced = dropNoAltLatinMeals(preferHangulMeals(rebalanced, [...mealPool.values()], region), [...mealPool.values()], region);
      rebalanced = dedupeSameChainFinal(rebalanced, [...mealPool.values()], region, scope === "overseas");
    }
    rebalanced = dropGenericSceneryStops(dedupeFinalDayGroupsByDictionary(rebalanced, region)); // 라우팅 뒤 재배치·식사 보강으로 들어온 스팟까지(2026-12-05)
    // 구성이 바뀐 날만 순서를 다시 계산한다(같은 구성의 날은 이미 라우팅된 순서 그대로 — 재라우팅 방지).
    const sameMembers = (a: FinalStop[], b: FinalStop[]) => a.length === b.length && a.every((s) => b.some((o) => o.id === s.id));
    if (scope === "domestic" && isStrictSpanRegion(region)) logDaySpan(region, rebalanced, spreadKm);
    const after = rebalanced.map((stops, i) => (sameMembers(stops, before[i]) ? before[i] : orderDaysWithLog(`${scope}/${region}(post-route)`, [stops], (st) => hasRatingHint(scope, region, st))[0]));
    const changed = after.map((stops, i) => stops.map((s) => s.id).join("|") !== before[i].map((s) => s.id).join("|"));
    console.log(`[courseBrief] path=post-route-rebalance ${scope}/${region} routed=${counts(before)} after=${counts(after)} changed=[${changed.join(",")}]`);
    landmarkTrace.stage("post-route-rebalance", after.flatMap((d) => d.map((x) => x.name ?? "")), "post-route-rebalance");
    if (changed.some(Boolean)) {
      routedDays = await Promise.all(after.map((stops, i) => (changed[i] ? routeDayStops(scope, stops, routingDeadline) : Promise.resolve(routedDays[i]))));
    }
  }
  // 마지막 안전망(작업지시서 2026-12-09) — 라우팅이 식당을 빼 종일시설 아닌 날이 식사 0끼가 됐으면, 이미 받아 둔 후보 풀(새 검색 없음)로 한 번 더 채우고 바뀐 날만 다시 라우팅한다.
  if (indexedCourse && zeroMealDayIndexes(routedDays.map((d) => d.stops.filter(isRestaurantStop).length), routedDays.map((d) => d.stops.some(isDayFacility))).length > 0) {
    const before = routedDays.map((d) => d.stops);
    const earlierFailures = new Map(mealDiag.gaps.filter((g) => g.fetchFailed).map((g) => [g.day, g.failStatus]));
    mealDiag.gaps = [];
    let repaired = await ensureDayMeals(scope === "overseas" ? dropOverseasKoreanMeals(before) : before, region, scope === "domestic" ? spreadKm : 8, async () => [...mealPool.values()], mealDiag, { overseas: scope === "overseas", pool: mealPool });
    for (const g of mealDiag.gaps) {
      const st = earlierFailures.get(g.day); // 이 안전망은 이미 받은 풀만 쓰므로, 앞 단계의 검색 실패 사유를 이어 붙인다
      if (st && !g.fetchFailed) Object.assign(g, { fetchFailed: true, failStatus: st });
    }
    repaired = dedupeFinalDayGroupsByDictionary(repaired, region);
    repaired = dedupeSameChainFinal(repaired, [...mealPool.values()], region, scope === "overseas");
    const sameIds = (a: FinalStop[], b: FinalStop[]) => a.length === b.length && a.every((s, k) => s.id === b[k].id);
    const changedDays = repaired.map((stops, i) => !sameIds(stops, before[i]));
    console.log(`[day-meals] region=${region} repair-pass changed=[${changedDays.join(",")}]`);
    if (changedDays.some(Boolean)) {
      routedDays = await Promise.all(repaired.map((stops, i) => (changedDays[i] ? routeDayStops(scope, orderDaysWithLog(`${scope}/${region}(meal-repair)`, [stops], (st) => hasRatingHint(scope, region, st))[0], routingDeadline) : Promise.resolve(routedDays[i]))));
    }
  }

  // 총 개수 채우기(작업지시서 2026-12-21) — 정리·라우팅이 끝난 뒤에도 최소 개수에 모자라면(다낭 3박4일 11<12) 이미 받은 후보(명소 풀 → 처음 생성한 스팟)로 모자란 만큼만 채운다.
  // 새 검색·LLM 호출 없음. 넣은 곳이 "경로 없음"으로 빠지면 다음 후보를 최대 SHORTFALL_FILL_MAX_ROUTE_FAILURES 번까지만 본다. 그래도 모자라면 채우지 않고 지금처럼 저장하지 않는다.
  const filledNames: string[] = [];
  const countRouted = () => routedDays.reduce((n, d) => n + d.stops.length, 0);
  const countBeforeFill = countRouted();
  if (indexedCourse && countBeforeFill < minViable) {
    const fillCandidates: Place[] = [...(lmFetch?.pool ?? []), ...dayStops.flat()];
    const tried = new Set<string>();
    let routeFailures = 0;
    while (countRouted() < minViable && routeFailures <= SHORTFALL_FILL_MAX_ROUTE_FAILURES) {
      const current = routedDays.map((d) => d.stops);
      const pick = pickShortfallStop(current, fillCandidates, tried, scope === "domestic" ? spreadKm : 8, region, scope === "overseas");
      if (!pick) break;
      tried.add(pick.stop.id);
      const ordered = orderDaysWithLog(`${scope}/${region}(fill)`, [[...current[pick.dayIdx], pick.stop]], (st) => hasRatingHint(scope, region, st))[0];
      const routed = await routeDayStops(scope, ordered, routingDeadline);
      if (routed.stops.length >= current[pick.dayIdx].length + 1 && routed.stops.some((x) => x.id === pick.stop.id)) {
        routedDays[pick.dayIdx] = routed;
        filledNames.push(String(pick.stop.name ?? ""));
      } else {
        routeFailures += 1;
        console.log(`[fill-spots] region=${region} name=${pick.stop.name} no-route (failures=${routeFailures})`);
      }
    }
    console.log(`[fill-spots] region=${region} days=${days} before=${countBeforeFill} after=${countRouted()} min=${minViable} filled=[${filledNames.join(",")}]`);
  }

  let baseOrder = 1;
  let totalDistanceKm = 0;
  const allSpots: CourseBriefSpot[] = [];
  const mapPaths: string[] = [];
  const dayTotals: CourseBrief["dayTotals"] = [];
  routedDays.forEach(({ stops, segments }, i) => {
    const { spots, distanceKm } = assembleDaySpots(stops, segments, baseOrder, scope, region, (i + 1) as CourseDays);
    allSpots.push(...spots);
    totalDistanceKm += distanceKm;
    baseOrder += spots.length;
    // 작업지시서 2026-09-15 "공유 품질 4건" §3 — 날짜(i)마다 다른 색으로
    // 되칠해, 여러 날짜 동선이 한 지도에 겹쳐도 하루씩 구분되게 한다.
    // 이어서 같은 날짜 "도보 구간이 직선으로 그려집니다" §5 — 실제 경로가
    // 없는(points === null) 구간은 요일 색 대신 회색(추정 표시)이 우선한다.
    mapPaths.push(...segments.map((s) => (s.points == null ? recolorMapPathAsEstimated(s.mapPath) : recolorMapPathForDay(s.mapPath, i))));
    dayTotals.push({ day: (i + 1) as CourseDays, distanceKm: round1(distanceKm), spotCount: spots.length, ...(stops.some(isDayFacility) ? { facilityDay: true as const } : {}), ...(mealDiag.facilityMealDays.includes(i + 1) && !stops.some(isRestaurantStop) ? { facilityMeal: true as const } : {}) });
  });
  // 실패해도 조용히 직선으로 폴백해왔다 — 작업지시서 2026-09-11 "해외
  // 경로가 조용히 직선으로 떨어지고 있습니다" §3: "그걸 아무도 모르게
  // 만든 게 코드 문제". 지금은 로그로라도 남긴다(logger 모듈이 따로
  // 없어 이 파일의 기존 관례 그대로 console 사용 — generateDay의
  // console.error와 같은 패턴).
  const initialDistanceSource = computeDistanceSource(allSpots);
  if (initialDistanceSource !== "route") {
    console.warn(`[courseBrief] ${scope}/${region} 코스의 일부 구간이 실제 경로를 못 구해 직선거리로 대체됐습니다 (distanceSource="${initialDistanceSource}")`);
  }
  // 조용히 틀린 코스를 캐시·반환하는 대신 "지원하지 않는 지역"과
  // 동일하게 명시 거부한다(looksLikeMismatchedOverseasResult 주석 참고).
  if (looksLikeMismatchedOverseasResult(scope, allSpots)) {
    throw new UnsupportedRegionError(region);
  }
  // 요청한 days보다 실제로 채워진 날짜 수가 적을 수 있다(1일차부터 비면
  // dayStops가 아예 비고, 이 경우도 최소 1일로 보고한다 — 기존 동작 유지).
  // 실제 경로 검증으로 어느 날의 스팟이 줄어드는 것(심지어 1곳까지)은
  // 날짜 자체를 없애지 않는다 — §3은 "그 스팟을 빼라"는 것이지 "그
  // 날짜를 스킵하라"는 게 아니다(스팟이 3곳 미만이 되는 지역 전체를
  // 스킵할지는 이 응답을 쓰는 AutoPipeline 쪽 C-2 계약의 몫).
  const actualDays = Math.max(1, finalDayGroups.length) as CourseDays;
  let brief: CourseBrief = {
    region,
    days: actualDays,
    totalDistanceKm: round1(totalDistanceKm),
    spots: allSpots,
    imageUrl: null,
    appUrl,
    ratingPolicy: "on-click",
    distanceSource: initialDistanceSource,
    dayTotals,
    dayImageUrls: [],
  };

  // 여기까지가 "구조" 단계 — 순서·실제 경로 거리/소요시간·카탈로그
  // 평점까지 전부 확정됐다. ⚠️ 실제 경로 조회(routeDayStops)는 외부
  // I/O이지만 이 단계 안에 포함된다 — totalDistanceKm/toNextMinutes가
  // 이 지시서의 핵심 대상이라 "구조"로 취급해 먼저 캐시에 반영해야
  // 한다(아래 라이브 보강이 타임아웃/에러로 끊겨도 다음 호출은 최소한
  // 실제 경로가 반영된 이 결과를 즉시 캐시 히트로 받는다 — 작업지시서
  // 2026-09-01 "응답 시간" §2-2). 대신 ROUTING_BUDGET_MS로 예산을 두고,
  // 넘기면 직선 추정으로 조용히 폴백한다(routeDayStops 주석 참고) — 여기서
  // 무한정 기다려 응답 자체가 늦어지지 않게 한다.
  //
  // 작업지시서 2026-09-23 "#266 검증: 둘은 됐고, 404는 라우트 미실행이
  // 거의 확실합니다" §3 — 실측: "고베 d2 → 422 insufficient_spots ·
  // 321ms"에서 321ms는 라이브 생성이 아니라 캐시 히트였다. 스팟이 API
  // 자체 최소 기준(MIN_VIABLE_SPOTS) 미만인 실패 결과까지 그대로
  // 캐시했더니, 수정을 배포해도 캐시 TTL(26시간)이 지나기 전까지 같은
  // 실패가 그대로 반복되는 문제가 났다 — "일시적 실패"가 "하루짜리
  // 장애"로 굳는다. 이 밑으로는 캐시하지 않는다 — 다음 요청이 처음부터
  // 다시 시도할 기회를 갖는다(dedupeInFlight가 여전히 동시 요청은
  // 하나로 합친다).
  console.log(`[courseBrief] path=totals ${scope}/${region} generated=${dayStops.flat().length} reallocated=${geoOrderedDayGroups.flat().length} composed=${finalDayGroups.flat().length} routed=${routedDaysBeforeRebalance} final=${allSpots.length}`);
  if (indexedCourse) {
    const mealsPerDay = routedDays.map((d) => d.stops.filter(isRestaurantStop).length);
    console.log(`[day-meals] region=${region} final mealsPerDay=[${mealsPerDay.join(",")}]`);
    const facilityDays = routedDays.map((d) => d.stops.some(isDayFacility));
    // 작업지시서 2026-12-02 — 종일시설 날이 아닌데 식당 0 인 날은 경고로 남긴다(health lastAnchorReport.zeroMealDays 에도 실린다).
    const zeroMealDays = zeroMealDayIndexes(mealsPerDay, facilityDays).map((i) => i + 1);
    if (zeroMealDays.length > 0) console.warn(`[day-meals] WARN region=${region} 종일시설 아닌 날 식사 0: day=[${zeroMealDays.join(",")}] mealsPerDay=[${mealsPerDay.join(",")}]`);
    const mealGapReasons = mealDiag.gaps.filter((g, i, arr) => mealsPerDay[g.day - 1] === 0 && arr.findLastIndex((x) => x.day === g.day) === i);
    const mealPlaces = scope === "overseas" ? routedDays.flatMap((d, i) => d.stops.filter(isRestaurantStop).map((x) => ({ day: i + 1, name: String(x.name ?? "").slice(0, 40), category: String(x.category ?? ""), ...(isLatinOnlyName(x.name) && !findHangulMealAlternative(x, [...mealPool.values()], routedDays.flatMap((r) => r.stops), region) ? { noAlt: true } : {}) }))) : [];
    const anchorReport = landmarkTrace.finish(allSpots.map((x) => x.name));
    if (lmFetch) {
      const dict = REQUIRED_LANDMARK_NAMES[region] ?? [];
      void recordLandmarkRegion(`${region}/${daysToLabel(days)}`, landmarkRecordForBuild({
        at: new Date().toISOString(),
        poolSize: lmFetch.pool.length,
        namedFound: lmFetch.namedFound,
        namedFailed: lmFetch.namedFailed,
        placedDict: dict.filter((d) => allSpots.some((s) => matchesLandmarkName(s.name ?? "", d))),
        dictSize: dict.length,
        fetchFailed: lmFetch.fetchFailed,
        ...(lmFetch.failStatus ? { failStatus: lmFetch.failStatus } : {}),
      }, { searchFailed, cacheable: isCacheableBrief(allSpots, style, days, region) })); // 2026-12-24 저장 안 되는 실패 빌드는 직전 기록을 덮지 않는다
    }
        // 작업지시서 2026-12-21 — 최소 개수에 모자라거나 채운 코스는 단계별 장소 수·빠진 이름과 사유·채운 이름을 남긴다(health lastAnchorReport.spotFlow).
    const spotFlow: SpotFlowReport | undefined =
      allSpots.length < minViable || filledNames.length > 0
        ? (() => {
            const names = (groups: readonly (readonly { name?: string }[])[]) => groups.flatMap((g) => g.map((x) => String(x.name ?? "")));
            const generated = names(dayStops);
            const composed = names(finalDayGroups);
            const lost: SpotFlowReport["lost"] = [];
            const diff = (from: string[], to: string[], reason: string) => {
              const left = [...to];
              for (const n of from) {
                const i = left.indexOf(n);
                if (i >= 0) left.splice(i, 1);
                else lost.push({ name: n.slice(0, 40), reason });
              }
            };
            diff(generated, composed, "rules(dedupe·compactness·composition·cap)");
            diff(composed, names(routedDays.map((d) => d.stops)).filter((n) => !filledNames.includes(n)), "no-route-or-post-route");
            return {
              stages: [
                { stage: "generated", count: generated.length },
                { stage: "rules", count: composed.length },
                { stage: "routed", count: routedDaysBeforeRebalance },
                { stage: "final-before-fill", count: countBeforeFill },
                { stage: "final", count: allSpots.length },
              ],
              lost: lost.slice(0, 12),
              filled: filledNames,
            };
          })()
        : undefined;
    void recordAnchorReport({ ...anchorReport, ...(spotFlow ? { spotFlow } : {}), mealsPerDay, facilityDays, ...(mealPlaces.length > 0 ? { mealPlaces } : {}), ...(zeroMealDays.length > 0 ? { zeroMealDays } : {}), ...(mealGapReasons.length > 0 ? { mealGapReasons } : {}) }); // health courseBuild.lastAnchorReport
  }
  console.log(`[courseBrief] path=assembled ${scope}/${region} dayCounts=[${dayTotals.map((d) => d.spotCount).join(",")}] spots=${allSpots.length} km=${round1(totalDistanceKm)} cacheable=${isCacheableBrief(allSpots, style, days, region)}`);
  // 작업지시서 2026-12-18 — 스팟 수는 충분한데 사전 대표 명소가 0곳이라 저장만 거르는 경우: 이전 저장본은 그대로 두고, 사유를 로그·health(landmarkGuardSkippedToday)에 남긴다.
  // 작업지시서 2026-12-21 degraded-brief-guard — 검색이 실패한 색인 코스가 사전 대표 명소 min(일수, 사전 수)곳에 못 미치면(0곳이 아니어도) 저장하지 않는다(구조·최종 저장·사이트맵 기록 모두).
  // 단, 대신 보여 줄 지난 저장본이 없으면 저장한다 — 저장하지 않으면 다음 방문부터 실패 쿨다운에 걸려 빈 "새로 고치는 중" 화면이 된다(부실본이라도 빈 화면보다 낫고, 다음 워밍이 부실본을 먼저 갱신한다).
  const shortfallReason = indexedCourse && isCacheableBrief(allSpots, style, days, region) ? degradedBriefReason(allSpots, region, days, searchFailed) : null;
  const degradedReason = shortfallReason && (await peekUsableStaleBrief(region, days)) ? shortfallReason : null;
  if (isCacheableBrief(allSpots, style, days) && !meetsLandmarkRequirement(allSpots, region)) {
    console.warn(`[courseBrief] path=landmark-guard ${scope}/${region} days=${days} spots=${allSpots.length} 사전 대표 명소 0곳 — 저장 안 함(이전 저장본 유지)`);
    await recordLandmarkGuardSkip(`${region}/${daysToLabel(days)}`);
  } else if (degradedReason) {
    console.warn(`[courseBrief] path=degraded-guard ${scope}/${region} days=${days} spots=${allSpots.length} ${degradedReason} — 검색 실패 + 대표 명소 부족, 저장 안 함(이전 저장본 유지)`);
    await recordLandmarkGuardSkip(`${region}/${daysToLabel(days)} ${degradedReason}`);
  }
  if (degradedReason) onDegraded?.(degradedReason);
  if (isCacheableBrief(allSpots, style, days, region) && !degradedReason) {
    await writeBriefCache(cacheKey, brief).catch((err) => {
      console.error("[courseBrief] structure cache write failed:", err);
    });
  }

  // 작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만" — 평점 라이브 보강(liveEnrichSpots)과 "평점 있는 곳을 1번 자리로" 후처리를 없앴다. 코스는 평점을 쓰지 않는다.
  void enrichBudgetMs; // 호출부(워밍 크론·라우트) 시그니처 호환 — 더는 쓰지 않는다
  const finalSpots = brief.spots;
  const finalMapPaths = [...mapPaths];

  // 전체 지도와 일자별 지도를 병렬로 만든다(작업지시서 2026-09-29 §1) —
  // 각 호출이 독립이고 개별 타임아웃(MAP_CALL_TIMEOUT_MS)이 있어, 직렬로
  // 돌리면 일수만큼 늘어날 지연을 한 번(최대 5초)으로 묶는다.
  // 작업지시서 2026-10-01 "Vercel 로그 판독 결과" §3 — 캐시하지 않는(= 422로 갈) 결과는
  // 지도를 만들 이유가 없다. 같은 경로에 다시 쓰다 "blob already exists" 오류 소음도 낸다.
  const mapsNeeded = isCacheableBrief(finalSpots, style, days, region) && !degradedReason; // 부실해서 저장하지 않는 코스는 지도도 만들지 않는다(같은 경로의 지난 저장본 지도를 덮어쓰지 않게)
  let imageUrl: string | null = null;
  let dayImageUrls: (string | null)[] = routedDays.map(() => null);
  if (mapsNeeded) {
    ({ imageUrl, dayImageUrls } = await prepareCourseMaps(
      region,
      days,
      finalSpots,
      finalMapPaths,
      routedDays.map((d) => d.stops.length),
    ));
  }
  brief = {
    ...brief,
    spots: finalSpots,
    imageUrl,
    dayImageUrls,
    totalDistanceKm: round1(totalDistanceKm),
    distanceSource: computeDistanceSource(finalSpots),
    dayTotals: [...dayTotals],
  };

  if (isCacheableBrief(brief.spots, style, days, region) && !degradedReason) {
    await writeBriefCache(cacheKey, brief).catch((err) => {
      console.error("[courseBrief] final cache write failed:", err);
    });
    await recordConfirmedCoursePage(brief, style, days);
  }

  return brief;
}

/**
 * 같은 key로 부른 여러 호출을 하나의 진행 중인 Promise로 합친다 — 작업
 * 지시서 2026-09-22 "24개 전부 아직 404입니다" §4가 지적한 대로, 지난
 * 라운드(PR #262, getCachedCourseBrief로 라이브 생성 자체를 없앰)는
 * "캐시가 없으면 크론이 돌 때까지 404"라는 더 나쁜 회귀를 냈다 — 실측
 * (`/api/content/course-brief`)으로 확인된 대로 캐시가 비어 있어도
 * 라이브 생성 자체는 정상 동작하니, 폴백을 없애는 대신 "같은 key의
 * 라이브 생성이 동시에 두 번 이상 돌지 않게" 막는 쪽이 맞다.
 *
 * courseBrief.ts의 실제 생성 경로(generateDay→generateCourseV2)의 1일차는
 * Anthropic LLM 취향 큐레이션(curateTaste)을 거치는데(2·3일차는 이미
 * skipLlm:true), 이 호출엔 temperature를 고정하지 않아 완전히 같은
 * 프롬프트를 넣어도 매번 다른 상위 3개 숏리스트가 나올 수 있다 —
 * 원래 지시서(2026-09-22 "sitemap에 올린 코스 페이지 20개가 전부
 * 404입니다") §2가 관찰한 "메타데이터는 성공, 본문만 notFound()" 모순의
 * 실제 원인으로 보인다(직전 라운드가 지목한 courseRecommend.ts의
 * pickDeterministic은 v1 전용 함수라 이 경로에서 애초에 호출되지 않는다
 * — 그 진단은 틀렸었다). React `cache()`는 generateMetadata와 페이지
 * 본문 사이에서 이 LLM 호출의 결과를 공유해주지 못했다(Next.js 16
 * 스트리밍 메타데이터가 둘을 별도 실행 트랙으로 다루는 것으로 보이며,
 * 정확한 내부 메커니즘은 확증하지 못함) — 반면 이 Map은 React의
 * 요청 스코프가 아니라 모듈 스코프(같은 Node 프로세스 안에서는 항상
 * 공유됨)라 그 경계와 무관하게 동작한다.
 *
 * LLM 출력 자체를 결정론으로 만드는 건(temperature=0으로도 완전한
 * bit-for-bit 재현은 보장되지 않는다) 이 지시서 범위를 넘는 코스 생성
 * 품질 변경이라 손대지 않았다 — 대신 "같은 key로는 라이브 생성이
 * 정확히 한 번만 돈다"를 보장해 그 비결정성이 결과에 드러날 기회
 * 자체를 없앤다. 진행 중인 build가 끝나면(성공/실패 상관없이) map에서
 * 지운다 — 그래야 다음 요청이 새로 캐시를 확인하고, 정말 필요하면 새
 * build를 다시 시도할 수 있다.
 */
export function dedupeInFlight<T>(inFlight: Map<string, Promise<T>>, key: string, run: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) return existing;
  const promise = run().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}

const inFlightBriefBuilds = new Map<string, Promise<CourseBrief>>();

/** 같은 조합의 백그라운드 재생성을 10분에 한 번으로 묶는 DB 잠금(place_candidate_cache 행). 얻으면 true. 잠금 조회가 실패하면 시도하지 않는다(재생성은 어디까지나 최적화). */
const REBUILD_LOCK_MINUTES = 10;
export async function acquireRebuildLock(cacheKey: string): Promise<boolean> {
  try {
    const r = await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, '{}'::jsonb)
       on conflict (cache_key) do update set payload = '{}'::jsonb, created_at = now()
         where place_candidate_cache.created_at < now() - ($2 || ' minutes')::interval
       returning cache_key`,
      [`rebuild-lock:${cacheKey}`, String(REBUILD_LOCK_MINUTES)],
    );
    return (r.rowCount ?? 0) > 0;
  } catch (err) {
    console.error("[courseBrief] rebuild lock failed:", err);
    return false;
  }
}

/**
 * 직전 버전 캐시를 서빙한 요청이 응답을 보낸 뒤 새 버전을 만든다 — Next.js `after()`(Vercel 에선 waitUntil)로 감싸 응답 직후 잘리지 않게 한다.
 * 출처 "rebuild"(워밍과 같은 몫 — 오늘 상한의 50% — 이지만 사용량은 따로 센다)로 돌려 Places 사용량이 그 안에 머물고, 사용자 직접 요청·검색의 몫을 먹지 않는다. 로그:
 * `path=rebuild-start|rebuild-done|rebuild-fail reason=…|rebuild-skip reason=lock`. 요청 스코프 밖(테스트·스크립트)이면 `after` 가 던지므로 그냥 백그라운드로 띄운다.
 */
export function scheduleBackgroundRebuild(rawRegion: string, days: CourseDays, cacheKey: string, requestSource: "user" | "bot" = "user"): void {
  const run = async () => {
    try {
      if (requestSource === "bot") await bumpCourseCounter("botRebuild"); // 설계상 로봇은 여기 오지 않는다 — health courseBuild.rebuildTriggeredByBotToday 가 0 인지 확인용
      if (!(await acquireRebuildLock(cacheKey))) {
        console.log(`[courseBrief] path=rebuild-skip key=${cacheKey} reason=lock`);
        await recordRebuildEvent({ key: cacheKey, result: "skipped-lock" });
        return;
      }
      // 작업지시서 2026-10-22 "#336 검증" §2② — 오늘 재생성 몫(text-pro/집계)이 없으면 빈 후보로 빌드를 시도하지 않고 "deferred: budget" 으로 기록한 뒤 다음 워밍 때 먼저 만든다.
      if (await runWithMapsSource("rebuild", () => isMapsThrottled("text-pro"))) {
        console.log(`[courseBrief] path=rebuild-deferred key=${cacheKey} reason=budget`);
        await recordRebuildEvent({ key: cacheKey, result: "deferred", detail: "budget" });
        await recordDeferredRebuild(rawRegion, days);
        return;
      }
      console.log(`[courseBrief] path=rebuild-start key=${cacheKey}`);
      await recordRebuildEvent({ key: cacheKey, result: "started" });
      const brief = await runWithMapsSource("rebuild", () => getCourseBrief(rawRegion, days));
      const dayCounts = (brief.dayTotals ?? []).map((d) => d.spotCount).join(",");
      console.log(`[courseBrief] path=rebuild-done key=${cacheKey} spots=${brief.spots.length} dayCounts=[${dayCounts}]`);
      // 작업지시서 2026-10-29 "#343 검증" §2③ — 만들었지만 저장 기준(얇음)을 못 넘어 버려진 것을 "ok" 로 보이지 않게 한다.
      const rebuildStyle = styleForRegion(resolveRegionAlias(rawRegion));
      if (!isCacheableBrief(brief.spots, rebuildStyle, days, resolveRegionAlias(rawRegion))) {
        await recordRebuildEvent({ key: cacheKey, result: "thin-rejected", detail: `spots=${brief.spots.length} need=${minViableSpots(rebuildStyle, days)}${meetsLandmarkRequirement(brief.spots, resolveRegionAlias(rawRegion)) ? "" : " landmarks=0"}` });
        return;
      }
      await recordRebuildEvent({ key: cacheKey, result: "ok", detail: `spots=${brief.spots.length}` });
    } catch (err) {
      const reason = err instanceof TransientApiFailureError ? `transient(spots=${err.spotCount})` : err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160);
      // 빌드 중에 몫이 바닥나 후보를 못 얻은 경우도 실패가 아니라 미룸이다.
      if (err instanceof TransientApiFailureError && err.spotCount === 0 && (await runWithMapsSource("rebuild", () => isMapsThrottled("text-pro")))) {
        console.log(`[courseBrief] path=rebuild-deferred key=${cacheKey} reason=budget(mid-build)`);
        await recordRebuildEvent({ key: cacheKey, result: "deferred", detail: "budget" });
        await recordDeferredRebuild(rawRegion, days);
        return;
      }
      console.warn(`[courseBrief] path=rebuild-fail key=${cacheKey} reason=${reason}`);
      await recordRebuildEvent({ key: cacheKey, result: "fail", detail: reason });
    }
  };
  // 예약했다는 사실을 먼저 남긴다 — health 에서 "scheduled 인데 started 가 없다"면 after() 가 실행되지 않은 것이다(작업지시서 2026-10-21 "v44 재생성 멈춤" §2①).
  void recordRebuildEvent({ key: cacheKey, result: "scheduled" });
  try {
    after(run);
  } catch {
    void run(); // 요청 스코프 밖 — 기다리지 않고 띄운다
  }
}

/**
 * GET /api/content/course-brief와 워밍 크론이 공통으로 쓰는 진입점 —
 * 별칭 정규화 → 캐시 확인 → 미스 시 buildBrief(같은 key는
 * dedupeInFlight로 한 번만).
 *
 * 작업지시서 2026-09-23 "한국인이 가장 많이 가는 나라 셋이 0개입니다"
 * §5 — resolveRegionAlias를 이 함수의 맨 앞, 다른 어떤 처리보다도
 * 먼저 부른다. 이후의 모든 것(isSupportedRegion, resolveScope, 캐시
 * 키, buildBrief)이 정본 이름만 보게 되므로, 호출부 각각이 별칭을
 * 알 필요가 없다.
 */
export async function getCourseBrief(
  rawRegion: string,
  days: CourseDays,
  enrichBudgetMs: number = DEFAULT_ENRICH_BUDGET_MS,
  options: { refresh?: boolean; requestSource?: CourseRequestSource; userAgent?: string | null; /** 블로그(utm_source=maeilg) 유입 사람 요청 — 동기 빌드가 나면 blogLandingSync 로 함께 센다(측정 전용). */ fromBlog?: boolean; /** 사람 방문이 들어온 경로(측정 전용) — 없으면 other. */ humanEntry?: HumanEntry; /** 작업지시서 2026-12-21 — 코스 페이지 전용: 색인 코스의 동기 빌드가 부실하게 끝났거나(DegradedBriefError) 하루 몫이 이미 바닥이면(SyncBuildSkippedError "throttled") 쓸 수 있는 지난 저장본이 있을 때 빌드·저장 대신 알려 준다. */ preferStaleOnDegraded?: boolean } = {},
): Promise<CourseBrief> {
  const region = resolveRegionAlias(rawRegion);
  // 작업지시서 2026-10-21 "#333 검증" §2 — 검색 로봇(User-Agent 이름 목록)은 캐시(직전 버전 포함)가 있으면 그대로 받고, 재생성·방문 기록·워밍 대상 선정에 쓰이지 않는다.
  // 작업지시서 2026-10-27 "사람 방문 218" §2 — 출처: user(사람) · bot · internal(AutoPipeline 등 우리 서버 호출) · api(브라우저가 아닌 직접 호출). bot·api 는 캐시가 없으면 만들지 않고(503),
  // internal 은 동기 빌드를 허용한다. 사람(user)만 방문 기록·백그라운드 재생성 대상이다.
  const requestSource: CourseRequestSource = options.requestSource ?? "user";
  const noBuild = requestSource === "bot" || requestSource === "api";
  console.log(`[course-brief] source=${isBackgroundSource(currentMapsSource()) ? currentMapsSource() : requestSource} region=${region} days=${days}`);
  if (!isBackgroundSource(currentMapsSource())) {
    await bumpCourseCounter(requestSource === "user" ? "human" : requestSource); // health courseBuild.visitsBySource
    if (requestSource === "user") await bumpHumanEntry(options.humanEntry ?? "other"); // health courseBuild.humanByEntryToday
    if (options.userAgent !== undefined) await recordUserAgent(options.userAgent); // health courseBuild.topUserAgents
    if (requestSource === "user" && options.userAgent !== undefined) await recordHumanUserAgent(options.userAgent); // health courseBuild.topHumanUserAgentsToday
    if (requestSource === "user" && options.userAgent !== undefined) await recordHumanUaCourse(options.userAgent, `${region}/${days}`); // health courseBuild.humanUaCourseSpreadToday
  }
  // 작업지시서 2026-09-30 "#287 검증" §2 — 요청이 어느 경로로 가는지 조건 없이
  // 로그로 남긴다(진입 → path=… 분기). 필터 문자열: "[courseBrief] enter" ·
  // "[courseBrief] path=".
  console.log(`[courseBrief] enter raw=${rawRegion} region=${region} days=${days} style=${styleForRegion(region)} version=${COURSE_ALGO_VERSION}`);
  // 캐시를 들여다보기도 전에 거른다 — 이 검사가 생기기 전에 "발리" 같은
  // 미지원 지역이 이미 잘못된 응답으로 캐시돼 있었을 수 있는데, 캐시부터
  // 확인하면 그 오염된 응답을 이 수정 이후에도 계속 돌려주게 된다.
  if (!isSupportedRegion(region)) {
    console.log(`[courseBrief] path=unsupported region=${region}`);
    throw new UnsupportedRegionError(region);
  }
  const scope = resolveScope(region);
  const style = styleForRegion(region);
  const cacheKey = briefCacheKey(scope, region, days);
  // 작업지시서 2026-09-30 "#288" §2② — refresh면 저장된 최종 브리프를 읽지
  // 않고 새로 만든다(만든 결과가 캐시 가능하면 기존 쓰기 경로가 덮어쓴다).
  // 호출부(course-brief 라우트)가 토큰을 검증한 뒤에만 true로 넘긴다.
  const cached = options.refresh
    ? null
    : await readBriefCache(cacheKey).catch((err) => {
        console.error("[courseBrief] cache read failed:", err);
        return null;
      });
  if (options.refresh) console.log(`[courseBrief] path=refresh key=${cacheKey} (저장된 브리프 무시)`);
  if (cached) {
    console.log(`[courseBrief] path=cache-hit key=${cacheKey} spots=${cached.spots.length} dayCounts=[${(cached.dayTotals ?? []).map((d) => d.spotCount).join(",")}]`);
    return cached;
  }
  // 작업지시서 2026-10-15 장애 §3④⑤ — stale-while-rebuild: 사용자 요청이 새 버전 캐시가 없다고 재빌드를 유발하지 않는다. 같은 조합의 직전 버전 캐시(26시간 이내)가
  // 있으면 그걸 반환하고, 새 버전은 워밍 크론이 페이싱 안에서 천천히 만든다(방문 기록이 남아 있어 대상이 된다). 워밍 자신과 refresh 는 새로 만든다.
  if (!options.refresh && !isBackgroundSource(currentMapsSource())) {
    const previous = await readPreviousVersionBrief(scope, region, days).catch((err) => {
      console.error("[courseBrief] previous-version read failed:", err);
      return null;
    });
    if (previous) {
      console.log(`[courseBrief] path=stale-while-rebuild key=${cacheKey} from=v${previous.version} spots=${previous.brief.spots.length}`);
      // 작업지시서 2026-10-20 "v42가 적용되지 않습니다" A-1 — 직전 버전을 내보내고 끝내면 새 버전은 워밍 크론(하루 지역 2개)만 만들어 사실상 멈춰 있었다. 응답을 보낸 뒤(`after`)
      // 새 버전을 한 번 만든다 — 방문된 조합만, 워밍과 같은 몫(50%)의 페이싱 안에서, 같은 조합은 10분에 한 번만.
      await bumpCourseCounter("stale"); // health courseBuild.staleServedToday
      if (requestSource === "user") scheduleBackgroundRebuild(rawRegion, days, cacheKey, "user");
      return previous.brief;
    }
    // 로봇은 캐시가 하나도 없으면 만들지 않는다 — 503(일시 불가)로 돌려 사이트맵 순회가 Places 호출을 일으키지 않게 한다(404 금지).
    if (noBuild) {
      console.log(`[courseBrief] path=${requestSource}-no-cache key=${cacheKey} (만들지 않음 → 503)`);
      throw new TransientApiFailureError(region, 0);
    }
  }
  console.log(`[courseBrief] path=cache-miss key=${cacheKey} scope=${scope}`);
  const syncCourseLabel = `${region}/${daysToLabel(days)}`;
  const syncVisit = requestSource === "user" ? "human" : requestSource;
  const isSyncBuild = !options.refresh && !isBackgroundSource(currentMapsSource());
  // 작업지시서 2026-12-06 #611 — 같은 조합이 최근 동기 빌드에 실패했거나(쿨다운) 오늘 course-sync 몫이 상한을 넘었으면 Google 을 부르지 않고 건너뛴다(워밍 몫을 남긴다).
  if (isSyncBuild) {
    const skip = await checkSyncBuildSkip(cacheKey);
    if (skip) {
      console.log(`[courseBrief] path=sync-build-skipped key=${cacheKey} reason=${skip}`);
      // health courseBuild.syncBuildSkippedToday(쿨다운·몫) · syncBuildRepeatBlockedToday(오늘 이미 만듦)
      await bumpCourseCounter(skip === "repeat" ? "syncRepeatBlocked" : "syncSkipped");
      throw new SyncBuildSkippedError(region, skip);
    }
  }
  // 작업지시서 2026-12-21 degraded-brief-guard §3 — 색인 코스이고 쓸 수 있는 지난 저장본이 있는데 오늘 text-pro 몫이 이미 바닥이면 동기 빌드를 시작하지 않는다(어차피 검색이 막혀 부실하게 끝난다).
  if (isSyncBuild && options.preferStaleOnDegraded && isIndexedCourse(region, days) && (await isMapsThrottled("text-pro").catch(() => false)) && (await peekUsableStaleBrief(rawRegion, days))) {
    console.log(`[courseBrief] path=sync-build-skipped key=${cacheKey} reason=throttled (쓸 수 있는 지난 저장본 있음)`);
    await bumpCourseCounter("syncSkipped");
    throw new SyncBuildSkippedError(region, "throttled");
  }
  let degradedReason: string | null = null; // buildBrief 가 "부실해서 저장 안 함"을 알려 주면 채운다
  const countSyncBuild = async () => {
    if (!isBackgroundSource(currentMapsSource())) await bumpCourseCounter("sync"); // 직전 버전이 없어 사용자 요청이 동기로 새 버전을 만든다 — health courseBuild.syncBuildsToday
    if (options.fromBlog && requestSource === "user" && !isBackgroundSource(currentMapsSource())) await bumpCourseCounter("blogLandingSync"); // health courseBuild.blogLandingSyncBuildToday
  };
  // 작업지시서 2026-09-27 "Places API 비용 절감" A-6 — 실패 추적(tracker)과
  // 판단을 dedupeInFlight의 run() 클로저 안에서 전부 끝낸다. run()은
  // 같은 cacheKey로 동시에 들어온 요청 중 "처음 한 번"만 실행되고,
  // 나머지는 그 Promise를 그대로 공유해서 기다린다 — tracker를 run()
  // 바깥(이 함수 스코프)에 두면, 동시 요청 중 실제로 run()을 실행하지
  // 않은 쪽의 tracker는 절대 값이 바뀌지 않는다. 성공이든 실패(throw)든
  // 이 Promise 하나로 모든 동시 대기자에게 동일하게 전달된다.
  // 작업지시서 2026-11-03 "text-pro user 일일 상한 소진" §1① — 사용자 요청이 동기로 만드는 후보 검색은 health todayBySource["user:course-sync"] 로 센다.
  return runWithMapsRoute("course-sync", () => dedupeInFlight(inFlightBriefBuilds, cacheKey, async () => {
    // 작업지시서 2026-12-18 — 서버 인스턴스 사이의 중복 빌드를 DB 잠금으로 막는다(dedupeInFlight 는 한 인스턴스 안에서만 묶는다). 못 잡으면 Google 을 부르지 않고 preparing.
    let locked = false;
    if (isSyncBuild) {
      if (!(await acquireSyncBuildLock(cacheKey))) {
        console.log(`[courseBrief] path=sync-build-skipped key=${cacheKey} reason=locked`);
        await bumpCourseCounter("syncLocked"); // health courseBuild.syncBuildLockedToday
        throw new SyncBuildSkippedError(region, "locked");
      }
      locked = true;
      // 사전 검사 뒤 잠금을 잡기 전에 다른 서버가 끝냈을 수 있다 — 잠금을 잡은 뒤 한 번 더 확인한다.
      if (await isSyncBuiltToday(cacheKey)) {
        await releaseSyncBuildLock(cacheKey);
        console.log(`[courseBrief] path=sync-build-skipped key=${cacheKey} reason=repeat`);
        await bumpCourseCounter("syncRepeatBlocked");
        throw new SyncBuildSkippedError(region, "repeat");
      }
    }
    try {
      await countSyncBuild();
      const built = await buildSyncBrief();
      if (degradedReason) {
        // 부실해서 저장하지 않았다 — ok 로 세지 않고 사유를 남긴다. 쓸 수 있는 지난 저장본이 있으면 페이지가 그것을 보여 주고, 없으면 새로 만든 것을 그대로 돌려준다.
        if (isSyncBuild) await recordSyncBuildResult({ course: syncCourseLabel, cacheKey, visit: syncVisit, ok: false, reason: degradedReason });
        if (isSyncBuild && options.preferStaleOnDegraded && (await peekUsableStaleBrief(rawRegion, days))) throw new DegradedBriefError(region, degradedReason, built);
        return built;
      }
      if (isSyncBuild) await recordSyncBuildResult({ course: syncCourseLabel, cacheKey, visit: syncVisit, ok: true });
      return built;
    } catch (err) {
      if (isSyncBuild && !(err instanceof DegradedBriefError)) await recordSyncBuildResult({ course: syncCourseLabel, cacheKey, visit: syncVisit, ok: false, reason: err instanceof Error ? err.message : String(err) });
      throw err;
    } finally {
      if (locked) await releaseSyncBuildLock(cacheKey);
    }
  }));

  async function buildSyncBrief(): Promise<CourseBrief> {
    let hadCandidateFetchFailure = false;
    console.log(`[courseBrief] path=build-start key=${cacheKey}`);
    const { result: brief, stats: poolStats } = await collectPoolStats(() =>
      buildBrief(scope, region, days, cacheKey, enrichBudgetMs, () => {
        hadCandidateFetchFailure = true;
      }, (reason) => {
        degradedReason = reason;
      }),
    );
    brief.poolStats = poolStats;
    console.log(`[courseBrief] pool-stats key=${cacheKey} cache=${poolStats.cache} google=${poolStats.google} candidates=${poolStats.candidates} spots=${brief.spots.length}`);
    if (hadCandidateFetchFailure && !isCacheableBrief(brief.spots, style, days)) {
      console.log(`[courseBrief] path=transient-failure key=${cacheKey} spots=${brief.spots.length}`);
      throw new TransientApiFailureError(region, brief.spots.length);
    }
    return brief;
  }
}

/**
 * 워밍 크론이 "이번 실행에 어느 지역을 처리할지" 고를 때 쓴다 — 캐시가
 * 아예 없는 지역(가장 급함) → 캐시가 가장 오래된 지역 순으로 최대
 * limit개를 고른다. 작업지시서 2026-09-02 "워밍 재설계" §A-3: 58개
 * 지역을 한 번에 다 채우려던 이전 설계는 Vercel 서버리스 함수 시간
 * 안에 완주할 수 없어(58 × 지역당 30초 예산 = 최대 29분) 캐시가 전혀
 * 쌓이지 않았다 — 매 실행마다 작은 배치만 처리해 반드시 완주하는
 * 쪽으로 바꾼다. TTL(BRIEF_CACHE_TTL_MS, 26시간)이 지난 캐시도 "새로
 * 만든 것보다 오래됐다"는 점에서 자연히 없는 것과 같은 취급을 받는다
 * — 별도 로직 없이 정렬 순서만으로 해결된다.
 */
export interface WarmTask {
  region: string;
  days: CourseDays;
}

/**
 * (region, days) 단위로 일반화한 버전 — 작업지시서 2026-09-06 "정정 및
 * 실측" §4-4 "워밍 대상에 days=2 포함", 같은 날짜 "승격 후 실측" §7-4
 * "워밍 대상에 days=3 추가"에 대응. 해외는 AutoPipeline의 상식 게이트
 * (REGION_PROFILES, "해외는 minDays>=2가 하드 규칙")상 하루 코스로는
 * 애초에 안 쓰이므로, 워밍 크론이 국내는 days=1을, 해외는 days=2·3을
 * 태스크로 넘긴다.
 */
function rotatedIndex(i: number, n: number, seed = 0): number {
  return n > 0 ? (((i - seed) % n) + n) % n : i;
}

export async function pickStaleTasks(tasks: WarmTask[], limit: number, opts: { minAgeMs?: number; missingOnly?: boolean; expiringBeforeNextWarmOnly?: boolean; tieSeed?: number } = {}): Promise<WarmTask[]> {
  if (tasks.length === 0 || limit <= 0) return [];
  const keys = tasks.map((t) => briefCacheKey(resolveScope(t.region), t.region, t.days));
  const result = await pool.query<{ cache_key: string; created_at: string }>(
    `select cache_key, created_at from place_candidate_cache where cache_key = any($1)`,
    [keys],
  );
  const createdAtByKey = new Map(result.rows.map((row) => [row.cache_key, new Date(row.created_at).getTime()]));
  const freshSince = opts.minAgeMs != null ? Date.now() - opts.minAgeMs : null; // minAgeMs 보다 최근에 만든 캐시는 아직 갱신할 필요가 없다(작업지시서 2026-10-14 §2③)
  return tasks
    .map((task, i) => ({ task, i, age: createdAtByKey.get(keys[i]) ?? -Infinity })) // 캐시 없음 = 가장 오래된 것으로 취급(맨 앞으로)
    .filter((x) => freshSince == null || x.age <= freshSince)
    // missingOnly: 현재 버전 브리프가 없거나 TTL 이 지나 읽을 수 없는 것만(사이트맵인데 비어 있는 조합 — 작업지시서 2026-10-23 "#338 검증" §2①)
    .filter((x) => !opts.missingOnly || Date.now() - x.age > BRIEF_CACHE_TTL_MS)
    // expiringBeforeNextWarmOnly: 저장본은 있지만 이번에 갱신하지 않으면 다음 워밍 전에 TTL 이 끝나는 것(작업지시서 2026-12-09 warm-share-expiring-courses)
    .filter((x) => !opts.expiringBeforeNextWarmOnly || expiresBeforeNextWarm(x.age, Date.now(), BRIEF_CACHE_TTL_MS))
    // 나이가 같은 것(특히 캐시 없음 = -Infinity)은 tieSeed(날짜)만큼 돌려 정렬한다 — 몫이 모자랄 때 목록 끝의 같은 코스가 매일 밀리지 않게(작업지시서 2026-12-02 warm-budget-skip §1②)
    .sort((a, b) => (a.age === b.age ? rotatedIndex(a.i, tasks.length, opts.tieSeed) - rotatedIndex(b.i, tasks.length, opts.tieSeed) : a.age - b.age))
    .slice(0, limit)
    .map((x) => x.task);
}

/**
 * 작업지시서 2026-12-21 degraded-brief-guard §5 — 이미 저장된 현재 버전 저장본의 사전 대표 명소 수가 min(일수, 사전 수)에 못 미치는 조합(지금 제주).
 * DB 읽기 1회, 새 Google·LLM 호출 없음. 사전이 LANDMARK_GUARD_MIN_DICT 미만인 지역은 해당 없음. 저장본이 없거나 만료된 것은 missing 쪽이 맡는다.
 */
export async function pickDegradedStoredTasks(tasks: WarmTask[]): Promise<WarmTask[]> {
  if (tasks.length === 0) return [];
  const keys = tasks.map((t) => briefCacheKey(resolveScope(t.region), t.region, t.days));
  const result = await pool.query<{ cache_key: string; payload: CourseBrief; created_at: string }>(
    `select cache_key, payload, created_at from place_candidate_cache where cache_key = any($1)`,
    [keys],
  );
  const byKey = new Map(result.rows.map((row) => [row.cache_key, row]));
  return tasks.filter((t, i) => {
    const row = byKey.get(keys[i]);
    if (!row || Date.now() - new Date(row.created_at).getTime() > BRIEF_CACHE_TTL_MS || !Array.isArray(row.payload?.spots)) return false;
    return landmarkShortfallReason(row.payload.spots, t.region, t.days) != null;
  });
}

/**
 * course-brief의 ?refresh= 토큰 검증 — 작업지시서 2026-09-30 "#288" §2②.
 * 서버 비밀(CRON_SECRET)이 설정돼 있고 토큰이 정확히 같을 때만 true.
 * 공개 파라미터로 재생성(=Places 호출 비용)이 폭주하지 않도록, 비밀이 없거나
 * 토큰이 없거나 다르면 조용히 false(무시)다. 상수 시간 비교.
 */
export function isRefreshTokenValid(token: string | null | undefined, secret: string | undefined): boolean {
  if (!token || !secret) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
