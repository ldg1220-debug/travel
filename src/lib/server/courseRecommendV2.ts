// src/lib/server/courseRecommendV2.ts
//
// "AI 추천 동선" v2 — Fable 검토를 반영한 역할 분리 파이프라인
// (LLM = 슬롯별 취향 큐레이션 / courseRoute.ts의 DP = 동선·반경·중복).
// v1(courseRecommend.ts + courseLlm.ts, 그리디+거리페널티)은 그대로 두고,
// process.env.COURSE_PIPELINE === "v2"일 때만 이 모듈을 탄다 — 두 파이프라인이
// 나란히 존재하는 동안 같은 도시/테마로 결과를 비교해보고, v2가 명확히
// 낫다고 판단되면 v1을 지우고 이 플래그도 없앤다(INTEGRATION.md 참고).
//
// ⚠️ 캐시는 프로세스 메모리 Map이다 — Vercel 서버리스에서는 요청마다 다른
// 인스턴스에 갈 수 있어(콜드스타트 포함) 리롤이 "코스를 찾을 수 없음"으로
// 실패할 수 있다. 지금은 v1/v2 직접 비교 테스트 용도라 감내 가능한
// 한계이지만, v2를 실사용자 트래픽에 흘리기 전에는 Postgres 등 진짜
// 영속 저장소로 옮겨야 한다(INTEGRATION.md도 "메모리 LRU 또는 Redis"로
// 대안을 열어둠 — 이 프로젝트엔 Redis가 없어 우선 메모리를 택함).

import { randomUUID } from "node:crypto";
import { hasHangulDisplayName, nonHangulRank } from "@/lib/mealNameRank";
import { pool } from "@/lib/server/db";
import { styleForCategory } from "@/lib/placeStyle";
import type { Place } from "@/lib/types";
import {
  THEME_SLOTS,
  THEME_LABELS,
  fetchSlotCandidates,
  sameShop,
  radiusKmFor,
  buildDynamicSlots,
  usesOverseasThemeSlots,
  OVERSEAS_THEME_SLOTS,
  filterLiveOverseasCandidates,
  filterOnsenTownCandidates,
  isOutsideRequestedCity,
  adaptSlotToPlace,
  dedupeSameTypePicks,
  isLargeFacility,
  filterHocanceCandidates,
  THEMEPARK_NONE_NOTICE,
  cuisineKeyword,
  type CourseTheme,
  type TravelRadius,
  type TravelMode,
  type RecommendSlot,
} from "./courseRecommend";
import {
  assembleRouteWithEscalation,
  dedupePoolsByBrand,
  resolveDuplicatePicks,
  resolveMealCuisineRepeat,
  rerollSlot,
  haversineKm,
  type RouteCandidate,
  type SlotPool,
} from "./courseRoute";
import {
  curateTaste,
  deterministicShortlistForSlot,
  deterministicTaste,
  expandShortlist,
  templateReason,
  type TasteCandidate,
  type TasteSlotInput,
} from "./courseTaste";

export type FinalStop = Place & { slotKey: string; slotLabel: string; hour: number; meal: boolean; reason?: string; /** 야경 명소(이름 사전 nightView) — 그날 마지막 명소로 둔다(작업지시서 2026-10-30). */ nightView?: boolean };

/** 15/30/60/120분/무제한 각각의 실제 km 반경 — radiusKmFor()를 그대로 계단으로 사용. 임의 값을 넣지 말 것(회귀 유발, 이전 리뷰에서 지적된 지점). mode별로 속도가 달라(radiusKmFor 참고) 매 요청 계산해야 해서 모듈 상수가 아니라 함수다. */
function radiusStepsKmFor(mode: TravelMode): (number | null)[] {
  return [15, 30, 60, 120, 0].map((m) => radiusKmFor(m as TravelRadius, mode));
}

/** 시작·종료 위치 고정(DP 앵커) 시 pools 배열 맨 앞/뒤에 붙이는 합성 레이어의 슬롯 키 — 후보가 정확히 1개뿐이라 DP가 "공짜로" 그 지점을 반드시 거치게 만든다(courseRoute.ts는 이 목적을 위해 전혀 손대지 않았다: 후보가 하나뿐인 레이어는 기존 인접-레이어 페널티 로직만으로 이미 고정점 역할을 한다). dedupePoolsByBrand/resolveDuplicatePicks 둘 다 이 키들을 절대 건드리지 않는다 — 사용자가 고른 시작·종료 장소를 "중복"이라고 지우거나 바꿔치기하면 안 되므로. */
const START_ANCHOR_KEY = "__start__";
const END_ANCHOR_KEY = "__end__";

/** LLM 프롬프트에 슬롯당 넣는 후보 수 — POOL_SIZE(10)보다 작게 잡아 토큰/응답시간을 줄인다. 리롤은 POOL_SIZE 전체를 그대로 쓰므로 영향 없음. */
const LLM_CANDIDATE_LIMIT = 6;

// 실측(서울/부산/강릉/오사카)에서 v1/v2 둘 다 LLM 큐레이션이 한 번도 안
// 타고 매번 결정론 폴백으로 떨어지는 게 확인됐다 — 날짜 스냅샷 없는
// "claude-haiku-4-5"는 존재하지 않는 모델 id라 매 호출이 즉시 실패(<1초)
// 하고 있었다(courseLlm.ts도 동일 문제, 같이 고침).
const MODEL = "claude-haiku-4-5-20251001";

async function callHaiku(prompt: string): Promise<string> {
  if (!process.env.LLM_API_KEY) throw new Error("no LLM_API_KEY");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.LLM_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL,
      // 실측(오사카)에서 해외 장소명(영문+현지어 혼용) 때문에 응답이 중간에
      // 잘려 unparseable JSON으로 폴백하는 게 확인됨 — 여유 있게 올림.
      max_tokens: 2560,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) {
    // v1의 curateCourseWithLlm과 같은 문제(실패가 조용히 폴백돼 로그에
    // 안 남음)를 반복하지 않도록 던지기 전에 상태코드+본문을 남긴다.
    const body = await res.text().catch(() => "");
    console.error(`[courseRecommendV2] anthropic ${res.status}: ${body}`);
    throw new Error(`anthropic ${res.status}`);
  }
  const data = (await res.json()) as { content?: { text?: string }[] };
  return data?.content?.[0]?.text ?? "";
}

function placeToTasteCandidate(p: Place): TasteCandidate {
  return { id: p.id, name: p.name, category: p.category, rating: p.rating ?? null, reviews: p.reviewCount ?? null };
}

/** A slot's full raw pool (not just its SHORTLIST_SIZE shortlist), taste-scored and sorted best-first — resolveDuplicatePicks' same-slot fallback draws from this when even the shortlist has no distinct option left. */
function scoredRawPool(raw: Place[], hangulFirstRegion?: string): RouteCandidate[] {
  return raw
    .map((p, i) => ({ p, taste: deterministicTaste(placeToTasteCandidate(p), i), rank: hangulFirstRegion !== undefined ? nonHangulRank(p, hangulFirstRegion) : 0 }))
    .sort((a, b) => a.rank - b.rank || b.taste - a.taste)
    .map(({ p, taste }) => ({ id: p.id, name: p.name, lat: p.lat, lng: p.lng, taste, reason: templateReason(placeToTasteCandidate(p)) }));
}

// ---------------------------------------------------------------- cache
//
// Postgres-backed (course_cache 테이블, schema.sql) — 원래는 프로세스 메모리
// Map이었는데, 실측(Vercel 프리뷰)에서 리롤 요청이 코스를 만든 것과 다른
// 서버리스 인스턴스로 가면(콜드스타트 포함) 매번 "코스를 찾을 수 없음"이
// 재현돼(이전 세션에서 만든 courseId로 리롤 8회 전부 실패) 옮겼다.

interface CachedSlot {
  slotKey: string;
  slotLabel: string;
  /** fetchSlotCandidates 원본 전체(최대 POOL_SIZE=10) — 최종 응답 조립(전체 Place 필드)과 리롤 보충(expandShortlist) 양쪽의 소스. */
  raw: Place[];
  /** LLM/결정론 취향 큐레이션 결과(최대 SHORTLIST_SIZE=3) — DP가 여기서만 고른다. 리롤로 확장되면 이 배열도 늘어난다. */
  shortlist: RouteCandidate[];
  /** 지금 이 슬롯에 실제로 확정돼 있는 후보(코스 생성 시 DP가 고른 것, 또는 이후 성공한 리롤 결과) — 이웃 슬롯을 리롤할 때 "직전/직후 스팟"으로 쓰인다. shownIds만으로는(과거에 보여줬다 리젝된 것까지 섞여 있어) 어떤 게 *지금* 확정본인지 알 수 없어 별도로 추적한다. */
  confirmed?: RouteCandidate;
}

/** 메모리에서 다루는 형태 — slots/slotDefs/shownIds가 Map/Set이라 나머지 코드(course.slots.get(...), course.shownIds.add(...))가 그대로 자연스럽다. */
interface CachedCourse {
  city: string;
  theme: CourseTheme;
  order: string[]; // 슬롯 순서(실제 사용된 THEME_SLOTS 또는 buildDynamicSlots 결과 순서) — 리롤 시 직전/직후 이웃을 찾는 데 씀. 앵커 키(__start__/__end__)는 절대 포함하지 않는다 — 아래 startAnchor/endAnchor가 그 역할을 대신한다.
  radiusStepIndex: number; // 실제 사용된(단계 확장된) 반경 인덱스
  /** 해외 실시간 코스(liveOverseasThemes)로 만든 코스인가 — 리롤 응답의 이름 정리 여부 판단용. 이전에 저장된 행엔 없을 수 있다. */
  liveOverseas?: boolean;
  mode: TravelMode; // 반경 단계를 다시 계산할 때(리롤 시) 필요 — radiusKmFor가 mode별로 다른 속도를 쓰므로 저장해둬야 한다.
  slots: Map<string, CachedSlot>;
  /** 이 코스를 만들 때 실제로 쓰인 슬롯 정의(라벨/시각/카테고리/식사여부) — 동적 슬롯(buildDynamicSlots)일 땐 THEME_SLOTS의 고정값과 다를 수 있어, 리롤 시 findSlot()으로 다시 찾지 않고 코스별로 그대로 들고 있는다. */
  slotDefs: Map<string, RecommendSlot>;
  /** 지금까지 이 코스에 등장한(확정 또는 리롤로 보여준) 모든 id — 중복 재추천 방지. */
  shownIds: Set<string>;
  /** 시작·종료 위치 고정(DP 핀) — 있으면 order[0]/order[last] 리롤 시 이웃(prev/next)으로 취급된다. 리롤 대상이 아니므로 slots 맵엔 안 넣는다. */
  startAnchor?: RouteCandidate;
  endAnchor?: RouteCandidate;
}

/** JSONB로 저장 가능한 형태 — Map/Set은 JSON.stringify로 안 살아남아 별도 직렬화가 필요하다. */
interface SerializedCachedCourse {
  city: string;
  theme: CourseTheme;
  order: string[];
  radiusStepIndex: number;
  mode: TravelMode;
  liveOverseas?: boolean;
  slots: Record<string, CachedSlot>;
  slotDefs: Record<string, RecommendSlot>;
  shownIds: string[];
  startAnchor?: RouteCandidate;
  endAnchor?: RouteCandidate;
}

function serializeCourse(course: CachedCourse): SerializedCachedCourse {
  return {
    city: course.city,
    theme: course.theme,
    order: course.order,
    radiusStepIndex: course.radiusStepIndex,
    mode: course.mode,
    liveOverseas: course.liveOverseas,
    slots: Object.fromEntries(course.slots),
    slotDefs: Object.fromEntries(course.slotDefs),
    shownIds: [...course.shownIds],
    startAnchor: course.startAnchor,
    endAnchor: course.endAnchor,
  };
}

function deserializeCourse(raw: SerializedCachedCourse): CachedCourse {
  return {
    city: raw.city,
    theme: raw.theme,
    order: raw.order,
    radiusStepIndex: raw.radiusStepIndex,
    // 이 코스 캐시 도입(v2) 이후 새로 추가된 필드라 이전에 저장된 행엔 없을
    // 수 있다 — TTL이 1시간이라 실질적으로는 거의 안 남지만, undefined로
    // radiusStepsKmFor(undefined)를 부르면 에러이므로 안전한 기본값을 둔다.
    mode: raw.mode ?? "car",
    liveOverseas: raw.liveOverseas,
    slots: new Map(Object.entries(raw.slots)),
    slotDefs: new Map(Object.entries(raw.slotDefs ?? {})),
    shownIds: new Set(raw.shownIds),
    startAnchor: raw.startAnchor,
    endAnchor: raw.endAnchor,
  };
}

const CACHE_TTL_MS = 60 * 60 * 1000; // 1시간

/**
 * 코스 생성 시 최초 저장은 물론, 리롤 성공 뒤 바뀐 상태(shownIds에 새 id
 * 추가, 해당 슬롯의 shortlist/confirmed 갱신)를 다시 써넣을 때도 이 함수를
 * 쓴다 — getCourse가 매번 새로 역직렬화한 객체를 돌려주므로(메모리 Map과
 * 달리 참조 공유가 안 됨), rerollSlotV2가 로컬에서 course를 mutate만 하고
 * 여기로 다시 저장하지 않으면 그 변경은 사라진다.
 */
async function rememberCourse(courseId: string, course: CachedCourse): Promise<void> {
  await pool.query(
    `insert into course_cache (id, payload) values ($1, $2)
     on conflict (id) do update set payload = excluded.payload`,
    [courseId, JSON.stringify(serializeCourse(course))],
  );
  // 별도 크론 없이(v2가 아직 실험 단계라 인프라를 더 늘리지 않으려) 쓰기
  // 경로에서 가끔(5%) 오래된 행을 청소한다 — created_at에 인덱스가 있어 싸다.
  if (Math.random() < 0.05) {
    pool.query(`delete from course_cache where created_at < now() - interval '1 hour'`).catch((err) => {
      console.error("[courseRecommendV2] cache cleanup failed:", err);
    });
  }
}

async function getCourse(courseId: string): Promise<CachedCourse | undefined> {
  const result = await pool.query<{ payload: SerializedCachedCourse; created_at: string }>(
    `select payload, created_at from course_cache where id = $1`,
    [courseId],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  if (Date.now() - new Date(row.created_at).getTime() > CACHE_TTL_MS) {
    pool.query(`delete from course_cache where id = $1`, [courseId]).catch(() => {});
    return undefined;
  }
  return deserializeCourse(row.payload);
}

function resolveIn(raw: Place[], id: string): RouteCandidate | undefined {
  const p = raw.find((x) => x.id === id);
  return p ? { id: p.id, name: p.name, lat: p.lat, lng: p.lng, taste: 0 } : undefined;
}

function toFinalStop(place: Place, slot: RecommendSlot, taste: RouteCandidate, adaptRegion?: string): FinalStop {
  // 해외 실시간 코스 — 폴백으로 칸 이름과 안 맞는 장소가 오면 칸 이름을 일반 이름으로(칸 이름을 끌어다 쓴 이유도 걷어냄).
  const { label, reason } = adaptRegion != null ? adaptSlotToPlace(place, slot, taste.reason, adaptRegion) : { label: slot.label, reason: taste.reason };
  return {
    ...place,
    slotKey: slot.key,
    slotLabel: label,
    hour: slot.hour,
    meal: Boolean(slot.meal),
    ...(reason ? { reason } : {}),
  };
}

/** 사용자가 직접 고른 시작/종료 장소(클라이언트가 PlacesSearchInput 등으로 이미 검색·확정한 실제 Place)를 DP 앵커 후보로 변환. */
function anchorToRouteCandidate(anchor: GenerateCourseAnchor): RouteCandidate {
  return { id: anchor.id, name: anchor.name, lat: anchor.lat, lng: anchor.lng, taste: 0 };
}

/** 앵커를 코스 응답의 bookend 스톱으로 변환 — RangeSelectPlaceModal.tsx의 수동 입력 장소와 같은 패턴(styleForCategory("Place", id))으로 색/아이콘을 부여한다. */
function anchorToFinalStop(anchor: RouteCandidate, slotKey: string, label: string, hour: number): FinalStop {
  const { color, icon } = styleForCategory("Place", anchor.id);
  return {
    id: anchor.id,
    placeId: anchor.id,
    name: anchor.name,
    category: "Place",
    color,
    icon,
    lat: anchor.lat,
    lng: anchor.lng,
    slotKey,
    slotLabel: label,
    hour: Math.min(23, Math.max(0, hour)),
    meal: false,
  };
}

// ---------------------------------------------------------------- generate

export interface GenerateResultV2 {
  courseId: string;
  course: FinalStop[];
  source: "llm-v2" | "deterministic-v2";
  theme: CourseTheme;
  /** 요청한 반경에서 못 찾아 단계를 넓혀 찾았을 때만 true. */
  radiusExpanded: boolean;
  /**
   * 이번 코스에서 이 슬롯 시간대엔 조건(품질 게이트·중복 제외·반경)에 맞는
   * 곳을 하나도 못 찾아 빈 채로 남은 슬롯들 — 실측(오사카 3박4일 다일정)
   * 에서 "12시 점심 다음이 바로 16시 카페"처럼 이유 없이 시간대가 비어
   * 보인다는 피드백을 반영, UI가 "이 시간대엔 조건에 맞는 곳을 못
   * 찾았어요" 안내를 띄울 수 있게 슬롯 정의를 그대로 넘긴다. 애초에
   * 시간 예산과 안 겹쳐 슬롯 목록에서 빠진 끼니(buildDynamicSlots)는
   * 여기 안 들어간다 — 그건 "못 찾음"이 아니라 "처음부터 대상이 아님".
   */
  emptySlots: { slotKey: string; slotLabel: string; hour: number }[];
  /** 고정 칸(검색 없는 안내 칸 — 파크 안 점심·체크인 휴식) — 시간순 타임라인에 끼워 보여준다. 없는 테마는 빈 배열. */
  fixedSlots: { slotKey: string; slotLabel: string; hour: number; note: string }[];
}

export interface GenerateCourseAnchor {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface GenerateCourseOptions {
  /** 스팟 간 이동 수단 — radiusKmFor의 속도 계수를 바꾼다. 기본 "car"(기존 동작 그대로). */
  mode?: TravelMode;
  /** 자정 기준 분. 시작·종료 둘 다 있어야 buildDynamicSlots()가 켜진다 — 하나만 오면 기존 고정 THEME_SLOTS로 폴백(둘 중 하나만 있는 시간 예산은 애매해서 안전하게 무시). */
  startMinutes?: number;
  endMinutes?: number;
  /** 시작·종료 위치 고정(DP 앵커). startAnchor와 endAnchor가 좌표까지 같으면(예: "숙소로 복귀") 자연히 순환 경로가 된다 — DP 자체엔 원형/직선을 구분하는 별도 코드가 없고, 마지막 실제 슬롯 → endAnchor 간 이동 페널티가 기존 인접-레이어 로직 그대로 적용되어 복귀 동선까지 최적화에 포함된다. */
  startAnchor?: GenerateCourseAnchor;
  endAnchor?: GenerateCourseAnchor;
  /** 다일정(멀티데이) — 이전 날짜에 이미 배정된 장소 id. 이번 날의 후보 풀에서 아예 제외해, 같은 여행에서 하루 걸러 같은 곳이 또 뽑히는 걸 막는다(generateMultiDayCourse 참고). 하루짜리 호출에선 항상 비어있다. */
  excludeIds?: Set<string>;
  /** 다일정 — 이전 날짜에 이미 쓰인 장소 이름들. id가 달라도(예: "규카츠 모토무라 난바 분점" vs "…도톤보리점") sameShop 기준으로 같은 브랜드면 이번 날 후보에서 아예 뺀다 — excludeIds(정확히 같은 장소)만으론 못 막는, 오사카 3박4일 실측에서 실제로 나온 "같은 브랜드가 날짜만 바뀌어 반복" 문제의 직접 대응. */
  excludeNames?: string[];
  /** 다일정 — 지금까지(이전 날짜들) 배정된 스팟들의 좌표 중심. 있으면 그 중심에 가까운 후보에 소폭 감점을 줘, 여러 날짜가 전부 같은 동네(예: 도톤보리)로 쏠리는 걸 완화한다. 완전한 지리 군집화는 아니고 스코어링 단계의 가벼운 넛지 — 자세한 트레이드오프는 clusterPenalty 주석 참고. */
  avoidCentroid?: { lat: number; lng: number };
  /** 다일정 — 이전 날짜에 이미 나온 음식 종류들(courseRecommend.ts의 cuisineKeyword로 추출, 예: "규카츠"). 같은 종류가 다시 뽑히면 소폭 감점만 준다(하드 제외 아님) — 브랜드는 달라도 같은 음식이 반복되는 걸 완화하되, 하드 제외로 후보 풀을 다시 좁히지는 않는다는 게 GitHub issue #157의 명시적 요구다. */
  avoidCuisines?: string[];
  /**
   * 다일정 — 0부터 시작하는 날짜 인덱스(1일차=0). 4차 실측(오사카
   * 3박4일)에서 확인된 원인: 슬롯별 raw 후보 풀이 도시+슬롯 키로
   * 캐시되므로 여러 날짜가 사실상 같은 고정 풀을 excludeIds/excludeNames로
   * 나눠 쓰는 구조라, 뒤쪽 날짜(3·4일차)에서 풀이 고갈돼 슬롯이 통째로
   * 빈다 — Day1·2는 정상, Day3·4에서만 발생한 패턴과 정확히 일치.
   * dayIndex >= WIDEN_POOL_FROM_DAY_INDEX부터 fetchSlotCandidates를
   * extraQuery(동의어 2차 검색 포함)로 호출해 겹치지만 다른 더 큰 풀을
   * 쓴다 — 비용 증가(추가 검색 요청)를 실제로 필요한 뒷날짜에만 국한.
   */
  dayIndex?: number;
  /**
   * 다일정 — 이 날짜가 여행 마지막 날이면서 실제 출발 지점(공항 등)이
   * 종료 앵커로 잡혀있을 때만 true (GitHub issue #156). 유니버설
   * 스튜디오 재팬 같은 대형 시설(courseRecommend.ts의 isLargeFacility)이
   * 이 날 후보에서 아예 빠진다 — 출발일엔 하루 종일 쓰는 시설이
   * 애초에 배치될 수 없으므로. 숙소로 돌아오기만 하는 중간 날짜(종료
   * 앵커=숙소)는 이 플래그를 안 켠다 — fetchMultiDayCourse가
   * `isLast && anchors.departure` 조건으로 계산해서 넘긴다.
   */
  excludeLargeFacilities?: boolean;
  /** 해외 색인 코스 — 식사 칸 후보에서 한글 표시 이름이 있는 쪽을 먼저(한글 후보가 2곳 이상이면 한글 없는 후보는 쇼트리스트에서 뺀다. 한글 후보가 없으면 그대로). region 은 대표 명소 한글 이름 판정용. 추가 호출 없음(작업지시서 2026-12-11). */
  preferHangulMeals?: { region: string };
  /** 진단용 — 식사 칸에서 받은 후보 전체(필터 전)를 담는다. 코스 구성에는 쓰지 않고 health nonHangulMealNoAlt 계산에만 쓴다. */
  collectMealCandidates?: Map<string, Place>;
  /**
   * LLM 취향 큐레이션(curateTaste, Anthropic 호출 1건당 실측 8~14초)을
   * 건너뛰고 결정론 큐레이션(deterministicShortlistForSlot, LLM 실패 시
   * 폴백과 동일한 경로)만 쓴다. courseBrief.ts가 다일정 콘텐츠 생성 시
   * 2일차부터 이 옵션을 켠다 — 작업지시서 2026-09-06 "PR #231 검증"에서
   * 해외 다일정이 날짜 수만큼 이 호출을 순차로 쌓아 지연이 누적되는 게
   * 확인됐고(스팟 후보 조회 자체는 candidateCacheKey가 애초에 scope:city:
   * slot 기준이라 dayIndex 무관하게 이미 캐시 공유 중이라 재조회가
   * 원인이 아니었다), LLM 호출 자체가 실제 병목이었다. 기본 UI(실시간
   * 사용자 요청)는 이 옵션을 쓰지 않아 기존 품질을 그대로 유지한다.
   */
  skipLlm?: boolean;
  /**
   * 작업지시서 2026-09-27 "Places API 비용 절감" A-6 — 이 날짜의 후보
   * 검색(fetchSlotCandidates → 라이브 검색) 중 하나라도 실패하면 호출된다.
   * 요청(코스 생성 1회) 스코프로 courseBrief.ts가 넘긴다 — 결과가
   * 비정상적으로 얇을 때 "그 지역 데이터가 원래 얇다"와 "API가 실패해서
   * 얇아졌다"를 구분해, 후자는 422(지원 안 함)가 아니라 503(잠시 후 재시도)
   * 으로 응답하기 위해서다. 프로세스 전역 상태를 쓰지 않는다 —
   * 서버리스 인스턴스마다 별개라 신뢰할 수 없다.
   */
  onCandidateFetchFailure?: (status: number) => void;
  /**
   * 작업지시서 2026-12-01 "AI 코스 해외 테마 정비" — AI 코스 만들기(recommend 라우트) 실시간 경로에서만 켠다. 색인 코스(courseBrief.ts)는 이 옵션을 넘기지 않아 결과가 그대로다.
   * 켜면(해외 요청에 한함): ① culture·foodie·healing·active 는 OVERSEAS_THEME_SLOTS 의 해외판 슬롯 ② 식당·카페 슬롯에서 한식당·한국 술집(식사 슬롯은 카페류도) 제외
   * ③ 같은 세부 유형 중복 교체 ④ 추천 이유 과장 표현 금지(프롬프트 + 검증). balanced·resort 와 국내는 변화 없음.
   */
  liveOverseasThemes?: boolean;
}

/** dayIndex가 이 값 이상이면 fetchSlotCandidates에 extraQuery(동의어 2차 검색)를 켠다 — 실측(오사카 3박4일)에서 정확히 3일차부터 슬롯 공백이 나 이 값으로 잡았다. */
const WIDEN_POOL_FROM_DAY_INDEX = 2;

// 이미 배정된 스팟들의 중심에서 이 반경(km) 안이면 감점, 밖이면 0 —
// 가까울수록 감점이 커진다(선형). "브랜드 중복"과 별개로, 같은 브랜드가
// 아니어도 도톤보리 반경 안 스팟들끼리는 서로 taste가 높아 계속 뽑히는
// 경향이 있어(관광지 밀집 지역일수록 평점 높은 곳이 몰림) 이 소프트
// 페널티로 완화한다. 기존 KM_PENALTY(0.35, 인접 스팟 간 이동거리
// 페널티)보다 세게 잡아야 체감이 되므로 km당 0.6 — 반경(3km) 안에서
// 최대 1.8점 감점, 취향점수 스케일(0~13, RANK_TASTE 최대 10)에서 결정을
// 뒤집을 만큼은 아니면서(그러면 진짜 좋은 곳도 다 배제됨) 순위를 밀어낼
// 정도로 조정.
const CLUSTER_AVOID_RADIUS_KM = 3;
const CLUSTER_PENALTY_PER_KM = 0.6;

function clusterPenalty(p: Place, avoidCentroid: { lat: number; lng: number } | undefined): number {
  if (!avoidCentroid || !p.lat || !p.lng) return 0;
  const d = haversineKm({ lat: p.lat, lng: p.lng }, avoidCentroid);
  if (d >= CLUSTER_AVOID_RADIUS_KM) return 0;
  return (CLUSTER_AVOID_RADIUS_KM - d) * CLUSTER_PENALTY_PER_KM;
}

// GitHub issue #157 — 하드 제외가 아니라 소폭 감점만. 브랜드 중복
// 억제(sameShop)와 달리 "같은 음식 종류"는 여행 중 몇 번 반복돼도
// 실제로는 크게 이상하지 않을 수 있어(예: 라멘을 두 번 먹는 건 흔함),
// 후보 풀을 다시 좁히는 하드 제외보다는 다른 조건이 비슷할 때 순위를
// 한 칸 밀어내는 정도가 적절하다는 게 이슈의 명시적 결론이다. clusterPenalty
// 최대치(1.8)보다 살짝 크게 잡아(2) "취향점수가 뚜렷이 높은 곳"까지
// 밀어내진 않게 했다.
const CUISINE_REPEAT_PENALTY = 2;

function cuisinePenalty(p: Place, avoidCuisines: string[] | undefined): number {
  if (!avoidCuisines || avoidCuisines.length === 0) return 0;
  const k = cuisineKeyword(p.name);
  return k && avoidCuisines.includes(k) ? CUISINE_REPEAT_PENALTY : 0;
}

export async function generateCourseV2(
  scope: "overseas" | "domestic",
  city: string,
  theme: CourseTheme,
  requestedRadius: TravelRadius,
  options: GenerateCourseOptions = {},
): Promise<GenerateResultV2 | { course: []; source: "mock"; theme: CourseTheme; /** 테마파크 테마에 하루 코스로 갈 테마파크가 없을 때만 — 클라이언트가 안내로 보여준다. */ notice?: string }> {
  const mode: TravelMode = options.mode ?? "car";
  const radiusStepsKm = radiusStepsKmFor(mode);

  // 시작·종료 시각이 둘 다 있으면 시간 예산 기반 동적 슬롯, 아니면(기본)
  // 기존 고정 THEME_SLOTS — buildDynamicSlots가 예산이 비정상적으로 짧아
  // 빈 배열을 돌려주는 경우도 마찬가지로 THEME_SLOTS 폴백.
  const overseasThemeSlots = usesOverseasThemeSlots(scope, theme, options.liveOverseasThemes);
  const liveOverseas = Boolean(options.liveOverseasThemes) && scope === "overseas";
  const dynamicSlots =
    options.startMinutes != null && options.endMinutes != null ? buildDynamicSlots(theme, options.startMinutes, options.endMinutes, overseasThemeSlots) : null;
  const allSlots = dynamicSlots && dynamicSlots.length > 0 ? dynamicSlots : (overseasThemeSlots ? OVERSEAS_THEME_SLOTS[theme] : undefined) ?? THEME_SLOTS[theme];
  // 고정 칸(fixedNote)은 검색·후보·DP 어디에도 안 들어간다 — 응답에 안내 칸으로만 붙는다.
  const slots = allSlots.filter((s) => s.fixedNote == null);
  const fixedSlots: GenerateResultV2["fixedSlots"] = allSlots
    .filter((s) => s.fixedNote != null)
    .map((s) => ({ slotKey: s.key, slotLabel: s.label, hour: s.hour, note: s.fixedNote as string }));

  // 1. 후보 수집 — v1과 동일한 fetchSlotCandidates(POOL_SIZE=20까지, 뒷날짜는
  // extraQuery로 더 큼). excludeIds(다일정에서 이전 날짜가 이미 쓴 정확히
  // 같은 장소)와 excludeNames(같은 브랜드의 다른 지점 — sameShop 기준)를
  // 여기서 바로 걸러내 이후 단계(LLM 큐레이션·DP)가 애초에 그 장소/브랜드를
  // 볼 일이 없게 한다.
  const widenPool = (options.dayIndex ?? 0) >= WIDEN_POOL_FROM_DAY_INDEX;
  const rawPools = await Promise.all(
    slots.map(async (slot) => {
      let raw = await fetchSlotCandidates(scope, city, slot, widenPool, options.onCandidateFetchFailure);
      if (options.excludeIds) raw = raw.filter((p) => !options.excludeIds!.has(p.id));
      if (options.excludeNames && options.excludeNames.length > 0) raw = raw.filter((p) => !options.excludeNames!.some((n) => sameShop(n, p.name)));
      // 출발일엔 테마파크 같은 대형 시설이 짧은 슬롯에 꽂히면 안 된다
      // (GitHub issue #156) — fetchMultiDayCourse가 마지막 날 + 실제
      // 출발 지점(공항 등)이 있을 때만 이 플래그를 켠다.
      if (options.excludeLargeFacilities) raw = raw.filter((p) => !isLargeFacility(p));
      // 해외 실시간 코스 — 한식당·한국 술집(·식사 슬롯의 카페)을 후보 단계에서 뺀다. 풀이 비면 그 칸은 아래 기존 빈 칸 처리.
      if (liveOverseas) raw = filterLiveOverseasCandidates(raw, slot);
      // 해외 실시간 코스 — 주소의 도시가 요청 도시와 다른 장소(도쿄 요청의 요코하마)는 반경 안이어도 뺀다. 이미 받은 주소만 쓴다.
      if (liveOverseas) raw = raw.filter((p) => !isOutsideRequestedCity(p, city));
      // 온천 거리 산책 칸 — 온천·족욕 단서 없는 공원·정원은 뺀다(후보가 없으면 그 칸은 아래 빈 칸 처리).
      if (liveOverseas && slot.key === "town") raw = filterOnsenTownCandidates(raw);
      // 테마파크 칸은 종일시설 판정(이름 사전 OR 테마파크 유형+리뷰 기준)을 통과한 곳만 — 수족관·동물원은 isLargeFacility 가 이미 제외한다.
      if (theme === "themepark" && slot.key === "park") raw = raw.filter((p) => isLargeFacility(p));
      // 호캉스 — 특정 호텔·리조트 이름은 코스 칸에 넣지 않는다.
      // 온천도 같다 — 료칸·호텔은 장소 후보에서 제외(당일 온천만).
      if (theme === "hocance" || theme === "onsen") raw = filterHocanceCandidates(raw);
      return { slot, raw };
    }),
  );
  if (theme === "themepark" && rawPools.find((p) => p.slot.key === "park")?.raw.length === 0) {
    return { course: [], source: "mock", theme, notice: THEMEPARK_NONE_NOTICE };
  }
  if (rawPools.every((p) => p.raw.length === 0)) {
    return { course: [], source: "mock", theme };
  }

  const rawBySlot = new Map(rawPools.map((p) => [p.slot.key, p.raw]));
  // 중복·같은 날 cuisine 정리가 쇼트리스트 밖(raw 풀)에서 대체 후보를 찾을 때도 식사 칸은 한글 표시 이름 후보부터.
  const mealSlotKeySet = new Set(slots.filter((s) => s.meal).map((s) => s.key));
  const scoredRawFor = (slotKey: string) => scoredRawPool(rawBySlot.get(slotKey) ?? [], options.preferHangulMeals && mealSlotKeySet.has(slotKey) ? options.preferHangulMeals.region : undefined);
  const resolve = (slotKey: string, id: string) => resolveIn(rawBySlot.get(slotKey) ?? [], id);

  // 2. LLM 취향 큐레이션(슬롯당 상위 3, 동선은 절대 고려 안 함) — 실패 시 전체 결정론 폴백.
  // 프롬프트엔 POOL_SIZE(10)개 전부가 아니라 자체 점수 상위 LLM_CANDIDATE_
  // LIMIT(6)개만 넣는다 — 실측에서 응답시간이 8~14초로 확인됐고, POOL_SIZE를
  // 6→10으로 올린 만큼(리롤 여유 확보 목적) 프롬프트도 같이 커져 있었다.
  // 나머지(리롤용 예비 후보)는 rawBySlot에 그대로 남아있어 리롤/
  // resolveDuplicatePicks 쪽 풍부함에는 영향 없다 — LLM 토큰 비용/응답
  // 시간만 줄이는 변경.
  // avoidCentroid가 있으면(다일정에서 이전 날짜들이 이미 배정한 스팟들의
  // 중심) 이 정렬 단계에서만 clusterPenalty를 반영한다 — LLM 프롬프트로
  // 나가는 후보 순서·구성과 LLM 실패 시 폴백(deterministicShortlistForSlot,
  // courseTaste.ts)이 둘 다 이 slot.candidates를 그대로 받아쓰므로, 여기
  // 한 곳만 고치면 두 경로 모두에 일관되게 적용된다.
  if (options.collectMealCandidates) {
    for (const { slot, raw } of rawPools) if (slot.meal) for (const p of raw) options.collectMealCandidates.set(p.id, p);
  }
  const tasteInputs: TasteSlotInput[] = rawPools.map(({ slot, raw }) => {
    const hangulFirst = options.preferHangulMeals && slot.meal ? options.preferHangulMeals.region : undefined;
    // 해외 식사 칸 — 한글 표시 이름 후보가 2곳 이상이면 한글 없는 후보(영문·한자만)는 쇼트리스트에서 뺀다(DP 가 거리로 영문을 고르는 것 방지). 1곳 이하면 순서만 앞으로.
    const hangulCount = hangulFirst !== undefined ? raw.filter((p) => hasHangulDisplayName(p, hangulFirst)).length : 0;
    const pool = hangulFirst !== undefined && hangulCount >= 2 ? raw.filter((p) => hasHangulDisplayName(p, hangulFirst)) : raw;
    return {
      slotKey: slot.key,
      slotLabel: `${slot.label} · ${String(slot.hour).padStart(2, "0")}:00`,
      candidates: pool
        .map((p, i) => ({
          c: placeToTasteCandidate(p),
          rank: hangulFirst !== undefined ? nonHangulRank(p, hangulFirst) : 0,
          taste: deterministicTaste(placeToTasteCandidate(p), i) - clusterPenalty(p, options.avoidCentroid) - cuisinePenalty(p, options.avoidCuisines),
        }))
        .sort((a, b) => a.rank - b.rank || b.taste - a.taste)
        .slice(0, LLM_CANDIDATE_LIMIT)
        .map(({ c }) => c),
    };
  });
  const llmShortlists = options.skipLlm
    ? null
    : await curateTaste(city, THEME_LABELS[theme], tasteInputs, resolve, callHaiku, { strictReasons: liveOverseas }).catch((err) => {
        console.error("[courseRecommendV2] curateTaste threw:", err);
        return null;
      });
  const shortlists = llmShortlists ?? tasteInputs.map((s) => deterministicShortlistForSlot(s, resolve));

  // 3. 브랜드 중복 사전 제거 — 앵커는 여기 절대 안 들어간다(브랜드 중복
  // 판정 대상이 아니다. 사용자가 고른 시작·종료 장소가 어느 슬롯 후보와
  // 이름이 겹친다고 해서 지워지거나 슬롯 쪽이 밀려나면 안 된다).
  const pools: SlotPool[] = dedupePoolsByBrand(shortlists, sameShop);

  // 3.5. 시작·종료 위치 고정 — pools 맨 앞/뒤에 후보 1개짜리 합성 레이어를
  // 붙인다. courseRoute.ts의 DP는 이 목적을 위해 전혀 수정하지 않았다:
  // 후보가 하나뿐인 레이어는 기존 인접-레이어 이동 페널티 로직만으로 이미
  // "반드시 이 지점을 거침" 제약이 된다(자세한 설계 근거는 START_ANCHOR_KEY
  // 주석 참고).
  const startAnchor = options.startAnchor ? anchorToRouteCandidate(options.startAnchor) : undefined;
  const endAnchor = options.endAnchor ? anchorToRouteCandidate(options.endAnchor) : undefined;
  const dpPools: SlotPool[] = [
    ...(startAnchor ? [{ slotKey: START_ANCHOR_KEY, candidates: [startAnchor] }] : []),
    ...pools,
    ...(endAnchor ? [{ slotKey: END_ANCHOR_KEY, candidates: [endAnchor] }] : []),
  ];

  // 4. DP 조립 + 반경 단계 확장(radiusKmFor() 환산값 그대로 사용).
  const requestedStepIndex = [15, 30, 60, 120, 0].indexOf(requestedRadius);
  const result = assembleRouteWithEscalation(dpPools, radiusStepsKm, requestedStepIndex === -1 ? 0 : requestedStepIndex);
  if (!result || result.picked.size === 0) {
    return { course: [], source: "mock", theme };
  }

  // 4.5. 슬롯 간 동일 장소 중복 배정 정리 — 실측(서울/부산/강릉/오사카)에서
  // "점심에 간 식당을 저녁에 또" 같은 사례가 실제로 발생해 추가한 사후
  // 검증. dedupePoolsByBrand의 "슬롯이 통째로 비면 최상위 1개는 되살리기"
  // 안전장치가 바로 이 중복을 만들 수 있는 원인이라, DP 결과를 최종
  // 확정하기 전에 한 번 더 슬롯 순서대로 훑어 정리한다.
  const dedupedPicked = resolveDuplicatePicks(
    slots.map((s) => s.key),
    result.picked,
    pools,
    scoredRawFor,
    sameShop,
  );

  // 4.6. 같은 날 점심·저녁 cuisine 중복 정리(GitHub issue #157 후속) —
  // cuisinePenalty는 이전 "날짜들"의 cuisine만 보고(avoidCuisines가
  // fetchMultiDayCourse에서 그 날 시작 전 스냅샷돼 넘어옴), 같은 날 안의
  // 점심·저녁은 이 한 번의 호출 안에서 서로를 모른 채 각자 스코어링된다
  // — 실측(오사카 3박4일)에서 Day 1 점심·저녁이 둘 다 규카츠(서로 다른
  // 브랜드라 sameShop 기반 resolveDuplicatePicks는 못 잡음)로 확인된
  // 원인. 이 한 번의 호출(=하루)이 다루는 식사 슬롯끼리만 비교하므로
  // cross-day 하드 제외처럼 후보 풀이 통째로 마르는 부작용은 없다.
  const mealSlotKeys = new Set(slots.filter((s) => s.meal).map((s) => s.key));
  const finalPicked = resolveMealCuisineRepeat(
    slots.map((s) => s.key),
    dedupedPicked,
    mealSlotKeys,
    pools,
    scoredRawFor,
    cuisineKeyword,
  );

  // 4.7. (해외 실시간 코스) 같은 세부 유형(전망대·미술관 …) 중복 교체 — 두 번째는 같은 슬롯의 다른 후보로. 앞 스톱에서 이번 코스가 실제로 쓴 반경 단계 안의 후보만.
  const usedStepKm = radiusStepsKm[result.usedStep] ?? null;
  const typeDedupedPicked = liveOverseas
    ? dedupeSameTypePicks(
        slots.map((s) => s.key),
        finalPicked,
        (slotKey, id) => rawBySlot.get(slotKey)?.find((p) => p.id === id)?.category,
        (slotKey) => [...(pools.find((p) => p.slotKey === slotKey)?.candidates ?? []), ...scoredRawPool(rawBySlot.get(slotKey) ?? [])],
        sameShop,
        (cand, prev) => usedStepKm == null || haversineKm({ lat: prev.lat, lng: prev.lng }, { lat: cand.lat, lng: cand.lng }) <= usedStepKm,
      )
    : finalPicked;

  // 5. 최종 응답 조립(v1과 같은 FinalStop 형태) + 리롤용 캐시 적재.
  const course: FinalStop[] = [];
  const shownIds = new Set<string>();
  const cachedSlots = new Map<string, CachedSlot>();
  const slotDefs = new Map<string, RecommendSlot>();

  // 시작 위치는 실제 슬롯보다 먼저 나오는 bookend — hour는 사용자가 준
  // 시작 시각(있으면)을, 없으면 첫 실제 스톱 시각을 그대로 써 시간순
  // 표시가 어색해지지 않게 한다.
  if (startAnchor) {
    const hour = options.startMinutes != null ? Math.round(options.startMinutes / 60) : slots[0]?.hour ?? 9;
    course.push(anchorToFinalStop(startAnchor, START_ANCHOR_KEY, "출발지", hour));
    shownIds.add(startAnchor.id);
  }

  const emptySlots: GenerateResultV2["emptySlots"] = [];
  for (const { slot, raw } of rawPools) {
    const picked = typeDedupedPicked.get(slot.key);
    // "pool" 이름은 위쪽에서 이미 Postgres pool import로 쓰고 있어(파일
    // 최상단 import { pool } from "@/lib/server/db") 겹치지 않게 slotPool로.
    const slotPool = pools.find((p) => p.slotKey === slot.key);
    cachedSlots.set(slot.key, { slotKey: slot.key, slotLabel: slot.label, raw, shortlist: slotPool?.candidates ?? [], confirmed: picked });
    slotDefs.set(slot.key, slot);
    const place = picked ? raw.find((p) => p.id === picked.id) : undefined;
    if (!picked || !place) {
      emptySlots.push({ slotKey: slot.key, slotLabel: slot.label, hour: slot.hour });
      continue;
    }
    course.push(toFinalStop(place, slot, picked, liveOverseas ? city : undefined));
    shownIds.add(picked.id);
  }

  if (endAnchor) {
    const hour = options.endMinutes != null ? Math.round(options.endMinutes / 60) : slots[slots.length - 1]?.hour ?? 21;
    course.push(anchorToFinalStop(endAnchor, END_ANCHOR_KEY, "도착지", hour));
    shownIds.add(endAnchor.id);
  }

  const courseId = randomUUID();
  await rememberCourse(courseId, {
    city,
    theme,
    order: slots.map((s) => s.key),
    radiusStepIndex: result.usedStep,
    mode,
    liveOverseas,
    slots: cachedSlots,
    slotDefs,
    shownIds,
    startAnchor,
    endAnchor,
  });

  return {
    courseId,
    course,
    source: llmShortlists ? "llm-v2" : "deterministic-v2",
    theme,
    radiusExpanded: result.usedStep > (requestedStepIndex === -1 ? 0 : requestedStepIndex),
    emptySlots,
    fixedSlots,
  };
}

// ---------------------------------------------------------------- reroll

export interface RerollResultV2 {
  stop: FinalStop | null;
  /** "shortlist" = 캐시된 쇼트리스트에서 바로 찾음. "expanded" = 쇼트리스트가 고갈돼 같은 슬롯의 남은 raw 후보로 보충한 뒤 찾음(추가 API 호출 없음). 코스 생성 시 그 슬롯이 LLM/결정론 중 어느 쪽이었는지는 여기선 구분하지 않는다 — 로깅용 메타 이상의 의미는 없음. */
  source: "shortlist" | "expanded" | "course-not-found" | "exhausted";
}

/**
 * 한 슬롯 리롤. 캐시된 쇼트리스트에서 먼저 시도하고, 고갈됐으면
 * 같은 슬롯의 원본 raw 풀(fetchSlotCandidates가 이미 받아온 나머지
 * 후보들)로 expandShortlist() 보충 후 재시도 — 이 단계는 추가 API
 * 호출이 없다(POOL_SIZE=6개 중 처음에 안 쓰인 나머지). 그래도 없으면
 * "exhausted".
 */
export async function rerollSlotV2(courseId: string, slotKey: string, extraExcludeIds?: Set<string>): Promise<RerollResultV2> {
  const course = await getCourse(courseId);
  if (!course) return { stop: null, source: "course-not-found" };

  // findSlot(THEME_SLOTS 고정값)이 아니라 이 코스 생성 시 실제로 쓰인
  // slotDefs에서 찾는다 — 동적 슬롯(buildDynamicSlots)이었다면 hour 등이
  // THEME_SLOTS의 고정값과 다를 수 있어, 코스별로 저장해둔 정의를 그대로
  // 써야 리롤 결과의 시각 표시가 원래 코스와 어긋나지 않는다.
  const slot = course.slotDefs.get(slotKey);
  const cachedSlot = course.slots.get(slotKey);
  if (!slot || !cachedSlot) return { stop: null, source: "course-not-found" };

  // course.shownIds는 이 코스(하루)만 안다 — 다일정(멀티데이) 호출은
  // 다른 날짜가 이미 쓴 id를 extraExcludeIds로 넘겨 이 판단에만 합쳐 쓴다
  // (course.shownIds 자체엔 안 넣는다: 그건 이 날짜만의 이력이어야
  // 정확하고, 아래에서 course.shownIds.add(next1.id)로 매 리롤마다
  // 갱신·저장되는 대상이 계속 "이 날짜"로 유지돼야 한다).
  const excludeIds = extraExcludeIds && extraExcludeIds.size > 0 ? new Set([...course.shownIds, ...extraExcludeIds]) : course.shownIds;

  const radiusKm = radiusStepsKmFor(course.mode)[course.radiusStepIndex] ?? null;
  const idx = course.order.indexOf(slotKey);
  const prevKey = idx > 0 ? course.order[idx - 1] : undefined;
  const nextKey = idx < course.order.length - 1 ? course.order[idx + 1] : undefined;
  // order엔 앵커 키가 없다(설계상 항상 제외) — 첫/마지막 실제 슬롯은 이웃
  // 슬롯이 없는 대신 시작·종료 위치 고정이 있으면 그게 이웃 역할을 한다.
  const prev = prevKey ? course.slots.get(prevKey)?.confirmed : course.startAnchor;
  const next = nextKey ? course.slots.get(nextKey)?.confirmed : course.endAnchor;

  const slotPool: SlotPool = { slotKey, candidates: cachedSlot.shortlist };
  let next1 = rerollSlot(slotPool, { prev, next, excludeIds, radiusKm });
  let source: RerollResultV2["source"] = "shortlist";

  if (!next1) {
    // 쇼트리스트 고갈 — 같은 슬롯 raw 풀에서 아직 안 쓰인 나머지로 보충(추가 API 호출 없음).
    const resolve = (_sk: string, id: string) => resolveIn(cachedSlot.raw, id);
    const fresh = cachedSlot.raw.map(placeToTasteCandidate);
    const expanded = expandShortlist(slotPool, fresh, resolve, excludeIds, sameShop);
    if (expanded.candidates.length > cachedSlot.shortlist.length) {
      cachedSlot.shortlist = expanded.candidates;
      next1 = rerollSlot({ slotKey, candidates: expanded.candidates }, { prev, next, excludeIds, radiusKm });
      source = "expanded";
    }
  }

  if (!next1) return { stop: null, source: "exhausted" };

  const place = cachedSlot.raw.find((p) => p.id === next1!.id);
  if (!place) return { stop: null, source: "exhausted" };

  course.shownIds.add(next1.id);
  if (!next1.reason) next1.reason = templateReason(placeToTasteCandidate(place));
  cachedSlot.confirmed = next1;

  // getCourse()는 매번 새로 역직렬화한 사본을 주므로(메모리 Map과 달리
  // 참조 공유가 안 됨), 위에서 course를 mutate만 하고 여기서 다시 저장하지
  // 않으면 다음 리롤 요청은 이번 변경을 못 본 채 시작한다.
  await rememberCourse(courseId, course);

  return { stop: toFinalStop(place, slot, next1, course.liveOverseas ? course.city : undefined), source };
}
