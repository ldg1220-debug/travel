import { OVERSEAS_LOCALITY_NAMES } from "./discoverData";
import { isPartOnlyName } from "./requiredLandmarkNames";
import { NAME_VIEWPOINT } from "./spotDisplayCategory";
import { readTpEnv, type TpEnv } from "./lodgingAffiliate";

/**
 * 코스 페이지 명소별 "입장권 확인" 링크 — DIRECTION.md 백로그. Klook **검색 결과 페이지**로만 보낸다(특정 상품 추천 아님).
 * 입장권이 흔한 종류(전망대·테마파크·수족관·박물관/미술관)에만 붙인다. Klook 은 숙소 링크와 같은 Travelpayouts 프로그램(campaign 137 · p 4110).
 * ⚠️ 검색 URL 의 쿼리 파라미터 이름(`query`)은 Klook 사이트 기준 추정이라 배포 후 실제 열림을 확인해야 한다.
 */
const TICKET_CATEGORIES = new Set(["전망대", "테마파크", "수족관"]);
const MUSEUM_NAME = /박물관|미술관|museum/i;

/**
 * 해외 코스 전용 보강(작업지시서 2026-11-29): 박물원·뮤지엄, 입장권이 흔한 대표 유료 명소, 호핑/크루즈 투어.
 * 국내 코스는 무료 시설이 많아 기존 판정을 그대로 유지한다.
 */
const OVERSEAS_EXTRA_NAME = new RegExp(
  [
    "박물원|뮤지엄",
    "호핑|크루즈",
    "왕궁",
    "왓\\s*포",
    "왓\\s*아룬|아룬\\s*사원",
    "바나\\s*힐",
    "빅토리아\\s*피크",
    "오사카\\s*성",
    "수상\\s*인형극",
  ].join("|"),
  "i",
);

/**
 * 무료 전망대 — 입장권 링크 제외(2026-11-30). 카테고리가 `전망대` 여도 무료인 곳은 Klook 결과가 없고
 * "입장권 확인" 이 신뢰를 깎는다. 확실히 무료로 알려진 곳만 넣는다(추측으로 늘리지 않는다).
 */
const TOUR_VENDOR_NAME = /호핑|크루즈|\bhopping\b|\bcruises?\b/i;

const FREE_LANDMARK_NAME = /도쿄\s*도청|東京都庁|하카타\s*포트\s*타워/i;

export function hasTicketLink(spot: { category: string; name: string }, region?: string): boolean {
  if (FREE_LANDMARK_NAME.test(spot.name)) return false;
  // 작업지시서 2026-12-05 — "왓아룬 조망 골목"·"왓 포 동쪽 입구" 같은 부분 지점엔 입장권이 없다(본 사원 이름이 들어 있어도 제외).
  if (isPartOnlyName(spot.name)) return false;
  // 작업지시서 2026-12-22 — "퍼블릭 뷰포인트" 같은 이름 없는 일반 전망 지점은 분류가 전망대여도 Klook 상품이 없다.
  // (대표 명소 이름이 있는 유료 전망대는 이 이름 규칙에 걸리지 않는다.)
  const genericViewpoint = NAME_VIEWPOINT.test(spot.name);
  if ((TICKET_CATEGORIES.has(spot.category) && !genericViewpoint) || MUSEUM_NAME.test(spot.name)) return true;
  // 분류 "기타" + 호핑·크루즈 이름 = 투어·크루즈 판매 업체(2026-11-30 세부 더마크크루즈). 장소가 아니라 업체라 입장권 링크를 붙이지 않는다.
  if (spot.category === "기타" && TOUR_VENDOR_NAME.test(spot.name)) return false;
  return !!region && OVERSEAS_LOCALITY_NAMES.has(region) && OVERSEAS_EXTRA_NAME.test(spot.name);
}

export function ticketLinkUrl(spot: { name: string }, region: string, env: TpEnv = readTpEnv(), subIdSuffix = ""): string | null {
  if (!env.campaign.klook) return null;
  const target = `https://www.klook.com/ko/search/result/?query=${encodeURIComponent(spot.name)}`;
  const params = new URLSearchParams({ marker: env.marker, trs: env.trs, campaign_id: env.campaign.klook });
  if (env.program.klook) params.set("p", env.program.klook);
  params.set("sub_id", `tradule_${region}_ticket${subIdSuffix}`);
  params.set("u", target);
  return `https://tp.media/r?${params.toString()}`;
}

/** 계획 화면 장소 상세용 — 코스 페이지와 같은 판정·URL, sub_id 만 `_planner` 접미사. 도시(region)를 모르거나 판정 밖이면 null. */
export function plannerTicketLinkUrl(
  spot: { category: string; name: string },
  region: string | null | undefined,
  env: TpEnv = readTpEnv(),
): string | null {
  if (!region || !hasTicketLink(spot, region)) return null;
  return ticketLinkUrl(spot, region, env, "_planner");
}
