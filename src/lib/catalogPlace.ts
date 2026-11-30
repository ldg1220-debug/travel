import { haversineDistanceMeters } from "@/lib/geo";
import type { ItineraryItem, Place } from "@/lib/types";

/**
 * 항목의 placeId 로 로컬 장소 카탈로그를 찾되, 좌표가 항목과 크게 어긋나면 다른 장소로 본다 — 작업지시서 2026-10-16 "#326 검증": 코스에서 저장된 옛 일정의
 * 합성 id(`content-0-0` …)는 계획마다 똑같아서, 이전에 본 다른 도시 코스(후쿠오카)의 같은 id 가 이 기기의 카탈로그에 남아 있으면 하노이 항목이
 * 그 장소(후쿠오카 좌표)로 해석돼 지도가 엉뚱한 도시를 보여 줬다. 좌표가 없는(0,0) 항목이면 id 일치만 믿는다.
 */
export const CATALOG_MATCH_MAX_METERS = 500;
export function catalogPlaceFor(item: ItineraryItem, places: Place[]): Place | null {
  const found = places.find((p) => p.id === item.placeId);
  if (!found) return null;
  const { lat, lng } = item.coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return found;
  return haversineDistanceMeters(found, item.coordinates) <= CATALOG_MATCH_MAX_METERS ? found : null;
}


/** 합성 카탈로그(placesFromItems)·fallbackDisplay 가 넣는 자리표시 카테고리 — 실제 분류가 아니다. */
const PLACEHOLDER_CATEGORIES = new Set(["", "Place"]);

/**
 * 일정 카드 → 장소 상세 시트에 넘길 Place. 카탈로그 장소의 category 가 자리표시("Place")면 항목의 원래 카테고리(`item.category`, 예: "전망대")를 쓴다 —
 * 안 그러면 입장권 링크 판정(hasTicketLink)이 카테고리를 못 읽어 계획 화면에서 링크가 사라진다. 추가 조회 없음.
 */
export function detailPlaceForItem(item: ItineraryItem, places: Place[], fallback: (name: string) => Place): Place {
  const known = catalogPlaceFor(item, places);
  const base = known ?? fallback(item.name);
  const category = PLACEHOLDER_CATEGORIES.has(base.category) ? item.category || base.category || "" : base.category;
  return {
    ...base,
    id: item.placeId,
    placeId: base.placeId || item.placeId,
    name: base.name || item.name,
    category,
    lat: known ? known.lat : item.coordinates.lat,
    lng: known ? known.lng : item.coordinates.lng,
  };
}
