import { chooseGuardedMask, markSearchLimited, nextQuotaResetAt, runWithLimitTracker, runWithMapsAudience, runWithMapsRoute, runWithSearchCaller, settleGuarded, type LimitTracker } from "@/lib/server/mapsBudget";
import { getCachedSearch, getStoredSearch, isQueryTooShort, searchCacheKey, setCachedSearch, setStoredSearch } from "@/lib/server/placesSearchCache";
import { classifySearchCaller, searchQueryHash } from "@/lib/searchCaller";
import { isBotUserAgent } from "@/lib/botUserAgent";
import { NextRequest, NextResponse } from "next/server";
import { getTrendingPlaces } from "@/lib/server/getTrendingPlaces";
import { DOMESTIC_PLACES } from "@/lib/mockPlacesDomestic";
import { styleForCategory } from "@/lib/placeStyle";
import type { Place, Region } from "@/lib/types";
import { withApiErrorHandling } from "@/lib/server/apiHandler";
import { sortKakaoByRelevance } from "@/lib/kakaoRelevance";
import { parseUserLocation } from "@/lib/parseUserLocation";
import { OVERSEAS_LOCALITY_NAMES } from "@/lib/discoverData";

export const dynamic = "force-dynamic";

/**
 * Region-branching place search:
 *  - international → Google Places (New) `searchText`. Falls back to
 *    `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` if the server-only
 *    `GOOGLE_PLACES_API_KEY` isn't set; 500s loudly if neither is set
 *    (rather than silently degrading to mock data).
 *  - domestic → Kakao Local keyword search. Falls back to a name/category
 *    filter over the cached trend list when `KAKAO_REST_API_KEY` isn't
 *    configured, so search stays testable offline.
 */
/**
 * Friendly category filter -> Google Places `includedType`. "all"/unset
 * means no filter. NOTE: searchText takes `includedType` (SINGULAR, one
 * type) — the plural `includedTypes` array only exists on searchNearby.
 * Sending the plural form here made Google reject the whole request with
 * a 400, silently collapsing every category-filtered search to the mock
 * fallback (which is why the live section vanished the moment the 음식점
 * chip auto-activated, while the same query without a category worked).
 */
const CATEGORY_TYPE_MAP: Record<string, string> = {
  attraction: "tourist_attraction",
  lodging: "lodging",
  restaurant: "restaurant",
};

/** Same categories, as a Korean keyword to append to the query text itself (e.g. "오사카" -> "오사카 관광명소"). */
const CATEGORY_LABEL_KO: Record<string, string> = {
  attraction: "관광명소",
  lodging: "숙소",
  restaurant: "음식점",
};

/** Whether a response actually came from the live Google Places / Kakao Local API, or fell back to cached/mock data — callers that only want to show genuinely-real results (e.g. /discover's live-search section) key off this instead of assuming "200 OK" means real data. */
export type PlaceSearchSource = "google" | "kakao" | "mock";

/** 응답 본문 — `limited`: 하루 몫이 차서 Google 을 부르지 않은 빈 결과(+`quotaResetAt` 리셋 시각 ISO) · `overseasFallback`: 국내 검색이 0건이라 해외(Google)로 다시 찾은 결과. */
export interface PlaceSearchBody {
  places: Place[];
  source: PlaceSearchSource;
  nextPageToken?: string;
  limited?: boolean;
  quotaResetAt?: string;
  overseasFallback?: boolean;
}

/**
 * Proximity filler words ("우메다 근처 맛집" → "우메다 맛집"). Google/Kakao
 * text search doesn't understand "near X" literally — leaving these in
 * just poisons the relevance ranking (that's why "오사카 카이유칸 근처
 * 관광지" returned almost nothing). The remaining terms still carry both
 * the landmark and the intent, so text relevance surfaces nearby matches.
 */
const LOCALITY_FILLERS = ["근처", "인근", "주변", "가까운", "근방", "옆"];
function stripLocalityFillers(q: string): string {
  let out = q;
  for (const f of LOCALITY_FILLERS) out = out.split(f).join(" ");
  return out.replace(/\s+/g, " ").trim();
}

/**
 * "X 근처 Y" (오사카 레고랜드 근처 맛집) — merely stripping the filler and
 * text-searching lets the landmark's name-match dominate (every result is
 * LEGOLAND itself). Split it instead: `landmark` gets geocoded first, then
 * `want` is searched with a locationBias circle around that point.
 */
function parseNearQuery(raw: string): { landmark: string; want: string } | null {
  for (const f of LOCALITY_FILLERS) {
    const idx = raw.indexOf(f);
    if (idx > 0) {
      const landmark = raw.slice(0, idx).trim();
      const want = raw.slice(idx + f.length).trim();
      if (landmark) return { landmark, want };
    }
  }
  return null;
}

/** Intent word → Places includedType for the near-search ("맛집" → restaurant). */
const NEAR_WANT_TYPE: [string, string][] = [
  ["맛집", "restaurant"], ["음식점", "restaurant"], ["밥집", "restaurant"], ["레스토랑", "restaurant"],
  ["카페", "cafe"], ["커피", "cafe"],
  ["숙소", "lodging"], ["호텔", "lodging"], ["게스트하우스", "lodging"],
  ["관광지", "tourist_attraction"], ["명소", "tourist_attraction"], ["가볼만한곳", "tourist_attraction"],
  ["술집", "bar"],
];
function nearWantType(want: string): string | undefined {
  return NEAR_WANT_TYPE.find(([k]) => want.includes(k))?.[1];
}

const NEAR_RADIUS_M = 3000;

/** 현지어 이름 조회용 마스크 — displayName·id 만 필요하므로 Enterprise(평점) 필드를 빼 text-pro 로 센다(작업지시서 2026-12-13 §1-4①). */
const NATIVE_NAME_MASK = "places.id,places.displayName";
/** 넓혀 찾기 라벨 — 작업지시서 2026-12-13 §1-4② 5개 → 2개. 검색 1회당 호출 수를 줄인다. */
export const FANOUT_AUG_LABELS = ["관광명소", "맛집"] as const;

/** 질의(카테고리 단어 제외)가 해외 도시·국가 이름이면 true — 국내 모드 0건일 때 해외 검색으로 다시 찾을지 정한다. 이름이 아닌 질의로는 Google 을 부르지 않는다. */
export function hasOverseasName(query: string): boolean {
  const base = toLocalityBase(query);
  if (!base) return false;
  if (OVERSEAS_LOCALITY_NAMES.has(base)) return true;
  return base.split(" ").some((t) => t.length >= 2 && OVERSEAS_LOCALITY_NAMES.has(t));
}

/** Category spread for a bare "X 근처" (no "Y" named) — one query per label, merged, so the grouped live-results UI has something in each theme bucket instead of whatever one generic query happened to surface. */
const NEAR_FANOUT_LABELS = ["관광명소", "맛집", "카페", "술집", "숙소"];

// 작업지시서 2026-11-03 "text-pro user 일일 상한 소진" §1① — 이 라우트의 Places 호출은 health todayBySource["user:search"] 로 센다.
export const GET = withApiErrorHandling((request: NextRequest) => runWithMapsRoute("search", () => runWithMapsAudience(request.headers.get("user-agent"), () => runWithSearchCaller({ caller: classifySearchCaller(request.headers.get("sec-fetch-site"), request.headers.get("referer")), queryHash: searchQueryHash(request.nextUrl.searchParams.get("q") ?? "") }, () => handleSearch(request)))));

async function handleSearch(request: NextRequest): Promise<NextResponse> {
  const tracker: LimitTracker = { limited: false };
  return runWithLimitTracker(tracker, () => handleSearchInner(request, tracker));
}

async function handleSearchInner(request: NextRequest, tracker: LimitTracker): Promise<NextResponse> {
  // 지도 POI 클릭 등 이미 Google place_id를 아는 경우의 단건 조회 —
  // 작업지시서 2026-09-09 "계획 탭 지도에서 장소 정보가 좌표만 나옵니다"
  // §3. region/q와 무관하게(place_id 자체가 전역적으로 유일하다) 가장
  // 먼저 처리한다.
  const placeId = (request.nextUrl.searchParams.get("placeId") ?? "").trim();
  // 봇은 placeId 단건 조회(Place Details 유료)도 막는다 — 작업지시서 2026-12-05 §1④. 예전엔 봇 검사가 이 분기 뒤라 placeId 요청은 봇도 Google 을 불렀다.
  if (placeId && isBotUserAgent(request.headers.get("user-agent"))) return NextResponse.json({ places: [], source: "mock" });
  if (placeId) return NextResponse.json(await searchByPlaceId(placeId));

  const region: Region = request.nextUrl.searchParams.get("region") === "domestic" ? "domestic" : "international";
  const rawQuery = (request.nextUrl.searchParams.get("q") ?? "").trim();
  const near = parseNearQuery(rawQuery);
  const query = stripLocalityFillers(rawQuery);
  const category = request.nextUrl.searchParams.get("category") ?? "all";
  const userLocation = parseUserLocation(request.nextUrl.searchParams);
  // "더 보기" continuation — a Google `nextPageToken` from an earlier
  // response, only meaningful for the domestic Google-fallback path today.
  const pageToken = request.nextUrl.searchParams.get("pageToken") ?? undefined;
  const empty = () => NextResponse.json({ places: [], source: "mock" satisfies PlaceSearchSource });
  if (!query && !userLocation && !pageToken) return empty();
  // 최소 글자 수 — 한 글자 입력 중 호출을 막는다(좌표·pageToken 요청은 제외). 작업지시서 2026-11-03 §1②
  if (!userLocation && !pageToken && isQueryTooShort(query)) return empty();
  // 검색 로봇·미리보기 수집기는 Google 을 부르지 않는다 — 작업지시서 2026-11-03 §1③
  if (isBotUserAgent(request.headers.get("user-agent"))) return empty();

  // 같은 질의 10분 캐시(좌표 요청은 제외) — 실제 Google/Kakao 결과만 담는다.
  // 국내 모드에서 해외 도시 이름이라 0건일 때 해외로 다시 찾는 건 클라이언트가 `overseasFallback=1` 로 요청한 경우만(지도·region 을 바꿀 수 있는 화면).
  const allowOverseasFallback = request.nextUrl.searchParams.get("overseasFallback") === "1";
  // 현지어 이름(text-pro)은 `native=1` 을 보낸 화면(탐색)만 조회한다 — 작업지시서 2026-12-27 §1-3. 캐시도 native 여부로 나눈다.
  const withNative = request.nextUrl.searchParams.get("native") === "1";
  const baseKey = userLocation ? null : searchCacheKey({ region, category, query: rawQuery, hasToken: Boolean(pageToken) }) + `|${pageToken ?? ""}` + (allowOverseasFallback ? "|ofb" : "");
  const cacheKey = baseKey ? baseKey + (withNative ? "|nat" : "") : null;
  if (cacheKey) {
    // 탐색용(native=1) 저장본이 메모리에 있으면 다른 화면도 그대로 쓴다(현지어 이름이 더 들어 있을 뿐).
    const hit = (withNative ? null : getCachedSearch<PlaceSearchBody>(`${baseKey}|nat`)) ?? getCachedSearch<PlaceSearchBody>(cacheKey);
    if (hit) return NextResponse.json(hit);
    // 인스턴스가 바뀌어 메모리가 비었어도 하루 안의 같은 검색은 DB 에서(작업지시서 2026-12-13 §1-4③).
    const stored = await getStoredSearch<PlaceSearchBody>(cacheKey);
    if (stored) {
      setCachedSearch(cacheKey, stored);
      return NextResponse.json(stored);
    }
  }
  const finish = (result: PlaceSearchBody): NextResponse => {
    // 한도로 못 부른 빈 결과는 "결과 없음"과 구분한다 — 보관하지 않는다.
    if (tracker.limited && result.places.length === 0) {
      return NextResponse.json({ ...result, limited: true, quotaResetAt: nextQuotaResetAt().toISOString() } satisfies PlaceSearchBody);
    }
    // 실제 Google/Kakao 결과만 보관한다(mock 제외). 한도로 일부만 부른 결과도 보관하지 않는다.
    if (cacheKey && !tracker.limited && (result.source === "google" || result.source === "kakao")) {
      setCachedSearch(cacheKey, result);
      if (result.source === "google" && result.places.length > 0) void setStoredSearch(cacheKey, result);
    }
    return NextResponse.json(result);
  };

  if (region === "domestic") {
    const dom = await searchDomestic(query, near, userLocation, pageToken);
    // 국내 검색 안의 Google 보충 호출이 한도로 막힌 건 "해외 검색 한도" 안내 대상이 아니다.
    tracker.limited = false;
    // 국내(Kakao)가 0건인데 질의가 해외 도시·국가 이름이면 해외(Google)로 다시 찾는다. 해외 이름이 아니면 Google 을 부르지 않는다.
    if (allowOverseasFallback && dom.places.length === 0 && !userLocation && !pageToken && hasOverseasName(query)) {
      const googleApiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
      if (googleApiKey) {
        const intl = await searchInternational(query, googleApiKey, CATEGORY_TYPE_MAP[category], category, near, null, withNative);
        if (intl.source === "google" && intl.places.length > 0) return finish({ ...intl, overseasFallback: true });
        if (tracker.limited) return finish({ places: [], source: "google" });
      }
    }
    return finish(dom);
  }

  const googleApiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!googleApiKey) {
    console.error("[places/search] Google API Key is completely missing");
    return NextResponse.json({ error: "Google API Key is completely missing" }, { status: 500 });
  }
  const includedType = CATEGORY_TYPE_MAP[category];
  return finish(await searchInternational(query, googleApiKey, includedType, category, near, userLocation, withNative));
}

interface GooglePlaceResult {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  primaryType?: string;
  photos?: { name: string }[];
  googleMapsUri?: string;
}

/** Google's price-level enum → 0 (free) – 4 (very expensive). */
const PRICE_LEVEL_MAP: Record<string, number> = {
  PRICE_LEVEL_FREE: 0,
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 4,
};

// Concept words that describe an *experience*, not a place name — Google
// text search treats "야경"/"전망" literally, so "우메다 야경" only matches
// the one spot with that phrase in its name (우메다 스카이빌딩) instead of
// every night-view spot in Umeda. Detecting them lets us (a) bias toward
// tourist_attraction and (b) fan out into "그 지역의 명소들" rather than
// "그 이름의 장소 하나".
const CONCEPT_ATTRACTION_KEYWORDS = [
  "야경", "전망대", "전망", "뷰", "노을", "일몰", "일출", "파노라마", "스카이라인", "포토스팟", "산책", "야경명소",
];
function hasConceptKeyword(q: string): boolean {
  return CONCEPT_ATTRACTION_KEYWORDS.some((k) => q.includes(k));
}

// Trailing concept/category words stripped to recover the bare locality
// (e.g. "우메다 야경" → "우메다", "우메다 맛집" → "우메다") so fan-out can
// re-query "{locality} 관광명소 / 맛집 / …". Superset of the concept list.
const LOCALITY_STRIP_WORDS = [
  ...CONCEPT_ATTRACTION_KEYWORDS,
  "관광명소", "명소", "맛집", "음식점", "밥집", "숙소", "호텔", "카페", "여행", "가볼만한곳", "가볼만한", "술집",
];
function toLocalityBase(q: string): string {
  let out = q;
  for (const w of LOCALITY_STRIP_WORDS) out = out.split(w).join(" ");
  return out.replace(/\s+/g, " ").trim();
}

/** Whether `q` already names a category/concept ("내외동 술집") rather than being a bare locality/landmark name ("노량진"). */
function hasCategoryWord(q: string): boolean {
  return LOCALITY_STRIP_WORDS.some((w) => q.includes(w));
}

/** Domestic counterpart of the international augLabels fan-out — categories to append to a bare locality name when broadening a Kakao search. */
const DOMESTIC_FANOUT_LABELS = ["맛집", "카페", "관광명소", "술집", "숙소"];

// Stop firing extra fan-out queries once we have this many merged hits, and
// the final cap on the response itself. Raised from 20 to 60 so the client
// (course builder, /discover live results) has enough real results to
// paginate through client-side (page 2, 3, … ) instead of a single flat
// list capped at whatever the first handful of queries returned.
const FANOUT_TARGET = 60;

// Below this many Kakao keyword hits, a domestic search is "thin" enough to
// top up with a Google Places call (see searchDomestic) — Kakao Local's
// keyword search is literal token matching, not Kakao Map's own
// review-driven ranking, so broad "지역 맛집" queries land here even in
// areas with plenty of real listings.
const THIN_RESULT_THRESHOLD = 15;

async function searchInternational(
  query: string,
  apiKey: string,
  includedType?: string,
  category?: string,
  near?: { landmark: string; want: string } | null,
  userLocation?: { lat: number; lng: number } | null,
  withNative = false,
): Promise<{ places: Place[]; source: PlaceSearchSource }> {
  // 현지어 이름(Pro) 조회는 `native=1` 요청에서만, 검색 요청 1번에 최대 1회 — 처음 부르는 본 검색에만 붙고, 나머지는 한국어 호출만 한다.
  let nativeTaken = !withNative;
  const takeNative = (): boolean => {
    if (nativeTaken) return false;
    nativeTaken = true;
    return true;
  };
  const search = (q: string, type?: string, bias?: { lat: number; lng: number }) =>
    callGoogleSearchText(q, apiKey, type, bias, takeNative());

  // ── "내 주변순": the browser's own Geolocation API already resolved a
  // coordinate — bias directly on it instead of geocoding a landmark
  // first. A typed query narrows the category ("카페"); an empty query
  // (bare "내 주변" tap) fans out across the same default categories the
  // landmark-less `near` case below uses.
  if (userLocation) {
    if (query) {
      const nearby = await search(query, includedType, userLocation);
      if (nearby && nearby.length > 0) return { places: nearby.slice(0, FANOUT_TARGET), source: "google" };
    } else {
      const nearbyResults = await Promise.all(
        NEAR_FANOUT_LABELS.map((lbl) => search(lbl, undefined, userLocation)),
      );
      const merged: Place[] = [];
      for (const nearby of nearbyResults) if (nearby) mergePlaces(merged, nearby);
      if (merged.length > 0) return { places: merged.slice(0, FANOUT_TARGET), source: "google" };
    }
  }
  if (!query) return { places: [], source: "google" };

  // ── "X 근처 Y": geocode the landmark, then search Y with a locationBias
  // circle around it — otherwise the landmark's name-match dominates and
  // every result is the landmark itself. Falls through to the normal text
  // path when the anchor or the biased search comes back empty.
  if (near) {
    const landmarkHits = await rawGoogleSearch(near.landmark, apiKey, undefined, "ko");
    const anchor = landmarkHits?.[0];
    if (anchor?.location) {
      const bias = { lat: anchor.location.latitude, lng: anchor.location.longitude };
      const merged: Place[] = [];
      const explicitWant = near.want || (category && category !== "all" ? CATEGORY_LABEL_KO[category] : "");
      if (explicitWant) {
        // A specific "Y" was named ("맛집", "카페", 스타벅스 …) — one focused
        // query for exactly that.
        const type = includedType ?? nearWantType(explicitWant);
        const nearby = await search(explicitWant, type, bias);
        if (nearby) mergePlaces(merged, nearby);
      } else {
        // No "Y" at all ("카이유칸 근처" with nothing after) — fan out
        // across several categories within the radius instead of one
        // generic "맛집" call, so every theme bucket in the grouped live
        // results gets a chance to have something in it. Fired together
        // rather than one round trip at a time.
        const nearbyResults = await Promise.all(
          NEAR_FANOUT_LABELS.map((lbl) => search(`${near.landmark} ${lbl}`, undefined, bias)),
        );
        for (const nearby of nearbyResults) {
          if (nearby) mergePlaces(merged, nearby);
        }
      }
      const filtered = merged.filter((p) => p.id !== anchor.id);
      if (filtered.length > 0) {
        return { places: filtered.slice(0, FANOUT_TARGET), source: "google" };
      }
    }
  }

  const concept = hasConceptKeyword(query);
  // Bias bare concept queries ("우메다 야경") toward attractions even when
  // the user picked no category chip.
  const primaryType = includedType ?? (concept ? "tourist_attraction" : undefined);
  const categoryLabel = category ? CATEGORY_LABEL_KO[category] : undefined;
  const locality = toLocalityBase(query);

  // Ordered attempts, most-specific first. A bare area/landmark query
  // ("우메다") or a concept query ("우메다 야경") returns only 1-2 literal
  // matches, so we fan out into category-augmented variants and MERGE them
  // — that's what turns "우메다" into a full spread of spots instead of one
  // building. `aug` variants only matter once the direct ones came back thin.
  const augLabels = FANOUT_AUG_LABELS;

  // Direct attempts, most-specific first (query as typed, category-expanded, unfiltered fallback).
  const direct: { q: string; type?: string }[] = [];
  if (categoryLabel) direct.push({ q: `${query} ${categoryLabel}`, type: includedType });
  direct.push({ q: query, type: primaryType });
  if (primaryType) direct.push({ q: query, type: undefined }); // unfiltered fallback for a misclassified place

  const merged: Place[] = [];
  let anyOk = false;
  let firstFailed = false;
  let isFirst = true;
  const tried = new Set<string>();
  const attempt = async (a: { q: string; type?: string }) => {
    const key = `${a.q}|${a.type ?? ""}`;
    if (tried.has(key)) return;
    tried.add(key);
    const res = await search(a.q, a.type);
    if (res === null) {
      if (isFirst && !anyOk) firstFailed = true;
      isFirst = false;
      return;
    }
    isFirst = false;
    anyOk = true;
    mergePlaces(merged, res);
  };

  // direct[] 는 앞에서부터 차례로 부른다 — 첫 검색으로 FANOUT_MIN 곳 이상 모이면
  // 뒤의 검색(필터 없는 예비 검색 등)은 나가지 않는다(Google 호출 절약).
  const FANOUT_MIN = 4;
  for (let i = 0; i < direct.length; i++) {
    if (i > 0 && merged.length >= FANOUT_MIN) break;
    await attempt(direct[i]);
  }

  // Fan out into "{locality} 관광명소/맛집/…" ONLY when it genuinely helps:
  //  - a concept query (야경/전망/…) always wants the wider spread, and
  //  - a bare area/landmark query ("우메다") that came back thin does too.
  // A specific business name ("우오신") that already returned several real
  // hits must NOT pull in the area's famous attractions (e.g. 도톤보리), and
  // an explicit category chip relies on its own expansion, not generic
  // augmentation — so both skip the fan-out entirely (still an up-front
  // quota-saving decision, made once, before any of its calls fire).
  const wantFanout = !includedType && (concept || merged.length < FANOUT_MIN);
  if (wantFanout && locality) {
    if (concept) {
      // 컨셉 검색은 결과 폭이 중요하다 — 라벨 2개를 함께 부른다.
      await Promise.all(augLabels.map((lbl) => attempt({ q: `${locality} ${lbl}`, type: undefined })));
    } else {
      // 도시·지역 이름만 — 차례로 부르고, 첫 라벨로 충분하면 다음은 부르지 않는다.
      for (let i = 0; i < augLabels.length; i++) {
        if (i > 0 && merged.length >= FANOUT_MIN) break;
        await attempt({ q: `${locality} ${augLabels[i]}`, type: undefined });
      }
    }
  }

  if (merged.length === 0) {
    // Nothing real came back. Only fall back to the offline mock list if a
    // call actually errored (key/quota/network) — a genuine empty result
    // from Google is still "google", just with no hits.
    if (firstFailed || !anyOk) return { places: filterByName(await getTrendingPlaces(), query), source: "mock" };
    return { places: [], source: "google" };
  }
  return { places: merged.slice(0, FANOUT_TARGET), source: "google" };
}

/**
 * One searchText call, resolved into `Place[]` with duplicate listings and
 * (optionally) a native-language name attached. Returns null only on a
 * non-ok *Korean* response (caller decides the offline fallback).
 *
 * Fires the Korean call and (withNative 일 때만, 검색 요청당 1번) a no-languageCode "native" call in parallel:
 * Google's `languageCode:ko` transliterates a kanji shop name (魚心)
 * inconsistently — 우오신 / 어심 / 어신 — so the same place reads as several
 * different names. Joining the native name back on by place id (ids are
 * language-independent) lets the UI show "우오신 (魚心)", making it obvious
 * they're the same shop. Best-effort: if the native call fails, names just
 * render Korean-only as before.
 */
async function callGoogleSearchText(
  query: string,
  apiKey: string,
  includedType?: string,
  bias?: { lat: number; lng: number },
  /** false 면 현지어 이름(Pro) 호출을 건너뛰고 한국어 호출만 한다. */
  withNative = true,
): Promise<Place[] | null> {
  const [ko, native] = await Promise.all([
    rawGoogleSearch(query, apiKey, includedType, "ko", bias),
    withNative ? rawGoogleSearch(query, apiKey, includedType, undefined, bias, NATIVE_NAME_MASK) : Promise.resolve(null),
  ]);
  if (ko === null) return null;
  const nativeById = new Map<string, string>();
  for (const p of native ?? []) if (p.id && p.displayName?.text) nativeById.set(p.id, p.displayName.text);
  return ko.map((p) => googlePlaceToPlace(p, nativeById.get(p.id)));
}

/** Raw searchText fetch for one language. Returns null on a non-ok response, else the (possibly empty) place array. */
async function rawGoogleSearch(
  query: string,
  apiKey: string,
  includedType: string | undefined,
  languageCode: string | undefined,
  bias?: { lat: number; lng: number },
  /** 지정하면 이 마스크로 부른다(현지어 이름 조회 — Enterprise 를 예약하지 않는다). 없으면 평점 포함 전체 마스크. */
  maskOverride?: string,
): Promise<GooglePlaceResult[] | null> {
  // 작업지시서 2026-10-14 "Places 호출 비용" §2 — Enterprise 필드(평점 · 리뷰 수 · 가격대)는 월 한도 가드를 거친다(강등 시 평점 없이).
  const guarded = await chooseGuardedMask("text", maskOverride ?? "places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.priceLevel,places.primaryType,places.photos,places.googleMapsUri");
  if (!guarded) {
    if (!maskOverride) markSearchLimited(); // 현지어 보조 호출은 한도 표시에서 뺀다 — 본 호출이 막혔을 때만 안내한다
    return null;
  }
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": guarded.mask,
    },
    body: JSON.stringify({
      textQuery: query,
      maxResultCount: 20, // New Places API per-request cap for searchText
      ...(languageCode ? { languageCode } : {}),
      ...(includedType ? { includedType } : {}), // singular on purpose — see CATEGORY_TYPE_MAP
      // "X 근처 Y" — anchor the text search to a circle around the resolved landmark.
      ...(bias ? { locationBias: { circle: { center: { latitude: bias.lat, longitude: bias.lng }, radius: NEAR_RADIUS_M } } } : {}),
    }),
  });
  await settleGuarded(guarded, res.status); // 작업지시서 2026-10-15 §2③ — 처리된(2xx) 호출만 센다
  if (!res.ok) {
    // Only log the Korean (primary) failure loudly; a failed native lookup is non-fatal.
    if (languageCode === "ko") {
      console.error("[places/search] Google API error:", res.status, res.statusText, await res.text());
    }
    return null;
  }
  const data = (await res.json()) as { places?: GooglePlaceResult[] };
  return data.places ?? [];
}

/**
 * Collapses whitespace/punctuation/parenthetical suffixes so listing
 * variants of one shop compare equal: "우오신", "우오신(UOSHIN)", "우오신 "
 * all normalize to the same key.
 */
function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[（(【「][^）)】」]*[）)】」]/g, "") // drop "(UOSHIN)" / "「…」" suffixes
    .replace(/[\s·・,，.\-–—!！?？'"''""|｜/]/g, "")
    .trim();
}

/** Cluster key = normalized name + coordinate (~11m). Same-name listings at the same spot (different floors, stale dupes) collapse; genuinely different branches (different coords) stay separate. */
function clusterKey(p: Place): string {
  return `${normalizeName(p.name)}@${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
}

/** How "complete" a listing is — used to keep the richest of a duplicate cluster (has rating, reviews, photo). */
function infoScore(p: Place): number {
  return (p.rating != null ? 2 : 0) + ((p.reviewCount ?? 0) > 0 ? 1 : 0) + (p.photoName ? 1 : 0) + (p.reviewCount ?? 0) / 1e6;
}

/** Merge `incoming` into `acc`, de-duplicating by cluster and keeping the richest listing (but never losing a native name). */
function mergePlaces(acc: Place[], incoming: Place[]): void {
  const index = new Map<string, number>();
  acc.forEach((p, i) => index.set(clusterKey(p), i));
  for (const p of incoming) {
    const key = clusterKey(p);
    const at = index.get(key);
    if (at === undefined) {
      index.set(key, acc.length);
      acc.push(p);
      continue;
    }
    const winner = infoScore(p) > infoScore(acc[at]) ? { ...p } : { ...acc[at] };
    winner.nativeName = acc[at].nativeName ?? p.nativeName; // don't lose a native name during merge
    acc[at] = winner;
  }
}

function googlePlaceToPlace(p: GooglePlaceResult, nativeText?: string): Place {
  const category = p.primaryType ?? "Place";
  const { color, icon } = styleForCategory(category, p.id);
  const name = p.displayName?.text ?? "이름 미확인 장소";
  // Only attach a native name when it's meaningfully different from the
  // Korean one (otherwise "우오신 (우오신)").
  const nativeName = nativeText && normalizeName(nativeText) !== normalizeName(name) ? nativeText : undefined;
  return {
    id: p.id,
    placeId: p.id,
    name,
    nativeName,
    category,
    color,
    lat: p.location?.latitude ?? 0,
    lng: p.location?.longitude ?? 0,
    rating: p.rating,
    reviewCount: p.userRatingCount,
    priceLevel: p.priceLevel ? PRICE_LEVEL_MAP[p.priceLevel] : undefined,
    address: p.formattedAddress,
    photoName: p.photos?.[0]?.name,
    googleMapsUri: p.googleMapsUri,
    icon,
  };
}

/**
 * place_id 단건 조회 — 지도에 원래 찍힌 POI 아이콘을 클릭하면 Google Maps
 * JS SDK가 place_id를 바로 주는데(이름은 지도 언어 그대로라 신뢰하지
 * 않는다), 그동안은 이걸 조회할 방법이 이 라우트에 없어(q만 지원) 클릭
 * 이벤트가 준 영문 이름과 좌표만 그대로 보여줬다(작업지시서 2026-09-09
 * "계획 탭 지도에서 장소 정보가 좌표만 나옵니다" §2/§3). searchText 대신
 * 단건 GET(`places/{id}`)이라 결과가 하나뿐이고, 지역 판별(Kakao vs
 * Google)도 필요 없다 — place_id 자체가 Google 전용이라 항상 이 경로다.
 */
export async function searchByPlaceId(placeId: string): Promise<{ places: Place[]; source: PlaceSearchSource }> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!apiKey) return { places: [], source: "mock" };
  const guarded = await chooseGuardedMask("details", "id,displayName,formattedAddress,location,rating,userRatingCount,priceLevel,primaryType,photos,googleMapsUri");
  if (!guarded) return { places: [], source: "mock" };
  const res = await fetch(`https://places.googleapis.com/v1/places/${placeId}`, {
    headers: {
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": guarded.mask,
      "Accept-Language": "ko", // 한글 이름/주소 — /api/places/details와 같은 관례
    },
    cache: "no-store",
  });
  await settleGuarded(guarded, res.status);
  if (!res.ok) {
    console.error("[places/search] place-id lookup error:", res.status, res.statusText, await res.text());
    return { places: [], source: "mock" };
  }
  const data = (await res.json()) as GooglePlaceResult;
  if (!data.id) return { places: [], source: "mock" }; // 존재하지 않는/철회된 place_id
  return { places: [googlePlaceToPlace(data)], source: "google" };
}

interface KakaoLocalDocument {
  id: string;
  place_name: string;
  category_group_name?: string;
  /** Kakao's short category code (AT4=관광명소, SW8=지하철역, FD6=음식점, AG2=중개업소, …) — used for relevance re-ranking, see src/lib/kakaoRelevance.ts. Distinct from category_group_name (the Korean label) and empty for businesses outside Kakao's defined groups. */
  category_group_code?: string;
  address_name?: string;
  road_address_name?: string;
  x: string;
  y: string;
}

/** One Kakao Local keyword call; `at` anchors it to a coordinate + radius ("근처" searches). size=15 is Kakao's per-page max. */
async function kakaoKeyword(
  query: string,
  apiKey: string,
  at?: { x: string; y: string },
  page = 1,
): Promise<KakaoLocalDocument[] | null> {
  const params = new URLSearchParams({ query, size: "15", page: String(page) });
  if (at) {
    params.set("x", at.x);
    params.set("y", at.y);
    params.set("radius", String(NEAR_RADIUS_M));
    params.set("sort", "distance");
  }
  const res = await fetch(`https://dapi.kakao.com/v2/local/search/keyword.json?${params.toString()}`, {
    cache: "no-store",
    headers: { Authorization: `KakaoAK ${apiKey}` },
  });
  console.log("[places/search] Kakao response status:", res.status);
  if (!res.ok) {
    console.error("[places/search] Kakao API error:", res.status, res.statusText, await res.text());
    return null;
  }
  const data = (await res.json()) as { documents?: KakaoLocalDocument[] };
  return data.documents ?? [];
}

// Kakao's per-call size cap (15) is too thin for a paginated list — fetch
// this many pages in parallel (up to KAKAO_PAGES * 15 results) so the
// client has enough to page through, matching the ~60-result cap used on
// the Google/international side.
const KAKAO_PAGES = 4;
async function kakaoKeywordAll(query: string, apiKey: string): Promise<KakaoLocalDocument[] | null> {
  const pages = await Promise.all(Array.from({ length: KAKAO_PAGES }, (_, i) => kakaoKeyword(query, apiKey, undefined, i + 1)));
  if (pages[0] === null) return null;
  const merged: KakaoLocalDocument[] = [];
  const seen = new Set<string>();
  for (const p of pages) {
    if (!p) continue;
    for (const d of p) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      merged.push(d);
    }
  }
  return merged;
}

async function searchDomestic(
  query: string,
  near?: { landmark: string; want: string } | null,
  userLocation?: { lat: number; lng: number } | null,
  /** Set only on a "더 보기" continuation request — Kakao's own index is
   * already fully fetched by kakaoKeywordAll, so a continuation just
   * carries on the Google side (which is where "더 보기" actually finds
   * something new) instead of re-running Kakao. */
  pageToken?: string,
): Promise<{ places: Place[]; source: PlaceSearchSource; nextPageToken?: string }> {
  const apiKey = process.env.KAKAO_REST_API_KEY;
  if (pageToken) {
    const page = await domesticGoogleFallback(query, pageToken);
    return { places: page.places, source: "google", nextPageToken: page.nextPageToken };
  }
  // 국내 스코프인데 검색어(카테고리 단어 제외)가 알려진 해외 지명과
  // 완전히 일치하면 Kakao 리터럴 검색을 아예 건너뛴다 — Kakao Local
  // 키워드 검색은 문자열 그대로 매칭이라 "도쿄 숙소"처럼 검색해도
  // "도쿄"라는 이름의 국내 상호(모텔·이자카야 등)를 그대로 돌려준다
  // (작업지시서 2026-08-24, "숙소 CTA 제보 4건 진단" 4항 — 재현은
  // 못 했지만 코드 경로 자체는 이 파일에서 실제로 확인됨). "전체 일치"만
  // 보는 이유는 "도쿄라멘"처럼 도쿄를 이름에 쓰는 실제 국내 브랜드까지
  // 부분 문자열로 걸러내는 오탐을 피하기 위함 — "내 주변순"/"X 근처 Y"는
  // 애초에 지명 단독 질의가 아니라 대상 밖이라 여기서 걸지 않는다.
  if (!userLocation && !near && OVERSEAS_LOCALITY_NAMES.has(toLocalityBase(query))) {
    return { places: [], source: "kakao" };
  }
  console.log("[places/search] Using Kakao API Key:", apiKey ? "Set" : "Missing");
  if (apiKey) {
    // "내 주변순" — the browser's Geolocation API already resolved a
    // coordinate, so bias directly on it instead of geocoding a landmark.
    if (userLocation) {
      const at = { x: String(userLocation.lng), y: String(userLocation.lat) };
      const nearby = await kakaoKeyword(query || "맛집", apiKey, at);
      if (nearby && nearby.length > 0) return { places: nearby.map(kakaoDocToPlace), source: "kakao" };
      if (!query) return { places: [], source: "kakao" };
    }
    // "X 근처 Y" — resolve the landmark first, then keyword-search Y sorted
    // by distance within a radius of it (Kakao supports x/y/radius natively).
    if (near) {
      const landmarkDocs = await kakaoKeyword(near.landmark, apiKey);
      const anchor = landmarkDocs?.[0];
      if (anchor) {
        const want = near.want || "맛집";
        const nearby = await kakaoKeyword(want, apiKey, { x: anchor.x, y: anchor.y });
        const filtered = (nearby ?? []).filter((d) => d.id !== anchor.id);
        if (filtered.length > 0) return { places: filtered.map(kakaoDocToPlace), source: "kakao" };
      }
    }
    let docs = await kakaoKeywordAll(query, apiKey);
    if (docs !== null) {
      // A bare locality/landmark name with no category word ("노량진") only
      // literal-matches the handful of businesses whose NAME contains that
      // string (e.g. 사육신묘) — every ordinary restaurant/cafe/attraction
      // in the area is invisible to Kakao's keyword search since "노량진"
      // isn't in their name. Fan out into "{query} 맛집/카페/관광명소/…" and
      // merge whatever that turns up, mirroring the international
      // bare-locality fan-out (toLocalityBase + augLabels) above.
      if (docs.length <= THIN_RESULT_THRESHOLD && !hasCategoryWord(query)) {
        const fanoutPages = await Promise.all(
          DOMESTIC_FANOUT_LABELS.map((lbl) => kakaoKeyword(`${query} ${lbl}`, apiKey)),
        );
        const seen = new Set(docs.map((d) => d.id));
        const merged = [...docs];
        for (const page of fanoutPages) {
          if (!page) continue;
          for (const d of page) {
            if (seen.has(d.id)) continue;
            seen.add(d.id);
            merged.push(d);
          }
        }
        docs = merged;
      }
      if (docs.length > 0) {
        // 문자열 매칭이라 "경복궁" 검색에 부동산중개·음식점 상호가 실제
        // 경복궁(관광명소)보다 앞서는 문제(코스 세부설정의 시작/종료
        // 위치 검색에서 발견) — 이름 완전/접두 일치와 카테고리 등급으로
        // 재정렬. "우래옥"처럼 진짜 상호명 검색은 이름 일치가 먼저 걸려
        // 그대로 1위를 유지한다.
        const kakaoPlaces = sortKakaoByRelevance(docs, query).map(kakaoDocToPlace);
        // Kakao Local's keyword search is literal token matching, not the
        // review-driven ranking Kakao Map's own app uses — broad "지역
        // 맛집" queries can come back thin (a dozen hits, sometimes landing
        // exactly at the threshold) even in areas with far more real
        // listings. Top up anything at or under a full page with Google
        // Places instead of only falling back on a hard zero.
        if (kakaoPlaces.length <= THIN_RESULT_THRESHOLD) {
          const googleFallback = await domesticGoogleFallback(query);
          if (googleFallback.places.length > 0) mergePlaces(kakaoPlaces, googleFallback.places);
          return { places: kakaoPlaces, source: "kakao", nextPageToken: googleFallback.nextPageToken };
        }
        return { places: kakaoPlaces, source: "kakao" };
      }
      // Kakao Local doesn't index every small domestic business (independent
      // pensions/카라반 등) — a genuine zero-hit result is worth one extra
      // Google Places lookup before giving up, since Google's listing
      // coverage and Kakao's don't fully overlap.
      const googleFallback = await domesticGoogleFallback(query);
      if (googleFallback.places.length > 0) return { places: googleFallback.places, source: "google", nextPageToken: googleFallback.nextPageToken };
      return { places: [], source: "kakao" };
    }
  }
  return { places: filterByName(DOMESTIC_PLACES, query), source: "mock" };
}

/**
 * Best-effort Google Places lookup backing the domestic search's Google
 * fallback/top-up AND its "더 보기" continuation. Kept separate from
 * callGoogleSearchText (which every other call site in this file uses) so
 * that if Google's `pageToken` continuation ever turns out unsupported or
 * behaves unexpectedly, the blast radius is this one function — the
 * "더 보기" button just quietly stops offering more instead of anything
 * regressing. Never throws — falls back to no results either way.
 */
async function domesticGoogleFallback(query: string, pageToken?: string): Promise<{ places: Place[]; nextPageToken?: string }> {
  const googleApiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!googleApiKey) return { places: [] };
  const page = await fetchGooglePlacesPage(
    googleApiKey,
    pageToken ? { pageToken } : { textQuery: query, maxResultCount: 20, languageCode: "ko" },
  );
  if (!page) return { places: [] };
  return { places: page.places.map((p) => googlePlaceToPlace(p)), nextPageToken: page.nextPageToken };
}

/** Raw `places:searchText` fetch used for a fresh query or a `pageToken` continuation — returns null on a non-ok response. */
async function fetchGooglePlacesPage(apiKey: string, body: Record<string, unknown>): Promise<{ places: GooglePlaceResult[]; nextPageToken?: string } | null> {
  const guarded = await chooseGuardedMask("text", "places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.priceLevel,places.primaryType,places.photos,places.googleMapsUri,nextPageToken");
  if (!guarded) {
    markSearchLimited();
    return null;
  }
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": guarded.mask,
    },
    body: JSON.stringify(body),
  });
  await settleGuarded(guarded, res.status);
  if (!res.ok) {
    console.error("[places/search] Google searchText page error:", res.status, res.statusText, await res.text());
    return null;
  }
  const data = (await res.json()) as { places?: GooglePlaceResult[]; nextPageToken?: string };
  return { places: data.places ?? [], nextPageToken: data.nextPageToken };
}

function kakaoDocToPlace(d: KakaoLocalDocument): Place {
  const category = d.category_group_name?.split(" > ").pop() || "Place";
  const { color, icon } = styleForCategory(category, d.id);
  return {
    id: d.id,
    placeId: d.id,
    name: d.place_name,
    category,
    color,
    lat: Number(d.y),
    lng: Number(d.x),
    address: d.road_address_name || d.address_name,
    icon,
  };
}

function filterByName(places: Place[], query: string): Place[] {
  const q = query.toLowerCase();
  return places.filter((p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q));
}
