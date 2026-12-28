import { INDEXED_COURSES } from "./indexedCourses";
import { hasHangul, stripNameTail } from "./placeDisplayName";
import { REQUIRED_LANDMARK_NAMES, matchesLandmarkName } from "./requiredLandmarkNames";
import { altLabelFor } from "./regionTypicalDaysData";
import type { CourseBrief, CourseBriefSpot, CourseDays } from "./server/courseBrief";

/**
 * `/course/{지역}/{일수}` 공개 SSR 페이지 — 작업지시서 2026-09-18
 * "트레쥴이 구글에 7페이지만 올라가 있습니다" §4: course-brief가 이미
 * 갖고 있는 실제 코스(장소명·구간 이동시간·지도)를 검색
 * 엔진이 색인할 수 있는 주소로 내보낸다. 순수 로직(일수 URL 라벨,
 * 1단계 공개 지역 허용목록, 얇은 콘텐츠 판정, 설명문 생성)을 여기
 * 모아 페이지 컴포넌트 없이 단위 테스트한다.
 *
 * `lib/server/`가 아니라 `lib/`에 두는 이유 — TripPostClient.tsx("use
 * client")가 후기↔코스 페이지 상호 링크(§4 "후기 페이지와 상호
 * 링크하세요")를 그리려면 ENABLED_COURSE_PAGE_REGIONS/daysToLabel이
 * 필요한데, courseBrief.ts에서 값(pool 등 DB 클라이언트를 끌고 오는
 * 런타임 코드)이 아니라 타입만 가져오므로(`import type`, 컴파일 타임에
 * 지워짐) 클라이언트 번들에 서버 전용 코드가 섞여 들어갈 위험이 없다.
 * DB 조회가 필요한 부분(관련 후기 목록)은 별도로 lib/server/coursePageLinks.ts에 둔다.
 */

// 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형 7일)" §6 —
// 4일 이상 라벨을 추가한다. days=6·7은 "6박7일"이 아니라 "5박6일"·
// "5박7일"이다(지시서 §6 원문 그대로) — 장거리 휴양지 상품이 흔히 이
// 표기를 쓴다(예: 왕복 야간 비행을 낀 "발리 5박7일"). days-1을 기계적으로
// 계산하지 않고 표를 그대로 옮긴 이유가 이것이다.
const DAY_LABELS: Record<CourseDays, string> = {
  1: "당일치기",
  2: "1박2일",
  3: "2박3일",
  4: "3박4일",
  5: "4박5일",
  6: "5박6일",
  7: "5박7일",
};

export const COURSE_PAGE_DAY_LABELS: Record<string, CourseDays> = Object.fromEntries(
  (Object.entries(DAY_LABELS) as [string, string][]).map(([days, label]) => [label, Number(days) as CourseDays]),
);

/**
 * 화면·제목용 일수 표기 — URL 라벨(daysToLabel)에, 검색량 데이터가 정한 다른 표기("3박5일")를 병기한다("3박4일·3박5일").
 * URL 은 항상 daysToLabel 정본이다(작업지시서 2026-10-13 "대표 일수를 네이버 검색량으로" §3②).
 */
export function dayDisplayLabel(region: string, days: CourseDays): string {
  const alt = altLabelFor(region, days);
  return alt ? `${DAY_LABELS[days]}·${alt}` : DAY_LABELS[days];
}

export function daysToLabel(days: CourseDays): string {
  return DAY_LABELS[days];
}

/** URL 세그먼트("2박3일" 등)를 courseBrief가 받는 days(1~7)로 되돌린다 — 모르는 라벨이면 null. */
export function labelToDays(label: string): CourseDays | null {
  return COURSE_PAGE_DAY_LABELS[label] ?? null;
}

// 작업지시서 §5 — "한꺼번에 594개(198지역×3일수)를 내지 마세요.
// maeilg.com의 미색인 216 > 색인 170이 바로 그 신호입니다." 1단계는
// 국내 상위 20개 지역 × 2박3일(days=3)만 공개한다. 지역 목록은
// discoverData.ts의 flatRegions("domestic")(실제 course-brief가 지원하는
// 61곳) 중 여행 검색 수요가 높은 곳을 골랐다 — 지시서가 특정 20곳을
// 지목하지 않아 이 세션의 판단이다. 2단계(일수 확장)·3단계(해외 확장)는
// 색인 추이를 본 뒤 이 배열만 넓히면 된다 — 라우트·렌더링은 그대로다.
//
// (region, days) 쌍의 명시적 목록이다 — 작업지시서 2026-09-22 "sitemap에
// 올린 코스 페이지 20개가 전부 404입니다" §3 이전엔 지역 배열과 일수
// 배열의 곱집합(region×days 전부 조합)이었는데, flatRegions("domestic")의
// `parent`(서울·부산·제주·인천 등 9개 광역명)가 실측으로 확인된 건
// days=2뿐이라(§3 "course-brief?region=서울&days=2 → 200") 기존 20곳
// (days=3)과 같은 일수로 묶을 수 없었다. 이 배열이 실제로 검증된
// (region, days) 조합만 담고, days별 그룹 짓기는 아래 파생값들이 한다.
export interface EnabledCoursePage {
  region: string;
  days: CourseDays;
}

export const ENABLED_COURSE_PAGES: readonly EnabledCoursePage[] = [
  ...(
    [
      "경주",
      "강릉",
      "속초",
      "여수",
      "순천",
      "통영",
      "거제",
      "전주",
      "제주시",
      "서귀포",
      "애월",
      "성산",
      "중문",
      "해운대",
      "광안리",
      "남포동",
      "춘천",
      "남해",
      "포항",
      "안동",
    ] as const
  ).map((region) => ({ region, days: 3 as const })),
  // 작업지시서 §3 — flatRegions("domestic")의 `.name`(구체 지역)만 보고
  // 고른 위 20곳엔 검색량이 가장 큰 광역명(`.parent`) 넷이 빠져 있었다.
  // course-brief는 이 광역명도 그대로 받아 실제 그 지역 스팟으로 응답한다
  // (실측: 서울→영등포전통시장·이랜드크루즈, 부산→자갈치시장·초량밀면,
  // 제주→서귀포매일올레시장·용머리해안, 인천→신포국제시장·코스모40 —
  // "발리"류 오매칭 없음). 지시서가 실측한 일수(days=2, 1박2일)만 켠다 —
  // days=3은 이 세션에서 검증하지 않았다.
  { region: "서울", days: 2 },
  { region: "부산", days: 2 },
  { region: "제주", days: 2 },
  { region: "인천", days: 2 },
];

/** ENABLED_COURSE_PAGES에서 뽑은 고유 지역명 — matchEnabledCourseRegion(일수와 무관하게 지역만 필요)과 클라이언트 상호 링크에 쓴다. */
export const ENABLED_COURSE_PAGE_REGIONS: readonly string[] = Array.from(new Set(ENABLED_COURSE_PAGES.map((p) => p.region)));

/**
 * 작업지시서 2026-09-23 "404 결정적 단서 + 후보 급감 실측 데이터" §1 —
 * 실측: `/course/경주/2박3일`이 캐시 미스 라이브 생성(11~14초, 정상
 * 동작 확인됨)까지 가지도 못하고 1.2초 만에 404를 반환한다. 이건
 * getCourseBrief를 부르기 전, 이 게이트에서 걸러진다는 뜻이다 —
 * 유력한 원인 하나가 URL 세그먼트 디코딩 결과가 유니코드 정규화
 * 형식(NFC/NFD)에서 이 파일의 문자열 리터럴과 다를 수 있다는 것
 * (예: macOS 계열 도구가 한글을 NFD로 다루는 경우). 시각적으로
 * 완전히 같은 "경주"인데도 `===` 비교가 실패할 수 있다 — 양쪽을
 * NFC로 정규화한 뒤 비교해 이 경로를 안전하게 만든다.
 */
function normalizeRegion(region: string): string {
  return region.normalize("NFC");
}

export function isCoursePageEnabled(region: string, days: number): boolean {
  const normalized = normalizeRegion(region);
  return ENABLED_COURSE_PAGES.some((p) => normalizeRegion(p.region) === normalized && p.days === days);
}

/**
 * 후기 제목에서 공개된 코스 페이지 지역명을 찾는다 — 작업지시서 §4
 * "후기 페이지와 상호 링크하세요"의 후기→코스 방향. trip_posts엔
 * "경주" 같은 구체적 지역명을 담는 구조화된 컬럼이 없어(region은
 * domestic/international 두 값뿐) 제목 텍스트에서 찾는 휴리스틱이다 —
 * coursePageLinks.ts의 SQL ILIKE와 같은 전제(제목에 지역명이 있다)를
 * 반대 방향으로 쓴다. 여러 개 매치되면 제목에 먼저 나오는 지역을
 * 우선한다.
 */
export function matchEnabledCourseRegion(title: string): string | null {
  let best: { region: string; index: number } | null = null;
  for (const region of ENABLED_COURSE_PAGE_REGIONS) {
    const index = title.indexOf(region);
    if (index !== -1 && (best == null || index < best.index)) best = { region, index };
  }
  return best?.region ?? null;
}

// 작업지시서 §5 "데이터가 얇으면 만들지 마세요 — 스팟 5곳 미만·평점 없는
// 곳이 절반 이상 → 그 조합은 페이지를 만들지 않음. 없는 페이지가 나쁜
// 페이지보다 낫습니다."
//
// 작업지시서 2026-09-28 "새 기준선이 멀쩡한 도시를 떨어뜨립니다" §2-② —
// 이 함수가 고정 5를 쓰는 동안 API(course-brief route.ts)는 스타일·
// 일수별 minViableSpots(courseBrief.ts)를 썼다 — 그래서 경주 2박3일이
// API로는 11 < 12(당시 기준)로 거절되는 순간에도 페이지는 11 >= 5라
// 그대로 렌더됐다("페이지와 API가 같은 판정 함수를 쓰게" 요청). 이
// 파일은 클라이언트 번들에도 들어가(위 파일 docstring 참고) courseBrief.ts
// 의 값(pool을 끄는 서버 전용 모듈)을 직접 import할 수 없으므로, 기준값
// 자체는 호출부(page.tsx, 서버 컴포넌트)가 minViableSpots(style, days)로
// 계산해 여기엔 숫자로만 넘긴다 — 이 함수는 여전히 courseBrief.ts를
// 몰라도 되는 순수 함수로 남는다.
export function isCourseBriefThin(spots: CourseBriefSpot[], minSpots: number): boolean {
  // 작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만" §2② — 평점 없는 스팟 비율 조건을 없앴다. 코스에는 평점이 없으니 "스팟 수"만 본다.
  return spots.length < minSpots;
}

// 작업지시서 2026-09-23 "코스 페이지가 열립니다 + 남은 4건" §5 — "향미사을(를)
// 포함해"처럼 받침 유무와 무관하게 항상 "을(를)"을 찍고 있었다. 마지막
// 글자가 한글 음절(가–힣, U+AC00–U+D7A3)이면 종성(받침) 유무로 조사를
// 고른다 — 유니코드 한글 음절 코드는 (초성×21+중성)×28+종성+0xAC00 로
// 구성돼 있어 코드값을 28로 나눈 나머지가 0이면 받침이 없다. 한글 음절이
// 아닌 문자(영문·숫자 등)로 끝나면 실측할 발음 규칙이 없어 받침 없는
// 쪽(를/가/는/와)을 기본값으로 삼는다 — 장소명은 절대다수가 한글이라
// 실제로 이 분기를 타는 경우는 드물다.
// 작업지시서 2026-11-29 — 끝의 괄호 부분 "( … )"(영문 병기)와 공백은 떼고 판단한다: "콘마켓 (Con Market)" → "콘마켓" → 을.
export function hasFinalConsonant(word: string): boolean {
  const base = word.replace(/(\s*[(（][^()（）]*[)）])+\s*$/, "").trim();
  const lastChar = (base || word.trim()).slice(-1);
  const code = lastChar.codePointAt(0) ?? 0;
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

/** 받침 유무에 따라 조사를 고른다 — 예: pickJosa("황리단길", "을", "를") === "을". */
function pickJosa(word: string, withBatchim: string, withoutBatchim: string): string {
  return hasFinalConsonant(word) ? withBatchim : withoutBatchim;
}

/**
 * 페이지 리드 문단/메타 description에 쓸 소개 문장 — 작업지시서 §5
 * "설명문을 템플릿 문장으로 찍으면 블로그와 같은 결과가 난다"에 대한
 * 대응. course-brief 계약엔 리뷰 원문이 없어(장소별 placeId조차 없음)
 * 지시서가 원한 "리뷰 근거 인용"은 이 라운드에서 못 만든다 — 대신 지역별로
 * 실제로 달라지는 값(스팟 수·총 거리·최고 평점 스팟명과 평점·리뷰수)을
 * 그대로 조합해 지역명만 바뀌는 빈칸 채우기가 되지 않게 한다.
 */
export function buildCourseIntro(brief: Pick<CourseBrief, "region" | "days" | "totalDistanceKm" | "spots">): string {
  const daysLabel = dayDisplayLabel(brief.region, brief.days);
  // 작업지시서 2026-10-20 "평점은 장소를 눌렀을 때만" — 코스 설명에 평점·리뷰 수를 쓰지 않는다. 지역별로 달라지는 값(스팟 수·총 거리)과 대표 명소만 조합한다.
  const stats = `${brief.region} ${daysLabel} 코스 — ${brief.spots.length}곳 · 총 이동 ${brief.totalDistanceKm.toFixed(1)}km`;
  // 제목(buildCourseTitle)과 같은 대표 명소·같은 순서(최대 2곳) — region 을 넘겨 대표 명소 사전을 쓴다. 이름은 설명문과 같은 정리를 거친다.
  const tops = [...new Set(pickRepresentativeSpots(brief.spots, 2, brief.region).map(descriptionSpotName))];
  if (tops.length === 0) return `${stats}.`;
  const top = tops.join("·");
  const josa = pickJosa(top, "을", "를");
  return `${stats}. ${top}${josa} 포함한 일자별 동선이에요. 사진·후기 같은 자세한 정보는 장소를 눌러 확인하세요.`;
}

/** 스팟 하나의 종류 — 이동 정보는 buildTransitLine 으로 따로 낸다(작업지시서 2026-12-01 "코스 페이지 장소 목록 정리"). */
export function buildSpotDescription(spot: CourseBriefSpot): string {
  return spot.category;
}

/** 참고값 표기 기호와 페이지당 한 번만 내는 설명. */
export const TRANSIT_FALLBACK_MARK = "*";
export const TRANSIT_STRAIGHT_MARK = "†";
export const TRANSIT_FALLBACK_NOTE = "대중교통 정보가 없어 차량 기준 참고값";
export const TRANSIT_STRAIGHT_NOTE = "직선거리 추정";

export type TransitLine = { text: string; mark: "*" | "†" | null };

/**
 * 두 장소 사이에 한 줄로 낼 이동 정보 — 다음 장소가 없거나 낼 정보가 없으면 null.
 * 배 구간은 분을 지어내지 않는다(작업지시서 2026-09-29). 차량 폴백은 "*", 직선 추정은 "†" 만 붙이고 설명은 페이지에서 한 번만 낸다.
 */
export function buildTransitLine(spot: CourseBriefSpot, next: CourseBriefSpot | undefined): TransitLine | null {
  if (!next) return null;
  if (spot.toNextMode === "boat") return { text: "배로 이동", mark: null };
  if (spot.toNextMinutes == null) return null;
  const mark = spot.toNextFallback === "driving" ? TRANSIT_FALLBACK_MARK : spot.toNextSource === "straight" ? TRANSIT_STRAIGHT_MARK : null;
  const label = spot.toNextMode === "walk" ? "도보" : spot.toNextMode === "transit" ? "대중교통" : "차량";
  const approx = spot.toNextMode === "walk" || spot.toNextMode === "transit" ? "" : "약 ";
  // 작업지시서 2026-12-01 "코스 목록 높이" — 도보 0분은 어색해 "바로 옆" (계산은 그대로, 문구만).
  if (spot.toNextMode === "walk" && spot.toNextMinutes === 0) return { text: "바로 옆", mark };
  return { text: `${label} ${approx}${spot.toNextMinutes}분`, mark };
}

/** 장소 아래 회색 한 줄 — "전망대 · ↓ 도보 8분*". 마지막 장소·이동 정보 없음이면 종류만. (대중교통 경로 링크는 페이지에서 뒤에 붙인다.) */
export function buildSpotMetaLine(spot: CourseBriefSpot, next: CourseBriefSpot | undefined): string {
  const transit = buildTransitLine(spot, next);
  const kind = buildSpotDescription(spot);
  return transit ? `${kind} · ↓ ${transit.text}${transit.mark ?? ""}` : kind;
}

/** 페이지 하단에 한 번만 낼 참고값 설명 — 해당 구간이 없으면 빈 배열(제주 등). */
export function buildTransitNotes(spots: CourseBriefSpot[]): string[] {
  const marks = new Set<string>();
  spots.forEach((spot, i) => {
    const line = buildTransitLine(spot, spots[i + 1] ?? undefined);
    if (line?.mark) marks.add(line.mark);
  });
  const notes: string[] = [];
  if (marks.has(TRANSIT_FALLBACK_MARK)) notes.push(`${TRANSIT_FALLBACK_MARK} ${TRANSIT_FALLBACK_NOTE}`);
  if (marks.has(TRANSIT_STRAIGHT_MARK)) notes.push(`${TRANSIT_STRAIGHT_MARK} ${TRANSIT_STRAIGHT_NOTE}`);
  return notes;
}

/**
 * 작업지시서 2026-11-29 "대중교통 폴백 링크" — 차량 폴백(toNextFallback="driving") 구간에만 Google Maps 대중교통 길찾기 URL(무료, 키 불필요)을 낸다.
 * 좌표는 코스 데이터에 있는 것만 쓴다(새 호출·저장 없음). 폴백이 아니거나 다음 스팟이 없으면 null.
 */
export function transitDirectionsUrl(spot: CourseBriefSpot, next: CourseBriefSpot | undefined): string | null {
  if (spot.toNextFallback !== "driving" || !next) return null;
  const point = (s: CourseBriefSpot) => (Number.isFinite(s.lat) && Number.isFinite(s.lng) ? `${s.lat},${s.lng}` : s.name);
  const q = new URLSearchParams({ api: "1", origin: point(spot), destination: point(next), travelmode: "transit" });
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/**
 * 작업지시서 §4 "JSON-LD ItemList(장소 순서) + TouristTrip" — 순수 객체(2026-10-13: 페이지에는 단독 ItemList 블록을 내지 않고 TouristTrip.itinerary 로만 싣는다)
 * 생성부만 여기 두고 페이지 컴포넌트는 JSON.stringify해 <script
 * type="application/ld+json">에 넣기만 한다.
 */
const PLACE_JSONLD_TYPE: Record<string, string> = {
  음식점: "Restaurant",
  카페: "CafeOrCoffeeShop",
  술집: "BarOrPub",
  숙소: "LodgingBusiness",
  스파: "DaySpa",
  선착장: "BoatTerminal",
};

/** 작업지시서 2026-11-26 — 한글 종류(spot.category) → schema.org 유형. 그 밖은 TouristAttraction. */
export function placeJsonLdType(category: string): string {
  return PLACE_JSONLD_TYPE[category] ?? "TouristAttraction";
}

export function buildCourseItemListJsonLd(brief: Pick<CourseBrief, "spots">): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: brief.spots.map((spot) => ({
      "@type": "ListItem",
      position: spot.order,
      item: {
        "@type": placeJsonLdType(spot.category),
        name: spot.name,
        // 작업지시서 2026-10-13 Search Console "리뷰 스니펫" 심각 오류 — aggregateRating 을 넣지 않는다. TouristAttraction 은 리뷰 스니펫 상위 유형이 아니고,
        // 이 평점은 Google Places 에서 가져온 남의 평점이라 "사용자에게서 직접 수집한 평점만" 마크업하라는 지침에도 어긋난다(유형을 LocalBusiness 로 바꿔도 마찬가지).
        // (2026-10-20 이후 코스 화면에는 평점 자체가 없다.) 좌표만 싣는다.
        ...(Number.isFinite(spot.lat) && Number.isFinite(spot.lng) ? { geo: { "@type": "GeoCoordinates", latitude: spot.lat, longitude: spot.lng } } : {}),
      },
    })),
  };
}

export function buildCourseTouristTripJsonLd(
  brief: Pick<CourseBrief, "region" | "days" | "spots" | "imageUrl">,
  description: string,
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "TouristTrip",
    name: `${brief.region} ${dayDisplayLabel(brief.region, brief.days)} 코스`,
    url: `${SITE_ORIGIN}${courseCanonicalPath(brief.region, brief.days)}`,
    description,
    ...(brief.imageUrl ? { image: brief.imageUrl } : {}),
    itinerary: buildCourseItemListJsonLd(brief),
  };
}

// ------------------------------------------------------------------------------------------------
// 작업지시서 2026-10-08 "코스 페이지가 전부 404입니다. 트레쥴 자체를 검색에 노출합니다" §3 — 검색 품질.

const SITE_ORIGIN = "https://www.tradule.co.kr";
// 대표 명소 후보 — 작업지시서 2026-11-22 ③: 명소/랜드마크 카테고리만 쓴다(허용 목록). 식사·카페·술집·숙소·스파·선착장·섬·기타는 "코스의 간판"이 아니다.
const LANDMARK_CATEGORIES = new Set(["관광지", "테마파크", "사원·성당", "해변", "수족관", "동물원", "전망대", "공원", "명소/유적"]);
// 사전 명소 예외(카테고리 무관)에서도 식당·카페·술집·숙소는 뺀다 — "이치란 도톤보리" 같은 가게가 사전 이름을 포함해 끼는 것을 막는다.
const MEAL_CATEGORIES = new Set(["음식점", "카페", "술집", "숙소"]);
// 카테고리가 관광지로 잡혀도 간판이 못 되는 업체·조합 이름 — 투어업체·스파·호텔·페리·상점가 조합(진흥조합·상인회).
const NON_LANDMARK_NAME = /선착장|페리|터미널|\bjetty\b|\bferry\b|스파|마사지|\bspa\b|massage|호텔|\bhotel\b|진흥조합|상인회|상점가\s?조합|협동조합|투어|\btours?\b|\badventures?\b|island\s?hopping|아일랜드\s?호핑|\bagency\b|여행사|레스토랑|\brestaurant\b|식당|카페|\bcafe\b|\bcoffee\b/i;

/** 코스 페이지 경로(인코딩 일관) — canonical·사이트맵·내부 링크가 모두 이 함수를 쓴다. */
export function courseCanonicalPath(region: string, days: CourseDays): string {
  return `/course/${encodeURIComponent(region)}/${encodeURIComponent(daysToLabel(days))}`;
}

/** 대표 명소 후보 스팟 n곳(코스 순서) — 명소 카테고리만, 같은 이름은 한 번만. requireHangul 이면 한글이 없는 이름은 뺀다(표시 이름 적용 뒤에 쓴다). */
export function pickRepresentativeSpotObjects<S extends CourseBriefSpot>(spots: readonly S[], n: number, opts: { requireHangul?: boolean; region?: string } = {}): S[] {
  const seen = new Set<string>();
  // 작업지시서 2026-11-25 — 이름 사전이 있는 지역은 사전 명소를 사전 순서로 먼저 쓴다(홈 카드·제목·meta). 나머지는 코스 순서.
  const dict = (opts.region ? REQUIRED_LANDMARK_NAMES[opts.region] : undefined) ?? [];
  const dictRank = (name: string) => {
    const i = dict.findIndex((d) => matchesLandmarkName(name, d));
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...spots]
    // 작업지시서 2026-11-29 — 사전 명소는 카테고리("기타"·"섬")와 무관하게 후보. 숙소·비명소 이름·한글 조건은 그대로.
    .filter((s) => (LANDMARK_CATEGORIES.has(s.category) || (!MEAL_CATEGORIES.has(s.category) && dictRank(s.name) < Number.MAX_SAFE_INTEGER)) && !NON_LANDMARK_NAME.test(s.name) && !s.lodging && (!opts.requireHangul || hasHangul(s.name)))
    .sort((a, b) => dictRank(a.name) - dictRank(b.name) || a.order - b.order)
    .filter((s) => (seen.has(s.name) ? false : (seen.add(s.name), true)))
    .slice(0, n);
}

/** 코스 순서(order)상 앞선 대표 명소 이름 n곳 — 명소 카테고리만, 한글 없는 이름은 뺀다(홈 카드·제목·meta 용). 이름 사전이 있는 지역(region)은 사전 명소가 먼저. (평점이 없으므로 평점순이 아니다 — 작업지시서 2026-10-20) */
export function pickRepresentativeSpots(spots: readonly CourseBriefSpot[], n: number, region?: string): string[] {
  return pickRepresentativeSpotObjects(spots, n, { requireHangul: true, region }).map((s) => s.name);
}

/** "{지역} {N박M일} 코스 — {N}곳 · {대표1}·{대표2} | 트레쥴" — 일수 표기는 URL 라벨(daysToLabel)과 같다(6·7일은 "5박6일"·"5박7일"). */
export function buildCourseTitle(brief: Pick<CourseBrief, "region" | "days" | "spots">): string {
  const reps = pickRepresentativeSpots(brief.spots, 2, brief.region);
  const repPart = reps.length > 0 ? ` · ${reps.join("·")}` : "";
  return `${brief.region} ${dayDisplayLabel(brief.region, brief.days)} 코스 — ${brief.spots.length}곳${repPart} | 트레쥴`;
}

/**
 * 작업지시서 2026-12-09 — 저장본이 만료돼 "새로 고치는 중" 화면이 나가는 색인 코스의 title·description.
 * 저장본(장소 수·실제 장소)이 없으므로 우리 쪽 고정 데이터(대표 명소 사전 REQUIRED_LANDMARK_NAMES)와 지역·일수만 쓴다. 사전이 없는 지역은 명소 이름 없이 일반 문구.
 */
export function buildRefreshingCourseTitle(region: string, days: CourseDays): string {
  const reps = (REQUIRED_LANDMARK_NAMES[region] ?? []).slice(0, 2);
  return `${region} ${dayDisplayLabel(region, days)} 코스 — ${reps.length > 0 ? reps.join("·") : "일자별 동선 지도"} | 트레쥴`;
}

export function buildRefreshingCourseDescription(region: string, days: CourseDays): string {
  const reps = (REQUIRED_LANDMARK_NAMES[region] ?? []).slice(0, 3);
  const head = `${region} ${dayDisplayLabel(region, days)} 코스:`;
  return reps.length > 0 ? `${head} ${reps.join(", ")} 등 대표 명소를 일자별 동선 지도로.` : `${head} 대표 명소를 일자별 동선 지도·이동 시간으로.`;
}

const DESCRIPTION_MAX = 120;

/** 검색 설명문용 이름 — 표시 이름 정리(stripNameTail) 뒤, 한글 이름 끝의 한글 없는 괄호 병기("바뇨 비치 (Vaño Beach)")도 뗀다. 결과가 2글자 미만이면 정리 전 이름. */
function descriptionSpotName(name: string): string {
  const cleaned = stripNameTail(name);
  const m = /\s*[(（]([^()（）]*)[)）]\s*$/.exec(cleaned);
  if (m && !hasHangul(m[1]) && hasHangul(cleaned.slice(0, m.index))) {
    const head = cleaned.slice(0, m.index).trim();
    if (head.length >= 2) return head;
  }
  return cleaned;
}

/**
 * 검색 설명문 — "{지역} {일수} 코스: {대표 3곳} 등 {N}곳. 1일차 ○○·○○ → 2일차 ○○. 식당·카페 {M}곳 포함, 일자별 동선 지도·이동 시간."
 * 작업지시서 2026-11-29: 이미 brief 에 있는 값만 쓴다. 120자를 넘으면 ① 뒤 날부터 이름 2곳→1곳 ② 식당·카페 문구 ③ 머리말 대표 3→2곳 ④ 끝 문장 ⑤ 뒤 날부터 생략 순으로 줄인다.
 * 식당·카페가 0곳이면 "식당·카페 … 포함" 문구를 넣지 않는다. 평점·리뷰 수는 쓰지 않는다.
 */
export function buildCourseDescription(brief: Pick<CourseBrief, "region" | "days" | "spots"> & Partial<Pick<CourseBrief, "dayTotals">>): string {
  const reps = pickRepresentativeSpots(brief.spots, 3, brief.region).map(descriptionSpotName);
  const makeHead = (n: number) => `${brief.region} ${dayDisplayLabel(brief.region, brief.days)} 코스${n > 0 ? `: ${reps.slice(0, n).join(", ")} 등` : ":"} ${brief.spots.length}곳.`;

  // 날마다 대표 이름 — 종일 시설 날은 그 시설 1곳, 그 밖은 대표 명소 최대 2곳
  const dayNames = groupSpotsByDay({ spots: brief.spots, dayTotals: brief.dayTotals ?? [], dayImageUrls: [] })
    .map((g) => {
      const facility = g.facilityDay ? (g.spots.find((s) => s.facilityDay) ?? g.spots.find((s) => !s.lodging && !["음식점", "카페", "술집", "숙소"].includes(s.category))) : undefined;
      const picked = facility ? [facility] : pickRepresentativeSpotObjects(g.spots, 2, { requireHangul: true, region: brief.region });
      return { day: g.day, names: [...new Set(picked.map((s) => descriptionSpotName(s.name)))].slice(0, facility ? 1 : 2) };
    })
    .filter((d) => d.names.length > 0);

  const mealCount = brief.spots.filter((s) => s.category === "음식점" || s.category === "카페").length;
  const endPhrase = "일자별 동선 지도·이동 시간.";
  const mealPhrase = mealCount > 0 ? `식당·카페 ${mealCount}곳 포함, ` : "";
  const compose = (days: { day: number; names: string[] }[], o: { repN: number; meal: boolean; tail: boolean }) => {
    const daily = days.length > 0 ? ` ${days.map((d) => `${d.day}일차 ${d.names.join("·")}`).join(" → ")}.` : "";
    return `${makeHead(o.repN)}${daily}${o.tail ? ` ${o.meal ? mealPhrase : ""}${endPhrase}` : ""}`;
  };
  const fits = (t: string) => t.length <= DESCRIPTION_MAX;

  // 줄임 순서(날짜는 가장 마지막): ① 뒤 날부터 이름 2곳→1곳 ② "식당·카페 N곳 포함, " 빼기 ③ 머리말 대표 3곳→2곳 ④ 끝 문장 전체 빼기 ⑤ 뒤 날부터 생략
  const cur = dayNames.map((d) => ({ ...d, names: [...d.names] }));
  const o = { repN: reps.length, meal: true, tail: true };
  if (fits(compose(cur, o))) return compose(cur, o);
  for (let i = cur.length - 1; i >= 0; i--) {
    if (cur[i].names.length > 1) {
      cur[i].names = cur[i].names.slice(0, 1);
      if (fits(compose(cur, o))) return compose(cur, o);
    }
  }
  if (mealPhrase) {
    o.meal = false;
    if (fits(compose(cur, o))) return compose(cur, o);
  }
  if (o.repN > 2) {
    o.repN = 2;
    if (fits(compose(cur, o))) return compose(cur, o);
  }
  o.tail = false;
  while (cur.length > 0 && !fits(compose(cur, o))) cur.pop();
  return compose(cur, o);
}

/** 일자별 스팟 묶음 — spot.day 기준(1일차부터), 비어 있는 날은 건너뛴다. */
export function groupSpotsByDay(brief: Pick<CourseBrief, "spots" | "dayTotals" | "dayImageUrls">): { day: number; spots: CourseBriefSpot[]; distanceKm: number | null; facilityDay: boolean; facilityMeal: boolean; imageUrl: string | null }[] {
  const days = Array.from(new Set(brief.spots.map((s) => s.day))).sort((a, b) => a - b);
  return days.map((day) => {
    const total = brief.dayTotals?.find((t) => t.day === day);
    return {
      day,
      spots: brief.spots.filter((s) => s.day === day).sort((a, b) => a.order - b.order),
      distanceKm: total?.distanceKm ?? null,
      facilityDay: total?.facilityDay === true,
      facilityMeal: total?.facilityMeal === true,
      imageUrl: brief.dayImageUrls?.[day - 1] ?? null,
    };
  });
}

export const COURSE_HUB_PATH = "/course/all";

/** 지역 허브 경로 `/course/{지역}` — 인코딩 일관. */
export function courseRegionHubPath(region: string): string {
  return `/course/${encodeURIComponent(region)}`;
}

/** BreadcrumbList JSON-LD — 홈 > 여행 코스 모음(허브) > {지역}(지역 허브) > {지역} {일수} 코스. 화면의 브레드크럼과 같다. */
export function buildCourseBreadcrumbJsonLd(region: string, days: CourseDays): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "트레쥴", item: `${SITE_ORIGIN}/` },
      { "@type": "ListItem", position: 2, name: "여행 코스 모음", item: `${SITE_ORIGIN}${COURSE_HUB_PATH}` },
      { "@type": "ListItem", position: 3, name: `${region} 코스`, item: `${SITE_ORIGIN}${courseRegionHubPath(region)}` },
      { "@type": "ListItem", position: 4, name: `${region} ${dayDisplayLabel(region, days)} 코스`, item: `${SITE_ORIGIN}${courseCanonicalPath(region, days)}` },
    ],
  };
}

/** 허브 title — "여행 코스 모음 — {N}개 도시 · 일자별 동선 | 트레쥴". */
export function buildCourseHubTitle(regionCount: number): string {
  return `여행 코스 모음 — ${regionCount}개 도시 · 일자별 동선 | 트레쥴`;
}

export function buildCourseHubDescription(regionCount: number, pageCount: number): string {
  return `${regionCount}개 도시, ${pageCount}개 여행 코스를 한눈에. 일정별(당일치기·1박2일·2박3일…) 일자별 동선 지도 · 이동 시간을 정리했어요.`;
}

/**
 * 화면에 보이는 "코스 수" — 홈 제목의 도시 수·인기 코스 머리말/버튼·허브 제목이 모두 같은 분모를 쓰게 한다.
 *
 * 2026-12-15 실측: 홈 한 화면에 스탬프 `TRADULE 13 개 도시 코스` 와 버튼 `전체 12개 코스 보기` 가 같이 떴다.
 * 스탬프는 색인 목록(indexedCourses.json)의 13개 도시를, 버튼은 DB 가 확인한 코스 페이지 12개(조합)를 세고 있었다 —
 * 13번째로 넣은 삿포로는 목록에는 있는데 코스는 아직 만들어지지 않아(페이지는 "코스를 만드는 중이에요") 버튼 쪽에서 빠졌다.
 * 이제 둘 다 "지금 열리는 코스"(확인된 코스 페이지)에서 센다 — 아직 만들어지지 않은 도시는 숫자에 들어가지 않는다.
 * 확인된 조합을 하나도 못 읽었을 때(DB 장애)만 색인 목록 수로 대신한다 — 그때는 인기 코스 섹션 자체가 그려지지 않아
 * 스탬프 옆에 비교할 숫자가 없다.
 */
export function publicCourseCounts(pages: readonly { region: string; days: number }[]): { cities: number; courses: number } {
  const courses = new Set(pages.map((p) => `${p.region}/${p.days}`)).size;
  if (courses === 0) return { cities: new Set(INDEXED_COURSES.map((c) => c.region)).size, courses: INDEXED_COURSES.length };
  return { cities: new Set(pages.map((p) => p.region)).size, courses };
}

/** 허브 JSON-LD — CollectionPage + 코스 페이지 ItemList + BreadcrumbList. */
export function buildCourseHubJsonLd(pages: readonly { region: string; days: CourseDays }[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: "여행 코스 모음",
        url: `${SITE_ORIGIN}${COURSE_HUB_PATH}`,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: pages.length,
          itemListElement: pages.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE_ORIGIN}${courseCanonicalPath(p.region, p.days)}`, name: `${p.region} ${dayDisplayLabel(p.region, p.days)} 코스` })),
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "트레쥴", item: `${SITE_ORIGIN}/` },
          { "@type": "ListItem", position: 2, name: "여행 코스 모음", item: `${SITE_ORIGIN}${COURSE_HUB_PATH}` },
        ],
      },
    ],
  };
}

/** 지역 허브 JSON-LD — 그 지역의 코스 ItemList + BreadcrumbList(홈 > 허브 > 지역). */
export function buildRegionHubJsonLd(region: string, days: readonly CourseDays[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "ItemList",
        name: `${region} 여행 코스`,
        itemListElement: days.map((d, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE_ORIGIN}${courseCanonicalPath(region, d)}`, name: `${region} ${dayDisplayLabel(region, d)} 코스` })),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "트레쥴", item: `${SITE_ORIGIN}/` },
          { "@type": "ListItem", position: 2, name: "여행 코스 모음", item: `${SITE_ORIGIN}${COURSE_HUB_PATH}` },
          { "@type": "ListItem", position: 3, name: `${region} 코스`, item: `${SITE_ORIGIN}${courseRegionHubPath(region)}` },
        ],
      },
    ],
  };
}

/** 정규 슬러그로 리다이렉트할 때 원래 쿼리(utm_* 등)를 유지한 목적지를 만든다 — 블로그 유입 집계가 끊기지 않게. */
export function withSearchParams(to: string, searchParams?: Record<string, string | string[] | undefined>): string {
  if (!searchParams) return to;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(searchParams)) {
    if (v === undefined) continue;
    for (const item of Array.isArray(v) ? v : [v]) qs.append(k, item);
  }
  const s = qs.toString();
  if (!s) return to;
  return to + (to.includes("?") ? "&" : "?") + s;
}

/**
 * 지역 허브 meta description — 대표 일수 코스의 대표 명소(reps)와 곳 수를 넣는다(작업지시서 2026-11-28 region-hub-links).
 * 대표 명소가 없으면 기존 문구(코스 개수·일수 나열)를 유지한다. pages는 일수 오름차순.
 */
export function buildRegionHubDescription(
  region: string,
  pages: ReadonlyArray<{ days: CourseDays; info?: { spotCount: number; reps: string[] } }>,
  rankOf: (days: CourseDays) => number,
): string {
  const rep = [...pages].filter((p) => p.info && p.info.reps.length > 0).sort((a, b) => rankOf(a.days) - rankOf(b.days))[0];
  if (rep?.info) {
    return `${region} ${dayDisplayLabel(region, rep.days)} 여행 코스: ${rep.info.reps.join("·")} 등 ${rep.info.spotCount}곳, 일자별 동선 지도 · 이동 시간 정리.`;
  }
  return `${region} 여행 코스 ${pages.length}개(${pages.map((p) => daysToLabel(p.days)).join("·")}): 일자별 동선 지도 · 이동 시간 정리.`;
}

/**
 * 지난 저장본을 보여주는 중일 때의 안내 문구. 2026-12-23 — 갱신 시점("오늘 안에" 등)은
 * 워밍 몫·지역 상한에 따라 밀릴 수 있어 약속하지 않는다.
 */
export const COURSE_STALE_NOTICE =
  "최근 확인된 코스를 그대로 보여드리고 있어요. 가격·영업시간은 바뀌었을 수 있으니 장소를 눌러 확인해 주세요.";
