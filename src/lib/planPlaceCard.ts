/**
 * 계획(/planner) 일정 카드에 보이는 보조 정보 — 사진·지역·분류. (이슈 #669, 시안 docs/design/2026-12-menu-ui/planner.jpg)
 *
 * 비용 원칙: Google 호출을 하나도 늘리지 않는다. 일정 항목에는 약관상 사진을 저장하지 않으므로(types.ts ItineraryItem.category 주석),
 * 사진은 저장소에 이미 있는 무료 사진(위키미디어 — discoverSpotImages · courseCoverPhotos)과 장소가 맞을 때만 쓴다.
 * 맞는 사진이 없으면 호출부가 같은 크기의 분류 아이콘 칸을 그린다.
 */
import { getDiscoverSpotImage } from "./discoverSpotImages";
import { COURSE_COVER_PHOTOS } from "./courseCoverPhotos";
import { PLAN_PLACE_PHOTOS, PLAN_PLACE_PHOTO_ALIASES, type PlanPlacePhotoRecord } from "./planPlacePhotos";

export interface PlanPlacePhoto {
  src: string;
  credit: string;
  license: string;
}

/** discover 큐레이션 스팟(사진 있는 것만)의 Google place_id → 이미지 id. discoverData.ts 를 클라이언트에 통째로 싣지 않으려고 필요한 것만 옮겼다. */
const PHOTO_ID_BY_PLACE_ID: Record<string, string> = {
  "ChIJK_1KKwClfDURLJvyPeF2VT0": "d-t2",
  "ChIJR7h_LQCNaDURQK_M1jg4KsM": "d-t3",
  "ChIJe4Jbot2ifDUR2zWhruwyaow": "d-t4",
  "ChIJ90r5yn5NZjUR0ymH-He3gsY": "d-t6",
  "ChIJb4_vGlfnYTURZKvnWLBhDpY": "d-t7",
  "ChIJS73uEmIjcDURjoTQxhu-9I4": "d-t8",
  "ChIJS-0hB3S82F8RhhoahewKIeY": "d-t10",
  "ChIJqdlILhXHbjURNX9wrCyu260": "d-t11",
  "ChIJQ7OamaDBaDURVqEEI6RLxXA": "d-t12",
  "ChIJR-rlYap3ezURNlKAHaPpVt8": "d-t13",
  "ChIJIafFjMhaDDURVKXiGBeCkFI": "d-t16",
  "ChIJod7tSseifDUR9hXHLFNGMIs": "d-f1",
  "ChIJn3jj9rkUDTURS7YjOgUyUVU": "d-f2",
  "ChIJUToRo7fpaDURo_ZMItcBfpc": "d-f4",
  "ChIJQwyfbNqyZzUR31ffyfmvm6w": "d-f5",
  "ChIJKxM0HJ9PZjURZxKCaFNYpWw": "d-f6",
  "ChIJ6XHOkxTnAGARvyn92D4gWVs": "o-t1",
  "ChIJYcOBiZWRQTUR0Rl0ehe67eA": "o-t4",
  "ChIJscDhJ4SLGGARbx0GlzPi9ng": "o-t5",
  "ChIJIW0uPRUPAWAR6eI6dRzKGns": "o-t6",
  "ChIJ4w7694IXQjERrFXucqKL--o": "o-t9",
  "ChIJRbuyypWRQTURbITjwMeuLnM": "o-t10",
  "ChIJ_TooXM3gAGARQR6hXH3QAQ8": "o-f1",
  "ChIJlclXM5WrNTERDqL5tGu_ugE": "o-f3",
  "ChIJ2dGMjMMEdkgRqVqkuXQkj7c": "o-uk1",
  "ChIJtV5bzSAFdkgRpwLZFPWrJgo": "o-uk2",
  "ChIJLU7jZClu5kcR4PcOOO6p3I0": "o-fr1",
  "ChIJD3uTd9hx5kcR1IQvGfr8dbk": "o-fr2",
  "ChIJmQJIxlVYwokRLgeuocVOGVU": "o-us1",
  "ChIJ4zGFAZpYwokRGUGph3Mf37k": "o-us2",
  "ChIJo-QmrYxxhlQRFuIJtJ1jSjY": "o-ca1",
  "ChIJaSv_6gaZ4jARnbiUVn6Z_YY": "o-th1",
  "ChIJH56c2rarQjQRphD9gvC8BhI": "o-tw1",
  "ChIJrRMgU7ZhLxMRxAOFkC7I8Sg": "o-it1",
  "ChIJ1UCDJ1NgLxMRtrsCzOHxdvY": "o-it2",
  "ChIJk_s92NyipBIRUMnDG8Kq2Js": "o-es1",
  "ChIJq0HUUq6ipBIRWM6qGqALmok": "o-es2",
  "ChIJw____96GhYARCVVwg5cT7c0": "o-us4",
  "ChIJueOuefqAhYARapAU-YtbztA": "o-us5",
};

/** 같은 스팟의 이름 → 이미지 id (normalizeName 기준으로 비교). */
const PHOTO_ID_BY_NAME: Record<string, string> = {
  "성수동 팝업 스트리트": "d-t2",
  "해운대 블루라인 파크": "d-t3",
  "익선동 한옥골목": "d-t4",
  "경주월드 테마파크": "d-t6",
  "강릉 안목해변 카페거리": "d-t7",
  "전주 한옥마을": "d-t8",
  "속초 아바이마을": "d-t10",
  "통영 동피랑 벽화마을": "d-t11",
  "광안리 해수욕장": "d-t12",
  "송도 센트럴파크": "d-t13",
  "중문 색달해변": "d-t16",
  "경복궁": "d-f1",
  "성산일출봉": "d-f2",
  "감천문화마을": "d-f4",
  "불국사": "d-f5",
  "대릉원 돌담길": "d-f6",
  "도톤보리 글리코 사인": "o-t1",
  "캐널시티 하카타": "o-t4",
  "시부야 스크램블 교차로": "o-t5",
  "후시미이나리 신사": "o-t6",
  "미케비치": "o-t9",
  "나카스 야타이 포장마차거리": "o-t10",
  "오사카성": "o-f1",
  "호안끼엠 호수": "o-f3",
  "빅벤 & 웨스트민스터": "o-uk1",
  "버킹엄 궁전": "o-uk2",
  "에펠탑": "o-fr1",
  "루브르 박물관": "o-fr2",
  "타임스퀘어": "o-us1",
  "센트럴파크": "o-us2",
  "스탠리파크": "o-ca1",
  "왓 아룬 (새벽사원)": "o-th1",
  "타이베이 101": "o-tw1",
  "콜로세움": "o-it1",
  "트레비 분수": "o-it2",
  "사그라다 파밀리아": "o-es1",
  "구엘 공원": "o-es2",
  "금문교": "o-us4",
  "피셔맨스 워프": "o-us5",
  "하롱베이 크루즈 선착장": "o-t12",
  "몽마르뜨 언덕": "o-fr3",
  // 흔한 다른 표기
  "도톤보리": "o-t1",
  "왓아룬": "o-th1",
  "새벽사원": "o-th1",
  "후시미이나리타이샤": "o-t6",
  "시부야스크램블": "o-t5",
  "하롱베이": "o-t12",
};

/** 도시 표지 사진의 대표 명소 이름(courseCoverPhotos.spot) 과 그 다른 표기 → 도시 키. */
const COVER_CITY_BY_NAME: Record<string, string> = {
  "센소지": "도쿄", "센소지가미나리몬": "도쿄", "가미나리몬": "도쿄", "아사쿠사센소지": "도쿄",
  "후쿠오카타워": "후쿠오카",
  "용다리": "다낭", "드래곤브릿지": "다낭",
  "광안대교": "부산",
  "산토니뇨성당": "세부", "산토니뇨바실리카": "세부", "산토니뇨교회": "세부",
  "빅토리아하버": "홍콩", "빅토리아하버야경": "홍콩",
};

/** 비교용 이름 — 괄호 안 설명·공백·기호를 빼고 소문자로. "왓 아룬 (새벽사원)" → "왓아룬". */
export function normalizeName(name: string): string {
  return name
    .replace(/\([^)]*\)/g, "")
    .replace(/[\s·・&\-_.,'"!?~]/g, "")
    .toLowerCase();
}

const NORMALIZED_PHOTO_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(PHOTO_ID_BY_NAME).map(([k, v]) => [normalizeName(k), v]),
);
const NORMALIZED_COVER_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(COVER_CITY_BY_NAME).map(([k, v]) => [normalizeName(k), v]),
);

/** planPlacePhotos.ts(생성 파일) — 한글 이름과 다른 표기를 normalizeName 키로 펼친다. */
const NORMALIZED_PLAN_PHOTOS: Record<string, PlanPlacePhotoRecord> = (() => {
  const out: Record<string, PlanPlacePhotoRecord> = {};
  for (const [name, rec] of Object.entries(PLAN_PLACE_PHOTOS)) out[normalizeName(name)] = rec;
  for (const [alt, name] of Object.entries(PLAN_PLACE_PHOTO_ALIASES)) {
    const rec = PLAN_PLACE_PHOTOS[name];
    if (rec) out[normalizeName(alt)] = rec;
  }
  return out;
})();

/** 일정 항목에 맞는 무료 사진 — place_id 일치가 먼저, 다음은 이름(원문 이름 포함) 정확 일치. 없으면 null. */
export function planPlacePhoto(item: { placeId?: string; name: string; originalName?: string }): PlanPlacePhoto | null {
  const byPlace = item.placeId ? PHOTO_ID_BY_PLACE_ID[item.placeId] : undefined;
  if (byPlace) {
    const img = getDiscoverSpotImage({ id: byPlace });
    if (img) return { src: img.src, credit: img.credit, license: img.license };
  }
  for (const raw of [item.name, item.originalName]) {
    if (!raw) continue;
    const key = normalizeName(raw);
    if (!key) continue;
    const id = NORMALIZED_PHOTO_NAMES[key];
    if (id) {
      const img = getDiscoverSpotImage({ id });
      if (img) return { src: img.src, credit: img.credit, license: img.license };
    }
    const city = NORMALIZED_COVER_NAMES[key];
    const cover = city ? COURSE_COVER_PHOTOS[city] : undefined;
    if (cover) return { src: cover.src, credit: cover.credit, license: cover.license };
    const own = NORMALIZED_PLAN_PHOTOS[key];
    if (own) return { src: own.src, credit: own.credit, license: own.license };
  }
  return null;
}

/** Google primaryType(영문) → 짧은 한글 분류. 이미 한글이면 그대로, 모르는 영문 값은 표시하지 않는다(undefined). */
const CATEGORY_LABELS: Record<string, string> = {
  train_station: "교통", subway_station: "교통", bus_station: "교통", transit_station: "교통", light_rail_station: "교통",
  airport: "교통", ferry_terminal: "교통",
  shopping_mall: "쇼핑", department_store: "쇼핑", market: "시장", store: "쇼핑", clothing_store: "쇼핑", book_store: "쇼핑",
  tourist_attraction: "관광지", historical_landmark: "명소", monument: "명소", cultural_landmark: "명소",
  museum: "박물관", art_gallery: "미술관", park: "공원", national_park: "공원", garden: "정원", beach: "해변",
  observation_deck: "전망대", amusement_park: "테마파크", theme_park: "테마파크", aquarium: "수족관", zoo: "동물원",
  church: "성당", hindu_temple: "사원", buddhist_temple: "사찰", place_of_worship: "사원", shrine: "신사",
  restaurant: "식당", japanese_restaurant: "일식", sushi_restaurant: "스시", ramen_restaurant: "라멘",
  yakiniku_restaurant: "야키니쿠", korean_restaurant: "한식", chinese_restaurant: "중식", seafood_restaurant: "해산물",
  dim_sum_restaurant: "딤섬", thai_restaurant: "태국 음식", vietnamese_restaurant: "베트남 음식",
  cafe: "카페", coffee_shop: "카페", bakery: "베이커리", dessert_shop: "디저트",
  bar: "술집", izakaya_restaurant: "이자카야", hotel: "숙소", lodging: "숙소",
  // 예전 영문 키(placeStyle CATEGORY_ICON)
  Cafe: "카페", Museum: "박물관", Park: "공원", Harbor: "항구", Restaurant: "식당", Viewpoint: "전망",
};

export function planCategoryLabel(category?: string | null): string | undefined {
  if (!category) return undefined;
  const c = category.trim();
  if (!c || c === "Place") return undefined;
  if (/[가-힣]/.test(c)) return c;
  return CATEGORY_LABELS[c];
}

/**
 * 주소 → 짧은 지역 표시. "일본 〒812-0012 후쿠오카현 후쿠오카시 하카타구 …" → "후쿠오카 하카타구",
 * "대한민국 부산광역시 해운대구 우동 …" → "부산 해운대구". 한글 주소가 아니면 undefined.
 */
export function planAreaLabel(address?: string | null): string | undefined {
  if (!address || !/[가-힣]/.test(address)) return undefined;
  const tokens = address.split(/\s+/);
  const city = tokens.find((t) => /^[가-힣]+(특별시|광역시|특별자치시|시)$/.test(t));
  const ward = tokens.find((t, i) => /^[가-힣]+(구|군)$/.test(t) && i > (city ? tokens.indexOf(city) : -1));
  const cityShort = city?.replace(/(특별시|광역시|특별자치시|시)$/, "");
  const parts = [cityShort, ward].filter(Boolean) as string[];
  return parts.length > 0 ? parts.join(" ") : undefined;
}

/** 사진이 없을 때 칸에 그릴 아이콘 — 한글 분류 기준(PlaceGlyph 가 가진 7종 안에서). */
export function planCategoryIcon(label: string | undefined, fallback: "coffee" | "museum" | "tree" | "boat" | "utensils" | "camera" | "pin"): "coffee" | "museum" | "tree" | "boat" | "utensils" | "camera" | "pin" {
  if (!label) return fallback;
  if (/카페|베이커리|디저트/.test(label)) return "coffee";
  if (/박물관|미술관/.test(label)) return "museum";
  if (/공원|정원|동물원/.test(label)) return "tree";
  if (/해변|항구|수족관/.test(label)) return "boat";
  if (/식당|일식|스시|라멘|야키니쿠|한식|중식|해산물|딤섬|음식|술집|이자카야|맛집|식사/.test(label)) return "utensils";
  if (/전망|관광|명소|테마파크|사찰|사원|신사|성당/.test(label)) return "camera";
  return fallback;
}
