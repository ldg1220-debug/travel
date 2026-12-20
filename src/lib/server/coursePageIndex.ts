import { PLACES_CONTENT_TTL_MS } from "./placesRetention";
import { pool } from "./db";
import { briefCacheKey, COURSE_ALGO_VERSION, isFreshBriefPayload, isSupportedRegion, normalizeBriefPayload, resolveScope, STALE_BRIEF_MAX_AGE_MS, type CourseBrief, type CourseDays } from "./courseBrief";
import { judgeCourseBrief } from "./coursePageGate";
import { flatRegions, styleForRegion } from "@/lib/discoverData";
import { pickRepresentativeSpotObjects } from "@/lib/coursePages";
import { hasHangul } from "@/lib/placeDisplayName";
import { applyDisplayNamesStale, displaySpot, resolveKoreanNames } from "./placeDisplayNames";
import { regionTypicalDays, typicalDayRank } from "@/lib/regionTypicalDays";
import { isIndexedCourse } from "@/lib/indexedCourses";

/**
 * "크론이 200 확인한 코스 조합" 목록 — 작업지시서 2026-10-08 "코스 페이지가 전부 404입니다" §2.
 * 사이트맵과 코스 페이지 내부 링크가 같은 목록을 쓴다. 빌드 때 전부 호출하지 않고, 이미 최종 브리프
 * 캐시(place_candidate_cache, 키 `content-brief:…:v{COURSE_ALGO_VERSION}`)에 들어 있는 것만 본다 —
 * 브리프는 isCacheableBrief(= API 200 기준)를 통과한 것만 캐시에 쓰이고, 거기에 페이지 기준(judgeCourseBrief)
 * 을 한 번 더 건다. 422 조합은 캐시에 없어 자연히 빠진다. lastmod는 브리프 생성 시각(created_at).
 *
 * 한계: 크론이 하루 1회·12건(Hobby 플랜)이라 목록은 며칠에 걸쳐 자란다. 캐시 TTL(26시간)이 지난 브리프 행은 요약(info)에 쓰지 않고,
 * "한 번 200을 확인한 조합"은 course-sitemap 기록(지역·일수만, 30일)으로 남긴다(페이지는 요청 시 다시 만들 수 있다).
 */
export interface ConfirmedCoursePage {
  region: string;
  days: CourseDays;
  lastModified: Date;
  /** 허브 카드용 요약 — 현재 버전 브리프 캐시에서 판정한 조합에만 있다(버전 무관 기록만 있는 조합은 링크만). */
  info?: { spotCount: number; totalDistanceKm: number | null; imageUrl: string | null; reps: string[] };
}

// 작업지시서 2026-10-14 "Google Places 데이터 보관 기간 점검" — 브리프 행(이름·평점)은 26시간만 쓴다(원래 14일). 그보다 오래된 조합은 아래 course-sitemap 기록(지역·일수만)으로 목록에만 남는다.
const MEMO_TTL_MS = 10 * 60 * 1000;
let memo: { at: number; value: ConfirmedCoursePage[] } | null = null;

/** 사이트맵·내부 링크가 쓰는 확인된 조합 — 10분 메모(요청마다 수백 행 payload를 읽지 않는다). DB 장애면 빈 목록. */
export async function fetchConfirmedCoursePages(): Promise<ConfirmedCoursePage[]> {
  if (memo && Date.now() - memo.at < MEMO_TTL_MS) return memo.value;
  try {
    // payload 전체 대신 판정에 필요한 필드만 SQL에서 뽑는다(spots 각 항목의 name·category·order·beach).
    const result = await pool.query<{ region: string | null; days: string | null; created_at: Date; spots: unknown; totalDistanceKm: string | null; imageUrl: string | null }>(
      `select payload->>'region' as region, payload->>'days' as days, created_at,
              (select coalesce(jsonb_agg(jsonb_build_object('name', s->'name', 'category', s->'category', 'order', s->'order', 'beach', s->'beach', 'lodging', s->'lodging', 'placeId', s->'placeId')), '[]'::jsonb)
                 from jsonb_array_elements(case when jsonb_typeof(payload->'spots') = 'array' then payload->'spots' else '[]'::jsonb end) s) as spots,
              payload->>'totalDistanceKm' as "totalDistanceKm", payload->>'imageUrl' as "imageUrl"
         from place_candidate_cache
        where cache_key like $1 and created_at > now() - ($2 || ' milliseconds')::interval`,
      [`content-brief:%:v${COURSE_ALGO_VERSION}`, String(PLACES_CONTENT_TTL_MS)],
    );
    const value: ConfirmedCoursePage[] = [];
    const repCandidates = new Map<ConfirmedCoursePage, CourseBrief["spots"]>();
    for (const row of result.rows) {
      const days = Number(row.days);
      if (!row.region || !Number.isInteger(days) || days < 1 || days > 7 || !Array.isArray(row.spots)) continue;
      if (!isIndexedCourse(row.region, days)) continue; // 색인 대상(indexedCourses.json)만 — 나머지는 noindex·요청 시 생성(2026-10-28)
      const spots = row.spots as CourseBrief["spots"];
      if (judgeCourseBrief({ spots }, row.region, days as CourseDays) != null) continue;
      const km = row.totalDistanceKm != null ? Number(row.totalDistanceKm) : null;
      const page: ConfirmedCoursePage = {
        region: row.region,
        days: days as CourseDays,
        lastModified: new Date(row.created_at),
        info: { spotCount: spots.length, totalDistanceKm: km != null && Number.isFinite(km) ? km : null, imageUrl: row.imageUrl || null, reps: [] },
      };
      // 대표 장소 후보(명소 카테고리만) — 한글 표기를 붙인 뒤 한글 이름만 2곳 고른다(작업지시서 2026-11-22 ①③).
      repCandidates.set(page, pickRepresentativeSpotObjects(spots, 6, { region: row.region }));
      value.push(page);
    }
    const ko = await resolveKoreanNames([...repCandidates.values()].flat().map((s) => ({ placeId: s.placeId ?? "", name: s.name })));
    for (const [page, cands] of repCandidates) {
      page.info!.reps = cands.map((c) => displaySpot(c, c.placeId ? ko.get(c.placeId) : undefined, page.region).name).filter(hasHangul).slice(0, 2);
    }
    // 버전과 무관한 기록(courseSitemapKey) — 캐시 버전이 올라가 위 목록이 비어도 사이트맵에서 빠지지 않는다.
    // 같은 (지역, 일수)는 더 최근 시각을 쓴다. 작업지시서 2026-10-08 "#300 검증" §3①.
    const recorded = await pool.query<{ region: string | null; days: string | null; created_at: Date }>(
      `select payload->>'region' as region, payload->>'days' as days, created_at
         from place_candidate_cache
        where cache_key like 'course-sitemap:%' and created_at > now() - interval '30 days'`,
    );
    const byKey = new Map(value.map((p) => [`${p.region}/${p.days}`, p]));
    for (const row of recorded.rows) {
      const days = Number(row.days);
      if (!row.region || !Number.isInteger(days) || days < 1 || days > 7 || !isIndexedCourse(row.region, days)) continue;
      const key = `${row.region}/${days}`;
      const at = new Date(row.created_at);
      const prev = byKey.get(key);
      if (!prev) byKey.set(key, { region: row.region, days: days as CourseDays, lastModified: at });
      else if (prev.lastModified < at) byKey.set(key, { ...prev, lastModified: at }); // 요약(info)은 유지
    }
    // 2026-12-21 — 26시간 안 브리프가 없어 info 가 빠진 색인 코스는 코스 페이지와 같은 기준의 저장본(72시간)으로 카드 요약만 채운다.
    // 새 Google·LLM 호출 없음(읽기 전용 표시 이름). lastModified 는 그대로 둔다(사이트맵 불변).
    const missing = [...byKey.entries()].filter(([, p]) => !p.info);
    const filled = await Promise.all(missing.map(([, p]) => staleInfoFor(p.region, p.days)));
    missing.forEach(([key, p], i) => {
      if (filled[i]) byKey.set(key, { ...p, info: filled[i]! });
    });
    const merged = [...byKey.values()];
    memo = { at: Date.now(), value: merged };
    return merged;
  } catch (err) {
    console.error("[course-index] failed to load confirmed course pages:", err);
    return [];
  }
}

/**
 * 72시간(STALE_BRIEF_MAX_AGE_MS) 안 저장본으로 만든 카드 요약 — 코스 페이지 stale 경로와 같은 기준(isFreshBriefPayload·judgeCourseBrief)이되,
 * 현재 알고리즘 버전 키만 읽는다(peekStaleBrief 는 옛 버전 행도 훑는다). 없거나 기준 미달이면 undefined. 새 Google·LLM 호출 없음.
 */
async function staleInfoFor(region: string, days: CourseDays): Promise<ConfirmedCoursePage["info"] | undefined> {
  try {
    if (!isSupportedRegion(region)) return undefined;
    const result = await pool.query<{ payload: CourseBrief }>(
      `select payload from place_candidate_cache where cache_key = $1 and created_at > now() - ($2 || ' milliseconds')::interval`,
      [briefCacheKey(resolveScope(region), region, days), String(STALE_BRIEF_MAX_AGE_MS)],
    );
    const raw = result.rows[0]?.payload;
    if (!raw || !isFreshBriefPayload(raw)) return undefined;
    const stale = normalizeBriefPayload(raw);
    if (judgeCourseBrief(stale, region, days) != null) return undefined;
    const named = await applyDisplayNamesStale({ spots: pickRepresentativeSpotObjects(stale.spots, 6, { region }), region });
    const reps = named.spots.map((s) => s.name).filter(hasHangul).slice(0, 2);
    const km = stale.totalDistanceKm != null ? Number(stale.totalDistanceKm) : null;
    return { spotCount: stale.spots.length, totalDistanceKm: km != null && Number.isFinite(km) ? km : null, imageUrl: stale.imageUrl || null, reps };
  } catch {
    return undefined;
  }
}

/** 테스트용 — 메모를 비운다. */
export function resetConfirmedCoursePagesMemo(): void {
  memo = null;
}

export interface RelatedCourseLinks {
  sameRegion: ConfirmedCoursePage[];
  sameCountry: ConfirmedCoursePage[];
  /** 다른 나라·광역의 확인된 코스(지역당 1개, 최대 4개) — 같은 나라 링크가 없는 단독 지역 페이지도 허브 밖으로 이어지게. */
  otherDestinations: ConfirmedCoursePage[];
}

/**
 * 내부 링크 — 같은 지역의 다른 일수(대표 일수 순), 같은 나라(국내는 같은 광역) 다른 지역(가능하면 같은 일수, 지역당 1개).
 * 확인된 조합(confirmed)만 건다 — 404가 될 수 있는 페이지로 링크하지 않는다. parentOf는 지역 → 나라/광역.
 */
export function pickRelatedCourseLinks(
  current: { region: string; days: CourseDays },
  confirmed: readonly ConfirmedCoursePage[],
  parentOf: (region: string) => string | undefined,
  limits = { sameRegion: 6, sameCountry: 6 },
  scopeOf: (region: string) => string | undefined = (r) => regionMeta(r)?.scope,
): RelatedCourseLinks {
  const sameRegion = confirmed.filter((p) => p.region === current.region && p.days !== current.days)
    .sort((a, b) => typicalDayRank(a.region, a.days) - typicalDayRank(b.region, b.days))
    .slice(0, limits.sameRegion);
  const parent = parentOf(current.region);
  const byRegion = new Map<string, ConfirmedCoursePage>();
  if (parent) {
    for (const p of confirmed) {
      if (p.region === current.region || parentOf(p.region) !== parent) continue;
      const prev = byRegion.get(p.region);
      // 같은 일수를 우선, 없으면 가장 가까운 일수
      if (!prev || Math.abs(p.days - current.days) < Math.abs(prev.days - current.days)) byRegion.set(p.region, p);
    }
  }
  const sameCountry = [...byRegion.values()].sort((a, b) => a.region.localeCompare(b.region, "ko")).slice(0, limits.sameCountry);
  const others = new Map<string, ConfirmedCoursePage>();
  for (const p of confirmed) {
    if (p.region === current.region || (parent && parentOf(p.region) === parent)) continue;
    const prev = others.get(p.region);
    if (!prev || Math.abs(p.days - current.days) < Math.abs(prev.days - current.days)) others.set(p.region, p);
  }
  // 같은 구분(국내↔국내, 해외↔해외)을 먼저, 그다음 다른 구분. 각 묶음은 가나다순에서 현재 지역 다음부터 이어서(회전) —
  // 모든 페이지가 같은 앞 4곳으로 몰리지 않게. 무작위 없음(빌드마다 같은 결과).
  const ownScope = scopeOf(current.region);
  const rotated = [...others.values()].sort((a, b) => a.region.localeCompare(b.region, "ko"));
  const start = rotated.findIndex((p) => p.region.localeCompare(current.region, "ko") > 0);
  const ordered = start > 0 ? [...rotated.slice(start), ...rotated.slice(0, start)] : rotated;
  const sameScope = ordered.filter((p) => scopeOf(p.region) === ownScope);
  const otherScope = ordered.filter((p) => scopeOf(p.region) !== ownScope);
  const otherDestinations = [...sameScope, ...otherScope].slice(0, 4);
  return { sameRegion, sameCountry, otherDestinations };
}

/**
 * 지역 허브용 링크 — 현재 지역의 대표 일수 코스를 기준으로 같은 나라(국내는 같은 광역) 다른 지역, 그 링크가 적으면(3개 미만) 다른 여행지.
 * 같은 지역 다른 일수는 허브 카드가 이미 보여주므로 뺀다. 확인된 조합만.
 */
export function pickRegionHubLinks(
  region: string,
  confirmed: readonly ConfirmedCoursePage[],
  parentOf: (region: string) => string | undefined,
  scopeOf?: (region: string) => string | undefined,
): { sameCountry: ConfirmedCoursePage[]; otherDestinations: ConfirmedCoursePage[] } {
  const own = confirmed.filter((p) => p.region === region).sort((a, b) => typicalDayRank(region, a.days) - typicalDayRank(region, b.days));
  if (own.length === 0) return { sameCountry: [], otherDestinations: [] };
  const { sameCountry, otherDestinations } = pickRelatedCourseLinks({ region, days: own[0].days }, confirmed, parentOf, undefined, scopeOf);
  return { sameCountry, otherDestinations: sameCountry.length < 3 ? otherDestinations : [] };
}

interface RegionMeta {
  parent: string;
  scope: "domestic" | "overseas";
  /** 해외만 — 나라 인기 순위(작을수록 인기). */
  popularity?: number;
}
let regionMetaMap: Map<string, RegionMeta> | null = null;
/** 지역 → 나라(해외)·광역(국내), 범위, 인기 순위. flatRegions 기준. */
export function regionMeta(region: string): RegionMeta | undefined {
  if (!regionMetaMap) {
    regionMetaMap = new Map();
    for (const scope of ["domestic", "overseas"] as const) for (const r of flatRegions(scope)) regionMetaMap.set(r.name, { parent: r.parent, scope, popularity: r.popularity });
  }
  const meta = regionMetaMap.get(region);
  if (meta) return meta;
  // flatRegions의 도시 이름이 아닌 지원 지역(서울·부산·제주·인천 같은 광역명 등)은 자기 자신을 묶음으로 삼는다 — 허브에서 빠지지 않게.
  return isSupportedRegion(region) ? { parent: region, scope: resolveScope(region) } : undefined;
}

/** 지역 → 나라(해외)·광역(국내). flatRegions의 parent. */
export function parentOfRegion(region: string): string | undefined {
  return regionMeta(region)?.parent;
}

// ------------------------------------------------------------------------------------------------
// 코스 허브 — 작업지시서 2026-10-12 "코스 페이지가 고아입니다" §2.

export interface HubRegion {
  region: string;
  pages: ConfirmedCoursePage[]; // 일수 오름차순
  reps: string[];
  imageUrl: string | null;
}
export interface HubGroup {
  scope: "domestic" | "overseas";
  parent: string;
  regions: HubRegion[];
}

/** 지역의 대표 일수 코스(지도가 있는 것 중 대표 순)의 지도 URL — 상세 페이지 og:image 와 같은 값. 없으면 null. */
export function pickRegionImageUrl(pages: readonly ConfirmedCoursePage[]): string | null {
  const withInfo = pages.filter((p) => p.info).sort((a, b) => typicalDayRank(a.region, a.days) - typicalDayRank(b.region, b.days));
  return withInfo.find((p) => p.info!.imageUrl)?.info!.imageUrl ?? null;
}

/** 확인된 조합을 범위(국내 → 해외) → 나라·광역 → 지역으로 묶는다. 같은 지역은 일수 오름차순, 해외는 인기 순위 → 이름 순. */
export function groupConfirmedForHub(confirmed: readonly ConfirmedCoursePage[]): HubGroup[] {
  const byRegion = new Map<string, ConfirmedCoursePage[]>();
  for (const p of confirmed) byRegion.set(p.region, [...(byRegion.get(p.region) ?? []), p]);
  const groups = new Map<string, HubGroup>();
  for (const [region, pages] of byRegion) {
    const meta = regionMeta(region);
    if (!meta) continue; // 목록에 없는 지역(별칭 등)은 허브에 올리지 않는다
    const sorted = [...pages].sort((a, b) => a.days - b.days);
    const withInfo = sorted.filter((p) => p.info).sort((a, b) => typicalDayRank(a.region, a.days) - typicalDayRank(b.region, b.days)); // 대표 일수 코스의 장소·지도를 카드에 쓴다
    const hubRegion: HubRegion = {
      region,
      pages: sorted,
      reps: withInfo.find((p) => p.info!.reps.length > 0)?.info!.reps ?? [],
      imageUrl: pickRegionImageUrl(sorted),
    };
    const key = `${meta.scope}:${meta.parent}`;
    const group = groups.get(key) ?? { scope: meta.scope, parent: meta.parent, regions: [] };
    group.regions.push(hubRegion);
    groups.set(key, group);
  }
  const popularityOf = (g: HubGroup) => regionMeta(g.regions[0].region)?.popularity ?? 99;
  return [...groups.values()]
    .map((g) => ({ ...g, regions: g.regions.sort((a, b) => a.region.localeCompare(b.region, "ko")) }))
    .sort((a, b) => (a.scope === b.scope ? 0 : a.scope === "domestic" ? -1 : 1) || popularityOf(a) - popularityOf(b) || a.parent.localeCompare(b.parent, "ko"));
}

/** 인기 코스 다양성 규칙(작업지시서 2026-10-13 "#309 검증") — 나라당 최대 3개 · 국내 최소 2개 · 해외 휴양지 최소 2개. */
const POPULAR_PER_COUNTRY_MAX = 3;
const POPULAR_MIN_DOMESTIC = 2;
const POPULAR_MIN_OVERSEAS_RESORT = 2;
const DOMESTIC_ROUND_RANK = 3.5; // 라운드로빈에서 해외 인기 상위 3개국 다음 차례

/**
 * 홈·탐색·코스 화면의 "인기 여행 코스" — 지역당 1개 — 그 지역의 대표 일수(앞쪽 우선) 조합이 확인된 지역만(없으면 카드 없음).
 * 나라(국내는 한 묶음) 라운드로빈 — 일본1 → 베트남1 → 태국1 → 국내1 → … — 로 나라당 최대 3개, 그중 국내 2개와
 * 해외 휴양지 2개는 (후보가 있으면) 반드시 넣는다. 확인된 조합만 건다(사이트맵과 같은 소스).
 */
export function pickPopularCourses(confirmed: readonly ConfirmedCoursePage[], limit = 12, opts: { /** 나라당 3개 상한을 풀어 확인된 지역을 모두 카드로 낸다(상한 `limit` 만 적용). */ allRegions?: boolean } = {}): ConfirmedCoursePage[] {
  const perCountryMax = opts.allRegions ? Number.POSITIVE_INFINITY : POPULAR_PER_COUNTRY_MAX;
  const pagesByRegion = new Map<string, ConfirmedCoursePage[]>();
  for (const p of confirmed) pagesByRegion.set(p.region, [...(pagesByRegion.get(p.region) ?? []), p]);
  interface Cand { page: ConfirmedCoursePage; group: string; groupRank: number; domestic: boolean; resort: boolean; count: number }
  const groups = new Map<string, Cand[]>();
  for (const [region, pages] of pagesByRegion) {
    const meta = regionMeta(region);
    if (!meta) continue;
    // 대표 일수 목록 앞쪽부터 처음 확인된 조합을 카드로 쓴다(1순위가 없으면 2·3순위). 목록 밖 일수(시드니/2박3일)나 해외 당일치기 카드는 만들지 않는다.
    let page: ConfirmedCoursePage | undefined;
    for (const d of regionTypicalDays(region)) { page = pages.find((p) => p.days === d); if (page) break; }
    if (!page) continue;
    const domestic = meta.scope === "domestic";
    const group = domestic ? "국내" : meta.parent;
    const cand: Cand = { page, group, groupRank: domestic ? DOMESTIC_ROUND_RANK : (meta.popularity ?? 50), domestic, resort: !domestic && styleForRegion(region) === "resort", count: pages.length };
    groups.set(group, [...(groups.get(group) ?? []), cand]);
  }
  const ordered = [...groups.entries()]
    .map(([name, cands]) => ({ name, rank: cands[0].groupRank, cands: cands.sort((a, b) => b.count - a.count || a.page.region.localeCompare(b.page.region, "ko")).slice(0, perCountryMax) }))
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, "ko"));
  // 라운드로빈 순서열
  const seq: Cand[] = [];
  const rounds = Math.max(0, ...ordered.map((g) => g.cands.length));
  for (let round = 0; round < Math.min(rounds, perCountryMax); round++) for (const g of ordered) if (g.cands[round]) seq.push(g.cands[round]);
  // 필수 몫(국내·해외 휴양지)을 먼저 확보하고 나머지는 라운드로빈 순서로 채운 뒤, 출력은 라운드로빈 순서로.
  const chosen = new Set<Cand>();
  for (const c of seq.filter((c) => c.domestic).slice(0, POPULAR_MIN_DOMESTIC)) chosen.add(c);
  for (const c of seq.filter((c) => c.resort).slice(0, POPULAR_MIN_OVERSEAS_RESORT)) chosen.add(c);
  for (const c of seq) if (chosen.size < limit) chosen.add(c);
  return seq.filter((c) => chosen.has(c)).slice(0, limit).map((c) => c.page);
}
