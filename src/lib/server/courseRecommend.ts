import { AsyncLocalStorage } from "node:async_hooks";
import { chooseGuardedMask, settleGuarded } from "./mapsBudget";
import { PLACES_CONTENT_TTL_MS } from "./placesRetention";
import { THEMEPARK_LUNCH_NOTE, HOCANCE_REST_NOTE, THEMEPARK_NONE_NOTICE, HOCANCE_NO_ANCHOR_NOTICE } from "@/lib/courseThemeNotices";
import { regionSelfNames, styleForRegion } from "@/lib/discoverData";
import { colorForId } from "@/lib/placeStyle";
import { pool } from "@/lib/server/db";
import { REQUIRED_LANDMARK_NAMES, matchesLandmarkName } from "@/lib/requiredLandmarkNames";
import type { Place } from "@/lib/types";
import type { RouteCandidate } from "./courseRoute";

/**
 * Shared building blocks for "AI 추천 동선" — the day-slot definitions,
 * live Google/Kakao candidate search, and the deterministic ranker. Used
 * by both the full-day assembly route (course/recommend) and the
 * single-slot reroll route (course/recommend/reroll) so a "다른 곳 추천"
 * on one stop reuses exactly the same search/ranking as the initial build.
 */

export interface RecommendSlot {
  key: string;
  label: string;
  keyword: string;
  hour: number;
  category?: "attraction" | "restaurant" | "lodging" | "cafe" | "golf";
  /** Meal slots get a "점심"/"저녁" style marker in the course. */
  meal?: boolean;
  /** 고정 칸 — 장소를 검색하지 않고(Google/Kakao 호출 0회) 이 안내 문구만 보여준다(테마파크 "파크 안에서 점심"·호캉스 "체크인·숙소에서 휴식"). 후보·DP·리롤 대상이 아니다. */
  fixedNote?: string;
}

// "resort" — 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형
// 7일)" §4·§6 — RESORT_REGIONS(discoverData.ts)에 속한 지역은 courseBrief.ts가
// 이 테마를 자동으로 고른다(사용자가 직접 고르는 값이 아니다 — 기존 5개
// 테마와 달리 CourseClient.tsx의 테마 선택 UI는 자체 하드코딩 목록을 쓰므로
// 이 값이 추가돼도 그 UI에 새 옵션이 뜨진 않는다). 다른 테마는 하루
// 7슬롯(관광지 순회)을 가정하지만, 리조트 여행은 "한 곳에 머물며 하루
// 1~2개 일정 + 휴식"이 실제 패턴이라 슬롯 자체를 3개로 줄인다 — 아래
// THEME_SLOTS.resort 참고.
// 2026-12-01 "AI 코스 새 테마" B단계 — landmark(관광지 투어)·shopping(쇼핑)·onsen(온천, 칩은 일본 지역에서만)도 같은 방식. golf 는 C단계.
// 2026-12-01 "AI 코스 새 테마" A단계 — themepark(테마파크)·hocance(호캉스)는 사용자가 직접 고르는 값이다(화면 칩 있음). resort 칩도 휴양 지역에서만 보인다.
export type CourseTheme = "balanced" | "foodie" | "healing" | "culture" | "active" | "resort" | "themepark" | "hocance" | "landmark" | "shopping" | "onsen" | "golf";

/**
 * User-selectable cap on travel between consecutive stops, in minutes.
 * 0 means unlimited (no cap — the old, always-on behavior). Beta feedback:
 * a hardcoded ~30-min feel was too tight for rural/overseas legs where
 * real attractions can legitimately be much farther apart, so this is a
 * pickable option instead of a fixed constant.
 */
export type TravelRadius = 0 | 15 | 30 | 60 | 120;
export const TRAVEL_RADIUS_OPTIONS: { minutes: TravelRadius; label: string }[] = [
  { minutes: 15, label: "15분" },
  { minutes: 30, label: "30분" },
  { minutes: 60, label: "1시간" },
  { minutes: 120, label: "2시간" },
  { minutes: 0, label: "제한없음" },
];
export function parseTravelRadius(raw: string | null): TravelRadius {
  // `raw` missing/empty must fall through to the 60-minute default, not
  // "제한없음" — but `Number(null)` and `Number("")` are both `0`, which is
  // also a legitimate TravelRadius value, so an explicit presence check is
  // required (a plain `.some(...)` match would silently accept the coerced
  // 0 as if the caller had asked for "제한없음").
  if (raw == null || raw === "") return 60;
  const n = Number(raw);
  return TRAVEL_RADIUS_OPTIONS.some((o) => o.minutes === n) ? (n as TravelRadius) : 60;
}

/**
 * 이동 수단 — 반경(radiusKmFor)이 가정하는 이동 속도를 결정한다. 기존엔
 * "15분 = 6.25km"처럼 항상 자동차 속도(25km/h)를 가정했는데, 실제로는
 * 사용자가 도보/대중교통으로 다닐 수도 있어 "15분"이 의미하는 실제 거리가
 * 크게 달라진다(도보 15분 ≈ 1.2km, 자동차 15분 ≈ 6.25km) — 그대로 두면
 * 도보 여행자에게 "15분 반경"이 실제론 도보로 1시간 넘게 걸리는 곳까지
 * 포함되는 식으로 라벨과 실제 소요시간이 어긋난다.
 */
export type TravelMode = "walk" | "transit" | "car";
export const TRAVEL_MODE_OPTIONS: { mode: TravelMode; label: string }[] = [
  { mode: "walk", label: "도보" },
  { mode: "transit", label: "대중교통" },
  { mode: "car", label: "자동차" },
];
export function parseTravelMode(raw: string | null): TravelMode {
  return TRAVEL_MODE_OPTIONS.some((o) => o.mode === raw) ? (raw as TravelMode) : "car";
}

// Straight-line (Haversine) distance is always shorter than the real route,
// so each speed is a conservative (slow) blended estimate rather than a
// theoretical max — keeps the cap meaningful rather than technically-true-
// but-useless. Google Directions API 연동은 코스 조립 한 번에 스팟 수만큼
// 경로 요청이 쌓여 방금 줄인 Places 비용을 상쇄할 수 있어 지금은 미룬다
// (계수 기반 근사로 충분히 실용적) — INTEGRATION.md 참고.
export const MODE_SPEED_KMH: Record<TravelMode, number> = {
  walk: 4.8, // 성인 평균 도보 속도(4~5km/h)에서 신호 대기 등을 감안해 살짝 보수적으로.
  transit: 18, // 정차·환승 대기까지 뭉뚱그린 체감 속도 — 실제 주행 구간보다 낮게.
  car: 25, // 기존 AVG_SPEED_KMH 그대로 — 도심 주행/택시 체감 속도.
};

/** Minutes → km cap, or null for "제한없음"/no anchor yet. `mode` defaults to "car" so every existing caller (반경 선택지가 있던 시절부터의 호출부) keeps its old behavior unchanged. */
export function radiusKmFor(minutes: TravelRadius, mode: TravelMode = "car"): number | null {
  return minutes ? (minutes / 60) * MODE_SPEED_KMH[mode] : null;
}

/** "HH:MM" → minutes since midnight, or null if missing/malformed. Used for the optional time-budget-driven dynamic slot schedule (buildDynamicSlots). */
export function parseTimeToMinutes(raw: string | null): number | null {
  if (!raw) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export const THEME_LABELS: Record<CourseTheme, string> = {
  balanced: "밸런스 (관광+맛집+야경 골고루)",
  foodie: "미식 위주",
  healing: "힐링·감성",
  culture: "역사·문화",
  active: "액티비티",
  resort: "휴양 (리조트에서 쉬며 하루 1~2개 일정)",
  themepark: "테마파크 (하루 종일 테마파크 한 곳 + 근처 저녁)",
  hocance: "호캉스 (숙소에서 쉬는 시간 중심 — 근처 점심·스파·산책·저녁)",
  landmark: "관광지 투어 (대표 명소·랜드마크·전망대·박물관·사원·야경을 많이)",
  shopping: "쇼핑 (쇼핑몰·번화가 쇼핑 거리·드럭스토어·아울렛·야시장)",
  onsen: "온천 (온천 마을 산책·당일 온천·현지 음식 — 숙소 말고 당일 온천)",
  golf: "골프 (오전 골프장 라운드 + 근처 점심·온천 스파·저녁 — 측정용, 화면 칩 없음)",
};

export { THEMEPARK_LUNCH_NOTE, HOCANCE_REST_NOTE, THEMEPARK_NONE_NOTICE, HOCANCE_NO_ANCHOR_NOTICE };

// 테마별 하루 골격. 슬롯 키워드가 도시명 뒤에 붙어 라이브 검색어가 된다
// ("강릉 감성 카페"). 어느 테마든 점심·저녁 식사 슬롯은 유지해 실용성을 지킴.
export const THEME_SLOTS: Record<CourseTheme, RecommendSlot[]> = {
  balanced: [
    { key: "am-sight", label: "오전 명소", keyword: "관광지", hour: 10, category: "attraction" },
    // "시장 거리"는 부분 문자열 매칭에서 "장거리"(long-distance)와 충돌해
    // 택시회사 같은 엉뚱한 업체가 섞여 들어온 적이 있어 "전통시장"으로 좁혔다.
    { key: "market", label: "시장·거리", keyword: "전통시장", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "맛집", hour: 12, category: "restaurant", meal: true },
    // "가볼만한곳"도 결국 am-sight와 같은 관광명소 카테고리(AT4/tourist_
    // attraction) 검색이라 실측에서 같은 도시의 대표 명소(예: 북한산둘레길)
    // 가 오전·오후 명소 양쪽에 다 뽑혀 나오는 걸 확인했다 — "포토존"으로
    // 검색 의도 자체를 갈라 원본 후보 풀이 덜 겹치게 했다(그래도 완전히
    // 안 겹친다는 보장은 없어, 남는 중복은 courseRoute.ts의
    // resolveDuplicatePicks가 최종 방어선으로 잡는다).
    { key: "pm-sight", label: "오후 명소", keyword: "포토존", hour: 14, category: "attraction" },
    { key: "cafe", label: "카페", keyword: "카페", hour: 16, category: "cafe" },
    // 마찬가지로 "야경" 단독 키워드는 실측(v2 비교테스트)에서 "다이닝야경
    // ○○점" 같은 상호명에 그대로 걸려 식당이 야경 명소로 잘못 들어온 사례가
    // 나와, culture/active 테마가 이미 쓰던 "야경 명소"로 통일했다.
    { key: "night", label: "야경 명소", keyword: "야경 명소", hour: 19, category: "attraction" },
    // lunch와 똑같이 "맛집"만 검색하면 원본 후보 풀이 사실상 동일해서(같은
    // 도시+같은 키워드 검색) 점심에 갔던 식당이 저녁에도 또 뽑히는 사례가
    // 실측에서 나왔다 — "저녁"을 붙여 검색어 자체를 갈랐다.
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", hour: 20, category: "restaurant", meal: true },
  ],
  foodie: [
    { key: "brunch", label: "브런치", keyword: "브런치 카페", hour: 10, category: "restaurant", meal: true },
    { key: "market", label: "먹거리 시장", keyword: "전통시장 먹거리", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심 맛집", keyword: "맛집", hour: 13, category: "restaurant", meal: true },
    { key: "dessert", label: "디저트 카페", keyword: "디저트 카페", hour: 15, category: "cafe" },
    { key: "pm-sight", label: "오후 명소", keyword: "가볼만한곳", hour: 16, category: "attraction" },
    // balanced 테마와 같은 이유 — lunch와 같은 "맛집" 검색이라 겹쳤다.
    { key: "dinner", label: "저녁 맛집", keyword: "저녁 맛집", hour: 19, category: "restaurant", meal: true },
    { key: "bar", label: "야식·술집", keyword: "술집 포차", hour: 21, category: "restaurant" },
  ],
  healing: [
    { key: "cafe-am", label: "감성 카페", keyword: "감성 카페", hour: 10, category: "cafe" },
    { key: "park", label: "공원 산책", keyword: "공원 산책", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "브런치 맛집", hour: 13, category: "restaurant", meal: true },
    { key: "view", label: "전망 명소", keyword: "전망 좋은 곳", hour: 15, category: "attraction" },
    { key: "cafe-pm", label: "분위기 카페", keyword: "분위기 좋은 카페", hour: 16, category: "cafe" },
    { key: "sunset", label: "노을 명소", keyword: "노을 명소", hour: 18, category: "attraction" },
    { key: "dinner", label: "저녁", keyword: "조용한 맛집", hour: 19, category: "restaurant", meal: true },
  ],
  culture: [
    { key: "palace", label: "고궁·유적", keyword: "고궁 유적", hour: 10, category: "attraction" },
    { key: "museum", label: "박물관·미술관", keyword: "박물관 미술관", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "맛집", hour: 13, category: "restaurant", meal: true },
    { key: "oldtown", label: "근대·한옥거리", keyword: "근대거리 한옥마을", hour: 15, category: "attraction" },
    { key: "gallery", label: "갤러리·전시", keyword: "갤러리 전시", hour: 16, category: "attraction" },
    { key: "night", label: "야경 명소", keyword: "야경 명소", hour: 19, category: "attraction" },
    { key: "dinner", label: "저녁", keyword: "전통 맛집", hour: 20, category: "restaurant", meal: true },
  ],
  active: [
    { key: "activity", label: "액티비티", keyword: "액티비티 체험", hour: 10, category: "attraction" },
    { key: "landmark", label: "랜드마크·전망대", keyword: "랜드마크 전망대", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "맛집", hour: 13, category: "restaurant", meal: true },
    { key: "outdoor", label: "야외 액티비티", keyword: "야외 액티비티", hour: 15, category: "attraction" },
    { key: "market", label: "거리·쇼핑", keyword: "거리 쇼핑", hour: 17, category: "attraction" },
    { key: "night", label: "야경 명소", keyword: "야경 명소", hour: 19, category: "attraction" },
    // balanced/foodie와 같은 이유.
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", hour: 20, category: "restaurant", meal: true },
  ],
  // 작업지시서 2026-09-23 §4 — 다른 테마의 7슬롯(하루 4~5곳 순회)을 그대로
  // 쓰면 "하루 스팟 부족"으로 리조트 지역이 통째로 거부되거나, 안 가도
  // 될 관광지가 억지로 채워진다. 3슬롯으로 줄이고 관광지 대신 호핑·
  // 스노클링·투어 같은 액티비티, 스파·마사지, 야시장을 낀 저녁으로
  // 바꿨다 — "리조트 휴식"처럼 슬롯 자체가 없는 시간은 결함이 아니라
  // 의도된 여백이다.
  //
  // 작업지시서 2026-09-28 "새 기준선이 멀쩡한 도시를 떨어뜨립니다" §3 —
  // 실측(세부 d3): 결과가 음식점 3·관광지 2·기타 1로, 액티비티·해변·
  // 스파가 0이었다. 원인: activity/relax 슬롯에 category: "attraction"을
  // 그대로 썼는데, googleTop 호출부(fetchSlotCandidatesLive)가 이
  // category를 두 군데에 쓴다 — (1) CATEGORY_TYPE["attraction"] =
  // "tourist_attraction"을 Google의 includedType으로 넘겨 결과를 그
  // 타입으로만 강하게 제한하고(스파·투어업체는 이 타입이 아니라
  // 배제됨), (2) CATEGORY_LABEL["attraction"] = "관광명소"를 검색어
  // 뒤에 붙여("세부 액티비티 투어 관광명소") 검색 자체를 일반 관광지
  // 쪽으로 밀었다. category를 아예 비워 이 두 부작용을 없앤다 — 품질
  // 하한(passesQualityGate)은 category별 값이 없으면 DEFAULT_MIN_REVIEWS
  // (12)로 자연히 폴백한다.
  //
  // 작업지시서 2026-09-29 "세부 7일이 열렸는데, 여행사 사무실과 스파로
  // 채워졌습니다" §3-② — category를 비운 뒤에도 activity 슬롯 실측(세부
  // 7일)이 여행사 사무실 4곳 + 스파 5~6곳으로 채워지고, 해변·호핑은
  // 0이었다. 검색어 자체의 "투어"라는 단어가 (업체가 아니라 "투어를
  // 파는 곳")을 찾게 만든 게 원인으로 보인다 — "투어"를 지우고 실제
  // 방문 대상을 가리키는 구체 명사(해변·스노클링)로 바꿨다. 여행사
  // 제외는 isTravelAgency로 별도 처리(위 fetchSlotCandidates)하지만,
  // 검색어 자체가 여행사를 덜 부르게 하는 게 먼저다. 지역마다 좌표를
  // 하드코딩하지 않고(리조트 권역 앵커는 여전히 보류, 2026-09-28 문서
  // 참고) 모든 휴양형 지역에 공통으로 쓰는 일반 명사만 바꿨다 — 실제로
  // 호핑·스노클링·해변 후보가 잘 잡히는지는 이 세션이 라이브 검증하지
  // 못했다 — Cowork가 배포 후 확인해야 한다.
  resort: [
    { key: "activity", label: "액티비티", keyword: "스노클링 해변 액티비티", hour: 10 },
    { key: "relax", label: "휴식·스파", keyword: "스파 마사지", hour: 15 },
    { key: "dinner", label: "저녁·야시장", keyword: "야시장 맛집", hour: 19, category: "restaurant", meal: true },
  ],
  // 2026-12-01 테마파크 — 종일시설 1곳(isLargeFacility 통과분만)+점심 고정 칸+근처 저녁. 검색 2회(balanced 7회 이하). category 를 비운 이유는 resort 와 같다(tourist_attraction 타입 제한이 놀이공원을 배제할 수 있음).
  themepark: [
    { key: "park", label: "테마파크", keyword: "테마파크 놀이공원", hour: 9 },
    { key: "lunch", label: "파크 안 점심", keyword: "", hour: 12, meal: true, fixedNote: THEMEPARK_LUNCH_NOTE },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", hour: 19, category: "restaurant", meal: true },
  ],
  // 2026-12-01 호캉스 — 점심 → 체크인·휴식(고정) → 스파 또는 산책 → 저녁 → 야경(선택). 검색 4회. 호텔·리조트 이름 후보는 generateCourseV2 에서 제외한다.
  hocance: [
    { key: "lunch", label: "점심", keyword: "맛집", hour: 12, category: "restaurant", meal: true },
    { key: "rest", label: "체크인·휴식", keyword: "", hour: 15, fixedNote: HOCANCE_REST_NOTE },
    { key: "relax", label: "스파·산책", keyword: "스파 마사지", hour: 17 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", hour: 19, category: "restaurant", meal: true },
    { key: "night", label: "야경", keyword: "야경 명소", hour: 21, category: "attraction" },
  ],
  // 2026-12-01 B단계 — 관광지 투어: 명소 칸 5개(대표 명소 → 랜드마크 → 대표 명소(다른 유형) → 박물관·사원 → 야경). 검색 7회 = balanced 와 같다.
  landmark: [
    { key: "icon", label: "대표 관광명소", keyword: "대표 관광명소", hour: 10, category: "attraction" },
    { key: "landmark", label: "랜드마크·전망대", keyword: "랜드마크 전망대", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "맛집", hour: 12, category: "restaurant", meal: true },
    { key: "icon2", label: "대표 명소", keyword: "대표 명소 거리 공원", hour: 14, category: "attraction" },
    { key: "paid", label: "박물관·유료 명소", keyword: "박물관 사찰", hour: 16, category: "attraction" },
    { key: "night", label: "야경 명소", keyword: "야경 명소", hour: 19, category: "attraction" },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", hour: 20, category: "restaurant", meal: true },
  ],
  // 쇼핑 — 쇼핑몰·번화가·야시장은 category 를 비운다(tourist_attraction 타입 제한이 쇼핑몰을 배제한다). 국내는 드럭스토어 칸이 아울렛.
  shopping: [
    { key: "mall", label: "쇼핑몰·백화점", keyword: "쇼핑몰 백화점", hour: 10 },
    { key: "lunch", label: "점심", keyword: "맛집", hour: 12, category: "restaurant", meal: true },
    { key: "street", label: "쇼핑 거리", keyword: "번화가 쇼핑 거리", hour: 14 },
    { key: "cafe", label: "카페", keyword: "카페", hour: 16, category: "cafe" },
    { key: "outlet", label: "아울렛", keyword: "아울렛", hour: 17 },
    { key: "nightmarket", label: "야시장", keyword: "야시장", hour: 19 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", hour: 20, category: "restaurant", meal: true },
  ],
  // 온천(국내 키워드는 API 호출용 — 화면 칩은 일본 지역에서만). 료칸·호텔 이름은 generateCourseV2 에서 후보 제외.
  onsen: [
    { key: "town", label: "온천 거리 산책", keyword: "온천 거리 산책", hour: 10, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "맛집", hour: 12, category: "restaurant", meal: true },
    { key: "bath", label: "당일 온천", keyword: "당일 온천 대중탕", hour: 14 },
    { key: "cafe", label: "카페·디저트", keyword: "카페 디저트", hour: 16, category: "cafe" },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", hour: 18, category: "restaurant", meal: true },
  ],
  // C단계 골프(측정용 — 화면 칩 없음, API theme=golf 로만). 골프장은 Google 유형 golf_course 로 제한하고 5시간(07:30~12:30) 체류로 잡는다(hour 는 정수라 7시). 검색 4회. 예약 제휴 링크 없음.
  golf: [
    { key: "course", label: "골프장", keyword: "골프장", hour: 7, category: "golf" },
    { key: "lunch", label: "점심", keyword: "맛집", hour: 13, category: "restaurant", meal: true },
    { key: "spa", label: "온천·스파", keyword: "온천 스파", hour: 16 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", hour: 19, category: "restaurant", meal: true },
  ],
};

export function parseTheme(raw: string | null): CourseTheme {
  return raw && raw in THEME_SLOTS ? (raw as CourseTheme) : "balanced";
}

// ── 시간 예산 기반 동적 슬롯 ──────────────────────────────────────────
//
// 위 THEME_SLOTS는 고정 7슬롯·고정 hour(오전 10시~밤 9시대)를 가정한다 —
// "오후 2시에 김포 도착, 저녁엔 홍대 숙소"처럼 실제 가용 시간이 짧거나
// 늦게 시작하는 경우엔 안 맞는다(도착 전 시간대 슬롯이 그대로 끼어들거나,
// 밤늦게까지 슬롯이 이어짐). 그렇다고 THEME_SLOTS 자체를 바꾸면 시간 입력
// 없이 쓰는 기존(v1 포함) 기본 흐름까지 건드리게 되므로, 별도의 "템플릿"
// (고정 hour 대신 durationMinutes)을 두고 시작·종료 시각이 둘 다 주어졌을
// 때만 buildDynamicSlots()가 이를 실제 슬롯으로 편성한다. 시간 미입력 시
// (둘 중 하나라도 없음) 기존 THEME_SLOTS가 그대로 기본값이다.
interface SlotTemplate {
  key: string;
  label: string;
  keyword: string;
  category?: RecommendSlot["category"];
  /** 식사 슬롯이면 어느 끼니인지 — MEAL_WINDOWS와 대조해 예산에 그 끼니 시간대가 아예 안 걸치면 슬롯 자체를 뺀다(예: 15시~18시 예산엔 점심 슬롯이 없다). */
  mealWindow?: "lunch" | "dinner";
  /** 이 슬롯에 배정할 대략적인 체류 시간(분) — 슬롯들을 예산 안에 비례 배분하는 가중치로도 쓰인다. */
  durationMinutes: number;
  /** 고정 칸(검색 없음) 안내 문구 — RecommendSlot.fixedNote 와 같다. */
  fixedNote?: string;
}

const MEAL_WINDOWS: Record<"lunch" | "dinner", [number, number]> = {
  lunch: [11 * 60, 14 * 60 + 30],
  dinner: [17 * 60 + 30, 20 * 60 + 30],
};

function overlaps(a: readonly [number, number], b: readonly [number, number]): boolean {
  return a[0] < b[1] && b[0] < a[1];
}

// THEME_SLOTS와 같은 키/라벨/키워드/카테고리 — hour 대신 durationMinutes,
// meal:boolean 대신 mealWindow로 바뀐 것만 다르다(위 주석 참고).
const THEME_SLOT_TEMPLATES: Record<CourseTheme, SlotTemplate[]> = {
  balanced: [
    { key: "am-sight", label: "오전 명소", keyword: "관광지", category: "attraction", durationMinutes: 90 },
    { key: "market", label: "시장·거리", keyword: "전통시장", category: "attraction", durationMinutes: 60 },
    { key: "lunch", label: "점심", keyword: "맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "pm-sight", label: "오후 명소", keyword: "포토존", category: "attraction", durationMinutes: 90 },
    { key: "cafe", label: "카페", keyword: "카페", category: "cafe", durationMinutes: 60 },
    { key: "night", label: "야경 명소", keyword: "야경 명소", category: "attraction", durationMinutes: 60 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
  foodie: [
    { key: "brunch", label: "브런치", keyword: "브런치 카페", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "market", label: "먹거리 시장", keyword: "전통시장 먹거리", category: "attraction", durationMinutes: 60 },
    { key: "lunch", label: "점심 맛집", keyword: "맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "dessert", label: "디저트 카페", keyword: "디저트 카페", category: "cafe", durationMinutes: 60 },
    { key: "pm-sight", label: "오후 명소", keyword: "가볼만한곳", category: "attraction", durationMinutes: 75 },
    { key: "dinner", label: "저녁 맛집", keyword: "저녁 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
    { key: "bar", label: "야식·술집", keyword: "술집 포차", category: "restaurant", durationMinutes: 75 },
  ],
  healing: [
    { key: "cafe-am", label: "감성 카페", keyword: "감성 카페", category: "cafe", durationMinutes: 60 },
    { key: "park", label: "공원 산책", keyword: "공원 산책", category: "attraction", durationMinutes: 90 },
    { key: "lunch", label: "점심", keyword: "브런치 맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "view", label: "전망 명소", keyword: "전망 좋은 곳", category: "attraction", durationMinutes: 75 },
    { key: "cafe-pm", label: "분위기 카페", keyword: "분위기 좋은 카페", category: "cafe", durationMinutes: 60 },
    { key: "sunset", label: "노을 명소", keyword: "노을 명소", category: "attraction", durationMinutes: 60 },
    { key: "dinner", label: "저녁", keyword: "조용한 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
  culture: [
    { key: "palace", label: "고궁·유적", keyword: "고궁 유적", category: "attraction", durationMinutes: 90 },
    { key: "museum", label: "박물관·미술관", keyword: "박물관 미술관", category: "attraction", durationMinutes: 90 },
    { key: "lunch", label: "점심", keyword: "맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "oldtown", label: "근대·한옥거리", keyword: "근대거리 한옥마을", category: "attraction", durationMinutes: 90 },
    { key: "gallery", label: "갤러리·전시", keyword: "갤러리 전시", category: "attraction", durationMinutes: 75 },
    { key: "night", label: "야경 명소", keyword: "야경 명소", category: "attraction", durationMinutes: 60 },
    { key: "dinner", label: "저녁", keyword: "전통 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
  active: [
    { key: "activity", label: "액티비티", keyword: "액티비티 체험", category: "attraction", durationMinutes: 120 },
    { key: "landmark", label: "랜드마크·전망대", keyword: "랜드마크 전망대", category: "attraction", durationMinutes: 75 },
    { key: "lunch", label: "점심", keyword: "맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "outdoor", label: "야외 액티비티", keyword: "야외 액티비티", category: "attraction", durationMinutes: 120 },
    { key: "market", label: "거리·쇼핑", keyword: "거리 쇼핑", category: "attraction", durationMinutes: 60 },
    { key: "night", label: "야경 명소", keyword: "야경 명소", category: "attraction", durationMinutes: 60 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
  // THEME_SLOTS.resort와 같은 키/라벨/키워드/카테고리(작업지시서
  // 2026-09-28 §3 — category를 비운 이유는 위 THEME_SLOTS.resort 주석 참고;
  // 2026-09-29 §3-② — activity 키워드를 "액티비티 투어"에서 바꾼 이유도
  // 위 THEME_SLOTS.resort 주석 참고).
  resort: [
    { key: "activity", label: "액티비티", keyword: "스노클링 해변 액티비티", durationMinutes: 150 },
    { key: "relax", label: "휴식·스파", keyword: "스파 마사지", durationMinutes: 90 },
    { key: "dinner", label: "저녁·야시장", keyword: "야시장 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
  themepark: [
    { key: "park", label: "테마파크", keyword: "테마파크 놀이공원", durationMinutes: 420 },
    { key: "lunch", label: "파크 안 점심", keyword: "", mealWindow: "lunch", durationMinutes: 60, fixedNote: THEMEPARK_LUNCH_NOTE },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
  hocance: [
    { key: "lunch", label: "점심", keyword: "맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "rest", label: "체크인·휴식", keyword: "", durationMinutes: 120, fixedNote: HOCANCE_REST_NOTE },
    { key: "relax", label: "스파·산책", keyword: "스파 마사지", durationMinutes: 90 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
    { key: "night", label: "야경", keyword: "야경 명소", category: "attraction", durationMinutes: 60 },
  ],
  landmark: [
    { key: "icon", label: "대표 관광명소", keyword: "대표 관광명소", category: "attraction", durationMinutes: 90 },
    { key: "landmark", label: "랜드마크·전망대", keyword: "랜드마크 전망대", category: "attraction", durationMinutes: 75 },
    { key: "lunch", label: "점심", keyword: "맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "icon2", label: "대표 명소", keyword: "대표 명소 거리 공원", category: "attraction", durationMinutes: 90 },
    { key: "paid", label: "박물관·유료 명소", keyword: "박물관 사찰", category: "attraction", durationMinutes: 90 },
    { key: "night", label: "야경 명소", keyword: "야경 명소", category: "attraction", durationMinutes: 60 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
  shopping: [
    { key: "mall", label: "쇼핑몰·백화점", keyword: "쇼핑몰 백화점", durationMinutes: 120 },
    { key: "lunch", label: "점심", keyword: "맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "street", label: "쇼핑 거리", keyword: "번화가 쇼핑 거리", durationMinutes: 90 },
    { key: "cafe", label: "카페", keyword: "카페", category: "cafe", durationMinutes: 60 },
    { key: "outlet", label: "아울렛", keyword: "아울렛", durationMinutes: 75 },
    { key: "nightmarket", label: "야시장", keyword: "야시장", durationMinutes: 60 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
  onsen: [
    { key: "town", label: "온천 거리 산책", keyword: "온천 거리 산책", category: "attraction", durationMinutes: 90 },
    { key: "lunch", label: "점심", keyword: "맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "bath", label: "당일 온천", keyword: "당일 온천 대중탕", durationMinutes: 120 },
    { key: "cafe", label: "카페·디저트", keyword: "카페 디저트", category: "cafe", durationMinutes: 60 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
  golf: [
    { key: "course", label: "골프장", keyword: "골프장", category: "golf", durationMinutes: 300 },
    { key: "lunch", label: "점심", keyword: "맛집", category: "restaurant", mealWindow: "lunch", durationMinutes: 75 },
    { key: "spa", label: "온천·스파", keyword: "온천 스파", durationMinutes: 90 },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", category: "restaurant", mealWindow: "dinner", durationMinutes: 90 },
  ],
};

// ── 해외 실시간 코스(AI 코스 만들기) 전용 슬롯 — 작업지시서 2026-12-01 "AI 코스 해외 테마 정비" §1-1 ──
// THEME_SLOTS/THEME_SLOT_TEMPLATES 는 국내 기준 키워드("고궁 유적"·"근대거리 한옥마을"·"술집 포차" …)라 해외에서 사원 0곳·한국 술집·"한옥거리" 칸 이름이
// 나왔다. 아래 해외판은 recommend 라우트가 liveOverseasThemes 옵션을 켠 해외 요청에서만 쓴다(색인 코스 courseBrief.ts 는 옵션을 안 켜 기존 THEME_SLOTS 그대로).
// 슬롯 수는 기존과 같은 7개(검색 횟수 불변). balanced·resort 는 색인 코스가 쓰는 테마라 여기 없다.
export const OVERSEAS_THEME_SLOTS: Partial<Record<CourseTheme, RecommendSlot[]>> = {
  foodie: [
    { key: "brunch", label: "브런치", keyword: "브런치 카페", hour: 10, category: "restaurant", meal: true },
    { key: "market", label: "먹거리 시장", keyword: "시장 야시장 먹거리", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심 맛집", keyword: "맛집", hour: 13, category: "restaurant", meal: true },
    { key: "dessert", label: "디저트 카페", keyword: "디저트 카페", hour: 15, category: "cafe" },
    { key: "pm-sight", label: "오후 명소", keyword: "가볼만한곳", hour: 16, category: "attraction" },
    { key: "dinner", label: "저녁 맛집", keyword: "현지 음식 저녁", hour: 19, category: "restaurant", meal: true },
    { key: "bar", label: "야식·술집", keyword: "현지 술집 바", hour: 21, category: "restaurant" },
  ],
  healing: [
    { key: "cafe-am", label: "감성 카페", keyword: "감성 카페", hour: 10, category: "cafe" },
    { key: "park", label: "공원 산책", keyword: "공원 산책", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "현지 음식 점심 식당", hour: 13, category: "restaurant", meal: true },
    { key: "view", label: "전망 명소", keyword: "전망 좋은 곳", hour: 15, category: "attraction" },
    { key: "cafe-pm", label: "분위기 카페", keyword: "분위기 좋은 카페", hour: 16, category: "cafe" },
    { key: "sunset", label: "노을 명소", keyword: "해변 강변 노을", hour: 18, category: "attraction" },
    { key: "dinner", label: "저녁", keyword: "조용한 맛집", hour: 19, category: "restaurant", meal: true },
  ],
  culture: [
    { key: "temple", label: "사원·신사·성당", keyword: "사원 사찰 신사 성당", hour: 10, category: "attraction" },
    { key: "palace", label: "성·궁전", keyword: "성 궁전 요새", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "현지 음식 점심 식당", hour: 13, category: "restaurant", meal: true },
    { key: "museum", label: "박물관·미술관", keyword: "박물관 미술관", hour: 14, category: "attraction" },
    { key: "oldtown", label: "구시가지·옛 거리", keyword: "구시가지 옛 거리", hour: 16, category: "attraction" },
    { key: "night", label: "야경 명소", keyword: "야경 명소", hour: 19, category: "attraction" },
    { key: "dinner", label: "저녁", keyword: "현지 음식 저녁", hour: 20, category: "restaurant", meal: true },
  ],
  active: [
    { key: "activity", label: "액티비티", keyword: "액티비티 체험", hour: 10, category: "attraction" },
    { key: "landmark", label: "랜드마크·전망대", keyword: "랜드마크 전망대", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "맛집", hour: 13, category: "restaurant", meal: true },
    { key: "outdoor", label: "야외 액티비티", keyword: "야외 액티비티", hour: 15, category: "attraction" },
    { key: "market", label: "번화가·쇼핑", keyword: "번화가 쇼핑 거리", hour: 17, category: "attraction" },
    { key: "night", label: "야경 명소", keyword: "야경 명소", hour: 19, category: "attraction" },
    { key: "dinner", label: "저녁", keyword: "저녁 맛집", hour: 20, category: "restaurant", meal: true },
  ],
  // 새 테마(2026-12-01) 해외판 — 현지 음식·산책(공원·해변). 고정 칸·검색 횟수는 국내판과 같다.
  themepark: [
    { key: "park", label: "테마파크", keyword: "테마파크 놀이공원", hour: 9 },
    { key: "lunch", label: "파크 안 점심", keyword: "", hour: 12, meal: true, fixedNote: THEMEPARK_LUNCH_NOTE },
    { key: "dinner", label: "저녁", keyword: "현지 음식 저녁", hour: 19, category: "restaurant", meal: true },
  ],
  hocance: [
    { key: "lunch", label: "점심", keyword: "현지 음식 점심 식당", hour: 12, category: "restaurant", meal: true },
    { key: "rest", label: "체크인·휴식", keyword: "", hour: 15, fixedNote: HOCANCE_REST_NOTE },
    { key: "relax", label: "스파·산책", keyword: "스파 마사지 공원 해변 산책", hour: 17 },
    { key: "dinner", label: "저녁", keyword: "현지 음식 저녁", hour: 19, category: "restaurant", meal: true },
    { key: "night", label: "야경", keyword: "야경 명소", hour: 21, category: "attraction" },
  ],
  // B단계 해외판 — 현지 음식·박물관·사원, 드럭스토어·잡화 거리(국내판은 아울렛), 온천(일본).
  landmark: [
    { key: "icon", label: "대표 관광명소", keyword: "대표 관광명소", hour: 10, category: "attraction" },
    { key: "landmark", label: "랜드마크·전망대", keyword: "랜드마크 전망대", hour: 11, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "현지 음식 점심 식당", hour: 12, category: "restaurant", meal: true },
    { key: "icon2", label: "대표 명소", keyword: "대표 명소 광장 공원", hour: 14, category: "attraction" },
    { key: "paid", label: "박물관·사원", keyword: "박물관 사원 유적", hour: 16, category: "attraction" },
    { key: "night", label: "야경 명소", keyword: "야경 명소", hour: 19, category: "attraction" },
    { key: "dinner", label: "저녁", keyword: "현지 음식 저녁", hour: 20, category: "restaurant", meal: true },
  ],
  shopping: [
    { key: "mall", label: "쇼핑몰·백화점", keyword: "쇼핑몰 백화점", hour: 10 },
    { key: "lunch", label: "점심", keyword: "현지 음식 점심 식당", hour: 12, category: "restaurant", meal: true },
    { key: "street", label: "쇼핑 거리", keyword: "번화가 쇼핑 거리", hour: 14 },
    { key: "cafe", label: "카페", keyword: "카페", hour: 16, category: "cafe" },
    { key: "outlet", label: "드럭스토어·잡화", keyword: "드럭스토어 잡화 쇼핑 거리", hour: 17 },
    { key: "nightmarket", label: "야시장", keyword: "야시장", hour: 19 },
    { key: "dinner", label: "저녁", keyword: "현지 음식 저녁", hour: 20, category: "restaurant", meal: true },
  ],
  onsen: [
    { key: "town", label: "온천 거리 산책", keyword: "온천 마을 거리 산책", hour: 10, category: "attraction" },
    { key: "lunch", label: "점심", keyword: "현지 음식 점심 식당", hour: 12, category: "restaurant", meal: true },
    { key: "bath", label: "당일 온천", keyword: "당일 온천 日帰り温泉", hour: 14 },
    { key: "cafe", label: "카페·디저트", keyword: "카페 디저트", hour: 16, category: "cafe" },
    { key: "dinner", label: "저녁", keyword: "현지 음식 저녁", hour: 18, category: "restaurant", meal: true },
  ],
  golf: [
    { key: "course", label: "골프장", keyword: "골프장", hour: 7, category: "golf" },
    { key: "lunch", label: "점심", keyword: "현지 음식 점심 식당", hour: 13, category: "restaurant", meal: true },
    { key: "spa", label: "온천·스파", keyword: "온천 스파", hour: 16 },
    { key: "dinner", label: "저녁", keyword: "현지 음식 저녁", hour: 19, category: "restaurant", meal: true },
  ],
};

// OVERSEAS_THEME_SLOTS 와 같은 키/라벨/키워드/카테고리 — hour 대신 durationMinutes, meal 대신 mealWindow(THEME_SLOT_TEMPLATES 와 같은 규칙).
const OVERSEAS_THEME_SLOT_TEMPLATES: Partial<Record<CourseTheme, SlotTemplate[]>> = Object.fromEntries(
  (Object.entries(OVERSEAS_THEME_SLOTS) as [CourseTheme, RecommendSlot[]][]).map(([theme, slots]) => [
    theme,
    slots.map((s): SlotTemplate => {
      const base = THEME_SLOT_TEMPLATES[theme].find((t) => t.key === s.key);
      return {
        key: s.key,
        label: s.label,
        keyword: s.keyword,
        category: s.category,
        ...(s.fixedNote ? { fixedNote: s.fixedNote } : {}),
        ...(s.meal ? { mealWindow: (s.hour >= 17 ? "dinner" : "lunch") as "lunch" | "dinner" } : {}),
        durationMinutes: base?.durationMinutes ?? 75,
      };
    }),
  ]),
);

/** 이 요청이 해외 실시간 코스 전용 슬롯(OVERSEAS_THEME_SLOTS)을 쓰는가. */
export function usesOverseasThemeSlots(scope: "overseas" | "domestic", theme: CourseTheme, liveOverseasThemes: boolean | undefined): boolean {
  return Boolean(liveOverseasThemes) && scope === "overseas" && OVERSEAS_THEME_SLOTS[theme] != null;
}

/**
 * 시작·종료 시각(분 단위, 자정 기준) 예산에 맞춰 그 테마의 슬롯을 편성한다.
 * 각 템플릿의 durationMinutes 비율대로 예산을 나눠 배정 시각을 정하고,
 * 식사 슬롯은 그 끼니 시간대(MEAL_WINDOWS)와 예산이 아예 안 겹치면 통째로
 * 빼며, 겹치면 배정 시각을 그 창 안으로 당기거나 미룬다(정오에 "저녁"이
 * 뜨는 것 같은 일을 막기 위함) — 슬롯 순서(=DP 레이어 순서) 자체는 항상
 * 템플릿 원래 순서를 그대로 따른다. 예산이 비정상적으로 짧아 슬롯이 하나도
 * 안 남으면 빈 배열을 돌려주고, 호출부(courseRecommendV2.ts)가 기존
 * THEME_SLOTS로 폴백한다.
 */
export function buildDynamicSlots(theme: CourseTheme, startMinutes: number, endMinutes: number, overseasLive = false): RecommendSlot[] {
  if (endMinutes <= startMinutes) return [];
  const budget: [number, number] = [startMinutes, endMinutes];
  const templates = ((overseasLive ? OVERSEAS_THEME_SLOT_TEMPLATES[theme] : undefined) ?? THEME_SLOT_TEMPLATES[theme]).filter((t) => !t.mealWindow || overlaps(MEAL_WINDOWS[t.mealWindow], budget));
  if (templates.length === 0) return [];

  const totalDuration = templates.reduce((sum, t) => sum + t.durationMinutes, 0);
  const totalBudget = endMinutes - startMinutes;
  const scale = totalDuration > 0 ? totalBudget / totalDuration : 1;

  let cursor = startMinutes;
  return templates.map((t) => {
    let atMinutes = cursor;
    if (t.mealWindow) {
      const [wStart, wEnd] = MEAL_WINDOWS[t.mealWindow];
      atMinutes = Math.min(Math.max(cursor, wStart), wEnd);
    }
    cursor += t.durationMinutes * scale;
    return {
      key: t.key,
      label: t.label,
      keyword: t.keyword,
      category: t.category,
      meal: Boolean(t.mealWindow),
      ...(t.fixedNote ? { fixedNote: t.fixedNote } : {}),
      // hour는 정수 표시 라벨("14:00")로만 쓰이고 DP 레이어 순서엔 관여하지
      // 않는다(courseRecommendV2.ts가 배열 순서 그대로 슬롯을 조립) —
      // 반올림으로 여러 슬롯이 같은 시(hour)에 몰려도 동작엔 영향 없다.
      hour: Math.min(23, Math.max(0, Math.round(atMinutes / 60))),
    };
  });
}

export function findSlot(theme: CourseTheme, slotKey: string): RecommendSlot | undefined {
  return THEME_SLOTS[theme].find((s) => s.key === slotKey);
}

const CATEGORY_TYPE: Record<string, string> = {
  attraction: "tourist_attraction",
  restaurant: "restaurant",
  lodging: "lodging",
  cafe: "cafe",
  golf: "golf_course",
};
const CATEGORY_LABEL: Record<string, string> = { attraction: "관광명소", restaurant: "맛집", lodging: "숙소", cafe: "카페", golf: "" };

// 다일정(멀티데이) 4차 실측에서 확인된 원인: 슬롯별 raw 후보 풀은
// candidateCacheKey(scope+city+slot)로 캐시되는데, 같은 도시를 여러 날
// 순회하는 다일정 요청은 매일 "같은 슬롯"(예: pm-sight, 키워드 "포토존")을
// 똑같이 조회한다 — 즉 4일 내내 사실상 동일한 고정 후보 풀에서 매일
// excludeIds/excludeNames로 걸러내며 나눠 쓰는 구조라, POOL_SIZE를
// 아무리 키워도 결국 유한한 한 풀을 여러 날이 나눠 먹으면 뒤쪽 날짜(3·4일차)
// 에서 고갈된다(실측: Day1·2는 정상, Day3·4에서만 슬롯 공백 발생 — 정확히
// 이 패턴과 일치). 해법은 "더 큰 풀"이 아니라 "다른 풀" — 같은 카테고리의
// 동의어 키워드로 별도 검색을 한 번 더 돌려(전혀 다른 검색어라 Google/
// Kakao 랭킹이 실제로 다른 결과를 준다) 합치면, 날짜마다 물리적으로 겹치지
// 않는 후보군을 얻을 수 있다. widenPool(=extraQuery)이 켜졌을 때만 이
// 추가 조회가 붙는다(courseRecommendV2.ts가 3일차부터 켬 — 비용은 그
// 시점부터만 늘어남).
const CATEGORY_SYNONYM_LABEL: Record<string, string> = { attraction: "가볼만한곳", restaurant: "인기 맛집", lodging: "호텔", cafe: "핫플레이스" };

// Kakao Local의 category_group_code — 슬롯을 이 코드로 제한해서 검색하면
// "부산장거리택시"(택시회사)가 "시장 거리" 키워드에 텍스트로 걸려 들어오는
// 것처럼, 카테고리와 무관한 업체가 섞이는 걸 막을 수 있다. AT4=관광명소,
// FD6=음식점, CE7=카페, AD5=숙박.
const KAKAO_CATEGORY_CODE: Record<string, string> = {
  attraction: "AT4",
  restaurant: "FD6",
  cafe: "CE7",
  lodging: "AD5",
};

// googleTop()/kakaoTop() below request up to each provider's own per-call
// max (Google searchText: 20, Kakao keyword: 15 per page) — same single
// billed request either way (Places New pricing is per-request by field
// tier, not per result count), so this only ever discards already-paid-for
// candidates if set lower than that. Raised from 10 to 20 (Google's ceiling)
// for two reasons found by live testing: (1) v2's main lever for surviving
// several reroll attempts on one slot without a real second API page (see
// courseRecommendV2.ts's expandShortlist usage) — ran out too fast at 6, and
// again too fast at 10 once passesQualityGate started removing a chunk of
// the pool; (2) 다일정(멀티데이) — 뒤쪽 날짜일수록 excludeIds/excludeNames
// (이전 날짜가 이미 쓴 장소/브랜드)로 후보가 줄어드는데, 원본 풀 자체가
// 작으면(10개) 품질 게이트까지 겹쳐 슬롯이 아예 비는 걸 오사카 3박4일
// 실측(Day3 오후 명소, Day4 오후 명소·저녁 누락)에서 확인했다 — "필터를
// 느슨하게" 대신 "원본 후보를 더 가져오기"로 대응.
export const POOL_SIZE = 20;

export interface GooglePlace {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  rating?: number;
  userRatingCount?: number;
  primaryType?: string;
  types?: string[];
  /** OPERATIONAL / CLOSED_TEMPORARILY / CLOSED_PERMANENTLY — OPERATIONAL 이 아니면 후보에서 뺀다. */
  businessStatus?: string;
  photos?: { name: string }[];
  googleMapsUri?: string;
  /** Google 응답 안에서의 순서(0부터, 관련도·인지도 순) — 평점 대신 인기 신호로 쓴다. */
  searchRank?: number;
}

/** rating weighted by log(review count) — favors well-reviewed AND well-rated places over a 5.0 with 3 reviews. */
function score(rating?: number, reviews?: number): number {
  if (rating == null) return 0;
  return rating * Math.log10((reviews ?? 0) + 10);
}

/**
 * 평점이 없을 때(작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만") Google 응답 순서가 인기 신호다 — 1위 13점에서 순위당 0.4점씩 내려가는, 예전 평점×log(리뷰) 점수와 같은 스케일.
 * 순위를 모르면(null) 0 — 거리 감점만 남는다.
 */
export function rankScore(searchRank?: number): number {
  return searchRank == null ? 0 : Math.max(13 - searchRank * 0.4, 1);
}

/** 후보의 인기도(높을수록 유명) — 중복 정리·일자 상한 같은 "누구를 남길까" 판단용. 평점 없이 Google 응답 순서만으로 매긴다. */
export function popularityOf(p: { searchRank?: number }): number {
  return p.searchRank == null ? 0 : 100 - Math.min(p.searchRank, 50) * 2;
}

/** Haversine distance in km. */
function distKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/**
 * Popularity minus a travel-distance penalty from a reference point — so
 * the course flows through the city instead of zig-zagging (a slightly
 * lower-rated café 500m away beats a top-rated one across town). ~0.35점 per
 * km, capped so a genuinely famous far-away spot can still win.
 */
export function proximityScore(rating: number | undefined, reviews: number | undefined, lat: number, lng: number, anchor: { lat: number; lng: number } | null, searchRank?: number): number {
  const base = rating != null ? score(rating, reviews) : rankScore(searchRank);
  if (!anchor || !lat || !lng) return base;
  return base - Math.min(distKm(anchor.lat, anchor.lng, lat, lng) * 0.35, 4);
}

/** Same-shop duplicate guard: normalized-name prefix match (우오신/우오신 우메다점) so the course doesn't book the same brand twice. */
function normName(s: string): string {
  return s.toLowerCase().replace(/[（(【「][^）)】」]*[）)】」]/g, "").replace(/[\s·・,，.\-–—!！?？'"|｜/]/g, "");
}

// 오사카 3박4일 실측(다일정)에서 위 normName 접두 매칭이 못 잡은 실사례:
// "규카츠 모토무라 난바 분점" / "…도톤보리점" / "…난바점" — 공백 제거 후
// 비교해도 지점명 부분에서부터 서로 다른 문자열이라 어느 쪽도 다른 쪽의
// 접두사가 아니다. 지점 접미사("점"/"분점"/"본점"/"지점", 영문
// "2nd"/"Branch"/"Store" 류)를 뒤에서부터 반복 제거하고 남은 문자열의
// 앞 2어절("규카츠 모토무라", "메이드리밍 오사카")을 브랜드 키로 삼아
// 비교하는 걸 추가했다 — normName 접두 매칭(단일 어절 브랜드명, 예:
// "우오신"/"우오신 우메다점")은 그대로 두고 보조 신호로 얹는 방식이라
// 기존에 잡히던 케이스는 그대로 잡히고, 새 케이스만 추가로 잡힌다.
const BRANCH_SUFFIX_RE = /\s*(분점|본점|지점|점|\d+(st|nd|rd|th)|branch|store)$/iu;
export function stripBranchSuffix(s: string): string {
  let out = s.trim();
  for (let i = 0; i < 5; i++) {
    const next = out.replace(BRANCH_SUFFIX_RE, "").trim();
    if (next === out || next.length === 0) break;
    out = next;
  }
  return out;
}
function brandKey(s: string): string {
  const words = stripBranchSuffix(s)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  return words.slice(0, 2).join("");
}

// 3차 실측에서 위 brandKey(이름 맨 앞 2어절)도 못 잡은 사례: 같은 집이
// "Gyumon Dotonbori 2nd"(Day2)와 "세계에서 가장 저렴하고 맛있는 와규
// 스키야키 GYUMON"(Day3, 광고 문구가 상호 자리를 차지하고 실제 브랜드
// "GYUMON"은 맨 끝에 붙음)로 표기가 완전히 달라, "브랜드는 이름 맨
// 앞"이라는 brandKey의 가정 자체가 깨졌다. 오사카 지역명(난바/도톤보리
// 등)이 영문 상호에 흔히 섞여 있어 "공유하는 라틴 단어가 있으면 같은
// 브랜드"로 바로 판정하면 지역명만 같고 실제로는 다른 업체끼리 오탐이
// 나므로, 지역명은 차단 목록으로 제외하고 남는 라틴 단어(브랜드일 가능성이
// 높음)만 비교 신호로 쓴다.
const LOCATION_WORD_BLOCKLIST = new Set([
  "osaka", "kansai", "namba", "dotonbori", "umeda", "shinsaibashi", "tennoji", "amemura", "nipponbashi", "station", "city",
]);
function isBrandLikeLatinWord(w: string): boolean {
  return /^[a-z]+$/i.test(w) && w.length >= 3 && !LOCATION_WORD_BLOCKLIST.has(w.toLowerCase());
}
/** 이름에 포함된 "브랜드일 가능성이 높은" 라틴 단어들 — 맨 앞 단어(예: "Gyumon Dotonbori"의 "Gyumon")와 전체 대문자 토큰(예: 광고 문구 안의 "GYUMON")을 후보로 모은다. 지역명은 위 차단 목록으로 제외. */
function latinBrandTokens(s: string): string[] {
  const tokens = new Set<string>();
  const words = s.trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (first && isBrandLikeLatinWord(first)) tokens.add(first.toLowerCase());
  for (const m of s.match(/\b[A-Z]{3,}\b/g) ?? []) {
    if (isBrandLikeLatinWord(m)) tokens.add(m.toLowerCase());
  }
  return [...tokens];
}

export function sameShop(a: string, b: string): boolean {
  const na = normName(a);
  const nb = normName(b);
  if (na && nb && (na.startsWith(nb) || nb.startsWith(na))) return true;
  const ka = brandKey(a);
  const kb = brandKey(b);
  if (ka && kb && ka === kb) return true;
  const latinA = latinBrandTokens(a);
  const latinB = latinBrandTokens(b);
  return latinA.some((t) => latinB.includes(t));
}

// course-brief(콘텐츠 API)가 국내(Kakao) 결과의 평점을 라이브로 보강할 때
// 재사용한다 — 검색 요청 자체는 여기 있는 로직 그대로 쓰고, 호출부에서
// 캐시하는 방식(courseRecommend.ts 자체의 place_candidate_cache와 같은
// 패턴)으로 쿼터를 지킨다.
// 작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만" §1① — 후보 검색은 Pro(월 무료 5,000) 필드로 고정한다. rating · userRatingCount · priceLevel 같은 Enterprise
// 필드를 받지 않는다(평점·사진·리뷰는 사용자가 장소를 눌렀을 때 상세 시트에서 /api/places/details 로만 받는다).
const GOOGLE_TOP_FIELD_MASK =
  "places.id,places.displayName,places.formattedAddress,places.location,places.primaryType,places.types,places.businessStatus,places.photos,places.googleMapsUri";
export async function googleTop(
  query: string,
  apiKey: string,
  includedType?: string,
  signal?: AbortSignal,
  onFailure?: (status: number) => void,
  locationBias?: { lat: number; lng: number; radiusM: number },
): Promise<GooglePlace[]> {
  // Pro 필드만 쓰므로 Pro 한도(월 무료 5,000의 90%)와 하루 상한(text-search-all)만 지킨다 — 한도에 닿으면 이 검색을 건너뛴다.
  const guarded = await chooseGuardedMask("text", GOOGLE_TOP_FIELD_MASK);
  if (!guarded) {
    // 작업지시서 2026-10-20 "#331 검증" §2② — 한도(일 페이싱 · 월 · 콘솔 하루 상한)로 건너뛴 것도 "이번 생성 중 후보 조회가 실패했다"로 알린다. 그래야 결과가 얇을 때 422(영구 미지원)가 아니라
    // 503(일시 장애)·페이지 5xx 로 나가고 404 로 색인되지 않는다(#323 규칙). 사용자 요청은 그 전에 직전 버전 캐시(stale-while-rebuild)를 먼저 서빙한다.
    onFailure?.(503);
    return [];
  }
  let res: Response;
  try {
    res = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      cache: "no-store",
      signal,
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": guarded.mask,
      },
      body: JSON.stringify({
        textQuery: query,
        maxResultCount: 20,
        languageCode: "ko",
        ...(includedType ? { includedType } : {}),
        ...(locationBias ? { locationBias: { circle: { center: { latitude: locationBias.lat, longitude: locationBias.lng }, radius: Math.min(50000, locationBias.radiusM) } } } : {}),
      }),
    });
    console.log(`[courseRecommend] googleTop lang=ko type=${includedType ?? "-"} query="${query}"`); // 작업지시서 2026-10-21 §3 — 요청에 languageCode=ko 가 실리는지 로그로 남긴다
  } catch (err) {
    await settleGuarded(guarded, null); // 타임아웃·네트워크 오류 — Google 이 처리하지 않았으니 카운트를 되돌린다(작업지시서 2026-10-15 §2③)
    throw err;
  }
  // Google 이 실제로 처리한 호출(2xx)만 센다. 429(RESOURCE_EXHAUSTED)는 콘솔 하루 상한 도달로 표시, 그 밖의 실패는 되돌린다.
  await settleGuarded(guarded, res.status);
  if (!res.ok) {
    // 작업지시서 2026-09-27 "해외 코스 후보가 2개로 무너졌습니다" A-1 —
    // 고베 d2·교토 d1·오사카 d2가 전부 정확히 count=2로 붕괴했는데,
    // 원인 후보(쿼터 초과·키 오분기·질의 변경) 중 무엇인지 Vercel
    // 로그에서 전혀 확인할 수 없었다 — 실패를 여기서 조용히 빈 배열로
    // 삼켜 호출부(fetchSlotCandidatesLive)도 그 이유를 모른 채 넘어갔기
    // 때문이다. 상태코드와 응답 본문(에러 사유)을 남긴다 — 429(쿼터)·
    // 403(키 권한)·400(질의 오류)을 로그만 보고 구분할 수 있게 한다.
    const body = await res.text().catch(() => "(응답 본문을 읽지 못함)");
    console.error(`[courseRecommend] Google Places Text Search 실패: status=${res.status} query="${query}" body=${body.slice(0, 500)}`);
    // 작업지시서 2026-09-27 "Places API 비용 절감" A-6 — 실패가 원인인
    // 얇은 결과와 그냥 그 지역 데이터가 얇은 것을 구분하려면, 호출부가
    // "이번 코스 생성 중 실패가 있었는지"를 알아야 한다. onFailure는
    // 요청(코스 생성 1회) 스코프로 넘겨받는 콜백이다 — 프로세스 전역
    // 상태를 두지 않는다(서버리스 인스턴스마다 별개라 신뢰할 수 없다).
    onFailure?.(res.status);
    return [];
  }
  const data = (await res.json()) as { places?: GooglePlace[] };
  // 영업 중이 아닌 곳(폐업·임시휴업)은 뺀다. businessStatus 가 없으면(필드 미제공) 그대로 둔다. 순서는 Google 응답 그대로 — 순위(searchRank)는 필터 전 위치로 매긴다.
  return (data.places ?? []).map((p, i) => ({ ...p, searchRank: i })).filter((p) => p.businessStatus == null || p.businessStatus === "OPERATIONAL");
}

interface KakaoDoc {
  id: string;
  place_name: string;
  category_group_name?: string;
  road_address_name?: string;
  address_name?: string;
  x: string;
  y: string;
}
async function kakaoTop(query: string, apiKey: string, categoryGroupCode?: string): Promise<KakaoDoc[]> {
  // 15 = Kakao Local 키워드 검색의 페이지당 최대치.
  const params = new URLSearchParams({ query, size: "15" });
  if (categoryGroupCode) params.set("category_group_code", categoryGroupCode);
  const res = await fetch(`https://dapi.kakao.com/v2/local/search/keyword.json?${params.toString()}`, {
    cache: "no-store",
    headers: { Authorization: `KakaoAK ${apiKey}` },
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { documents?: KakaoDoc[] };
  return data.documents ?? [];
}

/**
 * 유명 식당은 primaryType 이 tourist_attraction/point_of_interest 로 오지만 보조 types 에 restaurant 류가 남아 있다
 * (이미 요청하는 필드 — 새 호출 아님). 이때는 식당 type 을 category 로 쓴다. 시장·쇼핑몰 type 이 함께 있으면 건드리지 않는다.
 */
const GENERIC_PRIMARY = new Set(["tourist_attraction", "point_of_interest", "establishment"]);
export function restaurantCategoryFromTypes(primaryType: string | undefined, types: readonly string[] | undefined): string | undefined {
  if (!primaryType || !GENERIC_PRIMARY.has(primaryType) || !types) return undefined;
  if (types.some((t) => t === "market" || t === "shopping_mall" || t === "night_market")) return undefined;
  return types.find((t) => t === "restaurant" || t.endsWith("_restaurant") || t === "meal_takeaway");
}

function googleToPlace(p: GooglePlace, fallbackCategory: string): Place {
  return {
    id: p.id,
    placeId: p.id,
    name: p.displayName?.text ?? "이름 미확인",
    category: restaurantCategoryFromTypes(p.primaryType, p.types) ?? p.primaryType ?? fallbackCategory,
    color: colorForId(p.id),
    lat: p.location?.latitude ?? 0,
    lng: p.location?.longitude ?? 0,
    searchRank: p.searchRank,
    address: p.formattedAddress,
    photoName: p.photos?.[0]?.name,
    googleMapsUri: p.googleMapsUri,
    icon: "pin",
  };
}

function kakaoToPlace(d: KakaoDoc, fallbackCategory: string, searchRank?: number): Place {
  return {
    ...(searchRank != null ? { searchRank } : {}),
    id: d.id,
    placeId: d.id,
    name: d.place_name,
    category: d.category_group_name?.split(" > ").pop() || fallbackCategory,
    color: colorForId(d.id),
    lat: Number(d.y),
    lng: Number(d.x),
    address: d.road_address_name || d.address_name,
    icon: "pin",
  };
}

// 도시×슬롯 후보 검색 결과 캐시(place_candidate_cache, schema.sql) — 실측
// 응답시간(8~14초)의 상당 부분이 이 라이브 검색이었고, 인기 도시는 여러
// 사용자가 반복 요청하므로 캐시 히트가 그대로 지연시간과 Places API
// 비용(요청 1건당 과금) 양쪽을 줄인다. 원래는 평점·순위가 하루이틀 사이에 크게 안 바뀐다며 TTL을 7일로 잡았지만,
// 작업지시서 2026-10-14 "Google Places 데이터 보관 기간 점검" — Places 약관상 이름·평점 등 콘텐츠는 보관할 수 없고(place_id 무기한 ·
// 좌표 30일 외), 화면 표시용 단기 캐시만 허용돼 26시간(PLACES_CONTENT_TTL_MS)으로 줄였다. 만료 행은 placesRetention 이 지운다.
const CANDIDATE_CACHE_TTL_MS = PLACES_CONTENT_TTL_MS;

function candidateCacheKey(scope: "overseas" | "domestic", city: string, slot: RecommendSlot, extraQuery: boolean): string {
  // extraQuery(동의어 2차 검색 포함 여부)에 따라 결과 집합 자체가 다르므로
  // (기본 풀의 상위집합이 아니라 별개의, 겹치지만 다른 풀) 별도 캐시 키를
  // 쓴다 — 안 그러면 먼저 캐시를 채운 쪽(둘 중 아무거나)이 다른 쪽 요청에
  // 잘못된 크기의 풀을 돌려주게 된다.
  return `${scope}:${city.trim().toLowerCase()}:${slot.keyword}:${slot.category ?? ""}${extraQuery ? ":x2" : ""}`;
}

// ------------------------------------------------------------------------------------------------
// 후보 풀 캐시 호환 — 작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만". 26시간 TTL 안에 평점이 들어 있는(구버전 코드가 쓴) 풀이 남아 있을 수 있다. 읽을 때 평점·리뷰 수를 걷어
// 내고(코스는 평점을 쓰지 않는다) 응답 순서를 순위(searchRank)로 채워 새 풀과 똑같이 다룬다.

export type PoolSource = "cache" | "google";
export interface PoolStats {
  cache: number;
  google: number;
  candidates: number;
}
const poolStatsContext = new AsyncLocalStorage<PoolStats>();
/** fn 안에서 일어난 후보 풀 조회의 출처·후보 수를 모은다(코스 하나를 만드는 동안). 장애 로그 `[course-page] unavailable … pool=` 용. */
export async function collectPoolStats<T>(fn: () => Promise<T>): Promise<{ result: T; stats: PoolStats }> {
  const stats: PoolStats = { cache: 0, google: 0, candidates: 0 };
  const result = await poolStatsContext.run(stats, fn);
  return { result, stats };
}
function recordPool(source: PoolSource, count: number): void {
  const stats = poolStatsContext.getStore();
  if (!stats) return;
  stats[source]++;
  stats.candidates += count;
}

/** 캐시에서 읽은 풀을 새 풀과 같은 형태로 — 옛 평점·리뷰 수는 버리고, 순위가 없으면 저장된 순서로 채운다. */
export function normalizeCachedPool(cached: Place[]): Place[] {
  return cached.map((p, i) => {
    const { rating: _r, reviewCount: _c, ratingUnavailable: _u, ...rest } = p;
    void _r;
    void _c;
    void _u;
    return { ...rest, searchRank: p.searchRank ?? i };
  });
}

async function usableCachedPool(_scope: "overseas" | "domestic", cached: Place[]): Promise<Place[] | null> {
  recordPool("cache", cached.length);
  return normalizeCachedPool(cached);
}

async function readCandidateCache(key: string): Promise<Place[] | null> {
  try {
    const cutoff = new Date(Date.now() - CANDIDATE_CACHE_TTL_MS);
    const result = await pool.query<{ payload: Place[] }>(`select payload from place_candidate_cache where cache_key = $1 and created_at > $2`, [
      key,
      cutoff,
    ]);
    return result.rows[0]?.payload ?? null;
  } catch (err) {
    // 캐시는 어디까지나 최적화다 — 읽기가 실패해도 그냥 라이브 검색으로
    // 넘어가면 되지, 코스 생성 자체를 막을 이유는 아니다.
    console.error("[courseRecommend] candidate cache read failed:", err);
    return null;
  }
}

async function writeCandidateCache(key: string, places: Place[]): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, $2)
       on conflict (cache_key) do update set payload = excluded.payload, created_at = now()`,
      [key, JSON.stringify(places)],
    );
    // 별도 크론 없이 쓰기 경로에서 가끔(5%) 오래된 행을 청소 — course_cache와 같은 패턴.
    if (Math.random() < 0.05) {
      pool.query(`delete from place_candidate_cache where created_at < now() - interval '30 days'`).catch((err) => {
        console.error("[courseRecommend] candidate cache cleanup failed:", err);
      });
    }
  } catch (err) {
    console.error("[courseRecommend] candidate cache write failed:", err);
  }
}

/**
 * 실제 장소 API 결과인지 최소한의 구조 검증 — id/name이 비어있거나
 * 좌표가 없는(0,0 포함) 항목은 최종 코스에 절대 들어가면 안 된다. 실측
 * (프리뷰)에서 "조용한저녁"(설명이 "저녁 정취에 맞는 감성 식당명" — 실제
 * 장소가 아니라 이름 자체를 설명하는 문구)이라는 스팟이 나온 적이 있는데,
 * v1(courseLlm.ts)·v2(courseTaste.ts) 둘 다 이미 LLM pick의 id를 실제
 * 후보 풀에 있는 id인지 검증하고 name/lat/lng는 항상 그 실제 후보 객체에서
 * 가져오므로(코드 상 LLM이 준 텍스트를 name으로 직접 쓰는 경로가 없음)
 * 정확한 재현 경로는 못 찾았다 — 그래도 구조적으로 잘못된 항목이 어떤
 * 경로로든(캐시에 남은 과거 데이터, API 자체의 이상 응답 등) 섞여 들어올
 * 가능성에 대비해 후보 풀에 들어오는 시점에 한 번 걸러낸다.
 */
export function isValidPlace(p: Place): boolean {
  return Boolean(p.id) && Boolean(p.name?.trim()) && Number.isFinite(p.lat) && Number.isFinite(p.lng) && (p.lat !== 0 || p.lng !== 0) && !isTrailCourse(p.name) && !isWholeParkOrMountain(p);
}

/**
 * 장소가 아니라 "코스"(올레길 6코스 · 둘레길 · 순례길 · 트레킹 · 탐방로 · 등산로)인 이름 — 작업지시서 2026-10-29 §2①. 길이가 10~20km 인 도보 코스라 하루 일정의 한 "장소"가 될 수 없다
 * (제주 코스에 올레길이 4개 들어갔다). 후보 풀에 들어오는 시점(isValidPlace)에 한 번 걸러낸다.
 */
const TRAIL_COURSE_PATTERN = /올레길|둘레길|순례길|트레킹|탐방로|등산로|\d+\s?코스|코스\s*$|\btrail\b|\btrek(?:king)?\b/i;
/**
 * 국립공원·도립공원 전체(한라산 국립공원 등) — 산 전체를 등산하는 곳이라 하루 일정의 한 "장소"가 될 수 없다(작업지시서 2026-10-30 §3⑤). 이름에 국립공원·도립공원·군립공원이 있거나
 * Google primaryType 이 national_park · hiking_area 면 제외한다. 성산일출봉 같은 단일 명소는 해당 없음.
 */
const WHOLE_PARK_NAME_PATTERN = /국립\s?공원|도립\s?공원|군립\s?공원|national\s?park/i;
export function isWholeParkOrMountain(p: { name?: string; category?: string }): boolean {
  const type = (p.category ?? "").toLowerCase();
  return type === "national_park" || type === "hiking_area" || WHOLE_PARK_NAME_PATTERN.test(p.name ?? "");
}
export function isTrailCourse(name: string | undefined): boolean {
  return TRAIL_COURSE_PATTERN.test(name ?? "");
}

// 작업지시서 2026-09-29 "세부 7일이 열렸는데, 여행사 사무실과 스파로
// 채워졌습니다" §3-① — 휴양형 activity 슬롯이 "투어"를 검색어에 포함해
// (THEME_SLOTS.resort), 실제 방문지가 아니라 투어를 파는 여행사 사무실
// 4곳(Cebu Daily Tours 등)이 세부 7일 실측에서 후보로 섞여 들어왔다.
// Google Places가 이런 업체엔 primaryType "travel_agency"를 붙인다 —
// 이름에 tour/travel/여행사가 들어간 경우까지 함께 걸러, primaryType이
// 다르게 잡히거나 폴백 카테고리를 쓰는 사례에도 대비한다. 한글은 이
// 코드베이스의 다른 이름 매칭(liveCategoryBucket.ts의 술집·카페 판별 등)과
// 마찬가지로 단어 경계 없는 부분 문자열 검사다 — "OO여행사진관"처럼
// "여행사"를 부분 문자열로 포함하는 드문 실제 상호명은 오탐 가능성이
// 있으나, 실제 여행사 사무실을 놓치는 것보다 낫다고 판단했다.
//
// 작업지시서 2026-10-06 "#293 검증" §2 — 세부 d7에 "한바다호핑투어"(호핑투어
// 업체)가 다시 들어왔다. 위 패턴은 영어 "tour(s)"와 "여행사"만 봐서 한글 "투어"가
// 붙은 업체를 못 걸렀다(모든 후보 삽입 경로가 이미 이 함수를 거치므로 — 슬롯·
// 앵커·섬·선착장·해변 전부 fetchSlotCandidates/fetchLandmarkCandidates의 같은
// 필터 — 경로 누락이 아니라 이 패턴의 빈틈이었다). 한글 "투어"·"트래블"을 더한다.
// 페리 선착장·마리나("호핑 투어 선착장" 류)는 배를 타는 곳이라 이름과 무관하게 제외하지 않는다.
const TRAVEL_AGENCY_NAME_PATTERN = /\b(tours?|travels?|travel agency)\b|여행사|투어|트래블/i;
// 작업지시서 2026-11-30 "세부 호핑 더마크크루즈" — "세부호핑 더마크크루즈"(분류 기타)는 위 패턴에 안 걸려 세부 3박4일 1번 장소가 됐다.
// 이름에 호핑·크루즈가 들어간 곳은 호핑/크루즈 상품을 파는 업체로 본다. 단 선착장·마리나(위에서 먼저 제외)와 섬·해변(Google 분류 island·beach, 또는 isIsland/isBeachByName 판정)은 업체가 아니다.
const TOUR_VENDOR_NAME_PATTERN = /호핑|크루즈|\bhopping\b|\bcruises?\b/i;
export function isTravelAgency(p: Place): boolean {
  const category = p.category?.toLowerCase();
  if (category === "travel_agency") return true;
  if (category === "ferry_terminal" || category === "marina") return false;
  if (TRAVEL_AGENCY_NAME_PATTERN.test(p.name)) return true;
  if (!TOUR_VENDOR_NAME_PATTERN.test(p.name)) return false;
  if (category === "island" || category === "beach") return false;
  return !isJetty(p) && !isIsland(p) && !isBeachByName(p);
}

// 같은 지시서 §3-③ — 휴양형 relax 슬롯(THEME_SLOTS.resort, "스파 마사지")이
// 매일 스파를 검색해, 방치하면 7일 코스가 스파만 7곳이 된다. 하루/코스
// 전체 상한을 courseBrief.ts의 capResortSpaSpots가 적용하는데, 그 판정에
// 쓰는 "이게 스파인가"를 여기 둔다(候補 필터가 아니라 상한 로직이라
// isTravelAgency처럼 fetchSlotCandidates 안에서 걸러내지 않는다 — relax
// 슬롯은 스파를 찾는 게 정상이라 후보 자체를 막으면 안 된다).
export function isSpa(p: Place): boolean {
  return p.category?.toLowerCase() === "spa" || /스파|마사지|spa|massage/i.test(p.name);
}

// 같은 지시서 §3-④ — 휴양형 코스 전체에 해변이 하나도 없는 사례(세부 d3
// 실측: 액티비티 0·해변 0)가 있었다. courseBrief.ts의
// ensureResortBeachSpot이 이 판정으로 "이미 해변이 있는지"를 확인한다.
// 작업지시서 2026-09-29 "#277 검증: 세 가지는 됐고, 7일 코스에서 해변이
// 사라졌습니다" §2 — 이 판정을 courseBrief.ts의 meetsResortBeachRequirement
// (CourseBriefSpot 배열 — id/placeId/color/icon 등 Place의 다른 필드는
// 없다)에서도 재사용해야 해서, 실제로 쓰는 두 필드(category/name)만
// 요구하도록 파라미터 타입을 Place에서 좁혔다 — Place는 이 타입의
// 구조적 부분집합이라 기존 호출부(FinalStop 등)는 전혀 바뀌지 않는다.
//
// 작업지시서 2026-09-29 "#280 검증: 일자 지도·경주 명소 됐습니다. 코타키나발루
// 3일이 막힙니다" §2 — 코타키나발루 3일이 "스팟 6 ≥ 기준 6"인데도 해변
// 요건에서 거절됐다. 이름 판정이 두 방향으로 어긋나 있었다:
// (1) 해변을 가리키는 다른 말(말레이·인도네시아어 "Pantai", 한국어
//     "해수욕장", 베트남어 "Bãi biển", 일본어 "ビーチ/海岸" 등)을 몰랐다.
// (2) 반대로 "Beach Hotel"·"Beach Restaurant"처럼 이름에 beach가 들어간
//     숙소·식당이 해변으로 셌다 — 이 함수로 "이미 해변이 있다"고 판정하면
//     진짜 해변 검색(ensureResortBeachSpot)이 아예 생략된다. 식당·숙소·
//     카페·스파 등 명백한 시설 유형(Google primaryType 또는 최종 스팟의
//     한글 버킷)은 이름과 무관하게 해변에서 뺀다.
const BEACH_NAME_PATTERN = /해변|해수욕장|비치|beach|pantai|bãi biển|bai bien|ビーチ|海岸|海滩|海灘/i;
const NON_BEACH_VENUE_CATEGORY = /restaurant|hotel|lodging|resort|cafe|coffee|bakery|\bbar\b|\bpub\b|spa|store|shop|음식점|숙소|카페|술집|스파|선착장/i;
// 작업지시서 2026-10-13 "새 대표 일수 코스 점검" §1① — 공연장·디너쇼·바그릴(night_club · event_venue · performing_arts_theater · bar_and_grill)도 식음료·공연 시설이라
// 이름의 Beach/Island 로 해변·섬이 되지 않는다. NON_BEACH_VENUE_CATEGORY 에 넣지 않은 이유: isNonAttractionVenue/isLargeFacility 가 같은 정규식을 쓰는데
// USJ·디즈니의 Google 타입이 event_venue 로 오는 실측이 있다(종일시설 판정이 깨진다).
const SHOW_VENUE_CATEGORY = /night_club|event_venue|performing_arts|bar_and_grill/i;
// 같은 지시서 §1① — primaryType 을 모르는 후보(Kakao·비어 있는 category)도 이름의 식음료·공연 표지로 시설을 알아본다
// ("괌 더비치 바 레스토랑" · "Fish Eye Island Cultural Dinner Show"). 이 이름이면 Beach/Island 단어가 있어도 해변·섬이 아니다.
const VENUE_NAME_PATTERN = /레스토랑|식당|\brestaurant\b|\bgrill\b|\bdiner\b|\bbar\b|바$|\bpub\b|카페|\bcafe\b|디너|\bdinner\b|쇼$|\bshow\b|\btheat(?:er|re)\b|극장|공연/i;
// 같은 지시서 §1③ — 이름이 해변 단어로 끝나거나("…해변" · "…Beach" · "…비치") 끝에 괄호 표기가 붙은 "…해변(스노클링)"이면 primaryType 이 park 여도 해변이다.
// "리티디안(Ritidian)"은 해변 보호구역인데 이름에 해변 단어가 없어 사전에 둔다.
const BEACH_STRICT_NAME_PATTERN = /(?:해변|해수욕장|비치|\bbeach|(?:리티디안|ritidian)(?:\s*(?:포인트|point))?)(?:\s*[(（][^)）]*[)）])?\s*$/i;
/** 이름의 식음료·공연 표지(레스토랑·바·디너쇼 …). */
export function isVenueName(name: string): boolean {
  return VENUE_NAME_PATTERN.test(name);
}
/** 이름이 해변 단어로 끝나는가(식음료·공연 시설 제외). courseSpotCategory 가 primaryType 이 park 인 해변을 알아본다. */
export function isBeachByName(p: { category?: string; name: string }): boolean {
  if (p.category && (NON_BEACH_VENUE_CATEGORY.test(p.category) || SHOW_VENUE_CATEGORY.test(p.category))) return false;
  return BEACH_STRICT_NAME_PATTERN.test(p.name) && !VENUE_NAME_PATTERN.test(p.name);
}
export function isBeach(p: { category?: string; name: string }): boolean {
  if (p.category?.toLowerCase() === "beach") return true;
  if (p.category && (NON_BEACH_VENUE_CATEGORY.test(p.category) || SHOW_VENUE_CATEGORY.test(p.category))) return false;
  if (BEACH_STRICT_NAME_PATTERN.test(p.name)) return !VENUE_NAME_PATTERN.test(p.name);
  if (VENUE_NAME_PATTERN.test(p.name)) return false;
  return BEACH_NAME_PATTERN.test(p.name);
}

// 작업지시서 2026-09-29 "#285 검증: 세부에서 '세부 섬'으로 배를 탑니다" §2 —
// 구글이 섬 전체("세부 섬" ★4.5·리뷰 1,746)를 하나의 장소로 돌려주면 그것이
// #282~#284의 "섬 = 앵커·배 구간·선착장 삽입" 규칙을 전부 탔다. 지역
// 자체(그 지역을 가리키는 이름, 또는 시·행정구역·도시 타입)는 방문할
// 스팟이 아니다 — 섬 앵커는 "지역이 아닌 부속 섬"(카오하간·사피·마누칸)만.
const AREA_TYPES = new Set(["locality", "sublocality", "political", "colloquial_area", "country", "administrative_area_level_1", "administrative_area_level_2", "administrative_area_level_3"]);
const NEIGHBORHOOD_TYPES = new Set(["sublocality", "colloquial_area"]);
const REGION_SELF_SUFFIXES = new Set(["섬", "도", "시", "군", "시티", "island", "islands", "city", "province", "state"]);

function normalizeAreaName(s: string): string {
  return s.toLowerCase().replace(/[\s·・,，.\-–—'"|｜/()（）[\]【】「」]/g, "");
}

/**
 * 작업지시서 2026-12-21 "석굴암 region-itself" — "대한불교조계종 석굴암(경주)" 처럼 괄호가 소재지를 뜻하는 `이름(지역명)` 꼴이면
 * 괄호 안 글자가 지역명과 같아도 지역 자체가 아니다. 괄호 안이 지역명과 *정확히* 같고(`Cebu Island`처럼 섬/시 접미사가 붙으면 해당 없음)
 * 괄호 밖이 비어 있지 않으며 괄호 밖 이름 자체가 지역명(+접미사)이 아닐 때만 그 괄호 후보를 뺀다.
 */
function areaNameVariantsFor(name: string, bases: string[]): string[] {
  const outer = normalizeAreaName(name.replace(/[(（][^)）]*[)）]/g, ""));
  const outerIsRegion = bases.some((b) => outer === b || (outer.startsWith(b) && REGION_SELF_SUFFIXES.has(outer.slice(b.length))));
  const locationParen = Boolean(outer) && !outerIsRegion;
  const inner = [...name.matchAll(/[(（]([^)）]*)[)）]/g)].map((m) => normalizeAreaName(m[1])).filter(Boolean);
  const keptInner = locationParen ? inner.filter((v) => !bases.includes(v)) : inner;
  return [normalizeAreaName(name), outer, ...keptInner].filter(Boolean);
}

export function isRegionItself(p: { category?: string; name: string; nativeName?: string }, region: string): boolean {
  const bases = regionSelfNames(region).map(normalizeAreaName).filter(Boolean);
  const variants = [...areaNameVariantsFor(p.name, bases), ...(p.nativeName ? areaNameVariantsFor(p.nativeName, bases) : [])];
  // 작업지시서 2026-09-30 "#290 검증" §3 — 행정구역 타입만으로 지역 자체라고
  // 단정하면 오사카의 우메다·난바·신사이바시처럼 "시의 한 구역"(sublocality·
  // colloquial_area)으로 분류된 방문지까지 전 지역(도시형 포함)에서 통째로
  // 빠진다. 시/도/국가 단위 타입(locality·administrative_area·country·political)은
  // 이름과 무관하게 지역 자체로 보되, 구역 단위 타입은 이름이 그 지역명으로
  // 시작할 때만("오사카 시내")로 본다.
  const category = p.category?.toLowerCase();
  if (category && AREA_TYPES.has(category)) {
    if (!NEIGHBORHOOD_TYPES.has(category)) return true;
    return variants.some((v) => bases.some((b) => v === b || v.startsWith(b)));
  }
  return variants.some((v) => bases.some((b) => v === b || (v.startsWith(b) && REGION_SELF_SUFFIXES.has(v.slice(b.length)))));
}

/** 식당·숙소·카페·스파·상점 등 "방문할 명소"가 아닌 시설 유형인가(Google primaryType 또는 최종 스팟의 한글 버킷). */
export function isNonAttractionVenue(p: { category?: string }): boolean {
  return Boolean(p.category) && NON_BEACH_VENUE_CATEGORY.test(p.category as string);
}

// 작업지시서 2026-09-29 "#281 검증" §2② — 섬은 배로만 가서 도로 경로가
// "없음"으로 나온다(courseBrief.ts routeDayStops가 해변과 같은 이유로 예외
// 처리). "Pulau"는 말레이·인도네시아어로 섬이다. 시설 유형("Island
// Grill" 식당, "Gaya Island Resort" 숙소)은 이름과 무관하게 뺀다.
// 작업지시서 2026-10-13 "새 대표 일수 코스 점검" §1② — 섬은 이름이 "섬"/"Island(s)"로 *끝나거나*(괄호 표기 제외) "Pulau …"/"Isla …"로 시작할 때만.
// Island 가 이름 중간에 있는 상호("Fish Eye Island Cultural Dinner Show")는 섬이 아니다.
const ISLAND_NAME_END_PATTERN = /(?:^|[\s])섬$|\bislands?$/i;
const ISLAND_NAME_START_PATTERN = /^\s*(?:pulau|isla)\s+\S/i;
function islandNameMatches(name: string): boolean {
  const inner = [...name.matchAll(/[(（]([^)）]*)[)）]/g)].map((m) => m[1].trim());
  const outer = name.replace(/[(（][^)）]*[)）]/g, "").trim();
  return [name.trim(), outer, ...inner].some((v) => ISLAND_NAME_END_PATTERN.test(v) || ISLAND_NAME_START_PATTERN.test(v));
}
// 작업지시서 2026-09-29 "#283 검증" §2 — 배는 선착장에서 탄다. 섬 앞에 끼울
// 선착장 판정: Google ferry_terminal·marina 타입이거나 이름에 선착장/페리/
// ferry/jetty/pier/marina/항구/부두. 식당·숙소 등 시설 유형("Jetty
// Restaurant")은 이름과 무관하게 제외한다.
const JETTY_NAME_PATTERN = /선착장|페리|여객선|항구|부두|\bferry\b|\bjetty\b|\bpier\b|\bmarina\b|\bharbou?r\b/i;
export function isJetty(p: { category?: string; name: string }): boolean {
  const c = p.category?.toLowerCase();
  if (c === "ferry_terminal" || c === "marina") return true;
  if (isNonAttractionVenue(p)) return false;
  return JETTY_NAME_PATTERN.test(p.name);
}

/** 선착장(jetty/선착장/ferry terminal/pier) — marina는 제외한다. 섬 없는 선착장을 코스에서 빼는 규칙(courseBrief.ts removeOrphanJetties)의 대상으로, 작업지시서 2026-09-29 "#284 검증" §2가 나열한 목록에 marina가 없다. */
export function isPier(p: { category?: string; name: string }): boolean {
  return isJetty(p) && p.category?.toLowerCase() !== "marina" && !/\bmarina\b/i.test(p.name);
}

export function isIsland(p: { category?: string; name: string }): boolean {
  if (p.category?.toLowerCase() === "island") return true;
  if (isNonAttractionVenue(p) || (p.category && SHOW_VENUE_CATEGORY.test(p.category)) || VENUE_NAME_PATTERN.test(p.name)) return false;
  return islandNameMatches(p.name);
}

// 같은 지시서(#277 검증) §3-② — 휴양형 activity/relax 슬롯이
// category를 비워(작업지시서 2026-09-28 §3) Google 타입 제한이 없어진
// 대신, 스파 검색("스파 마사지")이 스파를 갖춘 호텔 자체를 후보로
// 돌려주는 사례(세부 d5 "웰컴 호텔")가 생겼다. 숙소는 리조트 앵커
// 하나(예: 샹그릴라 막탄 세부)만 코스에 남아야 한다 — courseBrief.ts의
// capLodgingToOne이 이 판정으로 "이게 숙소인가"를 확인한다. 이름
// 패턴은 쓰지 않는다 — 호텔 이름이 지나치게 다양해 오탐 위험이 이
// 코드베이스의 다른 이름 매칭보다 크다고 판단, isLargeFacility처럼
// primaryType만으로 판정한다.
const LODGING_TYPES = new Set(["lodging", "hotel", "resort_hotel", "motel", "guest_house", "hostel", "bed_and_breakfast"]);
// 작업지시서 2026-10-06 "#293 검증" §3 — primaryType이 숙소로 안 잡히는 게스트하우스·
// 호스텔·호텔(세부 d6 "웰컴 호텔")이 숙소 1곳 캡을 빠져나갔다. 이름에 숙소 표지가
// 있고 음식점·카페·스파가 아닌 경우만 숙소로 본다(호텔 안 식당·스파 오탐 방지).
const LODGING_NAME_PATTERN = /게스트\s?하우스|guest\s?house|hostel|호스텔|민박|호텔|\bhotel\b/i;
const FOOD_OR_SPA_CATEGORY = /restaurant|cafe|coffee|bakery|\bbar\b|\bpub\b|spa|food|음식점|카페|술집/i;
export function isLodging(p: Place): boolean {
  if (LODGING_TYPES.has(p.category?.toLowerCase() ?? "")) return true;
  if (p.category && FOOD_OR_SPA_CATEGORY.test(p.category)) return false;
  return LODGING_NAME_PATTERN.test(p.name);
}

// 작업지시서 2026-09-29 "#276 검증: 여행사는 빠졌고, 공항이 방문지로
// 들어갑니다" §2 — 세부 d3(2박3일, 여행 중간날)에 "막탄 세부 국제공항"이
// 그대로 방문지로 들어간 실측이 있었다. 해변/리조트 권역 검색(특히
// ensureResortBeachSpot의 "해변" 전용 검색)이 공항 인근 좌표를 함께
// 돌려주는 것으로 보인다 — isTravelAgency와 같은 자리(fetchSlotCandidates
// 읽기 시점)에서 전 테마 공통으로 제외한다. 페리 선착장은 호핑 출발지일
// 수 있어 지시서가 명시적으로 건드리지 말라고 했다 — 아래 타입·이름
// 패턴 어디에도 선착장/페리/ferry는 넣지 않았다. 다만 "터미널"이라는
// 단어 자체는 국제선박터미널(페리) 이름에도 흔히 쓰여, "OO여객터미널"
// 같은 실제 항구 시설을 함께 걸러낼 위험이 있다 — 지시서가 준 패턴을
// 그대로 따르되(§0 "지시서 그대로") 오탐 가능성은 처리 결과에 남긴다.
const TRANSIT_FACILITY_TYPES = new Set(["airport", "international_airport", "bus_station", "train_station", "transit_station"]);
const TRANSIT_FACILITY_NAME_PATTERN = /공항|airport|terminal|터미널/i;
export function isTransitFacility(p: Place): boolean {
  // 작업지시서 2026-09-29 "#283 검증: 배 구간 됐습니다. 식당에서 배를 탑니다"
  // §2 — "Jesselton Ferry Terminal"처럼 이름에 terminal이 든 페리
  // 선착장은 "섬 앞 선착장"(courseBrief.ts ensureJettyBeforeIslands)의
  // 후보라 이 필터에 걸리면 안 된다(#277에서 예외로 두기로 한 것을 이름
  // 패턴에도 적용).
  if (isJetty(p)) return false;
  return TRANSIT_FACILITY_TYPES.has(p.category?.toLowerCase() ?? "") || TRANSIT_FACILITY_NAME_PATTERN.test(p.name);
}

// 같은 지시서 §4 — 해외 코스는 현지 음식이 목적인데, 한국어로 검색하면서
// 한국인 대상 업소가 상위에 오는 경향이 실측(세부 7일 음식점 7곳 중
// 한식 3곳)에서 확인됐다. courseBrief.ts가 이 판정으로 해외 코스 전체
// 한식당을 1곳 이하로 캡한다(국내 코스는 당연히 전부 한식이라 이 캡을
// 적용하지 않는다 — scope==="overseas"일 때만 courseBrief.ts에서 호출).
// 작업지시서 2026-10-06 "#294 검증" §3 — 세부 1일차 "Unclejack 엉클잭하우스"는 category가 그냥
// restaurant인 한인 식당이라 위 이름 패턴(korean|한식|한국)을 빠져나가 한식 2곳이 남았다.
// 해외에서 이름에 한글이 있고 category가 일반 음식점(restaurant/food)이면 한식으로 본다.
// seafood_restaurant 같은 구체 요리 category는 제외한다 — Google이 ko 언어로 현지 식당 이름을
// 한글 음역으로 돌려주는 경우("란타우 플로팅 네이티브 레스토랑")를 한식으로 오판하지 않으려는 것.
// 작업지시서 2026-11-29 "해외 코스 한식당 상한" §1-1 — 이름 패턴 보강: "Korea BBQ"(korean 에 안 걸림)·코리안·김치·韓国·한인·K-BBQ.
// category 가 치킨/바비큐 등 식당 계열 구체 유형이어도 이름에 한글이 있으면 한식으로 본다("용궁리 김치마을"). 판단 기준:
// 한식집이 흔히 갖는 구체 유형(KOREAN_LIKE_TYPES)만 허용하고, seafood_restaurant 등 그 밖의 구체 요리 유형은
// 기존대로 제외한다 — ko 응답이 현지 식당을 한글 음역으로 돌려주는 경우의 오판을 막기 위해서.
const KOREAN_NAME_PATTERN = /korean|korea\b|k-?bbq|한식|한국|한인|코리안|김치|韓国|韓式|韓國|韩式|韩国/i;
const KOREAN_LIKE_TYPES: ReadonlySet<string> = new Set(["restaurant", "food", "chicken_restaurant", "barbecue_restaurant", "korean_barbecue", "korean_barbecue_restaurant"]);
const HANGUL_PATTERN = /[가-힣]/;
// 2026-12-08 — 한식 메뉴 단어(갈비·삼겹·불고기 등). 분류가 한글 라벨("음식점")이어도 한글 이름에 이 단어가 있으면 한식당. 현지 음역(팀호완·매텀팟타이·분보남보)에는 없는 단어만 넣는다.
const KOREAN_MENU_PATTERN = /갈비|삼겹|불고기|곱창|막창|족발|보쌈|냉면|국밥|찜닭|닭갈비|순대|감자탕|설렁탕|칼국수|막걸리|포차|숯불구이|고기집|돼지고기구이/;
const GENERIC_FOOD_LABELS: ReadonlySet<string> = new Set(["음식점", "식당", "기타", ""]);
export function isKoreanRestaurant(p: Place): boolean {
  const category = p.category?.toLowerCase() ?? "";
  if (category === "korean_restaurant" || category === "korean_barbecue_restaurant" || KOREAN_NAME_PATTERN.test(p.name)) return true;
  if (KOREAN_MENU_PATTERN.test(p.name) && (KOREAN_LIKE_TYPES.has(category) || GENERIC_FOOD_LABELS.has(category))) return true;
  return HANGUL_PATTERN.test(p.name) && KOREAN_LIKE_TYPES.has(category);
}

// 작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만" §1② — 품질 게이트에서 평점·리뷰 수 조건을 뺀다. 코스 후보는 평점을 받지 않는다(Enterprise 필드). 대신:
// 영업 중(businessStatus OPERATIONAL — googleTop 이 걸러 둔다) · 관광과 무관한 시설 유형 제외 · 이후 단계의 중복/체인/지역 반경/랜드마크 우선 규칙을 그대로 쓴다.
const EATING_TYPES: ReadonlySet<string> = new Set([
  "cafe", "coffee_shop", "restaurant", "bakery", "bar", "pub", "wine_bar", "cafeteria", "food_court", "fast_food_restaurant", "meal_takeaway", "meal_delivery",
  "ice_cream_shop", "dessert_shop", "dessert_restaurant", "tea_house", "juice_shop", "candy_store", "night_club", "food",
]);
const NON_TOURISM_TYPES: ReadonlySet<string> = new Set([
  "atm", "bank", "gas_station", "electric_vehicle_charging_station", "parking", "car_dealer", "car_rental", "car_repair", "car_wash",
  "post_office", "courthouse", "local_government_office", "police", "fire_station", "embassy", "city_hall",
  "hospital", "doctor", "dentist", "pharmacy", "drugstore", "physiotherapist", "veterinary_care",
  "school", "primary_school", "secondary_school", "university", "preschool",
  "real_estate_agency", "insurance_agency", "lawyer", "accounting", "storage", "moving_company", "funeral_home", "cemetery", "laundry",
]);

/**
 * 후보 품질 하한. 국내(Kakao Local)는 애초에 평점을 안 주므로 항상 통과(전부 걸러지는 회귀 방지). 해외(Google)는 관광과 무관한 시설 유형(은행·주유소·병원 등)만 뺀다 —
 * 예전엔 평점·리뷰 수 하한이었지만 평점은 더 이상 받지 않는다.
 */
export function passesQualityGate(p: Place, scope: "overseas" | "domestic", slotCategory?: RecommendSlot["category"]): boolean {
  if (scope === "domestic") return true;
  const type = p.category?.toLowerCase();
  if (type && NON_TOURISM_TYPES.has(type)) return false;
  // 작업지시서 2026-10-20 "#331 검증" §3⑦ — 명소 슬롯에 카페·식당·바가 섞여 들어오면(평점 정렬이 없으니 Google 순서에 그대로 올라온다) 하루에 카페 2곳 · 식당 연속이 생긴다.
  // 명소 슬롯(attraction)은 먹고 마시는 곳 유형을 뺀다 — 식사·카페는 전용 슬롯(restaurant · cafe)의 몫이다.
  if (slotCategory === "attraction" && type && isEatingPlaceType(type)) return false;
  return true;
}

/** 먹고 마시는 곳의 Google primaryType 인가(카페·커피숍·식당류·바·베이커리·간이음식 등). */
export function isEatingPlaceType(type: string): boolean {
  return EATING_TYPES.has(type) || /_(restaurant|cafe|bar)$/.test(type);
}

/**
 * passesQualityGate를 그대로 적용하는 순수 하드 필터 — 하한 미달이어도
 * 채워 넣는 폴백을 넣지 않는다. 3차 실측에서 그 폴백이 하한 인상과
 * 서로를 상쇄한 게 확인돼(위 MIN_REVIEWS_BY_CATEGORY 주석 참고) 제거했다:
 * 필터는 단순하고 예측 가능해야 하고, 후보가 부족한 문제는 필터를
 * 느슨하게 해서가 아니라 POOL_SIZE를 키워 원본 후보를 늘리는 쪽으로
 * 풀어야 한다는 게 이번 라운드의 결론이다. 이 필터를 통과하는 후보가
 * 없으면 그 슬롯은 그냥 빈 채로 남는다(하루 코스에서 그 시간대가
 * 빠짐) — 저품질 스팟을 보여주는 것보다 낫다는 판단.
 */
export function applyQualityGate(places: Place[], scope: "overseas" | "domestic", slotCategory?: RecommendSlot["category"]): Place[] {
  return places.filter((p) => passesQualityGate(p, scope, slotCategory));
}

// 다일정(멀티데이) 실측(오사카 3박4일)에서 발견: 유니버설 스튜디오
// 재팬(테마파크)이 공항 출발일 "오전 명소" 슬롯에 1시간짜리로 배정된 적이
// 있다 — 테마파크·대형 수족관 등은 통상 하루 전체를 쓰는 장소라 그날
// 남은 일정과 현실적으로 겹치고, 출발일엔 애초에 배치 자체가 부적합하다.
// 스팟별 "권장 체류시간" 개념을 정식으로 들이는 건 범위가 커(GitHub
// issue #156에 후속 과제로 남김), 우선 최소 비용으로 가장 흔한 실패
// 사례만 막는다 — 출발일엔 이런 대형 시설을 후보에서 아예 제외.
// Google Places(New) primaryType 기준(googleToPlace가 category에 그대로
// 담는다) — Kakao Local엔 이 정도로 세분화된 타입이 없어 국내는 이
// 목록으로 걸러지는 게 사실상 없다(과잉 배제 위험이 없다는 뜻이기도 함).
// 작업지시서 2026-10-07 "#296 검증" §2 — 종일시설은 **테마파크**(amusement_park·theme_park·water_park)만이다.
// 수족관(오사카 해유관·SEA LIFE)·동물원(타롱가)은 2~3시간·반나절이라 일반 명소다 — 종일시설로 보면
// 시설 날 상한·동반 규칙이 일반 명소(해유관)에 적용돼 오사카 2일에 "시설 날 2일 · 시설 날에 동반 4곳"이
// 생겼다. 위 "대형 시설" 이름·#156 출발일 제외도 같은 판정을 쓴다(수족관·동물원은 출발일에도 후보).
const LARGE_FACILITY_TYPES = new Set(["amusement_park", "theme_park", "water_park"]);
// 작업지시서 2026-10-06 "#294 검증" §2 — 시로이코이비토 파크(초콜릿 공장 견학, 1~2시간)가 Google
// primaryType amusement_park라는 이유만으로 종일시설이 돼 [5,1]의 단독 날을 만들었다. 그래서
// 타입만으로는 종일시설로 보지 않는다.
//
// 작업지시서 2026-10-07 "#297 검증" §2 — 그런데 #297에서 "테마파크 타입 AND (리뷰 3만 또는 이름
// 사전)"으로 묶자 USJ·디즈니랜드의 Google 타입이 amusement_park가 아니었는지(tourist_attraction 등,
// 실제 응답 값은 아직 확인 못 함) 사전에 있어도 탈락해 facilities=[]가 됐다. 종일시설 =
//   (이름 사전 일치 — 타입 무관, 아래 제외어·시설 유형은 뺀다)  OR  (테마파크 타입 AND 리뷰 3만 이상).
// 사전은 USJ·유니버설·디즈니(랜드·씨)·롯데월드·에버랜드·레고랜드·서울랜드·오션파크 류 — 리뷰 수가
// 덜 쌓였어도 하루가 차는 곳이다. 수족관·동물원(타입 aquarium·zoo)은 사전에 이름이 있어도 아니다.
// 사전은 부분 문자열이라 "디즈니 스토어"·"롯데월드타워/몰/아쿠아리움"·"디즈니 호텔"·"유니버설
// 시티워크" 같은 곁가지는 제외어로 뺀다. 국내(Kakao) 후보는 타입이 없어도 사전(롯데월드·에버랜드·서울랜드)
// 으로 종일시설이 된다 — 이전엔 타입이 없어 국내는 영향이 없었다.
// 작업지시서 2026-12-02 "다낭 출발일 바나 힐" — 바나 힐(Sun World Ba Na Hills)은 종일 테마파크라 사전에 넣는다(케이블카 역 등 곁가지는 제외어).
const LARGE_FACILITY_MIN_REVIEWS = 30000;
const LARGE_FACILITY_NAME_PATTERN =
  /유니버설|universal|\busj\b|디즈니|disney|캐리비안\s?베이|caribbean\s?bay|롯데월드|lotte\s?world|경주\s?월드|에버랜드|everland|레고랜드|legoland|서울랜드|오션\s?파크|ocean\s?park|해양\s?공원|하우스\s?텐보스|huis\s?ten\s?bosch|후지큐|fuji-?q|겐팅\s?스카이|skyworlds|씨월드|sea\s?world|드림월드|dreamworld|무비\s?월드|movie\s?world|워너\s?브라더스|warner\s?bros|바나\s?힐|ba\s?na\s?hills?|sun\s?world\s?ba\s?na/i;
const LARGE_FACILITY_NAME_EXCLUDE =
  /스토어|\bstore\b|\bshop\b|숍|샵|카페|\bcafe\b|호텔|\bhotel\b|리조트\s?라인|resort\s?line|\bline\b|스테이션|\bstation\b|버스|\bbus\b|시티\s?워크|city\s?walk|타워|\btower\b|스카이|\bsky\b|\bmall\b|몰(?:\s|$)|아쿠아리움|aquarium|레스토랑|restaurant|식당|아울렛|outlet|케이블카|cable\s?car/i;
export function isLargeFacility(p: { category?: string; name?: string; reviewCount?: number | null }): boolean {
  const category = p.category?.toLowerCase() ?? "";
  if (category === "aquarium" || category === "zoo") return false;
  const name = p.name ?? "";
  if (LARGE_FACILITY_NAME_PATTERN.test(name) && !LARGE_FACILITY_NAME_EXCLUDE.test(name) && !isNonAttractionVenue(p)) return true;
  return LARGE_FACILITY_TYPES.has(category) && (p.reviewCount ?? 0) >= LARGE_FACILITY_MIN_REVIEWS;
}

// 다일정(멀티데이) 실측(오사카 3박4일)에서 관찰: 규카츠가 Day1(모토무라)·
// Day3(요사쿠라)로 2회 — 서로 다른 브랜드라 sameShop 기준 중복 억제는
// 정상 동작했지만, "같은 음식 종류가 반복된다"는 별개 축의 아쉬움이었다
// (GitHub issue #157). 스팟 이름에 이 중 하나가 포함돼 있으면 그
// 종류로 분류한다 — 업체명이 늘 음식 종류를 담고 있진 않으므로(예:
// "우오신"), 매치가 없으면 undefined를 돌려주고 그 경우 다양성 로직이
// 아예 개입하지 않는다(모르는 걸 억지로 분류하지 않음).
const CUISINE_KEYWORDS = [
  "규카츠", "라멘", "우동", "소바", "스시", "초밥", "돈카츠", "텐푸라", "오코노미야키",
  "다코야키", "야키니쿠", "샤브샤브", "스키야키", "이자카야", "카레", "오니기리",
  "불고기", "삼겹살", "곱창", "치킨", "피자", "파스타", "버거", "훠궈", "딤섬",
];
export function cuisineKeyword(name: string): string | undefined {
  return CUISINE_KEYWORDS.find((k) => name.includes(k));
}

/**
 * Live-searches one slot's candidate pool. Empty array when no API key is
 * configured for the scope.
 *
 * `extraQuery`(다일정 후반 날짜용, CATEGORY_SYNONYM_LABEL 참고) — 동의어로
 * 한 번 더 검색해 합친, 기본 풀과 "겹치지만 다른" 더 큰 풀을 쓴다.
 */
export async function fetchSlotCandidates(
  scope: "overseas" | "domestic",
  city: string,
  slot: RecommendSlot,
  extraQuery = false,
  onFailure?: (status: number) => void,
): Promise<Place[]> {
  // 작업지시서 2026-10-15 "긴급: 평점 검색(Enterprise) 하루 만에 243/900" §2② — 후보 풀은 지역 단위 1벌이다. 예전엔 3일차부터(extraQuery) 모든 슬롯을
  // 별도 키(:x2)로 "기본 질의 + 동의어 질의" 2회씩 다시 불러 지역당 21회였다. 이제 해외는 기본 풀(키에 일수 없음 — 모든 일수 코스가 공유)을 그대로 쓰고,
  // 넓히는 건 *식당* 슬롯(같은 식당이 반복되는 곳)의 동의어 질의 1회뿐이다(별도 키 :syn). 지역당 슬롯 7 + 식당 2 + 랜드마크 1 ≈ 10회.
  if (extraQuery && scope === "overseas") {
    const base = await fetchSlotCandidates(scope, city, slot, false, onFailure);
    if (!slot.category || !WIDEN_SYNONYM_CATEGORIES.has(slot.category)) return base;
    const synonymPlaces = await fetchSynonymPool(scope, city, slot, onFailure);
    const seen = new Set(base.map((p) => p.id));
    const qualityFiltered = applyQualityGate(synonymPlaces, scope, slot.category).filter((p) => !isTravelAgency(p) && !isTransitFacility(p) && !isRegionItself(p, city));
    return [...base, ...qualityFiltered.filter((p) => !seen.has(p.id))].slice(0, POOL_SIZE * 2);
  }
  const cacheKey = candidateCacheKey(scope, city, slot, extraQuery);
  // applyQualityGate(passesQualityGate 기반)는 캐시에 굽지 않고 읽는
  // 시점에만 적용한다 — 임계값을 나중에 튜닝해도 캐시 TTL(7일)을 기다리지
  // 않고 바로 반영되게 하기 위함(경계선 후보를 캐시에서 아예 지워버리면
  // 나중 튜닝으로도 못 살림). isValidPlace는 반대로 구조 자체가 틀린
  // 항목이라 캐시에 쓰기 전에 영구히 걸러낸다.
  // isTravelAgency/isTransitFacility도 applyQualityGate와 같은 이유로
  // 캐시에 굽지 않고 읽는 시점에 적용한다(작업지시서 2026-09-29 §3-①,
  // "#276 검증" §2) — 판정 로직을 나중에 넓히거나 좁혀도 캐시 TTL(7일)을
  // 기다리지 않고 바로 반영된다.
  const qualityFilter = (places: Place[]) =>
    applyQualityGate(places, scope, slot.category).filter((p) => !isTravelAgency(p) && !isTransitFacility(p) && !isRegionItself(p, city));

  const rawCached = await readCandidateCache(cacheKey);
  const cached = rawCached ? await usableCachedPool(scope, rawCached) : null;
  // 캐시된 값도 isValidPlace로 걸러야 한다 — 이 검증이 추가되기 전에 이미
  // 써진 캐시 행이 TTL 동안 남아있을 수 있다.
  if (cached) {
    const gatedCached = qualityFilter(cached.filter(isValidPlace));
    if (scope === "overseas" && gatedCached.length === 0) console.warn(`[courseRecommend] pool source=cache slot=${slot.key} city=${city} raw=${cached.length} gated=0`);
    return gatedCached;
  }

  const liveResults = await fetchSlotCandidatesLive(scope, city, slot, extraQuery, onFailure);
  const fresh = liveResults.filter(isValidPlace);
  recordPool("google", fresh.length);
  // 빈 결과는 캐시하지 않는다 — 진짜 "이 검색은 결과가 없다"인지, API가
  // 일시적으로 실패해 빈 배열이 온 건지(googleTop/kakaoTop 둘 다 !res.ok면
  // 조용히 []을 반환) 구분할 수 없어, 다음 요청은 항상 다시 라이브로
  // 시도하게 둔다.
  if (fresh.length > 0) await writeCandidateCache(cacheKey, fresh);
  const gated = qualityFilter(fresh);
  // 작업지시서 2026-09-28 "새 기준선이 멀쩡한 도시를 떨어뜨립니다" §4 —
  // 교토 d1이 TransientApiFailureError로 분류되지 않았는데도(Google
  // 호출 자체는 실패가 아니었다는 뜻) 후보가 2곳으로 무너졌다. "슬롯별
  // 반환 개수·필터에서 몇 개가 빠졌는지"를 Vercel 로그에서 확인해
  // 달라는 요청에 답할 수 있는 로그가 지금까지 없었다 — 콜드(캐시 미스)
  // 경로에서 raw(원본)·isValidPlace 통과·품질 게이트(평점·리뷰수) 통과
  // 개수를 각각 남긴다. 게이트를 통과한 수가 raw보다 뚜렷이 적으면
  // 평점·리뷰수 하한(passesQualityGate/MIN_REVIEWS_BY_CATEGORY)이 원인,
  // raw 자체가 이미 적으면 Google 검색 결과 자체(질의·타입 제한)가
  // 원인이라는 걸 이 로그만으로 구분할 수 있다.
  // 작업지시서 2026-09-30 "#290 검증" §3 — 오사카 d2 count 2처럼 후보가
  // 무너졌을 때 "어느 필터가 몇 개, 무엇을 뺐는지"를 이름까지 남긴다
  // (특히 region-itself 오판 여부).
  const dropped = { quality: 0, agency: 0, transit: 0, regionItself: [] as string[] };
  for (const p of fresh) {
    if (applyQualityGate([p], scope, slot.category).length === 0) dropped.quality++;
    else if (isTravelAgency(p)) dropped.agency++;
    else if (isTransitFacility(p)) dropped.transit++;
    else if (isRegionItself(p, city)) dropped.regionItself.push(p.name);
  }
  console.log(
    `[courseRecommend] fetchSlotCandidates ${scope}/${city}/"${slot.keyword}"(${slot.category ?? "no-category"}${extraQuery ? ":x2" : ""}): raw=${liveResults.length} valid=${fresh.length} gated=${gated.length} dropped: quality=${dropped.quality} agency=${dropped.agency} transit=${dropped.transit} region-itself=[${dropped.regionItself.slice(0, 8).join(" | ")}]`,
  );
  return gated;
}

// 앵커 전용 후보 검색이 남기는 Google 결과 수 — 리뷰 수 정렬 후 상위만
// 쓰므로 Text Search 한 번의 최대치(20)를 그대로 받는다.
const LANDMARK_CANDIDATE_LIMIT = 20;

/**
 * 작업지시서 2026-09-29 "일자별 동선 지도 · #279가 경주에서 효과 없음 ·
 * 오사카 2일" §2 — 도시형 코스의 "대표 명소 앵커"(courseBrief.ts의
 * ensureCityLandmarkAnchors)가 쓰는 전용 후보 검색이다. 이전 라운드
 * (#279)는 슬롯 후보 풀(fetchSlotCandidates, 국내는 Kakao Local)을 다시
 * 읽어 "평점 있는 곳"만 앵커로 뽑았는데, Kakao는 평점·리뷰 수를 아예
 * 주지 않아(kakaoToPlace) 국내(경주·서울·부산)에선 후보가 전부 걸러져
 * 앵커가 하나도 안 만들어졌다 — 그래서 경주 결과가 그대로였다. 앵커는
 * "리뷰 수로 뽑는" 것이라 국내·해외 모두 Google Places(리뷰 수를 주는
 * 유일한 출처)로 검색한다.
 *
 * 검색어는 "{도시} 관광명소" + includedType tourist_attraction —
 * 슬롯 검색(theme 키워드+거리 감점 기반 선정)과 달리 이 결과는 거리
 * 감점 없이 리뷰 수만으로 쓰이므로, 시내에서 먼 대표 명소(불국사·
 * 석굴암)가 밀리지 않는다. 좌표 반경 제한은 여기서 걸지 않는다(도시
 * 중심 좌표를 이 모듈이 알지 못한다) — 대신 호출부의 pickLandmarkAnchors가
 * 코스 스팟 중심 기준 반경(기본 20km)으로 걸러낸다.
 *
 * 품질 하한(applyQualityGate "attraction")은 국내에도 똑같이 적용한다 —
 * 이 결과는 항상 Google 출처라 평점·리뷰 수가 있다. 여행사·교통 시설은
 * 슬롯 후보와 같은 기준으로 제외한다. 결과는 place_candidate_cache에
 * (슬롯 캐시와 겹치지 않는 "landmark:" 키로, 같은 7일 TTL) 저장해
 * Places 호출 비용을 지역당 7일에 한 번으로 묶는다.
 */
/**
 * 야경 명소(그날 마지막 명소로 두는 곳) — 작업지시서 2026-10-30 §2①. 색인 지역 사전 중 야경이 대표인 곳만(경주 동궁과 월지·월정교 / 오사카 도톤보리). 이름 부분 일치(공백 무시).
 */
export const NIGHT_VIEW_NAMES: Readonly<Record<string, readonly string[]>> = {
  경주: ["동궁과 월지", "월정교"],
  오사카: ["도톤보리"],
};
export function isNightViewLandmark(region: string, name: string): boolean {
  const c = compactName(name);
  return (NIGHT_VIEW_NAMES[region] ?? []).some((n) => c.includes(compactName(n)));
}

export type AreaKind = "restaurant" | "cafe" | "attraction";
const AREA_KEYWORD: Record<AreaKind, string> = { restaurant: "맛집", cafe: "카페", attraction: "관광지" };

/**
 * 한 권역(날 군집 중심) 안의 후보 — 작업지시서 2026-10-29 "#343 검증" §2①. 지역 중심 반경 검색은 동부·서부처럼 넓은 지역의 권역 안 후보가 모자라 하루가 얇아진다
 * (제주 v48 이 7곳). 중심 좌표 주변(locationBias)으로 종류별 1회 검색하고 중심·종류별로 캐시한다(26시간). 한도로 건너뛰면 빈 목록(+onFailure 503).
 */
export async function fetchAreaCandidates(
  city: string,
  center: { lat: number; lng: number },
  radiusM: number,
  kind: AreaKind,
  onFailure?: (status: number) => void,
): Promise<Place[]> {
  const key = `area:${city.trim().toLowerCase()}:${center.lat.toFixed(2)},${center.lng.toFixed(2)}:${kind}`;
  const rawCached = await readCandidateCache(key);
  const cached = rawCached ? await usableCachedPool("overseas", rawCached) : null;
  if (cached) return cached.filter(isValidPlace);
  const apiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!apiKey) return [];
  const results = await googleTop(`${city} ${AREA_KEYWORD[kind]}`, apiKey, CATEGORY_TYPE[kind], undefined, onFailure, { ...center, radiusM });
  const places = results.map((p) => googleToPlace(p, CATEGORY_LABEL[kind])).filter(isValidPlace).slice(0, POOL_SIZE);
  recordPool("google", places.length);
  if (places.length > 0) await writeCandidateCache(key, places);
  return places;
}

/**
 * 지역별 꼭 들어가야 하는 대표 명소 이름 사전 — 작업지시서 2026-10-28 §1⑦ (경주: 불국사 · 석굴암 · 첨성대 · 대릉원 · 동궁과 월지). 일반 "관광 명소" 검색에 빠지는 경우가 있어
 * 이름으로 한 번씩 검색(지역·이름별 캐시, 26시간)해 풀의 맨 앞(사전 순서 = 우선순위)에 둔다. 앵커 선정(상위 days 곳)이 이 순서를 따른다.
 */
export { REQUIRED_LANDMARK_NAMES };
const compactName = (s: string) => s.toLowerCase().replace(/\s+/g, "");
/** 이 지역의 필수 대표 명소(이름 사전) 이름과 같은 곳인가 — 공백·대소문자를 무시한 부분 일치. */
export function matchesRequiredLandmark(region: string, name: string): boolean {
  return (REQUIRED_LANDMARK_NAMES[region] ?? []).some((n) => matchesLandmarkName(name, n));
}

/** no-name-match 진단용 — 상위 결과 이름 최대 5개를 " | " 로 잇는다. */
export function formatNoMatchNames(hits: ReadonlyArray<{ name: string }>): string {
  return hits.slice(0, 5).map((h) => h.name).join(" | ");
}

export async function fetchLandmarkCandidates(
  scope: "overseas" | "domestic",
  city: string,
  onFailure?: (status: number) => void,
  options: { includeIslands?: boolean; onNamedReport?: (r: { namedFound: number; namedFailed: Array<{ name: string; reason: string }> }) => void } = {},
): Promise<Place[]> {
  const cityKey = city.trim().toLowerCase();
  const base = await fetchLandmarkPool(`landmark:${scope}:${cityKey}`, `${city} ${CATEGORY_LABEL.attraction}`, CATEGORY_TYPE.attraction, onFailure);
  // 작업지시서 2026-09-29 "#281 검증: 코타키나발루가 열렸습니다. 휴양지에도
  // 대표 명소를" §2② — 휴양지의 대표 명소는 섬이 많다(마누칸·사피 섬,
  // 세부 카오하간 섬). tourist_attraction 타입 제한이 섬(primaryType
  // island 등)을 걸러낼 수 있어 타입 제한 없는 "{도시} island" 검색을
  // 따로 더한다. 캐시 키가 달라(landmark-island:) 도시형의 기존 캐시
  // 행에 영향이 없고, 이 호출은 휴양형 지역에서만 일어난다.
  // 작업지시서 2026-09-29 "#286 검증" §3 — 세부 7일에서 "{도시} island"
  // 결과가 "세부 섬"(지역 자체)과 본섬 안 장소로 채워져 부속 섬(카오하간·
  // 날루수안·힐루뚱안·판다논)이 후보에 못 들었다. 섬 투어를 뜻하는
  // "island hopping" 검색을 따로 더한다(캐시 키 별도 — 기존 캐시 행 무영향).
  const [islandsBasic, islandsHopping] = options.includeIslands
    ? await Promise.all([
        fetchLandmarkPool(`landmark-island:${scope}:${cityKey}`, `${city} island`, undefined, onFailure),
        fetchLandmarkPool(`landmark-island-hopping:${scope}:${cityKey}`, `${city} island hopping`, undefined, onFailure),
      ])
    : [[], []];
  const islands = [...islandsBasic, ...islandsHopping];
  const requiredNames = REQUIRED_LANDMARK_NAMES[city] ?? [];
  // 작업지시서 2026-10-29 "#342 검증" §2② — 이름 검색 결과를 이름마다 로그로 남긴다: [anchor-dict] region= name= hit= accepted= reason=
  // reason: ok · search-failed(status=…; 503 = 한도·페이싱으로 건너뜀) · no-results · no-name-match(first=…) · filtered(사유, 아래 게이트 이후).
  const namedLog = new Map<string, { hit: string; reason: string }>();
  const named: Place[] = (
    await Promise.all(
      requiredNames.map(async (name, i): Promise<Place | null> => {
        // 작업지시서 2026-12-26 (삿포로) — 기본 풀(`{도시} 관광지`)에 이미 사전 명소가 있으면 이름 검색(Google 호출)을 건너뛴다.
        const baseHit = base.find((p) => matchesLandmarkName(p.name, name));
        if (baseHit) {
          namedLog.set(name, { hit: baseHit.name, reason: "ok(base)" });
          return { ...baseHit, searchRank: i };
        }
        let failStatus: number | null = null;
        const hits = await fetchLandmarkPool(`landmark-named:${scope}:${cityKey}:${compactName(name)}`, `${city} ${name}`, undefined, (status) => {
          failStatus = status;
          onFailure?.(status);
        });
        const hit = hits.find((p) => matchesLandmarkName(p.name, name));
        if (!hit) {
          const reason = failStatus != null ? `search-failed(status=${failStatus})` : hits.length === 0 ? "no-results" : `no-name-match(first=${formatNoMatchNames(hits)})`;
          namedLog.set(name, { hit: "none", reason });
          return null;
        }
        namedLog.set(name, { hit: hit.name, reason: "ok" });
        return { ...hit, searchRank: i }; // 사전 순서가 곧 검색 순위(앞일수록 대표)
      }),
    )
  ).filter((p): p is Place => p !== null);
  const seen = new Set<string>();
  const merged = [...named, ...base, ...islands].filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  const gated = applyQualityGate(merged.filter(isValidPlace), "overseas", "attraction").filter(
    (p) => !isTravelAgency(p) && !isTransitFacility(p) && !isNonAttractionVenue(p) && !isRegionItself(p, city),
  );
  const namedFailed: Array<{ name: string; reason: string }> = [];
  let namedFound = 0;
  for (const name of requiredNames) {
    const entry = namedLog.get(name);
    if (!entry) continue;
    let accepted = false;
    let reason = entry.reason;
    if (entry.hit !== "none") {
      const np = named.find((p) => compactName(p.name) === compactName(entry.hit));
      accepted = np != null && gated.some((g) => g.id === np.id);
      if (!accepted && np) {
        reason = `filtered(${!isValidPlace(np) ? "invalid" : applyQualityGate([np], "overseas", "attraction").length === 0 ? "quality" : isTravelAgency(np) ? "agency" : isTransitFacility(np) ? "transit" : isNonAttractionVenue(np) ? "venue" : isRegionItself(np, city) ? `region-itself:${np.name}/${np.category ?? "no-category"}` : "duplicate-id"})`;
      }
    }
    console.log(`[anchor-dict] region=${city} name=${name} hit=${entry.hit} accepted=${accepted} reason=${reason}`);
    if (accepted) namedFound += 1;
    else namedFailed.push({ name, reason });
  }
  options.onNamedReport?.({ namedFound, namedFailed });
  const gatedIslands = gated.filter(isIsland);
  if (options.includeIslands) {
    // 작업지시서 2026-09-30 "#287 검증" §3 — 섬 후보가 "검색에서 0건"인지
    // "있는데 필터에서 빠지는지"를 로그만으로 가른다. 두 검색어별 원본 이름과,
    // 필터를 통과하지 못한 후보의 탈락 사유를 남긴다.
    const dropReason = (p: Place): string | null => {
      if (!isValidPlace(p)) return "invalid";
      if (applyQualityGate([p], "overseas", "attraction").length === 0) return "quality";
      if (isTravelAgency(p)) return "agency";
      if (isTransitFacility(p)) return "transit";
      if (isNonAttractionVenue(p)) return "venue";
      if (isRegionItself(p, city)) return "region-itself";
      return null;
    };
    const names = (ps: Place[]) => ps.slice(0, 12).map((p) => `${p.name}${isIsland(p) ? "*" : ""}`).join(" | ");
    const dropped = islands
      .map((p) => ({ p, r: dropReason(p) }))
      .filter((x) => x.r)
      .slice(0, 12)
      .map((x) => `${x.p.name}(${x.r})`)
      .join(" | ");
    console.log(
      `[courseRecommend] fetchLandmarkCandidates ${scope}/${city} islandSearch: basic=${islandsBasic.length} names=[${names(islandsBasic)}] hopping=${islandsHopping.length} names=[${names(islandsHopping)}] dropped=[${dropped}]`,
    );
  }
  console.log(
    `[courseRecommend] fetchLandmarkCandidates ${scope}/${city}${options.includeIslands ? "(+island)" : ""}: raw=${merged.length} gated=${gated.length}` +
      (options.includeIslands ? ` islandRaw=${islands.length} islandGated=${gatedIslands.length} islands=[${gatedIslands.slice(0, 8).map((p) => p.name).join(" | ")}]` : ""),
  );
  return gated;
}

/** 앵커 후보 검색 한 건(캐시 확인 → 없으면 Google 호출 → 결과가 있으면 캐시). 필터는 호출부가 한다 — 캐시에는 원본을 남긴다. */
async function fetchLandmarkPool(cacheKey: string, query: string, includedType: string | undefined, onFailure?: (status: number) => void): Promise<Place[]> {
  const rawCached = await readCandidateCache(cacheKey);
  const cached = rawCached ? await usableCachedPool("overseas", rawCached) : null; // 랜드마크 풀은 해외(휴양·도시) 전용 게이트를 쓴다
  if (cached) return cached;
  const apiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!apiKey) return [];
  const results = await googleTop(query, apiKey, includedType, undefined, onFailure);
  const places = results.map((p) => googleToPlace(p, CATEGORY_LABEL.attraction)).slice(0, LANDMARK_CANDIDATE_LIMIT);
  recordPool("google", places.length);
  if (places.length > 0) await writeCandidateCache(cacheKey, places);
  return places;
}

/** 3일차부터 동의어 질의로 풀을 넓히는 슬롯 카테고리 — 식당만(점심·저녁이 같은 곳으로 반복되는 문제). 나머지는 기본 풀 1회로 충분하다. */
const WIDEN_SYNONYM_CATEGORIES: ReadonlySet<string> = new Set(["restaurant"]);

/** 슬롯의 동의어 질의 1회(캐시 키 `{기본키}:syn`, 26시간 TTL) — 기본 풀과 별개로 지역당 한 번만 부른다. */
async function fetchSynonymPool(scope: "overseas" | "domestic", city: string, slot: RecommendSlot, onFailure?: (status: number) => void): Promise<Place[]> {
  const key = `${candidateCacheKey(scope, city, slot, false)}:syn`;
  const rawCached = await readCandidateCache(key);
  const cached = rawCached ? await usableCachedPool(scope, rawCached) : null;
  if (cached) return cached.filter(isValidPlace);
  const apiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!apiKey) return [];
  const type = slot.category ? CATEGORY_TYPE[slot.category] : undefined;
  const synonym = slot.category ? CATEGORY_SYNONYM_LABEL[slot.category] : undefined;
  const results = await googleTop(`${city} ${slot.keyword}${synonym ? " " + synonym : ""}`, apiKey, type, undefined, onFailure);
  const places = results.map((p) => googleToPlace(p, slot.label)).filter(isValidPlace).slice(0, POOL_SIZE);
  recordPool("google", places.length);
  if (places.length > 0) await writeCandidateCache(key, places);
  return places;
}

async function fetchSlotCandidatesLive(
  scope: "overseas" | "domestic",
  city: string,
  slot: RecommendSlot,
  extraQuery = false,
  onFailure?: (status: number) => void,
): Promise<Place[]> {
  if (scope === "overseas") {
    const apiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!apiKey) return [];
    const type = slot.category ? CATEGORY_TYPE[slot.category] : undefined;
    const label = slot.category ? CATEGORY_LABEL[slot.category] : "";
    const results = await googleTop(`${city} ${slot.keyword}${label ? " " + label : ""}`, apiKey, type, undefined, onFailure);
    let all = results;
    if (extraQuery) {
      const synonym = slot.category ? CATEGORY_SYNONYM_LABEL[slot.category] : undefined;
      const extra = await googleTop(`${city} ${slot.keyword}${synonym ? " " + synonym : ""}`, apiKey, type, undefined, onFailure);
      const seenIds = new Set(all.map((p) => p.id));
      all = [...all, ...extra.filter((p) => !seenIds.has(p.id))];
    }
    return all.map((p) => googleToPlace(p, slot.label)).slice(0, extraQuery ? POOL_SIZE * 2 : POOL_SIZE);
  }
  const apiKey = process.env.KAKAO_REST_API_KEY;
  if (!apiKey) return [];
  const categoryCode = slot.category ? KAKAO_CATEGORY_CODE[slot.category] : undefined;
  let results = await kakaoTop(`${city} ${slot.keyword}`, apiKey, categoryCode);
  // Some real spots (traditional markets, night-view streets, …) aren't
  // tagged under any of Kakao's category groups, so a strict category
  // filter can legitimately come back empty — fall back to the unfiltered
  // keyword search rather than silently returning fewer stops than before.
  if (results.length === 0 && categoryCode) {
    results = await kakaoTop(`${city} ${slot.keyword}`, apiKey);
  }
  if (extraQuery) {
    const synonym = slot.category ? CATEGORY_SYNONYM_LABEL[slot.category] : undefined;
    const extra = await kakaoTop(`${city} ${slot.keyword}${synonym ? " " + synonym : ""}`, apiKey, categoryCode);
    const seenIds = new Set(results.map((d) => d.id));
    results = [...results, ...extra.filter((d) => !seenIds.has(d.id))];
  }
  return results.map((d, i) => kakaoToPlace(d, slot.label, i)).slice(0, extraQuery ? POOL_SIZE * 2 : POOL_SIZE);
}

/** Candidates left after the exclude filters, further narrowed to `maxDistanceKm` of `anchor` when that doesn't empty the pool entirely — a sparse area (rural/overseas leg) with nothing that close just falls back to the unfiltered set rather than breaking course generation. */
function eligiblePool(candidates: Place[], excludeIds: Set<string>, excludeNames: string[], anchor: { lat: number; lng: number } | null, maxDistanceKm: number | null): Place[] {
  const base = candidates.filter((p) => !excludeIds.has(p.id) && !excludeNames.some((n) => sameShop(n, p.name)));
  if (!anchor || maxDistanceKm == null) return base;
  const within = base.filter((p) => p.lat && p.lng && distKm(anchor.lat, anchor.lng, p.lat, p.lng) <= maxDistanceKm);
  return within.length > 0 ? within : base;
}

/** Whether a closer alternative exists within `maxDistanceKm` of `anchor` — used to decide whether an LLM pick that lands outside the radius should be overridden. */
export function hasWithinRadiusCandidate(candidates: Place[], excludeIds: Set<string>, excludeNames: string[], anchor: { lat: number; lng: number } | null, maxDistanceKm: number | null): boolean {
  if (!anchor || maxDistanceKm == null) return true;
  return candidates.some((p) => !excludeIds.has(p.id) && !excludeNames.some((n) => sameShop(n, p.name)) && p.lat && p.lng && distKm(anchor.lat, anchor.lng, p.lat, p.lng) <= maxDistanceKm);
}

/** Whether `place` itself is within `maxDistanceKm` of `anchor` (always true when either is absent — nothing to constrain against). */
export function isWithinRadius(place: Place, anchor: { lat: number; lng: number } | null, maxDistanceKm: number | null): boolean {
  if (!anchor || maxDistanceKm == null || !place.lat || !place.lng) return true;
  return distKm(anchor.lat, anchor.lng, place.lat, place.lng) <= maxDistanceKm;
}

/** Best still-unused candidate for a slot, biased toward `anchor` (usually a neighboring stop); random among the top 3 so re-runs vary. `maxDistanceKm` hard-caps how far from `anchor` a pick may be, falling back to the unfiltered pool when nothing qualifies. */
export function pickDeterministic(
  candidates: Place[],
  excludeIds: Set<string>,
  excludeNames: string[],
  anchor: { lat: number; lng: number } | null,
  maxDistanceKm: number | null = null,
): Place | undefined {
  const pool = eligiblePool(candidates, excludeIds, excludeNames, anchor, maxDistanceKm)
    .sort((a, b) => proximityScore(b.rating, b.reviewCount, b.lat, b.lng, anchor, b.searchRank) - proximityScore(a.rating, a.reviewCount, a.lat, a.lng, anchor, a.searchRank))
    .slice(0, 3);
  return pool[Math.floor(Math.random() * pool.length)];
}

// ── 해외 실시간 코스 후보 정리 — 작업지시서 2026-12-01 "AI 코스 해외 테마 정비" §1-2·§1-3 ──

/** 카페·디저트류 Google primaryType — 식당 슬롯(점심·저녁)에 섞이면 빼는 데 쓴다(Google 의 restaurant 타입 제한은 카페도 통과시킨다). */
const CAFE_LIKE_TYPES: ReadonlySet<string> = new Set(["cafe", "coffee_shop", "bakery", "dessert_shop", "dessert_restaurant", "ice_cream_shop", "tea_house", "juice_shop", "candy_store"]);
export function isCafeLikePlace(p: { category?: string }): boolean {
  return CAFE_LIKE_TYPES.has(p.category?.toLowerCase() ?? "");
}

/**
 * 해외 실시간 코스(liveOverseasThemes) 후보 정리 — 먹고 마시는 슬롯(restaurant · cafe)에서 한식당·한국 술집(isKoreanRestaurant — 이름의 korean/한국/韓国 등, bar 유형 포함)을 뺀다.
 * 명소 슬롯은 건드리지 않는다("한국 문화원" 같은 명소 오탐 방지). 식사(meal) 슬롯은 카페류도 뺀다(브런치 카페 슬롯 — 키워드에 "카페" — 은 제외).
 * 후보가 모자라면 그대로 빈 풀이 되고 그 칸은 기존 빈 칸 처리를 탄다.
 */
export function filterLiveOverseasCandidates(places: Place[], slot: RecommendSlot): Place[] {
  if (slot.category !== "restaurant" && slot.category !== "cafe") return places;
  const dropCafe = Boolean(slot.meal) && !slot.keyword.includes("카페");
  return places.filter((p) => !isKoreanRestaurant(p) && !(dropCafe && isCafeLikePlace(p)));
}

/**
 * 도시 밖 장소 판정(해외 실시간 코스) — 주소(이미 받은 formattedAddress, ko)에 요청 지역의 이름이 없고 다른 "○○시/市"가 있으면 도시 밖이다
 * (도쿄 요청의 "가나가와현 요코하마시"). 주소가 없거나 시 단위 표기가 없으면 판단하지 않는다(제외 안 함). 휴양형 지역은 주소에 지역명이 안 나오는 경우가 많아 대상이 아니다.
 */
export function isOutsideRequestedCity(p: { address?: string }, region: string): boolean {
  const address = p.address?.trim();
  if (!address || styleForRegion(region) !== "city") return false;
  const compactAddr = normalizeAreaName(address);
  const names = regionSelfNames(region).map(normalizeAreaName).filter((n) => n.length >= 2);
  if (names.some((n) => compactAddr.includes(n))) return false;
  return /[가-힣A-Za-z぀-ヿ一-鿿]{2,}시(?=[\s,]|$)|[぀-ヿ一-鿿]{2,}市/.test(address);
}

/** 칸 이름이 장소의 성격(야경·노을·온천)을 약속하는 칸인가 → 맞는 장소 단서(이름·영문·원어명·유형). */
const SLOT_FIT_CLUES: Record<string, RegExp> = {
  night: /야경|전망|타워|스카이|다리|대교|브리지|하버|포트|항|베이|조명|일루미|밤|night|observ|tower|sky|bridge|bay|harbo|illumin|light|bar|club|夜景|展望|タワー|橋|ベイ|ライトアップ|夜/i,
  sunset: /노을|일몰|해변|해수욕장|비치|전망|타워|스카이|다리|대교|브리지|하버|포트|항|강변|호수|호숫가|베이|부두|sunset|beach|observ|tower|bridge|bay|harbo|pier|river|lake|waterfront|park_beach|海|浜|展望|夕|橋|湖/i,
  town: /온천|온센|족욕|스파|탕|유노|湯|温泉|足湯|onsen|hot.?spring|\bspa\b|bath|foot ?bath/i,
};

/**
 * 이 장소가 그 칸 이름에 맞는가 — 야경(night)·노을(sunset)·온천 거리(town) 칸만 본다. 다른 칸은 항상 true.
 * 야경은 도톤보리처럼 사전에 올린 야경 명소도 맞는 것으로 본다. 단서는 이미 받은 이름·원어명·유형만 쓴다(새 Google 필드 없음).
 */
export function placeFitsSlot(p: { name: string; nativeName?: string; category?: string }, slotKey: string, region = ""): boolean {
  const clue = SLOT_FIT_CLUES[slotKey];
  if (!clue) return true;
  if (slotKey === "night" && region && isNightViewLandmark(region, p.name)) return true;
  if (slotKey === "night" && /도톤보리|道頓堀|dotonbori|dōtonbori/i.test(`${p.name} ${p.nativeName ?? ""}`)) return true;
  return clue.test(`${p.name} ${p.nativeName ?? ""} ${p.category ?? ""}`);
}

/**
 * 온천 거리 산책 칸 후보 정리 — 온천·족욕 단서 있는 후보가 있으면 그것만 남긴다.
 * 하나도 없으면 칸을 비우지 않고 근처 명소 후보를 그대로 둔다(고르면 adaptSlotToPlace 가 칸 이름을 "추천 명소"로 바꾼다).
 */
export function filterOnsenTownCandidates(places: Place[]): Place[] {
  const fit = places.filter((p) => placeFitsSlot(p, "town"));
  return fit.length > 0 ? fit : places;
}

export const GENERIC_SLOT_LABEL = "추천 명소";

/**
 * 칸에 안 맞는 장소가 폴백으로 들어왔을 때 칸 이름을 일반 이름으로 바꾸고, 칸 이름을 끌어다 쓴 추천 이유는 걷어낸다.
 * 이름 변경(비우기 대신) — 칸을 비우면 하루가 얇아지고, 장소 자체는 근처 명소로 문제가 없기 때문이다.
 */
export function adaptSlotToPlace(
  place: { name: string; nativeName?: string; category?: string },
  slot: { key: string; label: string; keyword?: string },
  reason: string | undefined,
  region = "",
): { label: string; reason: string | undefined } {
  if (placeFitsSlot(place, slot.key, region)) return { label: slot.label, reason };
  const words = [slot.label, slot.keyword ?? ""].flatMap((w) => w.split(/\s+/)).filter((w) => w.length >= 2);
  const quotesSlot = reason ? words.some((w) => reason.includes(w)) : false;
  return { label: GENERIC_SLOT_LABEL, reason: quotesSlot || !reason ? "근처 인기 명소" : reason };
}

/** 호캉스 — 특정 호텔·리조트·료칸을 코스 칸에 넣지 않는다(숙소는 검색·목록 링크로만). 호텔 안 스파·식당처럼 이름에 숙소 표지가 있는 후보를 뺀다. */
const HOCANCE_LODGING_NAME = /호텔|리조트|료칸|旅館|旅馆|ホテル|\bhotel\b|\bresort\b|\bryokan\b|\binn\b|\bvilla\b|\bhostel\b/i;
export function filterHocanceCandidates(places: Place[]): Place[] {
  return places.filter((p) => !isLodging(p) && !HOCANCE_LODGING_NAME.test(p.name));
}

/** 같은 유형 중복 판정에서 뺄 범용 유형 — 이 유형끼리는 "같은 세부 유형"이라 보기 어렵다. */
const GENERIC_PLACE_TYPES: ReadonlySet<string> = new Set(["tourist_attraction", "point_of_interest", "establishment", "place", "attraction"]);

/**
 * 한 코스(하루)에 같은 세부 유형(observation_deck · art_museum 등)이 2번 이상 나오면 두 번째부터는 같은 슬롯의 다른 후보로 바꾼다(후보가 없으면 그대로).
 * 먹고 마시는 유형(식당·카페·바)과 범용 유형(tourist_attraction 등)은 반복돼도 자연스러워 대상이 아니다. 대체 후보는 이미 쓴 장소·같은 브랜드·이미 쓴 유형을 피하고,
 * 앞 스톱이 있으면 withinReach(후보, 앞 스톱)가 참인 것만 쓴다(반경 밖으로 튀지 않게). 호출 순서(order)가 곧 시간순.
 */
export function dedupeSameTypePicks(
  order: string[],
  picked: Map<string, RouteCandidate>,
  categoryOf: (slotKey: string, id: string) => string | undefined,
  alternativesFor: (slotKey: string) => RouteCandidate[],
  sameShopFn: (a: string, b: string) => boolean,
  withinReach: (cand: RouteCandidate, prev: RouteCandidate) => boolean = () => true,
): Map<string, RouteCandidate> {
  const resolved = new Map(picked);
  const seenTypes = new Set<string>();
  const usedIds = new Set<string>([...picked.values()].map((c) => c.id));
  const usedNames: string[] = [];
  let prev: RouteCandidate | undefined;

  const typeOf = (slotKey: string, id: string): string | undefined => {
    const t = categoryOf(slotKey, id)?.toLowerCase();
    return t && !GENERIC_PLACE_TYPES.has(t) && !isEatingPlaceType(t) ? t : undefined;
  };

  for (const slotKey of order) {
    let cand = resolved.get(slotKey);
    if (!cand) continue;
    const type = typeOf(slotKey, cand.id);
    if (type && seenTypes.has(type)) {
      const alt = alternativesFor(slotKey).find((c) => {
        if (usedIds.has(c.id) || usedNames.some((n) => sameShopFn(n, c.name)) || sameShopFn(cand!.name, c.name)) return false;
        const t = typeOf(slotKey, c.id);
        if (t && seenTypes.has(t)) return false;
        return !prev || withinReach(c, prev);
      });
      if (alt) {
        usedIds.add(alt.id);
        resolved.set(slotKey, alt);
        cand = alt;
      }
    }
    const finalType = typeOf(slotKey, cand.id);
    if (finalType) seenTypes.add(finalType);
    usedNames.push(cand.name);
    prev = cand;
  }
  return resolved;
}
