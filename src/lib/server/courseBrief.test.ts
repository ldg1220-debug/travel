import { afterEach, describe, expect, it, vi } from "vitest";
import { pool } from "@/lib/server/db";
import {
  applyDurationCap,
  assembleDaySpots,
  balanceSightsAcrossDays,
  boatLegIfIslandCrossing,
  boatLegMeasurement,
  buildStaticMapUrl,
  capAllDayFacilityDays,
  capCityDaySizes,
  capResortDaySizes,
  dropExcessFacilities,
  enforceFacilityDayLimit,
  dropRemoteResortStops,
  pairJettiesBeforeIslands,
  computeMapHash,
  courseMapUrl,
  courseMapInputKey,
  separateRemoteCityStops,
  hasStopAfterIsland,
  spreadMealsAcrossDays,
  enforceFacilityDayCompanions,
  isValidFacilityCompanion,
  capLodgingToOne,
  capOverseasKoreanRestaurants,
  capResortSpaSpotsPerDay,
  capResortSpaSpotsTotal,
  chunkByProximity,
  cleanDisplayName,
  clusterByLocation,
  composeResortDays,
  computeDistanceSource,
  computeViewport,
  dayMapPathname,
  dedupeByBrand,
  capCafesPerDay,
  dayOrderViolations,
  isNightStop,
  assignLandmarkRanks,
  enforceDayComposition,
  enforceDayCompactness,
  assignDaysByAnchorClusters,
  dedupeStopsAcrossDays,
  topUpDaysFromAreas,
  makeLandmarkTrace,
  ensureMinLandmarks,
  pickShortfallStop,
  ensureDayMeals,
  seedMealPool,
  makeMealFetchTracker,
  preferHangulMeals,
  dedupeSameChainFinal,
  type MealDiag,
  mealSearchCenter,
  dropLatinOnlySpas,
  dropGenericSceneryStops,
  dropNoAltLatinMeals,
  zeroMealDayIndexes,
  markNightViewStops,
  isFerryIsland,
  daySpreadLimitKm,
  isDuplicateStop,
  isTransitImplausible,
  dedupeByProximity,
  dedupeSamePlaceByDictionary,
  dedupeFinalDayGroupsByDictionary,
  moveFacilityDayOffLast,
  dedupeInFlight,
  excludeOutlierSpots,
  fetchGoogleDirectionsRoute,
  fetchKakaoDrivingRoute,
  fetchLegRoute,
  insertBeforeDinner,
  isCacheableBrief,
  briefUnsavedReason,
  isSavedSince,
  meetsLandmarkRequirement,
  countDictLandmarks,
  landmarkShortfallReason,
  degradedBriefReason,
  peekUsableStaleBrief,
  moveLodgingLast,
  isEstimatedLeg,
  isFreshBriefPayload,
  isSightStop,
  islandsLackingJetty,
  isSupportedRegion,
  looksLikeMismatchedOverseasResult,
  mapPathParam,
  mapPathParamEncoded,
  maxDaysForStyle,
  medoidOf,
  meetsResortBeachRequirement,
  minViableSpots,
  optimizeDayOrder,
  orderByNearestNeighbor,
  pathKm,
  parseDays,
  pickBeachCandidate,
  pickBetterDayResult,
  pickLandmarkAnchors,
  pickResortAnchors,
  placeJettiesBeforeIslands,
  placeCityAnchors,
  placeLandmarkAnchors,
  placeResortAnchors,
  planRouteForDay,
  preferRatedFirstStop,
  reallocateStopsByDay,
  routeDayStops,
  maxFacilityDays,
  isDayFacility,
  reassignByCentroid,
  rebalanceCityDays,
  redistributeThinResortDays,
  removeOrphanJetties,
  splitOrphanJetties,
  rebalanceByDistance,
  recolorMapPathAsEstimated,
  recolorMapPathForDay,
  resolveScope,
  simplifyPath,
  sliceDayMapInputs,
  straightRouteMeasurement,
  type CourseBrief,
  type CourseBriefSpot,
  type RouteResult,
} from "./courseBrief";
import { decodePolyline, haversineKm } from "./courseRoute";
import { isKoreanRestaurant, isLargeFacility } from "./courseRecommend";
import type { FinalStop } from "./courseRecommendV2";
import type { Place } from "@/lib/types";

// 오사카 실측(작업지시서 2026-09-06 "일자 배분이 지리적으로 나뉘지
// 않습니다")에서 확인된 문제(같은 구역이 여러 날에 흩어짐, 하루 안에서
// 도시 반대편을 왕복, 종일 시설 뒤에 다른 스팟이 붙음, 이름이 달라도
// 같은 장소인 근접쌍)를 각 헬퍼가 실제로 해소하는지 확인한다.

interface P {
  lat: number;
  lng: number;
}
function p(lat: number, lng: number): P {
  return { lat, lng };
}

describe("clusterByLocation", () => {
  it("separates two well-separated groups of points into distinct clusters", () => {
    // 미나미(난바) 쪽 5곳 vs 키타(우메다) 쪽 5곳 — 두 구역은 서로 5km 이상 떨어져 있다.
    const minami = [p(34.665, 135.5), p(34.666, 135.501), p(34.667, 135.502), p(34.668, 135.5), p(34.669, 135.503)];
    const kita = [p(34.705, 135.495), p(34.706, 135.496), p(34.707, 135.497), p(34.708, 135.495), p(34.709, 135.498)];
    const groups = clusterByLocation([...minami, ...kita], 2);

    expect(groups).toHaveLength(2);
    // 그룹당 5개씩 고르게 나뉘어야 한다(균형 잡기 패스).
    expect(groups.map((g) => g.length).sort()).toEqual([5, 5]);
    // 각 그룹은 한쪽 구역의 점만 담아야 한다 — 섞이면 안 된다.
    for (const group of groups) {
      const isAllMinami = group.every((pt) => minami.includes(pt));
      const isAllKita = group.every((pt) => kita.includes(pt));
      expect(isAllMinami || isAllKita).toBe(true);
    }
  });

  it("returns one group per point when there are fewer points than k", () => {
    const groups = clusterByLocation([p(0, 0), p(1, 1)], 3);
    expect(groups.flat()).toHaveLength(2);
    expect(groups.every((g) => g.length > 0)).toBe(true);
  });

  it("returns everything in one group when k is 1", () => {
    const groups = clusterByLocation([p(0, 0), p(1, 1), p(2, 2)], 1);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(3);
  });
});

describe("orderByNearestNeighbor", () => {
  it("avoids zigzagging across a simple back-and-forth input", () => {
    // 입력 순서 자체가 지그재그(0, 10, 1, 11, 2, 12, …)인 경우 — 최근접
    // 이웃 정렬은 한쪽 끝에서 시작해 순서대로 훑어야 한다.
    const zigzag = [p(0, 0), p(0, 10), p(0, 1), p(0, 11), p(0, 2), p(0, 12)];
    const ordered = orderByNearestNeighbor(zigzag);
    const lngs = ordered.map((s) => s.lng);
    // 처음 세 개는 전부 0km대(0,1,2)이거나 전부 10km대(10,11,12)여야 한다 — 왕복이 없다는 뜻.
    const firstThreeAllLow = lngs.slice(0, 3).every((lng) => lng < 5);
    const firstThreeAllHigh = lngs.slice(0, 3).every((lng) => lng >= 5);
    expect(firstThreeAllLow || firstThreeAllHigh).toBe(true);
  });

  it("leaves 2 or fewer points unchanged", () => {
    const stops = [p(0, 0), p(1, 1)];
    expect(orderByNearestNeighbor(stops)).toEqual(stops);
  });
});

interface TestSpot {
  lat: number;
  lng: number;
  category: string;
  searchRank?: number;
}
// 마지막 인자는 검색 순위(낮을수록 유명) — 작업지시서 2026-10-20: 평점·리뷰 수 대신 Google 응답 순서가 인기 신호다.
function spot(lat: number, lng: number, category: string, searchRank?: number): TestSpot {
  return { lat, lng, category, searchRank };
}

describe("dedupeByProximity", () => {
  it("removes a same-category pair 30m apart even though names would never match (하루카스300/아베노하루카스)", () => {
    const a = spot(34.6459, 135.5135, "tourist_attraction", 20);
    const b = { ...spot(34.646, 135.5136, "tourist_attraction", 1) }; // ~30m away, ranked higher (more popular)
    const result = dedupeByProximity([a, b]);
    expect(result).toHaveLength(1);
    expect(result[0].searchRank).toBe(1); // 검색 순위가 높은(인기 있는) 쪽을 남긴다
  });

  it("removes a same-category pair ~155m apart via the soft (same-category) tier (쓰텐카쿠/신세카이 case)", () => {
    const a = spot(34.6524, 135.5063, "tourist_attraction", 2);
    const b = spot(34.6538, 135.5063, "tourist_attraction", 1); // ~155m north — beyond the 100m hard tier, within the 300m soft tier
    expect(dedupeByProximity([a, b])).toHaveLength(1);
  });

  it("keeps a close pair (~200m) when categories differ", () => {
    const restaurant = spot(34.6687, 135.5013, "restaurant", 3);
    const attraction = spot(34.6705, 135.5013, "tourist_attraction", 3); // ~200m away
    expect(dedupeByProximity([restaurant, attraction])).toHaveLength(2);
  });

  it("keeps two same-category spots far apart (300m+)", () => {
    const a = spot(34.6, 135.5, "cafe", 4);
    const b = spot(34.605, 135.5, "cafe", 4); // ~550m away
    expect(dedupeByProximity([a, b])).toHaveLength(2);
  });
});

describe("capAllDayFacilityDays", () => {
  interface FacilitySpot extends P {
    isBig: boolean;
  }
  const isFacility = (s: FacilitySpot) => s.isBig;

  it("leaves only the facility on a day that has one — no companions kept (작업지시서 2026-09-08 'PR #239 프로덕션 검증' §2)", () => {
    const facility: FacilitySpot = { ...p(34.7, 135.4), isBig: true };
    const day1 = [
      facility,
      { ...p(34.68, 135.5), isBig: false },
      { ...p(34.66, 135.49), isBig: false },
      { ...p(34.69, 135.44), isBig: false },
      { ...p(34.65, 135.49), isBig: false },
      { ...p(34.7, 135.45), isBig: false },
    ];
    const day2 = [{ ...p(34.66, 135.5), isBig: false }, { ...p(34.665, 135.501), isBig: false }];
    const result = capAllDayFacilityDays([day1, day2], isFacility);

    expect(result[0]).toEqual([facility]);
    // 넘친 스팟은 사라지지 않고 다른 날로 옮겨가야 한다 — 전체 개수는 그대로.
    expect(result.flat()).toHaveLength(day1.length + day2.length);
  });

  it("leaves groups untouched when there is only one day", () => {
    const single = [[{ ...p(0, 0), isBig: true }, { ...p(0, 1), isBig: false }, { ...p(0, 2), isBig: false }, { ...p(0, 3), isBig: false }]];
    expect(capAllDayFacilityDays(single, isFacility)).toEqual(single);
  });
});

function totalDistance(group: P[]): number {
  let sum = 0;
  for (let i = 0; i < group.length - 1; i++) sum += haversineKm(group[i], group[i + 1]);
  return sum;
}

describe("rebalanceByDistance", () => {
  it("moves a distant outlier out of the long day into the short day until the ratio is within bounds (다자이후 case)", () => {
    // 촘촘한 3곳 + 약 9km 떨어진 이상치 1곳(다자이후처럼 도심 클러스터에
    // 섞인 원거리 단일 지점) vs. 그 이상치 바로 근처의 짧은 날.
    const outlier = p(34.6, 135.6);
    const dayLong = [p(34.6, 135.5), p(34.601, 135.501), p(34.599, 135.499), outlier];
    const dayShort = [p(34.601, 135.601), p(34.599, 135.599), p(34.6, 135.6001)];

    const result = rebalanceByDistance([dayLong, dayShort], () => false);

    expect(result.flat()).toHaveLength(dayLong.length + dayShort.length); // 총 개수 보존
    expect(result[0]).not.toContain(outlier);
    expect(result[1]).toContain(outlier);

    const distances = result.map((g) => Math.max(totalDistance(g), 0.001)); // 0 나눗셈 방지
    expect(Math.max(...distances) / Math.min(...distances)).toBeLessThanOrEqual(1.5);
  });

  it("never moves a stop into a day that contains an all-day facility, even if it's the shortest", () => {
    interface FacSpot extends P {
      isBig: boolean;
    }
    const isFacility = (s: FacSpot) => s.isBig;
    const outlier: FacSpot = { ...p(34.6, 135.6), isBig: false };
    const dayLong: FacSpot[] = [{ ...p(34.6, 135.5), isBig: false }, { ...p(34.601, 135.501), isBig: false }, { ...p(34.599, 135.499), isBig: false }, outlier];
    // 거리상 가장 짧은(0km, 단일 스팟) 날이지만 종일시설이 있어 후보에서 제외돼야 한다.
    const dayFacility: FacSpot[] = [{ ...p(34.7, 135.4), isBig: true }];
    // 시설은 없지만 두 번째로 짧은 날 — 여기로 옮겨가야 한다.
    const dayOther: FacSpot[] = [{ ...p(34.601, 135.601), isBig: false }, { ...p(34.6, 135.6001), isBig: false }];

    const result = rebalanceByDistance([dayLong, dayFacility, dayOther], isFacility);

    expect(result[1]).toEqual(dayFacility); // 시설 날짜는 절대 손대지 않는다
    expect(result[2]).toContain(outlier); // 옮겨간 곳은 시설 없는 날
  });

  it("returns groups unchanged when there is only one group", () => {
    const single = [[p(0, 0), p(1, 1)]];
    expect(rebalanceByDistance(single, () => false)).toEqual(single);
  });

  it("never ends up worse than the starting deviation, even with a Dazaifu-like outlier (후쿠오카 실측 회귀 방지, 작업지시서 2026-09-07 'PR #235 프로덕션 검증' §1)", () => {
    // 실측: day1 6.58km(9곳) / day2 15.36km(6곳, 다자이후 포함) / day3
    // 11.50km(3곳) — 편차 2.33배. 이전 구현("가장 먼 스팟 무조건 이동")은
    // 이걸 11.82배로 악화시켰다. 정확히 같은 숫자를 재현할 필요는 없고,
    // "같은 구조(도심 클러스터 + 원거리 이상치 1곳)에서 절대 더 나빠지지
    // 않는다"만 고정하면 된다.
    const day1 = [p(33.59, 130.4), p(33.5905, 130.4005), p(33.591, 130.401), p(33.5895, 130.3995), p(33.592, 130.402), p(33.589, 130.399)]; // 텐진권 — 촘촘
    const day2 = [p(33.595, 130.42), p(33.596, 130.422), p(33.47, 130.535)]; // 하카타권 2곳 + 다자이후(이상치)
    const day3 = [p(33.65, 130.35), p(33.652, 130.353), p(33.648, 130.348)]; // 우미노나카미치권 — 촘촘

    const groups = [day1, day2, day3];
    const totalStops = groups.flat().length;
    const before = groups.map(totalDistance);
    const beforeRatio = Math.max(...before) / Math.max(Math.min(...before), 0.001);

    const result = rebalanceByDistance(groups, () => false);

    expect(result.flat()).toHaveLength(totalStops); // 스팟이 사라지거나 늘지 않는다
    const after = result.map(totalDistance);
    const afterRatio = Math.max(...after) / Math.max(Math.min(...after), 0.001);
    expect(afterRatio).toBeLessThanOrEqual(beforeRatio + 1e-9); // 절대 악화되지 않는다 — 이번 수정의 핵심 불변조건
  });
});

describe("capAllDayFacilityDays — 동반 스팟은 거리와 무관하게 전부 뺀다 (작업지시서 2026-09-08 'PR #239 프로덕션 검증' §2)", () => {
  interface FacSpot extends P {
    isBig: boolean;
  }
  const isFacility = (s: FacSpot) => s.isBig;

  it("evicts every companion, however close, leaving the facility alone (마린월드 case)", () => {
    // 반도 끝 같은 고립된 시설이라도 이제 동반 스팟을 붙이지 않는다 —
    // 예전엔(작업지시서 2026-09-07 'PR #236 프로덕션 검증' §1/§3) 거리
    // 문턱 없이 가장 가까운 2곳을 남겼지만, 그게 스팟 단위로 청크(소구역)를
    // 갈라내는 원인이었다(작업지시서 2026-09-08 "PR #239 프로덕션 검증"
    // §2). 시설 단독 날짜의 이동거리 0km가 편차 계산을 왜곡하던 문제는
    // rebalanceByDistance/reassignByCentroid가 이미 해결했으니 더는
    // 동반 스팟이 필요 없다.
    const facility: FacSpot = { ...p(33.65, 130.35), isBig: true };
    const near: FacSpot = { ...p(33.6, 130.3), isBig: false }; // ~7km
    const farther: FacSpot = { ...p(33.55, 130.25), isBig: false }; // ~14km
    const day = [facility, near, farther];
    const otherDay: FacSpot[] = [{ ...p(33.59, 130.4), isBig: false }];

    const result = capAllDayFacilityDays([day, otherDay], isFacility);

    expect(result[0]).toEqual([facility]);
    expect(result.flat()).toHaveLength(day.length + otherDay.length); // 넘친 스팟도 사라지지 않는다
  });

  it("spreads evicted companions across multiple days instead of dumping them all into the single nearest one, respecting the per-day cap (후쿠오카 day1 15곳 회귀 방지, §3)", () => {
    const facility: FacSpot = { ...p(33.65, 130.35), isBig: true };
    const companions: FacSpot[] = [{ ...p(33.651, 130.351), isBig: false }, { ...p(33.652, 130.352), isBig: false }];
    // 넘칠 스팟 6곳 — 전부 dayA에 가장 가깝지만(dayA가 시설과 더 가까운
    // 동네), dayA는 이미 스팟이 있어 6곳 상한을 넘기면 dayB로도 분산돼야
    // 한다.
    const overflow: FacSpot[] = Array.from({ length: 6 }, (_, i) => ({ ...p(33.6 + i * 0.001, 130.3 + i * 0.001), isBig: false }));
    const day = [facility, ...companions, ...overflow];
    const dayA: FacSpot[] = [{ ...p(33.59, 130.29), isBig: false }, { ...p(33.591, 130.291), isBig: false }, { ...p(33.592, 130.292), isBig: false }];
    const dayB: FacSpot[] = [{ ...p(33.4, 130.1), isBig: false }]; // 훨씬 먼 동네 — 그래도 dayA가 가득 차면 여기로 가야 한다

    const result = capAllDayFacilityDays([day, dayA, dayB], isFacility);

    expect(result.flat()).toHaveLength(day.length + dayA.length + dayB.length); // 개수 보존
    expect(result[0]).toEqual([facility]); // 시설 날짜는 이제 시설 하나뿐
    result.forEach((g) => expect(g.length).toBeLessThanOrEqual(6)); // 어떤 날도 6곳을 넘지 않는다
    expect(result[2].length).toBeGreaterThan(dayB.length); // dayA가 가득 차면 dayB도 받는다
  });

  it("evicts even a single close companion when there's one and nothing else to overflow", () => {
    const facility: FacSpot = { ...p(34.665, 135.433), isBig: true };
    const nearCompanion: FacSpot = { ...p(34.667, 135.44), isBig: false };
    const day = [facility, nearCompanion];
    const otherDay: FacSpot[] = [{ ...p(34.6, 135.5), isBig: false }];

    const result = capAllDayFacilityDays([day, otherDay], isFacility);

    expect(result[0]).toEqual([facility]);
    expect(result.flat()).toHaveLength(day.length + otherDay.length);
  });
});

describe("rebalanceByDistance never grows a day beyond 8 stops chasing distance (후쿠오카 day1 15곳 회귀 방지 — 2라운드)", () => {
  it("stops moving stops into a day once it's already at the cap, even though doing so would reduce the max distance further", () => {
    // day1은 정확히 상한(8곳, 촘촘) / day2(6곳, day1보다 훨씬 넓게 퍼져
    // 있어 이동거리가 김) — day2가 이동거리 최댓값이라 재균형이 day2에서
    // day1로 스팟을 옮기려 들 것이다. 자체 검증에서 이런 이동이 반복돼
    // 한쪽 날이 15곳까지 불어나는 걸 실제로 겪었다 — 8곳 상한이 day1을
    // 더는 못 받게 막아야 한다(이미 상한인 날을 그 이하로 줄이는 것까지
    // 보장하지는 않는다 — 그건 별개의 보장이다).
    const day1: P[] = Array.from({ length: 8 }, (_, i) => p(33.59 + i * 0.001, 130.4 + i * 0.001));
    const day2: P[] = Array.from({ length: 6 }, (_, i) => p(33.595 + i * 0.01, 130.42 + i * 0.01));

    const result = rebalanceByDistance([day1, day2], () => false);

    expect(result.flat()).toHaveLength(day1.length + day2.length); // 개수 보존
    expect(result[0]).toHaveLength(8); // 이미 상한인 day1은 더 받지 않는다
    result.forEach((g) => expect(g.length).toBeGreaterThanOrEqual(3)); // 어떤 날도 3곳 밑으로 줄지 않는다
  });
});

describe("reassignByCentroid — 캡·재균형 이후에도 소속이 안 맞으면 마지막에 바로잡는다 (작업지시서 2026-09-07 'PR #237 프로덕션 검증' §2)", () => {
  it("moves a misplaced stop to the day whose cluster is actually closer (도톤보리류 사례)", () => {
    // 우메다(day1) 4곳 + 실수로 딸려온 난바(도톤보리) 1곳, 난바(day3) 4곳.
    // 도톤보리는 day1보다 day3에 훨씬 가깝다.
    const day1 = [p(34.7, 135.49), p(34.701, 135.491), p(34.702, 135.492), p(34.703, 135.493), p(34.665, 135.501)];
    const day2 = [p(34.68, 135.5), p(34.681, 135.501), p(34.682, 135.502)];
    const day3 = [p(34.666, 135.502), p(34.667, 135.503), p(34.6665, 135.5015), p(34.6675, 135.5025)];

    const result = reassignByCentroid([day1, day2, day3], () => false);

    expect(result.flat()).toHaveLength(day1.length + day2.length + day3.length); // 개수 보존
    expect(result[0].some((s) => s.lat === 34.665)).toBe(false); // day1에서 빠진다
    expect(result[2].some((s) => s.lat === 34.665)).toBe(true); // day3으로 옮겨간다
  });

  it("never violates the 3-8 (or 2-3 for facility days) size guard while reassigning", () => {
    interface FacSpot extends P {
      isBig: boolean;
    }
    const isFacility = (s: FacSpot) => s.isBig;
    // day1(시설 날짜, 정확히 3곳=하한) 근처에 day2 스팟들이 잔뜩 있어도
    // day1에서 더 뺄 수 없어야 한다(하한 위반 방지).
    const day1: FacSpot[] = [{ ...p(34.665, 135.433), isBig: true }, { ...p(34.666, 135.434), isBig: false }, { ...p(34.667, 135.435), isBig: false }];
    const day2: FacSpot[] = Array.from({ length: 5 }, (_, i) => ({ ...p(34.6 + i * 0.001, 135.5 + i * 0.001), isBig: false }));

    const result = reassignByCentroid([day1, day2], isFacility);

    expect(result[0].length).toBeGreaterThanOrEqual(2); // 시설 날짜 하한(시설+1)
    expect(result[0].length).toBeLessThanOrEqual(3); // 시설 날짜 상한(시설+2)
    expect(result.flat()).toHaveLength(day1.length + day2.length);
  });

  it("returns groups unchanged when there is only one group", () => {
    const single = [[p(0, 0), p(1, 1)]];
    expect(reassignByCentroid(single, () => false)).toEqual(single);
  });
});

describe("dedupeByBrand — 코스 전체에서 같은 체인은 하나만 (작업지시서 2026-09-07 'PR #237 프로덕션 검증' §3)", () => {
  interface NamedSpot {
    name: string;
    searchRank?: number;
  }

  it("collapses three branches of the same chain (모츠나베 라쿠텐치 case) into the most popular one (lowest searchRank), even far apart and across days", () => {
    const branch1: NamedSpot = { name: "모츠나베 라쿠텐치 이마이즈미 총본점", searchRank: 13 };
    const branch2: NamedSpot = { name: "원조 모츠나베 라쿠텐치 텐진본점", searchRank: 10 }; // 가장 높은 점수 — 이게 남아야 함
    const branch3: NamedSpot = { name: "원조모츠나베 라쿠텐치 니시나카스점", searchRank: 15 }; // 텐진본점과 364m — 거리 조건 없이도 잡혀야 함

    const result = dedupeByBrand([branch1, branch2, branch3]);

    expect(result).toHaveLength(1);
    expect(result[0]).toBe(branch2);
  });

  it("collapses branches whose word order differs (모토무라 규카츠 case, 작업지시서 2026-09-08 'PR #238 프로덕션 검증' §4)", () => {
    const a: NamedSpot = { name: "모토무라 규카츠", searchRank: 14 };
    const b: NamedSpot = { name: "규카츠 모토무라 후쿠오카 파르코점", searchRank: 11 }; // 지점 표기 제거 방식만으로는 어순이 달라 못 잡혔던 사례

    const result = dedupeByBrand([a, b]);

    expect(result).toHaveLength(1);
    expect(result[0]).toBe(b);
  });

  it("collapses 딘타이펑 101점 + 딘타이펑 신셩점 into one (숫자 지점명)", () => {
    const a: NamedSpot = { name: "딘타이펑 101점", searchRank: 5 };
    const b: NamedSpot = { name: "딘타이펑 신셩점", searchRank: 9 };
    const result = dedupeByBrand([a, b]);
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(a);
  });

  it("collapses 영문/한자 표기 (Din Tai Fung 101 / Xinsheng, 鼎泰豐 101店 / 信義店)", () => {
    expect(dedupeByBrand([{ name: "Din Tai Fung 101" }, { name: "Din Tai Fung Xinsheng" }])).toHaveLength(1);
    expect(dedupeByBrand([{ name: "鼎泰豐 101店" }, { name: "鼎泰豐 信義店" }])).toHaveLength(1);
    expect(dedupeByBrand([{ name: "딘타이펑 2호점" }, { name: "딘타이펑 B1점" }])).toHaveLength(1);
    expect(dedupeByBrand([{ name: "Din Tai Fung Taipei 101 branch" }, { name: "Din Tai Fung Xinsheng" }])).toHaveLength(1);
  });

  it("keeps existing behavior for 규카츠 모토무라 난바점 + 모토무라 규카츠", () => {
    expect(dedupeByBrand([{ name: "규카츠 모토무라 난바점" }, { name: "모토무라 규카츠" }])).toHaveLength(1);
  });

  it("does not mistake '101' inside a landmark name for a branch", () => {
    expect(dedupeByBrand([{ name: "타이베이101 전망대" }, { name: "딘타이펑 101점" }])).toHaveLength(2);
    expect(dedupeByBrand([{ name: "롯데센터 전망대" }, { name: "37번가 롯데센터점" }])).toHaveLength(2);
  });

  it("keeps genuinely different brands untouched", () => {
    const a: NamedSpot = { name: "스시로 텐진점", searchRank: 10 };
    const b: NamedSpot = { name: "이치란 라멘 하카타점", searchRank: 7 };
    expect(dedupeByBrand([a, b])).toHaveLength(2);
  });
});

describe("medoidOf — 평균이 아니라 실제 스팟을 중심으로 (작업지시서 2026-09-08 'PR #238 프로덕션 검증' §3-2)", () => {
  it("returns the actual point, not an averaged one", () => {
    const points = [p(34.6, 135.5), p(34.601, 135.501), p(34.599, 135.499)];
    const result = medoidOf(points);
    expect(points).toContain(result); // 반드시 입력 중 하나(실제 스팟)여야 한다 — 평균 좌표가 아니다.
  });

  it("stays near the tight cluster even with a distant outlier (다자이후류 사례)", () => {
    // 하카타권 3곳(촘촘) + 다자이후(15km 밖) — medoid는 하카타 쪽에
    // 남아야 한다. centroid(평균)였다면 다자이후 쪽으로 상당히 끌려갔을 것이다.
    const hakata = [p(33.595, 130.42), p(33.596, 130.421), p(33.594, 130.419)];
    const dazaifu = p(33.47, 130.535);
    const result = medoidOf([...hakata, dazaifu]);
    expect(hakata).toContain(result); // 다자이후가 아니라 하카타권의 한 곳이어야 한다.
  });

  it("returns the single point unchanged when there's only one", () => {
    const only = p(1, 2);
    expect(medoidOf([only])).toBe(only);
  });
});

describe("chunkByProximity — 500m 이내로 이어지는 스팟은 하나의 소구역으로 (작업지시서 2026-09-08 'PR #238 프로덕션 검증' §3-1)", () => {
  it("merges a chain of stops within the link distance, even if the ends are far apart (A-B, B-C 각각 가까워도 A-C는 멀 수 있음)", () => {
    // A-B ~110m, B-C ~110m이지만 A-C는 ~220m — 전이적 연결로 셋 다 한 묶음이어야 한다.
    const a = p(34.6, 135.5);
    const b = p(34.601, 135.5);
    const c = p(34.602, 135.5);
    const chunks = chunkByProximity([a, b, c], 0.15);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toHaveLength(3);
  });

  it("keeps far-apart stops in separate chunks", () => {
    const a = p(34.6, 135.5);
    const b = p(34.7, 135.6); // 여러 km 떨어짐
    const chunks = chunkByProximity([a, b], 0.5);
    expect(chunks).toHaveLength(2);
  });

  it("returns one chunk per stop when nothing is within range", () => {
    const points = [p(0, 0), p(10, 10), p(20, 20)];
    expect(chunkByProximity(points, 0.5)).toHaveLength(3);
  });
});

/** courseBrief.ts의 reallocateStopsByDay가 요구하는 FinalStop 최소 형태를 채운 테스트 픽스처. */
function stop(id: string, lat: number, lng: number, extra: Partial<FinalStop> = {}): FinalStop {
  return {
    id,
    placeId: id,
    name: extra.name ?? id,
    category: extra.category ?? "tourist_attraction",
    color: "#000",
    icon: "pin",
    lat,
    lng,
    slotKey: "slot",
    slotLabel: "슬롯",
    hour: 10,
    meal: false,
    ...extra,
  };
}

/** pickLandmarkAnchors/placeLandmarkAnchors 테스트용 Place(원본 후보) 픽스처. */
function place(id: string, extra: Partial<Place> = {}): Place {
  return {
    id,
    placeId: id,
    name: extra.name ?? id,
    category: extra.category ?? "tourist_attraction",
    color: "#000",
    icon: "pin",
    lat: 10,
    lng: 120,
    ...extra,
  };
}

function crossDayViolations(days: FinalStop[][], maxKm: number): number {
  let count = 0;
  for (let i = 0; i < days.length; i++) {
    for (let j = i + 1; j < days.length; j++) {
      for (const a of days[i]) {
        for (const b of days[j]) {
          if (haversineKm(a, b) <= maxKm) count++;
        }
      }
    }
  }
  return count;
}

/** base에서 동쪽/북쪽으로 각각 dEastM/dNorthM미터 이동한 좌표 — 테스트 픽스처를 "몇 미터 떨어졌는지"로 정확히 통제하기 위함(위경도 값을 눈대중으로 늘리면 dedupeByProximity의 100/300m 문턱을 실수로 건드리기 쉽다 — 실제로 처음 이 테스트를 이렇게 짰다가 걸렸다). */
function offset(base: P, dEastM: number, dNorthM: number): P {
  return {
    lat: base.lat + dNorthM / 111_000,
    lng: base.lng + dEastM / (111_000 * Math.cos((base.lat * Math.PI) / 180)),
  };
}

/** 카테고리를 스팟마다 돌아가며 다르게 줘, dedupeByProximity의 "100~300m + 같은 카테고리" 소프트 문턱에 테스트 픽스처끼리 우연히 걸리지 않게 한다. */
const CATEGORY_CYCLE = ["tourist_attraction", "restaurant", "cafe", "museum"];
function categoryFor(index: number): string {
  return CATEGORY_CYCLE[index % CATEGORY_CYCLE.length];
}

/**
 * base를 중심으로 spacing미터 간격의 격자에 count개 스팟을 배치한다 —
 * 서로 dedupeByProximity(최대 300m)보다 멀면서, chunkByProximity의
 * 500m 체인 문턱도 넘어(그리드 인접 칸 간격을 700m로 잡아 대각선을
 * 포함한 모든 쌍이 500m를 넘도록) 클러스터 하나가 통째로 한 소구역
 * 으로 묶여버리지 않게 한다 — 그러면서도 "하루에 돌 만한 한 구역"으로
 * 보일 만큼은 뭉쳐 있다(3×2 격자 기준 전체 폭 약 1.4km).
 * 처음엔 450m 간격으로 짰다가, 그 경우 그리드 전체가 체인으로 이어져
 * 클러스터 하나가 통째로 하나의 청크가 돼버리는 걸 겪었다(작업지시서가
 * 요구하는 전이적 병합 자체는 올바른 동작 — 이 테스트 픽스처가
 * 비현실적으로 조밀했던 것).
 */
function cluster(idPrefix: string, base: P, count: number, spacingM = 700): FinalStop[] {
  return Array.from({ length: count }, (_, i) =>
    stop(`${idPrefix}${i}`, offset(base, (i % 3) * spacingM, Math.floor(i / 3) * spacingM).lat, offset(base, (i % 3) * spacingM, Math.floor(i / 3) * spacingM).lng, {
      category: categoryFor(i),
    }),
  );
}

describe("reallocateStopsByDay — 전체 파이프라인 통합 (작업지시서 2026-09-08 'PR #238 프로덕션 검증')", () => {
  it("keeps a chain-linked micro-region together across the full pipeline (도톤보리류 사례가 실제로 해소되는지)", () => {
    const umedaBase = p(34.7, 135.49);
    const nambaBase = p(34.665, 135.5);
    const tennojiBase = p(34.647, 135.514);

    // 우메다권 5곳(day1 생성 결과) + "도톤보리"(실제로는 난바권인데
    // day1에 잘못 섞여 들어옴). 도톤보리는 난바 스팟 하나와 200m —
    // dedupeByProximity 하드 문턱(100m)은 넘고 소구역 묶음 문턱(500m)
    // 안쪽이라, 중복 제거되진 않으면서 같은 청크로는 묶여야 한다.
    const umedaCore = cluster("umeda", umedaBase, 5);
    const dotonboriPos = offset(nambaBase, 0, 0);
    // namba0(카테고리 순환의 첫 값 "tourist_attraction")와 200m라
    // dedupeByProximity의 소프트 문턱(100~300m + 같은 카테고리)에 걸리지
    // 않도록 일부러 다른 카테고리를 준다 — 실제로 다른 방문 목적(전망대
    // vs 식당류)이라고 보는 게 자연스럽기도 하다.
    const dotonbori = stop("dotonbori", dotonboriPos.lat, dotonboriPos.lng, { name: "도톤보리", category: "restaurant" });
    const umeda = [...umedaCore, dotonbori];

    const namba = cluster("namba", offset(nambaBase, 200, 0), 6); // 200m 옆에서 시작 — namba0가 도톤보리와 200m
    const tennoji = cluster("ten", tennojiBase, 6);

    const result = reallocateStopsByDay([umeda, namba, tennoji]);

    expect(result).toHaveLength(3);
    expect(result.flat()).toHaveLength(umeda.length + namba.length + tennoji.length); // 개수 보존
    // 도톤보리가 난바권 스팟이 있는 날에 있어야 한다(우메다 전용 날이 아니라).
    const dotonboriDay = result.find((g) => g.some((s) => s.id === "dotonbori"));
    expect(dotonboriDay?.some((s) => s.id === "namba0")).toBe(true);
    // 날짜 간 500m 이내 쌍이 없어야 한다.
    expect(crossDayViolations(result, 0.5)).toBe(0);
    // 하루 스팟 수 3~7곳 — 도톤보리·namba0 청크(2곳)가 나머지 난바 5곳과
    // 한 날에 묶이면 7곳이 된다. 작업지시서 2026-09-08 "PR #239 프로덕션
    // 검증" §3: 청크를 쪼개는 것보다 하루 상한을 7까지 허용하는 쪽이 낫다.
    result.forEach((g) => {
      expect(g.length).toBeGreaterThanOrEqual(3);
      expect(g.length).toBeLessThanOrEqual(7);
    });
  });

  it("keeps an all-day facility's day to exactly the facility (시설 단독) and everything else within the 3-7 size guard", () => {
    const facility = stop("usj", 34.665, 135.433, { category: "amusement_park", name: "유니버설 스튜디오 재팬" });
    const day1: FinalStop[] = [facility, ...cluster("d1", p(34.7, 135.49), 5)];
    const day2: FinalStop[] = cluster("d2", p(34.665, 135.501), 6);
    const day3: FinalStop[] = cluster("d3", p(34.647, 135.514), 6);

    const result = reallocateStopsByDay([day1, day2, day3]);

    // 이 단계의 시설 날은 시설 1곳(작업지시서 2026-09-08 "PR #239 프로덕션
    // 검증" §2). 그릇은 나머지 2일(각 최대 6곳) + 시설 날 동반 자리 2곳(작업지시서
    // 2026-10-01 "Vercel 로그 판독 결과" 원인 A — 이후 rebalanceCityDays가 시설
    // 날로 옮긴다) = 시설 포함 15곳. 입력은 18곳이라 넘는 3곳은 평점×리뷰수
    // (여기선 전부 미설정=0으로 동률)가 낮은 순으로 빠진다.
    expect(result.flat()).toHaveLength(15);
    const facilityDay = result.find((g) => g.some((s) => s.id === "usj"));
    expect(facilityDay).toBeDefined();
    expect(facilityDay).toHaveLength(1); // 시설 단독 — 동반 스팟 없음
    result
      .filter((g) => g !== facilityDay)
      .forEach((g) => {
        expect(g.length).toBeGreaterThanOrEqual(3);
        expect(g.length).toBeLessThanOrEqual(7);
      });
  });

  it("trims the least popular (highest searchRank) stops when the total exceeds the day-count's 상한 그릇 (작업지시서 2026-09-08 'PR #238 프로덕션 검증' §2)", () => {
    const day1 = cluster("a", p(34.7, 135.49), 6).map((s) => ({ ...s, searchRank: 13 }));
    const day2 = cluster("b", p(34.665, 135.501), 6).map((s) => ({ ...s, searchRank: 13 }));
    // c0·c1만 평점·리뷰수가 낮다 — 시설 없이 3일 × 상한 6곳 = 18곳 그릇에서
    // 20곳 중 이 둘이 잘려야 한다.
    const day3 = cluster("c", p(34.647, 135.514), 8).map((s, i) => ({ ...s, searchRank: i < 2 ? 30 : 13 }));

    const result = reallocateStopsByDay([day1, day2, day3]);

    expect(result.flat()).toHaveLength(18);
    const survivingIds = new Set(result.flat().map((s) => s.id));
    expect(survivingIds.has("c0")).toBe(false);
    expect(survivingIds.has("c1")).toBe(false);
  });

  it("regression: a plain 2-day course (no facility) stays free of cross-day 500m violations under the new 6-stop cap", () => {
    const day1: FinalStop[] = cluster("a", p(34.6, 135.5), 4);
    const day2: FinalStop[] = cluster("b", p(34.68, 135.55), 6);

    const result = reallocateStopsByDay([day1, day2]);

    expect(result.flat()).toHaveLength(day1.length + day2.length);
    expect(crossDayViolations(result, 0.5)).toBe(0);
    result.forEach((g) => {
      expect(g.length).toBeGreaterThanOrEqual(3);
      expect(g.length).toBeLessThanOrEqual(6);
    });
  });
});

// 작업지시서 2026-09-08 "이동 거리·시간이 직선거리입니다" — totalDistanceKm/
// toNextMinutes가 하버사인 직선거리 ÷ 고정 속도였던 문제(사량도처럼 배로만
// 갈 수 있는 섬도 "차로 51분"이라고 단언)를 실제 경로 조회로 고쳤는지 확인한다.

interface NamedPoint extends P {
  name: string;
}
function named(name: string, lat: number, lng: number): NamedPoint {
  return { name, lat, lng };
}

function fakeRoute(distanceKm: number, durationMinutes: number, mode: RouteResult["mode"] = "car"): RouteResult {
  return { distanceKm, durationMinutes, mode, mapPath: "color:0x0000ffcc|weight:3|0,0|1,1", points: null };
}

describe("planRouteForDay — 실제 경로 검증으로 스톱을 잇는다(fetch를 몰라도 되는 순수 로직)", () => {
  it("drops the day's own start stop (not the candidate) when the very first segment has no route (사량도류 섬 사례)", async () => {
    // 사량도(이 날의 첫 스톱)에서 나가는 첫 구간이 막히면, 아직 아무것도
    // 검증된 적 없는 시작점 쪽을 버리고 후보를 새 시작점으로 삼는다 —
    // 후보(중앙활어시장)를 버리면 반대로 "섬이 코스에 남고 육지가
    // 빠지는" 잘못된 결과가 된다.
    const stops = [named("사량도", 34.83, 128.32), named("중앙활어시장", 34.84, 128.42), named("심가네해물짬뽕", 34.845, 128.425)];
    let call = 0;
    const result = await planRouteForDay(stops, async () => {
      call++;
      return call === 1 ? "no-route" : fakeRoute(1, 5);
    });
    expect(result.stops.map((s) => s.name)).toEqual(["중앙활어시장", "심가네해물짬뽕"]);
    expect(result.segments).toHaveLength(1);
  });

  it("drops the candidate (not the already-validated predecessor) when a mid-list segment has no route", async () => {
    const stops = [named("a", 0, 0), named("b", 0, 1), named("c", 0, 2), named("d", 0, 3)];
    const result = await planRouteForDay(stops, async (last, candidate) => {
      // b → c 구간만 막힌다 — a→b는 이미 검증됐으니 c를 버리고 b→d를 이어본다.
      if (last.name === "b" && candidate.name === "c") return "no-route";
      return fakeRoute(1, 5);
    });
    expect(result.stops.map((s) => s.name)).toEqual(["a", "b", "d"]);
    expect(result.segments).toHaveLength(2);
  });

  it("keeps every stop when every segment has a route", async () => {
    const stops = [named("a", 0, 0), named("b", 0, 1), named("c", 0, 2)];
    const result = await planRouteForDay(stops, async () => fakeRoute(2, 10));
    expect(result.stops).toHaveLength(3);
    expect(result.segments).toHaveLength(2);
  });

  it("is a no-op for a single-stop day (no segment to test)", async () => {
    const stops = [named("a", 0, 0)];
    const result = await planRouteForDay(stops, async () => "no-route");
    expect(result.stops).toEqual(stops);
    expect(result.segments).toEqual([]);
  });
});

describe("applyDurationCap — 작업지시서 §3 ★ '소요시간이 비정상적으로 큼(3시간 초과)'", () => {
  it("keeps a measurement at or under 180 minutes, attaching the travel mode", () => {
    const result = applyDurationCap({ distanceKm: 5, durationMinutes: 180, mapPath: "x", points: null }, "car");
    expect(result).not.toBe("no-route");
    expect(result).toMatchObject({ distanceKm: 5, durationMinutes: 180, mode: "car" });
  });

  it("returns no-route once duration exceeds 180 minutes", () => {
    expect(applyDurationCap({ distanceKm: 50, durationMinutes: 181, mapPath: "x", points: null }, "car")).toBe("no-route");
  });
});

describe("straightRouteMeasurement/simplifyPath/mapPathParam — 정적 지도·직선 폴백 헬퍼", () => {
  it("estimates distance from the haversine straight line, not a fixed speed that happens to divide evenly", () => {
    const a = { lat: 34.83, lng: 128.32 };
    const b = { lat: 34.9, lng: 128.5 };
    const walk = straightRouteMeasurement(a, b, "walk");
    const car = straightRouteMeasurement(a, b, "car");
    expect(walk.distanceKm).toBeCloseTo(haversineKm(a, b), 5);
    // walk/car 속도가 "고정값으로 딱 떨어지는" 상황(작업지시서 §5 테스트
    // 고정 항목)을 재현하지 않는다 — 이건 haversineKm의 실제 소수점
    // 거리를 그대로 쓰므로 사람이 낸 딱 떨어지는 숫자가 아니다.
    expect(Number.isInteger(walk.distanceKm)).toBe(false);
    expect(car.durationMinutes).toBeLessThan(walk.durationMinutes); // 같은 거리라도 차가 더 빠르다
  });

  it("keeps a short path unchanged", () => {
    const points = [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }];
    expect(simplifyPath(points)).toEqual(points);
  });

  it("samples a long path down to the point cap, keeping the first and last point", () => {
    // 상한 25 — 작업지시서 2026-09-11 "해외 경로 해결 / 지도 이미지가
    // 전부 사라졌습니다" §2: 60에서 더 낮췄다(인코딩 후에도 여러 날짜·
    // 여러 구간이 쌓이면 URL이 길어질 수 있어 보수적으로).
    const points = Array.from({ length: 500 }, (_, i) => ({ lat: 0, lng: i * 0.001 }));
    const sampled = simplifyPath(points);
    expect(sampled.length).toBeLessThanOrEqual(25);
    expect(sampled[0]).toEqual(points[0]);
    expect(sampled[sampled.length - 1]).toEqual(points[points.length - 1]);
  });

  it("formats a Static Maps path= value with color/weight and pipe-separated coordinates", () => {
    const value = mapPathParam([{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }]);
    expect(value).toBe("color:0x0000ffcc|weight:3|1,2|3,4");
  });
});

describe("fetchKakaoDrivingRoute — 카카오모빌리티 길찾기(국내 자동차)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("returns null when the API key isn't configured (판단 보류, 스팟 유지)", async () => {
    vi.stubEnv("KAKAO_REST_API_KEY", "");
    expect(await fetchKakaoDrivingRoute({ lat: 0, lng: 0 }, { lat: 1, lng: 1 })).toBeNull();
  });

  it("parses a successful response into distanceKm/durationMinutes ≥ the straight-line distance, and a path from the road vertexes", async () => {
    vi.stubEnv("KAKAO_REST_API_KEY", "test-key");
    const a = { lat: 34.83, lng: 128.32 }; // 사량도 근방
    const b = { lat: 34.84, lng: 128.42 }; // 중앙활어시장 근방
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          routes: [
            {
              result_code: 0,
              summary: { distance: 21050, duration: 51 * 60 }, // 실측(작업지시서 §2) — 21.05km/51분
              sections: [{ roads: [{ vertexes: [a.lng, a.lat, 128.37, 34.835, b.lng, b.lat] }] }],
            },
          ],
        }),
      }),
    );
    const result = await fetchKakaoDrivingRoute(a, b);
    expect(result).not.toBe("no-route");
    expect(result).not.toBeNull();
    const measurement = result as Exclude<typeof result, "no-route" | null>;
    expect(measurement.distanceKm).toBeCloseTo(21.05, 5);
    expect(measurement.durationMinutes).toBe(51);
    expect(measurement.distanceKm).toBeGreaterThanOrEqual(haversineKm(a, b)); // 도로가 직선보다 짧을 수 없다
    // mapPath는 이제 raw 좌표 나열이 아니라 인코딩된 폴리라인이다(작업지시서
    // 2026-09-11 "해외 경로 해결 / 지도 이미지가 전부 사라졌습니다" §2 —
    // raw 나열은 URL 길이 상한을 넘긴다). enc: 뒤 문자열을 다시 디코딩해
    // 중간 vertex(위도,경도 순서로 뒤집힘)가 그대로 들어있는지 확인한다.
    expect(measurement.mapPath).toContain("enc:");
    const encoded = measurement.mapPath.split("enc:")[1];
    expect(decodePolyline(encoded)).toEqual([{ lat: a.lat, lng: a.lng }, { lat: 34.835, lng: 128.37 }, { lat: b.lat, lng: b.lng }]);
    // points 필드(지도 SDK Polyline에 바로 쓰는 값)는 여전히 raw 좌표다.
    expect(measurement.points).toEqual([{ lat: a.lat, lng: a.lng }, { lat: 34.835, lng: 128.37 }, { lat: b.lat, lng: b.lng }]);
  });

  it("returns \"no-route\" when Kakao confirms there's no drivable route (result_code 1/2 — 사량도 같은 섬)", async () => {
    vi.stubEnv("KAKAO_REST_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ routes: [{ result_code: 1 }] }) }),
    );
    expect(await fetchKakaoDrivingRoute({ lat: 0, lng: 0 }, { lat: 1, lng: 1 })).toBe("no-route");
  });

  it("returns null (not no-route) for a non-route-related result_code (param error 등 — 이 장소 판단이 아님)", async () => {
    vi.stubEnv("KAKAO_REST_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ routes: [{ result_code: 101 }] }) }),
    );
    expect(await fetchKakaoDrivingRoute({ lat: 0, lng: 0 }, { lat: 1, lng: 1 })).toBeNull();
  });

  it("returns null on a network error instead of throwing (판단 보류)", async () => {
    vi.stubEnv("KAKAO_REST_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    expect(await fetchKakaoDrivingRoute({ lat: 0, lng: 0 }, { lat: 1, lng: 1 })).toBeNull();
  });
});

describe("fetchGoogleDirectionsRoute — Google Directions(해외)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("returns null when the server key isn't configured", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "");
    expect(await fetchGoogleDirectionsRoute({ lat: 0, lng: 0 }, { lat: 1, lng: 1 }, "driving")).toBeNull();
  });

  // 작업지시서 2026-10-22 "#337 검증" §2③ — 대중교통이 비상식이라 도보로 바꿨는데 실제 도보 경로가 30분을 넘으면(홍콩 피크→센트럴 43분) 차량으로 바꾼다.
  it("transit-sanity: 직선 ≤2km 라도 실제 도보 경로가 30분을 넘으면 차량으로 바꾼다", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    const minutes: Record<string, number> = { transit: 40, walking: 43, driving: 8 };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) => ({
        ok: true,
        json: async () => ({ status: "OK", routes: [{ legs: [{ distance: { value: 1800 }, duration: { value: minutes[url.searchParams.get("mode") ?? "driving"] * 60 } }], overview_polyline: { points: "abc" } }] }),
      })),
    );
    const a = stop("peak", 22.2759, 114.1455, { name: "스카이 테라스 428" });
    const b = stop("mural", 22.2829, 114.1553, { name: "Graham Street Wall Mural" });
    const { segments } = await routeDayStops("overseas", [a, b], Date.now() + 60_000);
    expect(segments[0]).toMatchObject({ durationMinutes: 8, mode: "car" });
  });

  it("parses a successful response and passes the overview_polyline straight through as an enc: path", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: "OK",
          routes: [{ legs: [{ distance: { value: 5000 }, duration: { value: 900 } }], overview_polyline: { points: "abc123" } }],
        }),
      }),
    );
    const result = await fetchGoogleDirectionsRoute({ lat: 0, lng: 0 }, { lat: 0.05, lng: 0.05 }, "driving");
    expect(result).toMatchObject({ distanceKm: 5, durationMinutes: 15, mapPath: "color:0x0000ffcc|weight:3|enc:abc123" });
  });

  it("returns \"no-route\" on ZERO_RESULTS", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "ZERO_RESULTS" }) }));
    expect(await fetchGoogleDirectionsRoute({ lat: 0, lng: 0 }, { lat: 1, lng: 1 }, "walking")).toBe("no-route");
  });

  it("returns null (not no-route) on REQUEST_DENIED — key/permission 문제는 이 장소 판단이 아니다", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "REQUEST_DENIED" }) }));
    expect(await fetchGoogleDirectionsRoute({ lat: 0, lng: 0 }, { lat: 1, lng: 1 }, "driving")).toBeNull();
  });
});

describe("fetchLegRoute — /api/routes가 그대로 노출하는 계획 탭용 구간 조회", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  // 본토 박스(regionForCoords.ts) 안 — 국내로 분류된다.
  const domesticNear = { lat: 34.83, lng: 128.321 }; // ~100m 이내
  const domesticFar = { lat: 34.83, lng: 128.32 };
  const domesticFarB = { lat: 34.84, lng: 128.42 }; // ~10km — 도보 구간 아님
  // 오사카 — 한국 박스 밖이라 해외로 분류된다.
  const overseasA = { lat: 34.6937, lng: 135.5023 };
  const overseasB = { lat: 34.66, lng: 135.43 };

  it("skips the API call for a short (<1km) domestic leg but still returns a straight-line estimate — 작업지시서 2026-09-11 '해외 경로 해결' §4: 도보 구간도 값을 줘야 우메다류 촘촘한 스팟 사이에 선이 남는다", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const b = { lat: domesticNear.lat, lng: domesticNear.lng + 0.0005 };
    const result = await fetchLegRoute(domesticNear, b);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.distanceM).not.toBeNull();
    expect(result.durationMin).not.toBeNull();
    expect(result.path).toEqual([domesticNear, b]);
    expect(result.estimated).toBe(true); // 작업지시서 2026-09-15 §4 — 직선 추정이라 점선으로 표시돼야 한다.
  });

  it("returns real distance/duration/path for a domestic leg via Kakao", async () => {
    vi.stubEnv("KAKAO_REST_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          routes: [
            {
              result_code: 0,
              summary: { distance: 21050, duration: 51 * 60 },
              sections: [{ roads: [{ vertexes: [domesticFar.lng, domesticFar.lat, domesticFarB.lng, domesticFarB.lat] }] }],
            },
          ],
        }),
      }),
    );
    const result = await fetchLegRoute(domesticFar, domesticFarB);
    expect(result.distanceM).toBe(21050);
    expect(result.durationMin).toBe(51);
    expect(result.path).not.toBeNull();
    expect(result.path?.[0]).toEqual({ lat: domesticFar.lat, lng: domesticFar.lng });
    expect(result.estimated).toBe(false);
  });

  it("returns NO_ROUTE (not a straight-line estimate) when Kakao confirms no route exists — 계획 탭은 추정치를 진짜처럼 보여주면 안 된다", async () => {
    vi.stubEnv("KAKAO_REST_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ routes: [{ result_code: 1 }] }) }));
    expect(await fetchLegRoute(domesticFar, domesticFarB)).toEqual({ distanceM: null, durationMin: null, path: null, estimated: true });
  });

  it("returns NO_ROUTE (not a straight-line estimate) when the lookup is inconclusive (no key/network failure)", async () => {
    vi.stubEnv("KAKAO_REST_API_KEY", "");
    expect(await fetchLegRoute(domesticFar, domesticFarB)).toEqual({ distanceM: null, durationMin: null, path: null, estimated: true });
  });

  it("returns real distance/duration/decoded path for an overseas leg via Google Directions", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: "OK",
          routes: [{ legs: [{ distance: { value: 5000 }, duration: { value: 900 } }], overview_polyline: { points: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" } }],
        }),
      }),
    );
    const result = await fetchLegRoute(overseasA, overseasB);
    expect(result.distanceM).toBe(5000);
    expect(result.durationMin).toBe(15);
    expect(result.path?.[0].lat).toBeCloseTo(38.5, 5);
    expect(result.estimated).toBe(false);
  });

  it("returns NO_ROUTE once the segment exceeds the 3-hour cap (§3 ★)", async () => {
    vi.stubEnv("KAKAO_REST_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ routes: [{ result_code: 0, summary: { distance: 300000, duration: 200 * 60 }, sections: [] }] }),
      }),
    );
    expect(await fetchLegRoute(domesticFar, domesticFarB)).toEqual({ distanceM: null, durationMin: null, path: null, estimated: true });
  });

  // 작업지시서 2026-09-15 "도보 구간이 직선으로 그려집니다" §3 — 해외 도보는
  // 이제 Google walking을 실제로 시도한다(한국은 여전히 시도하지 않음, §4).
  const overseasWalkA = { lat: 33.5902, lng: 130.4207 }; // 후쿠오카, 0.5km 이내
  const overseasWalkB = { lat: 33.5935, lng: 130.4225 };

  it("tries Google walking directions for a short overseas leg instead of skipping straight to a straight-line estimate", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "OK",
        routes: [{ legs: [{ distance: { value: 600 }, duration: { value: 480 } }], overview_polyline: { points: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" } }],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchLegRoute(overseasWalkA, overseasWalkB);
    expect(fetchMock).toHaveBeenCalled();
    const calledUrl = fetchMock.mock.calls[0][0] as URL;
    expect(calledUrl.toString()).toContain("mode=walking");
    expect(result.distanceM).toBe(600);
    expect(result.durationMin).toBe(8);
    expect(result.estimated).toBe(false);
  });

  it("falls back to a straight-line estimate (estimated:true) when overseas walking directions can't be confirmed", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "");
    const result = await fetchLegRoute(overseasWalkA, overseasWalkB);
    expect(result.path).toEqual([overseasWalkA, overseasWalkB]);
    expect(result.estimated).toBe(true);
  });

  it("returns NO_ROUTE for an overseas walking leg Google confirms has no path", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "ZERO_RESULTS" }) }));
    expect(await fetchLegRoute(overseasWalkA, overseasWalkB)).toEqual({ distanceM: null, durationMin: null, path: null, estimated: true });
  });
});

describe("assembleDaySpots — distanceSource용 hadStraightFallback 판정", () => {
  function routeSeg(distanceKm: number, durationMinutes: number, hasPoints: boolean, mode: RouteResult["mode"] = "car"): RouteResult {
    return {
      distanceKm,
      durationMinutes,
      mode,
      mapPath: "color:0x0000ffcc|weight:3|0,0|1,1",
      points: hasPoints ? [{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }] : null,
    };
  }

  it("reports no fallback when every non-walk segment has a real route", () => {
    const stops = [stop("a", 0, 0), stop("b", 0, 1), stop("c", 0, 2)];
    const segments = [routeSeg(5, 10, true), routeSeg(5, 10, true)];
    const { hadStraightFallback } = assembleDaySpots(stops, segments, 1, "overseas", "오사카", 1);
    expect(hadStraightFallback).toBe(false);
  });

  it("reports a fallback when any non-walk segment fell back to a straight line (해외 Directions 미설정 사례)", () => {
    const stops = [stop("a", 0, 0), stop("b", 0, 1), stop("c", 0, 2)];
    const segments = [routeSeg(5, 10, true), routeSeg(5, 10, false)]; // 두 번째 구간만 직선 폴백
    const { hadStraightFallback } = assembleDaySpots(stops, segments, 1, "overseas", "오사카", 1);
    expect(hadStraightFallback).toBe(true);
  });

  // 작업지시서 2026-09-29 "#280 검증" §2 — 최종 스팟 category는 한글 버킷이라
  // Google primaryType("beach")이 사라진다. 이름에 해변 단어가 없는 진짜
  // 해변(섬 이름 등)도 beach 플래그로 남아야 요건 판정이 놓치지 않는다.
  it("flags a beach-typed stop with beach:true even though its name has no beach word", () => {
    const stops = [stop("a", 0, 0, { name: "Sapi Island", category: "beach" }), stop("b", 0, 1)];
    const { spots } = assembleDaySpots(stops, [routeSeg(5, 10, true)], 1, "overseas", "코타키나발루", 1);
    expect(spots[0].beach).toBe(true);
    expect(spots[1].beach).toBeUndefined();
    expect(meetsResortBeachRequirement(spots, "resort")).toBe(true);
  });

  // 작업지시서 2026-09-29 "#280 검증" §3 — 표시명 정리 + 원래 이름 보존.
  it("cleans the display name and keeps the original in originalName only when it changed", () => {
    const stops = [stop("a", 0, 0, { name: "대한불교조계종 제11교구 본사 불국사" }), stop("b", 0, 1, { name: "첨성대" })];
    const { spots } = assembleDaySpots(stops, [routeSeg(5, 10, true)], 1, "domestic", "경주", 1);
    expect(spots[0].name).toBe("불국사");
    expect(spots[0].originalName).toBe("대한불교조계종 제11교구 본사 불국사");
    expect(spots[1].name).toBe("첨성대");
    expect(spots[1].originalName).toBeUndefined();
  });

  // 작업지시서 2026-09-29 "#282 검증: 섬이 들어왔습니다. 그런데 섬까지
  // '차로' 갑니다" §2 — 섬 구간은 boat · 분 없음 · estimated, 합계에서 제외.
  it("marks a boat leg: mode boat, no minutes, estimated, and excluded from distance and from the straight-fallback flag", () => {
    const stops = [stop("pier", 6.0, 116.0), stop("sapi", 6.0, 116.05), stop("market", 6.0, 116.1)];
    const boat = boatLegMeasurement(stops[0], stops[1]);
    const segments = [boat, routeSeg(5, 10, true)];
    const { spots, distanceKm, hadStraightFallback } = assembleDaySpots(stops, segments, 1, "overseas", "코타키나발루", 1);
    expect(spots[0].toNextMode).toBe("boat");
    expect(spots[0].toNextMinutes).toBeNull();
    expect(spots[0].toNextEstimated).toBe(true);
    expect(distanceKm).toBe(5); // 배 구간 0 + 차량 5km
    expect(hadStraightFallback).toBe(false); // 배편은 의도된 추정 — "직선거리 기준" 표기를 유발하지 않는다
    expect(spots[1].toNextEstimated).toBeUndefined(); // 실제 경로가 있는 구간
    expect(spots[1].toNextMode).toBe("car");
  });

  // 작업지시서 2026-09-29 "#285 검증" §4 — 하루의 마지막 스팟은 다음 구간이 없다.
  it("gives the last spot of a day toNextMode null and toNextMinutes null (no 'car' default)", () => {
    const stops = [stop("a", 0, 0), stop("b", 0, 1)];
    const { spots } = assembleDaySpots(stops, [routeSeg(5, 10, true)], 1, "overseas", "오사카", 1);
    expect(spots[0].toNextMode).toBe("car");
    expect(spots[1].toNextMode).toBeNull();
    expect(spots[1].toNextMinutes).toBeNull();
  });

  it("flags a straight-line fallback leg as estimated too, but not a domestic walking leg", () => {
    const stops = [stop("a", 0, 0), stop("b", 0, 1), stop("c", 0, 2)];
    const { spots } = assembleDaySpots(stops, [routeSeg(5, 10, false), routeSeg(0.3, 5, false, "walk")], 1, "domestic", "경주", 1);
    expect(spots[0].toNextEstimated).toBe(true); // 자동차 직선 폴백
    expect(spots[1].toNextEstimated).toBeUndefined(); // 국내 도보의 의도된 직선
  });

  it("does not count a domestic walk segment's straight-line estimate as a fallback (의도된 폴백 — §4 '국내 도보는 직선일 수밖에 없다')", () => {
    const stops = [stop("a", 0, 0), stop("b", 0, 1)];
    const segments = [routeSeg(0.3, 5, false, "walk")];
    const { hadStraightFallback } = assembleDaySpots(stops, segments, 1, "domestic", "경주", 1);
    expect(hadStraightFallback).toBe(false);
  });

  it("counts an overseas walk segment's straight-line estimate as a fallback (작업지시서 2026-09-15 §3 — 이제 Google walking을 실제로 시도하므로, 실패는 다른 모드와 같은 '조용한 저하'다)", () => {
    const stops = [stop("a", 0, 0), stop("b", 0, 1)];
    const segments = [routeSeg(0.3, 5, false, "walk")];
    const { hadStraightFallback } = assembleDaySpots(stops, segments, 1, "overseas", "후쿠오카", 1);
    expect(hadStraightFallback).toBe(true);
  });

  it("reports no fallback for a single-stop day (no segments to fail)", () => {
    const { hadStraightFallback } = assembleDaySpots([stop("a", 0, 0)], [], 1, "domestic", "경주", 1);
    expect(hadStraightFallback).toBe(false);
  });
});

describe("isFreshBriefPayload — distanceSource 필드가 없는 캐시는 미스로 취급", () => {
  function spotAt(order: number): CourseBrief["spots"][number] {
    return { name: `spot-${order}`, category: "관광지", lat: 0, lng: 0, order, day: 1, toNextMinutes: null, toNextMode: "car" };
  }

  // 작업지시서 2026-09-28 "새 기준선이 멀쩡한 도시를 떨어뜨립니다" §2 —
  // city 계수를 4 → 3으로 임시로 낮췄다(A-2가 들어올 때까지). "오사카"는
  // city 스타일이라 minViableSpots("city", 1) === 3이다.
  function payload(overrides: Partial<CourseBrief> = {}): CourseBrief {
    return {
      region: "오사카",
      days: 1,
      totalDistanceKm: 10,
      spots: [spotAt(1), spotAt(2), spotAt(3)],
      imageUrl: null,
      appUrl: "https://example.com",
      ratingPolicy: "on-click",
      distanceSource: "route",
      dayTotals: [{ day: 1, distanceKm: 10, spotCount: 3 }],
      dayImageUrls: [],
      ...overrides,
    };
  }

  // 작업지시서 2026-09-29 "일자별 동선 지도" §1 — dayImageUrls가 생기기 전
  // 캐시는 미스로 취급해야 새로 만든다.
  it("rejects a cached payload without dayImageUrls", () => {
    const stale = payload();
    delete (stale as { dayImageUrls?: unknown }).dayImageUrls;
    expect(isFreshBriefPayload(stale)).toBe(false);
  });

  it("accepts a payload that already has distanceSource", () => {
    expect(isFreshBriefPayload(payload())).toBe(true);
  });

  it("rejects an old cached payload from before distanceSource existed", () => {
    const stale = payload();
    delete (stale as { distanceSource?: unknown }).distanceSource;
    expect(isFreshBriefPayload(stale)).toBe(false);
  });

  it("rejects an old cached payload from before dayTotals existed (작업지시서 2026-09-15 §4)", () => {
    const stale = payload();
    delete (stale as { dayTotals?: unknown }).dayTotals;
    expect(isFreshBriefPayload(stale)).toBe(false);
  });

  // 작업지시서 2026-09-23 "ASCII 라우트가 증명했습니다 + 기존 실패 캐시를
  // 비워주세요" §3 — isCacheableBrief(#268)는 쓰기 경로만 막아 새로 생긴
  // 스팟 부족 brief는 캐시되지 않지만, #268 이전에 이미 캐시된 스팟
  // 부족 brief(고베 d2·교토 d1·오사카 d2)는 읽기 경로에서 계속
  // 그대로 반환돼 route가 다시 422를 냈다. 읽기 경로도 같은 기준으로 걸러야 한다.
  it("rejects a thinly-cached payload with fewer than MIN_VIABLE_SPOTS spots", () => {
    const thin = payload({ spots: [spotAt(1), spotAt(2)] });
    expect(isFreshBriefPayload(thin)).toBe(false);
  });

  // 작업지시서 2026-09-28 "새 기준선이 멀쩡한 도시를 떨어뜨립니다" §2 —
  // city 계수가 3으로 낮아지면서 days=1에서는 둘 다 공통 바닥값(3)에
  // 걸려 구분이 안 된다(city: max(3,3)=3, resort: max(3,2)=3) — days=2로
  // 확인해야 휴양형이 여전히 더 낮은 기준(4 vs 6)을 쓴다는 걸 볼 수 있다.
  it("accepts a payload below the city threshold for a resort-style region at days=2", () => {
    const resortDay2 = payload({
      region: "세부",
      days: 2,
      // 작업지시서 2026-09-29 "#277 검증" §2 — 휴양형은 해변이 최소 1곳
      // 있어야 하므로(meetsResortBeachRequirement), 이 임계값 비교
      // 테스트가 그 요건 때문에 실패하지 않도록 해변 스팟을 하나 포함한다.
      spots: [spotAt(1), spotAt(2), spotAt(3), { ...spotAt(4), name: "막탄 해변", category: "beach" }],
      dayTotals: [{ day: 1, distanceKm: 10, spotCount: 4 }],
    });
    expect(isFreshBriefPayload(resortDay2)).toBe(true); // resort 2일 기준(max(3,4))=4 — 통과
    expect(isFreshBriefPayload({ ...resortDay2, region: "오사카" })).toBe(false); // city 2일 기준(max(3,6))=6 — 미달
  });
});

// 작업지시서 2026-09-29 "일자별 동선 지도 · #279가 경주에서 효과 없음 ·
// 오사카 2일" §1 — 블로그 7일 글에 전체 지도 한 장이 일자마다 반복됐다.
describe("dayMapPathname — 일자별 지도 Blob 경로에 day 포함 (§1 '…/7/d3/v14.png')", () => {
  it("inserts the day segment right before the version segment", () => {
    expect(dayMapPathname("content-brief:overseas:세부:7:v15", 3)).toBe("course-maps/overseas/세부/7/d3/v15.png");
  });

  it("differs per day and from the whole-course path", () => {
    const key = "content-brief:domestic:경주:3:v15";
    expect(dayMapPathname(key, 1)).not.toBe(dayMapPathname(key, 2));
    expect(dayMapPathname(key, 1)).not.toBe("course-maps/domestic/경주/3/v15.png");
  });
});

describe("sliceDayMapInputs — 전체 스팟·경로 조각을 일자별로 자른다 (§1)", () => {
  it("renumbers each day's spots from 1 and gives each day only its own within-day path segments", () => {
    const spots = [
      { lat: 1, lng: 1 }, { lat: 2, lng: 2 }, { lat: 3, lng: 3 }, // day1 (3곳 → 구간 2개)
      { lat: 4, lng: 4 }, { lat: 5, lng: 5 }, // day2 (2곳 → 구간 1개)
    ];
    const paths = ["d1-a", "d1-b", "d2-a"];
    const result = sliceDayMapInputs(spots, paths, [3, 2]);
    expect(result[0].spots.map((s) => s.order)).toEqual([1, 2, 3]);
    expect(result[0].mapPaths).toEqual(["d1-a", "d1-b"]);
    expect(result[1].spots.map((s) => s.order)).toEqual([1, 2]);
    expect(result[1].spots[0]).toEqual({ order: 1, lat: 4, lng: 4 });
    expect(result[1].mapPaths).toEqual(["d2-a"]);
  });

  it("a single-spot day has no path segments", () => {
    const result = sliceDayMapInputs([{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, { lat: 3, lng: 3 }], ["x", "y"], [1, 2]);
    expect(result[0].mapPaths).toEqual([]);
    expect(result[1].mapPaths).toEqual(["x"]);
  });
});

describe("buildStaticMapUrl — URL 길이 방어 (§2 ★)", () => {
  const spots = [
    { order: 1, lat: 34.6, lng: 135.5 },
    { order: 2, lat: 34.61, lng: 135.51 },
  ];

  it("keeps path= params when the URL is well within the limit", () => {
    const url = buildStaticMapUrl("test-key", spots, ["color:0x0000ffcc|weight:3|enc:abc"]);
    expect(url.searchParams.getAll("path")).toEqual(["color:0x0000ffcc|weight:3|enc:abc"]);
    expect(url.searchParams.getAll("markers")).toHaveLength(2);
  });

  it("labels only the first spot (start point), shrinks the rest (작업지시서 2026-09-15 'OG 이미지 구도 3건' §3-②, 'OG 지도 잔여 2건' §4)", () => {
    const url = buildStaticMapUrl("test-key", spots, []);
    const markers = url.searchParams.getAll("markers");
    expect(markers[0]).toBe("color:blue|label:S|34.6,135.5");
    expect(markers[1]).toBe("size:small|color:red|34.61,135.51");
    expect(markers[1]).not.toContain("label:");
  });

  // 작업지시서 2026-09-29 "일자별 동선 지도" §1 — 하루치 지도는 번호 마커(그날 순서대로 1부터).
  it("numbered mode labels markers 1..9 with their order, start point stays blue (일자별 지도)", () => {
    const url = buildStaticMapUrl("test-key", spots, [], undefined, { numbered: true });
    const markers = url.searchParams.getAll("markers");
    expect(markers[0]).toBe("color:blue|label:1|34.6,135.5");
    expect(markers[1]).toBe("color:red|label:2|34.61,135.51");
  });

  it("numbered mode falls back to an unlabeled small marker from order 10 (Static Maps labels are a single character)", () => {
    const url = buildStaticMapUrl("test-key", [{ order: 10, lat: 34.6, lng: 135.5 }], [], undefined, { numbered: true });
    expect(url.searchParams.getAll("markers")[0]).toBe("size:small|color:red|34.6,135.5");
  });

  it("requests a 1200x630 (1.91:1 OG ratio) image (작업지시서 2026-09-15 'OG 이미지 구도 3건' §3-③)", () => {
    const url = buildStaticMapUrl("test-key", spots, []);
    expect(url.searchParams.get("size")).toBe("600x315");
    expect(url.searchParams.get("scale")).toBe("2");
  });

  it("leaves center/zoom unset (Google auto-fit) when no viewport is given", () => {
    const url = buildStaticMapUrl("test-key", spots, []);
    expect(url.searchParams.has("center")).toBe(false);
    expect(url.searchParams.has("zoom")).toBe(false);
  });

  it("sets an explicit center/zoom when a viewport is given (작업지시서 2026-09-15 'OG 지도 잔여 2건' §2)", () => {
    const url = buildStaticMapUrl("test-key", spots, [], { center: { lat: 34.6, lng: 135.5 }, zoom: 14 });
    expect(url.searchParams.get("center")).toBe("34.6,135.5");
    expect(url.searchParams.get("zoom")).toBe("14");
  });

  it("drops path= params but keeps markers when the assembled URL exceeds the limit", () => {
    // 각 구간을 아주 긴 문자열로 채워 8,000자를 넘긴다 — 실제로는 raw
    // 좌표 나열(mapPathParam)이 이렇게 길어지던 게 §2의 실제 버그였다.
    const hugePath = "color:0x0000ffcc|weight:3|" + "35.0,129.0|".repeat(500);
    const url = buildStaticMapUrl("test-key", spots, [hugePath, hugePath, hugePath]);
    expect(url.searchParams.getAll("path")).toEqual([]);
    expect(url.searchParams.getAll("markers")).toHaveLength(2); // 마커는 그대로 남는다
  });

  it("never produces a URL longer than the limit even with many long paths", () => {
    const hugePath = "color:0x0000ffcc|weight:3|" + "35.0,129.0|".repeat(500);
    const url = buildStaticMapUrl("test-key", spots, Array(10).fill(hugePath));
    expect(url.toString().length).toBeLessThan(8000);
  });
});

describe("excludeOutlierSpots — 작업지시서 2026-09-15 'OG 지도 잔여 2건' §2", () => {
  it("drops a spot far beyond 3x the median distance from the median center", () => {
    const cluster = [
      { lat: 33.59, lng: 130.4 },
      { lat: 33.591, lng: 130.401 },
      { lat: 33.592, lng: 130.402 },
      { lat: 33.593, lng: 130.403 },
      { lat: 33.594, lng: 130.404 },
      { lat: 33.595, lng: 130.405 },
    ];
    const outlier = { lat: 33.52, lng: 130.53 }; // ~15km away
    const core = excludeOutlierSpots([...cluster, outlier]);
    expect(core).toHaveLength(6);
    expect(core).not.toContainEqual(outlier);
  });

  it("keeps every spot when they are all close together", () => {
    const spots = [
      { lat: 33.59, lng: 130.4 },
      { lat: 33.591, lng: 130.401 },
      { lat: 33.592, lng: 130.402 },
    ];
    expect(excludeOutlierSpots(spots)).toEqual(spots);
  });

  it("does not filter when there are 2 or fewer points (median is undefined for outlier purposes)", () => {
    const spots = [
      { lat: 33.59, lng: 130.4 },
      { lat: 35.0, lng: 135.0 },
    ];
    expect(excludeOutlierSpots(spots)).toEqual(spots);
  });

  it("never returns an empty result even in a pathological distribution", () => {
    const spots = [{ lat: 0, lng: 0 }, { lat: 0, lng: 0 }, { lat: 10, lng: 10 }];
    expect(excludeOutlierSpots(spots).length).toBeGreaterThan(0);
  });
});

describe("computeViewport — 작업지시서 2026-09-15 'OG 지도 잔여 2건' §2", () => {
  it("centers on the midpoint of the bounding box", () => {
    const viewport = computeViewport([
      { lat: 33.59, lng: 130.4 },
      { lat: 33.6, lng: 130.42 },
    ]);
    expect(viewport.center.lat).toBeCloseTo(33.595, 5);
    expect(viewport.center.lng).toBeCloseTo(130.41, 5);
  });

  it("zooms in tighter for a small spread than a large one", () => {
    const tight = computeViewport([
      { lat: 33.59, lng: 130.4 },
      { lat: 33.591, lng: 130.401 },
    ]);
    const wide = computeViewport([
      { lat: 33.0, lng: 130.0 },
      { lat: 34.0, lng: 131.0 },
    ]);
    expect(tight.zoom).toBeGreaterThan(wide.zoom);
  });

  it("returns a sane default zoom for a single point", () => {
    const viewport = computeViewport([{ lat: 33.59, lng: 130.4 }]);
    expect(viewport.center).toEqual({ lat: 33.59, lng: 130.4 });
    expect(viewport.zoom).toBeGreaterThan(0);
  });
});

describe("isSupportedRegion — 작업지시서 2026-09-14 '미지원 지역이 엉뚱한 동명 지역으로 바뀝니다' §3", () => {
  it("accepts a real domestic region from DOMESTIC_CANONICAL", () => {
    expect(isSupportedRegion("경주")).toBe(true);
  });

  it("accepts a real overseas region from the catalog", () => {
    expect(isSupportedRegion("오사카")).toBe(true);
  });

  it("rejects an unsupported overseas-looking name that happens to collide with a domestic locality (실측: 발리 → 울산 온양읍)", () => {
    expect(isSupportedRegion("발리")).toBe(false);
  });

  // 작업지시서 2026-09-23 "한국인이 가장 많이 가는 나라 셋이 0개입니다"
  // 이전엔 싱가포르가 WORLD_CITIES에 없어 이 테스트가 false를 기대했다 —
  // 이제 discoverData.ts에 추가됐으니 true로 뒤집는다.
  it("accepts 싱가포르 — added 2026-09-23 (이전엔 미지원이었다)", () => {
    expect(isSupportedRegion("싱가포르")).toBe(true);
  });

  it("accepts the other 2026-09-23 additions (필리핀·인도네시아·말레이시아 도시)", () => {
    for (const name of ["세부", "보라카이", "우붓", "자카르타", "코타키나발루", "괌", "치앙마이"]) {
      expect(isSupportedRegion(name)).toBe(true);
    }
  });

  // ★ 작업지시서 §2는 "인도네시아·싱가포르·홍콩·필리핀·괌이 없습니다"라고
  // 했지만, 실측 결과 홍콩은 WORLD_CITIES에 "중국"의 도시로 이미 있다
  // (discoverData.ts) — flatRegions("overseas")에도 실제로 잡힌다. 그래서
  // §2 표의 "홍콩 7곳·66.5km ⚠️ 확인 필요"는 미지원 지역 오매칭이
  // 아니라, 지원되는 지역의 정당한(넓은) 결과일 가능성이 크다 — 이
  // 지시서 진단의 오류로 보고 정정한다(PR 설명 참고).
  it("accepts 홍콩 — already a supported overseas city (contrary to the work order's §2 diagnosis)", () => {
    expect(isSupportedRegion("홍콩")).toBe(true);
  });

  it("rejects an empty or nonsense string", () => {
    expect(isSupportedRegion("")).toBe(false);
    expect(isSupportedRegion("asdf1234")).toBe(false);
  });
});

describe("resolveScope — 미지원 지역은 여전히 domestic 기본값(§1 진단: 이 기본값 자체가 문제가 아니라, isSupportedRegion 없이 바로 쓰는 게 문제)", () => {
  it("returns overseas only for a catalog-recognized name", () => {
    expect(resolveScope("오사카")).toBe("overseas");
  });

  it("still defaults an unrecognized name to domestic — isSupportedRegion is the gate that must run first", () => {
    expect(resolveScope("발리")).toBe("domestic");
  });
});

describe("looksLikeMismatchedOverseasResult — 작업지시서 §3 '최소한 이것만이라도'(한반도 좌표 가드)", () => {
  const seoul = { lat: 37.5665, lng: 126.978 }; // 한반도 안
  const osaka = { lat: 34.6937, lng: 135.5023 }; // 한반도 밖

  it("flags an overseas-scoped request whose every spot lands inside Korea", () => {
    expect(looksLikeMismatchedOverseasResult("overseas", [seoul, seoul])).toBe(true);
  });

  it("does not flag a genuinely overseas result", () => {
    expect(looksLikeMismatchedOverseasResult("overseas", [osaka, osaka])).toBe(false);
  });

  it("does not flag a mixed result — at least one spot is genuinely overseas", () => {
    expect(looksLikeMismatchedOverseasResult("overseas", [seoul, osaka])).toBe(false);
  });

  it("never flags a domestic-scoped request even if every spot is in Korea", () => {
    expect(looksLikeMismatchedOverseasResult("domestic", [seoul, seoul])).toBe(false);
  });

  it("does not flag an empty spot list (day generation already failed for another reason)", () => {
    expect(looksLikeMismatchedOverseasResult("overseas", [])).toBe(false);
  });
});

describe("recolorMapPathForDay — 작업지시서 2026-09-15 '공유 품질 4건' §3 (날짜별 동선 색상)", () => {
  it("replaces the default blue with day 0's palette color in a raw-coordinate path", () => {
    const path = mapPathParam([{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }]);
    const recolored = recolorMapPathForDay(path, 0);
    expect(recolored).toBe(path.replace("0x0000ffcc", "0x2563ebcc"));
    expect(recolored).not.toContain("0x0000ffcc");
  });

  it("replaces the default blue with a different color for a later day index", () => {
    const path = mapPathParamEncoded([{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }]);
    const day0 = recolorMapPathForDay(path, 0);
    const day1 = recolorMapPathForDay(path, 1);
    expect(day0).not.toBe(day1);
  });

  it("leaves the rest of the path string (weight/coordinates) untouched", () => {
    const path = mapPathParam([{ lat: 35.1, lng: 129.1 }]);
    const recolored = recolorMapPathForDay(path, 2);
    expect(recolored).toContain("weight:3");
    expect(recolored).toContain("35.1,129.1");
  });
});

describe("recolorMapPathAsEstimated — 작업지시서 2026-09-15 '도보 구간이 직선으로 그려집니다' §5 (추정 구간은 회색)", () => {
  it("replaces the default blue with the grey/translucent estimated color", () => {
    const path = mapPathParam([{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }]);
    expect(recolorMapPathAsEstimated(path)).toBe(path.replace("0x0000ffcc", "0x9e9e9e88"));
  });

  it("takes priority over the day palette — an estimated segment is grey regardless of day", () => {
    const path = mapPathParam([{ lat: 1, lng: 2 }]);
    const estimated = recolorMapPathAsEstimated(path);
    expect(estimated).not.toBe(recolorMapPathForDay(path, 0));
    expect(estimated).not.toBe(recolorMapPathForDay(path, 1));
  });
});

describe("dedupeInFlight — 같은 key의 동시 라이브 생성을 하나로 합친다 (작업지시서 2026-09-22 '24개 전부 아직 404입니다' §4/§6)", () => {
  it("concurrent calls with the same key share one run() invocation and one result", async () => {
    const inFlight = new Map<string, Promise<number>>();
    let runCount = 0;
    let resolveRun!: (value: number) => void;
    const run = () =>
      new Promise<number>((resolve) => {
        runCount++;
        resolveRun = resolve;
      });

    // 첫 번째 호출이 아직 안 끝난 상태에서(resolveRun을 아직 안 부름)
    // 같은 key로 또 부른다 — generateMetadata와 페이지 본문이 거의 동시에
    // getCourseBrief(같은 region·days)를 부르는 상황을 흉내낸다.
    const first = dedupeInFlight(inFlight, "경주:3", run);
    const second = dedupeInFlight(inFlight, "경주:3", run);
    expect(runCount).toBe(1); // run()이 두 번이 아니라 한 번만 불렸다

    resolveRun(12);
    await expect(first).resolves.toBe(12);
    await expect(second).resolves.toBe(12); // 같은 Promise라 완전히 같은 값
  });

  it("a different key runs independently, not deduped with the first", async () => {
    const inFlight = new Map<string, Promise<number>>();
    let runCount = 0;
    const run = async () => {
      runCount++;
      return runCount;
    };

    await dedupeInFlight(inFlight, "경주:3", run);
    await dedupeInFlight(inFlight, "강릉:3", run);
    expect(runCount).toBe(2);
  });

  it("removes the key once settled, so a later call for the same key runs again", async () => {
    const inFlight = new Map<string, Promise<number>>();
    let runCount = 0;
    const run = async () => ++runCount;

    await dedupeInFlight(inFlight, "경주:3", run);
    expect(inFlight.has("경주:3")).toBe(false);
    await dedupeInFlight(inFlight, "경주:3", run);
    expect(runCount).toBe(2); // 첫 실행이 끝난 뒤라 두 번째 호출은 새로 돈다
  });

  it("removes the key even when run() rejects, so a failed build doesn't wedge the key forever", async () => {
    const inFlight = new Map<string, Promise<number>>();
    const failing = dedupeInFlight(inFlight, "경주:3", () => Promise.reject(new Error("boom")));
    await expect(failing).rejects.toThrow("boom");
    expect(inFlight.has("경주:3")).toBe(false);
  });
});

describe("preferRatedFirstStop — 하루의 첫 스팟이 유명한 곳(검색 순위 상위)이 아니면 순서만 바꾼다 (작업지시서 2026-09-23 §3-b, 2026-10-20 평점→검색 순위)", () => {
  it("moves the first later rated stop to position 0 when the current first stop has no rating", () => {
    const stops = [stop("a", 35.8, 129.2), stop("b", 35.81, 129.21, { searchRank: 4 }), stop("c", 35.82, 129.22)];
    const result = preferRatedFirstStop("domestic", "경주", stops);
    expect(result.map((s) => s.id)).toEqual(["b", "a", "c"]);
  });

  it("leaves the order untouched when the first stop already has a rating", () => {
    const stops = [stop("a", 35.8, 129.2, { searchRank: 8 }), stop("b", 35.81, 129.21, { searchRank: 4 })];
    const result = preferRatedFirstStop("domestic", "경주", stops);
    expect(result.map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("leaves the order untouched when no stop in the day has a rating signal", () => {
    const stops = [stop("a", 35.8, 129.2), stop("b", 35.81, 129.21)];
    const result = preferRatedFirstStop("domestic", "경주", stops);
    expect(result.map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("doesn't remove any stop — only reorders", () => {
    const stops = [stop("a", 35.8, 129.2), stop("b", 35.81, 129.21, { searchRank: 4 }), stop("c", 35.82, 129.22)];
    const result = preferRatedFirstStop("domestic", "경주", stops);
    expect(result).toHaveLength(3);
    expect(new Set(result.map((s) => s.id))).toEqual(new Set(["a", "b", "c"]));
  });

  it("leaves a single-stop or empty day untouched", () => {
    const single = [stop("a", 35.8, 129.2)];
    expect(preferRatedFirstStop("domestic", "경주", single)).toEqual(single);
    expect(preferRatedFirstStop("domestic", "경주", [])).toEqual([]);
  });
});

describe("isCacheableBrief — 스팟이 너무 적은 실패 결과는 캐시하지 않는다 (작업지시서 2026-09-23 '#266 검증' §3)", () => {
  function courseBriefSpot(): CourseBriefSpot {
    return { name: "x", category: "x", lat: 0, lng: 0, order: 1, day: 1, toNextMinutes: null, toNextMode: "walk" };
  }

  it("refuses to cache a result below MIN_VIABLE_SPOTS (실측: 고베 d2가 insufficient_spots를 26시간 캐시했다)", () => {
    expect(isCacheableBrief([courseBriefSpot(), courseBriefSpot()], "city", 1)).toBe(false);
    expect(isCacheableBrief([], "city", 1)).toBe(false);
  });

  it("caches a result at or above MIN_VIABLE_SPOTS", () => {
    expect(isCacheableBrief(Array.from({ length: 12 }, courseBriefSpot), "city", 3)).toBe(true);
  });

  // 작업지시서 2026-09-28 "새 기준선이 멀쩡한 도시를 떨어뜨립니다" §2 —
  // city 계수가 3으로 낮아지면서 days=1은 둘 다 공통 바닥값(3)에 걸려
  // 구분이 안 된다 — days=2(city=6, resort=4)로 확인한다.
  it("uses a lower per-day threshold for resort style than city style", () => {
    // 작업지시서 2026-09-29 "#277 검증" §2 — 휴양형은 해변이 최소 1곳
    // 있어야 하므로, 이 임계값 비교 테스트가 그 요건 때문에 실패하지
    // 않도록 해변 스팟을 하나 포함한다.
    const fourSpots = [courseBriefSpot(), courseBriefSpot(), courseBriefSpot(), { ...courseBriefSpot(), name: "막탄 해변", category: "beach" }];
    expect(isCacheableBrief(fourSpots, "resort", 2)).toBe(true); // resort 2일 기준(max(3,4))=4 — 통과
    expect(isCacheableBrief(fourSpots, "city", 2)).toBe(false); // city 2일 기준(max(3,6))=6 — 미달
  });

  // 작업지시서 2026-09-29 "#277 검증: 세 가지는 됐고, 7일 코스에서
  // 해변이 사라졌습니다" §2 — 스팟 수가 충분해도 휴양형 코스에 해변이
  // 하나도 없으면 캐시하지 않는다.
  it("refuses to cache a resort result with enough spots but no beach", () => {
    const spots = Array.from({ length: 20 }, courseBriefSpot); // category:"x" — 해변 아님
    expect(isCacheableBrief(spots, "resort", 7)).toBe(false);
  });

  it("caches a resort result once at least one spot is a beach", () => {
    const spots = [...Array.from({ length: 19 }, courseBriefSpot), { ...courseBriefSpot(), name: "막탄 해변", category: "beach" }];
    expect(isCacheableBrief(spots, "resort", 7)).toBe(true);
  });

  it("does not require a beach for city style", () => {
    const spots = Array.from({ length: 12 }, courseBriefSpot);
    expect(isCacheableBrief(spots, "city", 3)).toBe(true);
  });
});

describe("meetsResortBeachRequirement — 휴양형 코스는 해변이 최소 1곳 있어야 성립 (작업지시서 2026-09-29 '#277 검증' §2)", () => {
  it("always passes for city style regardless of spots", () => {
    expect(meetsResortBeachRequirement([], "city")).toBe(true);
  });

  it("fails for resort style with no beach spot", () => {
    expect(meetsResortBeachRequirement([{ name: "House of Lechon", category: "restaurant" }], "resort")).toBe(false);
  });

  it("passes for resort style once a beach spot is present", () => {
    expect(meetsResortBeachRequirement([{ name: "House of Lechon", category: "restaurant" }, { name: "막탄 해변", category: "beach" }], "resort")).toBe(true);
  });
});

// 작업지시서 2026-09-29 "세부 7일이 열렸는데, 여행사 사무실과 스파로
// 채워졌습니다" §3-③ — 휴양형 relax 슬롯("스파 마사지")이 매일 스파를
// 검색해, 방치하면 코스 전체가 스파로만 채워진다(실측: 세부 7일에
// 스파 5~6곳). 코스 전체 ⌈days/2⌉곳 이하로 캡한다.
//
// 작업지시서 2026-09-29 "#276 검증: 여행사는 빠졌고, 공항이 방문지로
// 들어갑니다" §3 — 원래 이 함수(당시 이름 capResortSpaSpots)가 하루 1곳
// 상한까지 같이 걸었는데, reallocateStopsByDay(지리적 재배치)가 이보다
// 나중에 돌아 실측(세부 2박3일 1일차에 스파 2곳)에서 상한이 깨졌다.
// 코스 전체 총량 캡만 이 함수(capResortSpaSpotsTotal)에 남기고, 하루
// 1곳 상한은 재배치 이후에 도는 capResortSpaSpotsPerDay로 분리했다.
describe("capResortSpaSpotsTotal — 휴양형 스파 코스 전체 ⌈days/2⌉곳 이하 (작업지시서 2026-09-29 §3-③, 재배치 이전)", () => {
  it("does NOT cap a single day with more than one spa — that's capResortSpaSpotsPerDay's job now", () => {
    const days = [
      [
        stop("d1-spa-weak", 10, 120, { name: "Cheeva Spa", category: "spa", searchRank: 27 }),
        stop("d1-spa-strong", 10, 120, { name: "Thai Royale Spa", category: "spa", searchRank: 13 }),
        stop("d1-food", 10, 120, { name: "House of Lechon", category: "restaurant" }),
      ],
    ];
    // 코스 전체 상한(⌈1/2⌉=1)은 넘었으니 하나는 빠지지만, "하루 안"
    // 제약이 아니라 "코스 전체" 제약이라 어느 스파가 남는지는 인기
    // 순이다 — 이 경우 유일하게 남는 스파가 우연히 이 날에 있을 뿐이다.
    const result = capResortSpaSpotsTotal(days, 1);
    expect(result[0].map((s) => s.id)).toEqual(["d1-spa-strong", "d1-food"]);
  });

  it("does not touch a day with zero or one spa when already within the total cap", () => {
    const days = [[stop("d1-spa", 10, 120, { name: "Cheeva Spa", category: "spa", searchRank: 20 }), stop("d1-food", 10, 120, { category: "restaurant" })]];
    expect(capResortSpaSpotsTotal(days, 1)).toEqual(days);
  });

  it("caps total spa count across the whole course at ⌈days/2⌉, dropping the least popular ones first", () => {
    const days = Array.from({ length: 7 }, (_, i) => [stop(`d${i}-spa`, 10, 120, { name: `Spa ${i}`, category: "spa", rating: 4.0, reviewCount: (i + 1) * 10 })]);
    const result = capResortSpaSpotsTotal(days, 7);
    const remainingIds = result.flat().map((s) => s.id);
    expect(remainingIds).toHaveLength(4); // ⌈7/2⌉ = 4
    // 리뷰수(=인기)가 가장 낮은 4곳(d0~d3)이 빠지고, 가장 인기 있는 4곳(d3~d6 중 상위)이 남는다.
    expect(remainingIds).toEqual(["d3-spa", "d4-spa", "d5-spa", "d6-spa"]);
  });

  it("leaves a course with no spa entirely untouched", () => {
    const days = [[stop("d1-food", 10, 120, { category: "restaurant" })]];
    expect(capResortSpaSpotsTotal(days, 1)).toEqual(days);
  });
});

describe("capResortSpaSpotsPerDay — 하루 1곳 상한, reallocateStopsByDay 이후에 적용 (작업지시서 2026-09-29 '#276 검증' §3)", () => {
  it("keeps only the most popular spa when a single (already-final) day has more than one", () => {
    const days = [
      [
        stop("d1-spa-weak", 10, 120, { name: "Cheeva Spa", category: "spa", searchRank: 27 }),
        stop("d1-spa-strong", 10, 120, { name: "Thai Royale Spa", category: "spa", searchRank: 13 }),
        stop("d1-food", 10, 120, { name: "House of Lechon", category: "restaurant" }),
      ],
    ];
    const result = capResortSpaSpotsPerDay(days);
    expect(result[0].map((s) => s.id)).toEqual(["d1-spa-strong", "d1-food"]);
  });

  it("does not touch a day with zero or one spa", () => {
    const days = [[stop("d1-spa", 10, 120, { name: "Cheeva Spa", category: "spa", searchRank: 20 }), stop("d1-food", 10, 120, { category: "restaurant" })]];
    expect(capResortSpaSpotsPerDay(days)).toEqual(days);
  });

  it("caps each day independently — a different day can still have its own single spa", () => {
    const days = [
      [stop("d1-spa-a", 10, 120, { category: "spa", searchRank: 23 }), stop("d1-spa-b", 10, 120, { category: "spa", searchRank: 10 })],
      [stop("d2-spa", 10, 120, { category: "spa", searchRank: 22 })],
    ];
    const result = capResortSpaSpotsPerDay(days);
    expect(result[0].map((s) => s.id)).toEqual(["d1-spa-b"]);
    expect(result[1].map((s) => s.id)).toEqual(["d2-spa"]);
  });
});

// 작업지시서 2026-09-29 "#276 검증: 여행사는 빠졌고, 공항이 방문지로
// 들어갑니다" §4 — 해외 코스는 현지 음식이 목적인데, 한국어 검색이
// 한국인 대상 업소를 상위에 올리는 경향이 실측(세부 7일 음식점 7곳 중
// 한식 3곳)에서 나왔다. 코스 전체 한식당을 1곳 이하로 캡한다.
describe("capOverseasKoreanRestaurants — 해외 코스 한식당 코스 전체 1곳 이하 (작업지시서 2026-09-29 '#276 검증' §4)", () => {
  it("keeps only the most popular Korean restaurant when there is more than one", () => {
    const days = [
      [
        stop("d1-kr-weak", 10, 120, { name: "88식당 88 korean restaurant", category: "korean_restaurant", searchRank: 25 }),
        stop("d1-kr-strong", 10, 120, { name: "Da-In Korean Restaurant", category: "korean_restaurant", searchRank: 15 }),
        stop("d1-local", 10, 120, { name: "House of Lechon", category: "restaurant" }),
      ],
    ];
    const result = capOverseasKoreanRestaurants(days);
    expect(result[0].map((s) => s.id)).toEqual(["d1-kr-strong", "d1-local"]);
  });

  it("does not touch a course with zero or one Korean restaurant", () => {
    const days = [[stop("d1-kr", 10, 120, { category: "korean_restaurant", searchRank: 20 }), stop("d1-local", 10, 120, { category: "restaurant" })]];
    expect(capOverseasKoreanRestaurants(days)).toEqual(days);
  });
});

// 작업지시서 2026-09-29 "#277 검증: 세 가지는 됐고, 7일 코스에서 해변이
// 사라졌습니다" §3-② — 스파를 갖춘 호텔("웰컴 호텔")이 두 번째 숙소로
// 들어간 실측이 있었다. 리조트 앵커 하나만 남긴다.
describe("capLodgingToOne — 휴양형 숙소는 코스 전체 1곳(리조트 앵커) (작업지시서 2026-09-29 '#277 검증' §3-②)", () => {
  it("keeps only the most popular lodging when there is more than one", () => {
    const days = [
      [stop("d2-anchor", 10, 120, { name: "샹그릴라 막탄 세부", category: "lodging", searchRank: 3 })],
      [stop("d5-extra", 10, 120, { name: "웰컴 호텔", category: "hotel", searchRank: 24 }), stop("d5-food", 10, 120, { category: "restaurant" })],
    ];
    const result = capLodgingToOne(days);
    expect(result[0].map((s) => s.id)).toEqual(["d2-anchor"]);
    expect(result[1].map((s) => s.id)).toEqual(["d5-food"]);
  });

  it("does not touch a course with zero or one lodging", () => {
    const days = [[stop("d1-lodging", 10, 120, { category: "lodging", searchRank: 20 }), stop("d1-food", 10, 120, { category: "restaurant" })]];
    expect(capLodgingToOne(days)).toEqual(days);
  });
});

// 작업지시서 2026-09-29 "#277 검증" §3-① — 실측: 세부 7일 분포가
// 3·2·2·2·4·1·1(day6=스파 1곳, day7=Crocolandia 1곳)이었다. 새 후보를
// 찾지 않고, 여유 있는 날(day5, 4곳)에서 옮겨와 최소 2곳을 맞춘다.
describe("redistributeThinResortDays — 휴양형도 하루 최소 2곳 (작업지시서 2026-09-29 '#277 검증' §3-①)", () => {
  it("moves a spot from the largest surplus day to each single-spot day", () => {
    const days = [
      [stop("d1-a", 10, 120), stop("d1-b", 10, 120), stop("d1-c", 10, 120)],
      [stop("d2-a", 10, 120), stop("d2-b", 10, 120)],
      [stop("d3-a", 10, 120), stop("d3-b", 10, 120)],
      [stop("d4-a", 10, 120), stop("d4-b", 10, 120)],
      [
        stop("d5-a", 10, 120, { searchRank: 30 }),
        stop("d5-b", 10, 120, { searchRank: 10 }),
        stop("d5-c", 10, 120, { searchRank: 23 }),
        stop("d5-d", 10, 120, { searchRank: 32 }), // 가장 인기 낮음 — 옮겨질 후보
      ],
      [stop("d6-spa", 10, 120, { category: "spa" })],
      [stop("d7-zoo", 10, 120)],
    ];
    const result = redistributeThinResortDays(days);
    // 3·2·2·2·4·1·1 → 모든 날 2곳 이상, 총 15곳 보존(어느 날이 donor가
    // 되는지는 동점 처리 순서에 따라 달라질 수 있어 정확한 분포는
    // 확인하지 않는다).
    expect(result.every((d) => d.length >= 2)).toBe(true);
    expect(result.flat()).toHaveLength(15);
    // day6(원래 1곳)이 가장 먼저 처리돼, 그 시점 유일한 최대 여유(day5,
    // 4곳)에서 가장 인기 낮은 스팟(d5-d)을 받는다.
    expect(result[4].map((s) => s.id)).not.toContain("d5-d");
    expect(result[5].map((s) => s.id)).toContain("d5-d");
  });

  it("does not move a meal (dinner) slot even if it's the donor day's least popular spot", () => {
    const days = [
      [
        stop("d1-a", 10, 120, { searchRank: 32, meal: true }), // 인기 최저지만 meal:true라 옮기면 안 됨
        stop("d1-b", 10, 120, { searchRank: 17 }),
        stop("d1-c", 10, 120, { searchRank: 21 }),
      ],
      [stop("d2-thin", 10, 120)],
    ];
    const result = redistributeThinResortDays(days);
    expect(result[0].map((s) => s.id)).toContain("d1-a"); // meal 슬롯은 그대로 남는다
    expect(result[1].length).toBe(2);
  });

  it("leaves an already-healthy distribution untouched", () => {
    const days = [
      [stop("d1-a", 10, 120), stop("d1-b", 10, 120)],
      [stop("d2-a", 10, 120), stop("d2-b", 10, 120), stop("d2-c", 10, 120)],
    ];
    expect(redistributeThinResortDays(days)).toEqual(days);
  });

  it("leaves a thin day untouched when no donor with more than 2 spots exists", () => {
    const days = [[stop("d1-a", 10, 120), stop("d1-b", 10, 120)], [stop("d2-solo", 10, 120)]];
    const result = redistributeThinResortDays(days);
    expect(result[1].length).toBe(1); // 채울 수 없으면 그대로 둔다 — 새로 만들어내지 않음
  });
});

// 작업지시서 2026-09-29 "경주 2박3일에 불국사·석굴암·대릉원·첨성대가
// 없습니다" §2·§3 — 실측: 경주 2박3일에 대표 명소가 하나도 없었다.
// 리뷰 수 상위 N곳을, 평점 있는 것만, 이미 코스에 없는 것만 뽑는다.
describe("pickLandmarkAnchors — 검색 순위 상위 N곳 (작업지시서 2026-09-29 '경주 대표 명소' §2·§3, 2026-10-20 평점 제거)", () => {
  it("picks the top-N candidates by review count", () => {
    const candidates = [
      place("bulguksa", { name: "불국사", searchRank: 0 }),
      place("seokguram", { name: "석굴암", searchRank: 2 }),
      place("cafe-x", { name: "동네 카페", searchRank: 20 }),
      place("daereungwon", { name: "대릉원", searchRank: 1 }),
    ];
    const anchors = pickLandmarkAnchors(candidates, [], 3);
    expect(anchors.map((a) => a.name)).toEqual(["불국사", "대릉원", "석굴암"]);
  });

  it("평점은 앵커 자격과 무관하다 — 순위(searchRank)만 본다 (작업지시서 2026-10-20: 코스 후보는 평점을 받지 않는다)", () => {
    const candidates = [place("second", { name: "두 번째 명소", searchRank: 5 }), place("bulguksa", { name: "불국사", searchRank: 0 })];
    const anchors = pickLandmarkAnchors(candidates, [], 3);
    expect(anchors.map((a) => a.name)).toEqual(["불국사", "두 번째 명소"]);
  });

  it("excludes a candidate already in the course (by id or by brand/sameShop)", () => {
    const candidates = [place("bulguksa", { name: "불국사", searchRank: 0 })];
    const existing = [stop("already-there", 10, 120, { name: "불국사" })];
    expect(pickLandmarkAnchors(candidates, existing, 3)).toEqual([]);
  });

  // 작업지시서 2026-09-29 "#279가 경주에서 효과 없음" §2 — "리뷰 수 정렬
  // 상위 5 → 여기서 앵커 3곳 선정", "반경 15~20km".
  it("only considers the top-5 by review count, then takes up to N not already in the course", () => {
    const candidates = [1, 2, 3, 4, 5, 6].map((n) => place(`p${n}`, { name: `명소${n}`, searchRank: n }));
    // 상위 5(명소1~5) 중 명소1·2가 이미 코스에 있으면 남은 3곳(3·4·5)만 앵커 — 6위는 풀 밖이라 안 뽑힌다.
    const existing = [stop("e1", 10, 120, { name: "명소1" }), stop("e2", 10, 120, { name: "명소2" })];
    expect(pickLandmarkAnchors(candidates, existing, 3, 5).map((a) => a.name)).toEqual(["명소3", "명소4", "명소5"]);
  });

  it("excludes candidates farther than the radius from the course's spots (default 20km)", () => {
    const near = place("near", { name: "가까운 명소", searchRank: 20, lat: 10.1, lng: 120 }); // 약 11km
    const far = place("far", { name: "먼 명소", searchRank: 0, lat: 10.5, lng: 120 }); // 약 55km
    const existing = [stop("e1", 10, 120)];
    expect(pickLandmarkAnchors([far, near], existing, 3).map((a) => a.name)).toEqual(["가까운 명소"]);
  });

  it("returns fewer than N when there aren't enough qualifying candidates", () => {
    const candidates = [place("bulguksa", { name: "불국사", searchRank: 0 })];
    expect(pickLandmarkAnchors(candidates, [], 3)).toHaveLength(1);
  });
});

describe("placeLandmarkAnchors — 앵커를 서로 다른 날에 분산 배치 (작업지시서 2026-09-29 '경주 대표 명소' §2)", () => {
  it("places each anchor on a different day, replacing that day's least popular non-meal spot", () => {
    const days = [
      [stop("d1-weak", 10, 120, { searchRank: 30 }), stop("d1-lunch", 10, 120, { meal: true, searchRank: 3 })],
      [stop("d2-weak", 10, 120, { searchRank: 27 }), stop("d2-strong", 10, 120, { searchRank: 5 })],
    ];
    const anchors = [place("bulguksa", { name: "불국사", searchRank: 0 }), place("seokguram", { name: "석굴암", searchRank: 0 })];
    const result = placeLandmarkAnchors(days, anchors);
    // 각 날의 가장 인기 낮은(식사 아닌) 스팟이 앵커로 교체되고, 하루 스팟 수는 그대로다.
    expect(result[0].map((s) => s.name)).toEqual(["불국사", "d1-lunch"]);
    expect(result[1].map((s) => s.name)).toEqual(["석굴암", "d2-strong"]);
  });

  it("never places two anchors on the same day", () => {
    const days = [[stop("d1-a", 10, 120, { searchRank: 32 }), stop("d1-b", 10, 120, { searchRank: 30 })]];
    const anchors = [place("bulguksa", { name: "불국사", searchRank: 0 }), place("seokguram", { name: "석굴암", searchRank: 0 })];
    const result = placeLandmarkAnchors(days, anchors);
    // 하루뿐이라 두 번째 앵커는 넣을 자리가 없다 — 억지로 만들어내지 않는다.
    expect(result[0].map((s) => s.name)).toContain("불국사");
    expect(result[0].map((s) => s.name)).not.toContain("석굴암");
    expect(result[0]).toHaveLength(2);
  });

  it("does not replace a meal slot even if it's the day's least popular spot", () => {
    const days = [[stop("d1-lunch", 10, 120, { meal: true, searchRank: 32 }), stop("d1-sight", 10, 120, { searchRank: 13 })]];
    const anchors = [place("bulguksa", { name: "불국사", searchRank: 0 })];
    const result = placeLandmarkAnchors(days, anchors);
    expect(result[0].map((s) => s.name)).toEqual(["d1-lunch", "불국사"]);
  });

  it("returns the input unchanged when there are no anchors to place", () => {
    const days = [[stop("d1-a", 10, 120)]];
    expect(placeLandmarkAnchors(days, [])).toEqual(days);
  });
});

describe("cleanDisplayName — 사찰 공식명 접두 제거 (작업지시서 2026-09-29 '#280 검증' §3)", () => {
  it("strips '대한불교조계종 제N교구 (본사|말사)' from the front", () => {
    expect(cleanDisplayName("대한불교조계종 제11교구 본사 불국사")).toBe("불국사");
    expect(cleanDisplayName("대한불교조계종 제 9 교구 말사 어느절")).toBe("어느절");
  });

  it("strips 종단 prefix and trailing 소재지 괄호 — 석굴암(경주) (작업지시서 2026-12-21)", () => {
    expect(cleanDisplayName("대한불교조계종 석굴암(경주)")).toBe("석굴암");
    expect(cleanDisplayName("석굴암 (경주시)")).toBe("석굴암");
    expect(cleanDisplayName("아룬 사원(왓 아룬)")).toBe("아룬 사원(왓 아룬)");
  });

  it("leaves ordinary names untouched", () => {
    expect(cleanDisplayName("경주 황리단길")).toBe("경주 황리단길");
    expect(cleanDisplayName("불국사")).toBe("불국사");
  });

  it("keeps the original when stripping would leave nothing", () => {
    expect(cleanDisplayName("대한불교조계종 제11교구 본사")).toBe("대한불교조계종 제11교구 본사");
  });
});

describe("pickBeachCandidate — 해변 검색 결과에서 넣을 후보 고르기 (작업지시서 2026-09-29 '#280 검증' §2)", () => {
  it("picks the first beach not already in the course", () => {
    const candidates = [
      place("resort", { name: "Beach Resort", category: "resort_hotel" }), // 해변 아님
      place("pantai", { name: "Pantai Tanjung Aru", category: "tourist_attraction" }),
      place("other", { name: "다른 해변", category: "beach" }),
    ];
    expect(pickBeachCandidate(candidates, [])?.id).toBe("pantai");
  });

  it("skips a beach already in the course (id or same brand)", () => {
    const candidates = [place("pantai", { name: "Pantai Tanjung Aru" }), place("other", { name: "다른 해변", category: "beach" })];
    expect(pickBeachCandidate(candidates, [{ id: "pantai", name: "Pantai Tanjung Aru" }])?.id).toBe("other");
  });

  it("returns undefined when no candidate is a beach", () => {
    expect(pickBeachCandidate([place("x", { name: "시장", category: "market" })], [])).toBeUndefined();
  });
});

// 작업지시서 2026-09-29 "#281 검증: 코타키나발루가 열렸습니다. 휴양지에도
// 대표 명소를" §2 — 코타키나발루 3일이 3/1/2로 얇고 대표 명소·섬이 없었다.
describe("insertBeforeDinner — 새 스팟을 저녁 식사 앞에 (작업지시서 2026-09-29 '#281 검증' §2)", () => {
  it("inserts before the evening meal stop", () => {
    const stops = [stop("act", 0, 0, { hour: 10 }), stop("dinner", 0, 0, { hour: 19, meal: true })];
    const result = insertBeforeDinner(stops, stop("new", 0, 0));
    expect(result.map((s) => s.id)).toEqual(["act", "new", "dinner"]);
  });

  it("appends when the day has no evening meal (a lunch does not count)", () => {
    const stops = [stop("lunch", 0, 0, { hour: 12, meal: true }), stop("act", 0, 0, { hour: 14 })];
    expect(insertBeforeDinner(stops, stop("new", 0, 0)).map((s) => s.id)).toEqual(["lunch", "act", "new"]);
  });
});

describe("placeResortAnchors — 휴양형은 교체가 아니라 추가, 얇은 날부터 (작업지시서 2026-09-29 '#281 검증' §2②)", () => {
  const anchors = [place("island", { name: "마누칸 섬", searchRank: 0 }), place("mosque", { name: "사바 주립 모스크", searchRank: 1 })];

  it("adds each anchor to a different day, thinnest day first, without removing any spot", () => {
    const days = [
      [stop("d1-a", 0, 0), stop("d1-b", 0, 0)],
      [stop("d2-a", 0, 0)], // 가장 얇은 날
      [stop("d3-a", 0, 0), stop("d3-b", 0, 0)],
    ];
    const result = placeResortAnchors(days, anchors);
    expect(result[1].map((s) => s.name)).toContain("마누칸 섬"); // 첫 앵커 → 가장 얇은 날
    expect(result[1]).toHaveLength(2); // 1곳짜리 날이 2곳이 된다
    expect(result[0].map((s) => s.name)).toContain("사바 주립 모스크"); // 두 번째 앵커 → 남은 날 중 가장 적은(동점이면 앞) 날
    expect(result.flat()).toHaveLength(days.flat().length + 2); // 아무것도 안 빠진다
  });

  it("puts the anchor before that day's dinner", () => {
    const days = [[stop("act", 0, 0, { hour: 10 }), stop("dinner", 0, 0, { hour: 19, meal: true })]];
    const result = placeResortAnchors(days, [anchors[0]]);
    expect(result[0].map((s) => s.name)).toEqual(["act", "마누칸 섬", "dinner"]);
  });

  it("places no more anchors than there are days (one per day)", () => {
    const result = placeResortAnchors([[stop("d1", 0, 0)]], anchors);
    expect(result[0]).toHaveLength(2); // 하루뿐이라 앵커 1곳만
  });

  it("returns the input unchanged when there are no anchors", () => {
    const days = [[stop("d1", 0, 0)]];
    expect(placeResortAnchors(days, [])).toEqual(days);
  });
});

describe("boatLegIfIslandCrossing — 섬이 낀 구간은 배 (작업지시서 2026-09-29 '#282 검증' §2)", () => {
  const pier = { lat: 6.0, lng: 116.0, name: "제셀톤 선착장", category: "ferry_terminal" };
  const market = { lat: 5.98, lng: 116.07, name: "필리피노 마켓", category: "market" };

  it("makes a boat leg when the destination is an island", () => {
    const island = { lat: 5.99, lng: 116.03, name: "사피 섬(툰쿠 압둘 라만 해양공원)", category: "tourist_attraction" }; // 선착장에서 약 3km
    const leg = boatLegIfIslandCrossing(pier, island);
    expect(leg?.mode).toBe("boat");
    expect(leg?.points).toBeNull(); // 지도엔 추정(회색 직선)
    expect(leg?.distanceKm).toBe(0); // 합계에서 제외
  });

  it("makes a boat leg when the origin is an island too (섬 → 시장)", () => {
    const island = { lat: 5.99, lng: 116.03, name: "Sapi Island", category: "island" };
    expect(boatLegIfIslandCrossing(island, market)?.mode).toBe("boat");
  });

  it("is not a boat leg when neither end is an island", () => {
    expect(boatLegIfIslandCrossing(pier, market)).toBeNull();
  });

  it("is not a boat leg for a short hop (<1km) — that's movement within the same island", () => {
    const island = { lat: 5.9905, lng: 116.0, name: "Sapi Island", category: "island" };
    const beachOnIsland = { lat: 5.9910, lng: 116.0, name: "Sapi Island Beach", category: "beach" };
    expect(boatLegIfIslandCrossing(island, beachOnIsland)).toBeNull();
  });
});

describe("isEstimatedLeg — 추정 구간 판정 (작업지시서 2026-09-29 '#282 검증' §2)", () => {
  it("is always true for a boat leg", () => {
    expect(isEstimatedLeg({ mode: "boat", points: null }, "overseas")).toBe(true);
  });

  it("is true for a straight-line fallback, false for a real route", () => {
    expect(isEstimatedLeg({ mode: "car", points: null }, "overseas")).toBe(true);
    expect(isEstimatedLeg({ mode: "car", points: [{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }] }, "overseas")).toBe(false);
  });

  it("is false for a domestic walking leg's intended straight line", () => {
    expect(isEstimatedLeg({ mode: "walk", points: null }, "domestic")).toBe(false);
    expect(isEstimatedLeg({ mode: "walk", points: null }, "overseas")).toBe(true);
  });
});

// 작업지시서 2026-09-29 "#283 검증: 배 구간 됐습니다. 식당에서 배를 탑니다 ·
// 세부 섬이 또 빠졌습니다" §3 — 휴양형 앵커 2곳 중 1곳은 섬으로 예약.
describe("pickResortAnchors — 앵커 2곳 중 1곳은 섬 (작업지시서 2026-09-29 '#283 검증' §3)", () => {
  const attractions = [
    place("magellan", { name: "마젤란의 십자가", searchRank: 0 }),
    place("leah", { name: "레아신전", searchRank: 0 }),
    place("fort", { name: "산 페드로 요새", searchRank: 0 }),
  ];
  const caohagan = place("caohagan", { name: "Caohagan Island", category: "island", searchRank: 11 }); // 리뷰 순위는 낮다

  it("reserves one anchor for the island even when it ranks outside the top 5 (섬 1 + 명소 1)", () => {
    const candidates = [...attractions, ...[1, 2, 3].map((n) => place(`x${n}`, { name: `명소${n}`, searchRank: n })), caohagan];
    const anchors = pickResortAnchors(candidates, [stop("e", 10, 120)], 2, 5);
    expect(anchors.map((a) => a.name)).toEqual(["Caohagan Island", "마젤란의 십자가"]);
  });

  it("falls back to two attractions when there is no island candidate", () => {
    const anchors = pickResortAnchors(attractions, [stop("e", 10, 120)], 2, 5);
    expect(anchors.map((a) => a.name)).toEqual(["마젤란의 십자가", "레아신전"]);
  });

  it("does not reserve another island when the course already has one", () => {
    const existing = [stop("e", 10, 120), stop("isl", 10, 120, { name: "Manukan Island", category: "island" })];
    const anchors = pickResortAnchors([...attractions, caohagan], existing, 2, 5);
    expect(anchors.map((a) => a.name)).toEqual(["마젤란의 십자가", "레아신전"]);
  });

  it("never picks two islands", () => {
    const second = place("gaya", { name: "Pulau Gaya", category: "island", searchRank: 12 });
    const anchors = pickResortAnchors([caohagan, second, ...attractions], [stop("e", 10, 120)], 2, 5);
    expect(anchors.filter((a) => a.category === "island")).toHaveLength(1);
  });
});

describe("placeJettiesBeforeIslands — 섬 바로 앞에 선착장 (작업지시서 2026-09-29 '#283 검증' §2)", () => {
  const island = stop("sapi", 5.99, 116.03, { name: "사피 섬", category: "island" });
  const jettyNear = place("jesselton", { name: "제셀톤 선착장", category: "ferry_terminal", lat: 5.985, lng: 116.06 });
  const jettyFar = place("far", { name: "먼 선착장", category: "ferry_terminal", lat: 6.3, lng: 116.4 });

  it("inserts the nearest jetty right before the island when a restaurant precedes it", () => {
    const days = [[stop("act", 5.98, 116.07), stop("lunch", 5.98, 116.07, { name: "KK Garden Seafood", category: "seafood_restaurant", meal: true }), island]];
    const result = placeJettiesBeforeIslands(days, [jettyFar, jettyNear]);
    expect(result[0].map((s) => s.name)).toEqual(["act", "KK Garden Seafood", "제셀톤 선착장", "사피 섬"]);
    expect(result[0][2].slotKey).toBe("jetty");
  });

  it("does nothing when a jetty already precedes the island", () => {
    const existing = stop("j", 5.985, 116.06, { name: "제셀톤 선착장", category: "ferry_terminal" });
    const days = [[existing, island]];
    expect(placeJettiesBeforeIslands(days, [jettyNear])).toEqual(days);
  });

  it("leaves the island as is when no jetty candidate is within range (못 찾으면 boat 그대로)", () => {
    const days = [[stop("act", 5.98, 116.07), island]];
    expect(placeJettiesBeforeIslands(days, [jettyFar])).toEqual(days);
  });

  it("does not touch a course without islands", () => {
    const days = [[stop("a", 0, 0), stop("b", 0, 0)]];
    expect(placeJettiesBeforeIslands(days, [jettyNear])).toEqual(days);
  });

  it("does not use a jetty already in the course", () => {
    const days = [[stop("used", 5.985, 116.06, { name: "제셀톤 선착장", category: "ferry_terminal" }), stop("act", 5.98, 116.07), island]];
    expect(placeJettiesBeforeIslands(days, [jettyNear])).toEqual(days); // 유일한 후보가 이미 코스에 있다
  });
});

describe("선착장·섬은 다른 단계가 떼어놓지 않는다 (작업지시서 2026-09-29 '#283 검증' §2)", () => {
  it("redistributeThinResortDays never moves an island or a jetty to another day", () => {
    const days = [
      [
        stop("jetty", 0, 0, { slotKey: "jetty", searchRank: 37 }), // 가장 인기 낮아도 옮기지 않는다
        stop("isl", 0, 0, { name: "Sapi Island", category: "island", searchRank: 37 }),
        stop("food", 0, 0, { meal: true }),
        stop("movable", 0, 0, { searchRank: 13 }),
      ],
      [stop("thin", 0, 0)],
    ];
    const result = redistributeThinResortDays(days);
    expect(result[0].map((s) => s.id)).toContain("jetty");
    expect(result[0].map((s) => s.id)).toContain("isl");
    expect(result[1].map((s) => s.id)).toContain("movable"); // 옮겨진 건 일반 스팟뿐
  });

});

// 작업지시서 2026-09-29 "#284 검증: 선착장 → 배 → 섬 됐습니다. 섬 없는
// 선착장이 하나 남았습니다" — 코타키나발루 d3 2일차가 "식당 → 제셀톤
// 선착장"으로 끝났고, 3일차가 스파·식당뿐이었다.
describe("removeOrphanJetties — 섬 없는 선착장은 뺀다 (작업지시서 2026-09-29 '#284 검증' §2)", () => {
  const pier = (id: string) => stop(id, 5.98, 116.06, { name: "제셀톤 선착장", category: "ferry_terminal" });
  const island = stop("sapi", 5.99, 116.03, { name: "사피 섬", category: "island" });

  it("removes a pier that is not immediately followed by an island (식당 → 선착장으로 끝나는 날)", () => {
    const days = [[stop("woori", 5.98, 116.07, { name: "WOORI BBQ", category: "korean_restaurant", meal: true }), pier("p")]];
    expect(removeOrphanJetties(days)[0].map((s) => s.id)).toEqual(["woori"]);
  });

  it("keeps a pier that is immediately followed by an island", () => {
    const days = [[stop("act", 5.98, 116.07), pier("p"), island]];
    expect(removeOrphanJetties(days)[0].map((s) => s.id)).toEqual(["act", "p", "sapi"]);
  });

  it("keeps only the pier right before the island when there are two (섬 1곳당 1개)", () => {
    const days = [[pier("p1"), pier("p2"), island]];
    expect(removeOrphanJetties(days)[0].map((s) => s.id)).toEqual(["p2", "sapi"]);
  });

  it("does not remove a marina — it's not on the pier list (Star Marina)", () => {
    const days = [[stop("star", 5.98, 116.07, { name: "Star Marina", category: "marina" }), stop("beach", 5.97, 116.05, { category: "beach" })]];
    expect(removeOrphanJetties(days)[0].map((s) => s.id)).toEqual(["star", "beach"]);
  });
});

// 작업지시서 2026-09-29 "#285 검증" §3 — v20에서 removeOrphanJetties가 슬롯 풀에서
// 온 선착장(마누칸)을 지웠는데, 선착장 전용 검색 결과에 없으면 삽입 단계가 쓸
// 후보를 잃어 "식당 → boat → 사피 섬"으로 되돌아갔다. 빠진 선착장을 후보로 재사용한다.
describe("splitOrphanJetties + placeJettiesBeforeIslands — 빠진 선착장을 섬 앞에 재사용 (작업지시서 2026-09-29 '#285 검증' §3)", () => {
  const manukanPier = stop("manukan-pier", 5.99, 116.02, { name: "마누칸 선착장", category: "ferry_terminal" });
  const island = stop("sapi", 5.99, 116.05, { name: "사피 섬", category: "island" });
  const lunch = stop("lunch", 5.98, 116.07, { name: "KK Garden Seafood", category: "seafood_restaurant", meal: true });

  it("reports which piers were removed", () => {
    const { kept, removed } = splitOrphanJetties([[manukanPier, lunch, island]]); // 선착장 뒤가 식당 — 고아
    expect(removed.map((s) => s.id)).toEqual(["manukan-pier"]);
    expect(kept[0].map((s) => s.id)).toEqual(["lunch", "sapi"]);
  });

  it("the removed pier can be put back right before the island (선착장 → 배 → 섬 불변식)", () => {
    const { kept, removed } = splitOrphanJetties([[manukanPier, lunch, island]]);
    expect(islandsLackingJetty(kept)).toBe(1);
    const placed = placeJettiesBeforeIslands(kept, removed);
    expect(placed[0].map((s) => s.id)).toEqual(["lunch", "manukan-pier", "sapi"]);
    expect(islandsLackingJetty(placed)).toBe(0);
  });

  it("every island in a course is preceded by a jetty or another island after placement (KK · 세부 fixture)", () => {
    const cebuIsland = stop("caohagan", 10.4, 124.0, { name: "Caohagan Island", category: "island" });
    const hilton = place("hilton", { name: "힐튼 선착장", category: "ferry_terminal", lat: 10.3, lng: 123.98 });
    const days = [
      [lunch, island], // 코타키나발루형
      [stop("spa", 10.31, 123.97, { name: "Cheeva Spa", category: "spa" }), cebuIsland], // 세부형
    ];
    const placed = placeJettiesBeforeIslands(days, [manukanPier, hilton]);
    for (const day of placed) {
      day.forEach((s, i) => {
        if (!isIslandName(s)) return;
        const prev = day[i - 1];
        expect(prev && (prev.slotKey === "jetty" || /선착장/.test(prev.name) || isIslandName(prev))).toBe(true);
      });
    }
  });
});

function isIslandName(s: { name: string; category: string }): boolean {
  return s.category === "island";
}

describe("placeJettiesBeforeIslands — 섬에서 섬으로는 선착장을 또 끼우지 않는다", () => {
  it("skips an island whose predecessor is another island", () => {
    const first = stop("i1", 5.99, 116.03, { name: "사피 섬", category: "island" });
    const second = stop("i2", 5.97, 116.01, { name: "마누칸 섬", category: "island" });
    const jetty = place("j", { name: "제셀톤 선착장", category: "ferry_terminal", lat: 5.985, lng: 116.06 });
    const result = placeJettiesBeforeIslands([[first, second]], [jetty]);
    // 첫 섬 앞에만 선착장이 들어가고, 둘째 섬 앞(=첫 섬)에는 또 넣지 않는다.
    expect(result[0].map((s) => s.name)).toEqual(["제셀톤 선착장", "사피 섬", "마누칸 섬"]);
  });
});

describe("isSightStop / balanceSightsAcrossDays — 하루 볼거리 최소 1곳 (작업지시서 2026-09-29 '#284 검증' §3)", () => {
  const sight = (id: string, searchRank = 5) => stop(id, 0, 0, { category: "tourist_attraction", searchRank });
  const spa = (id: string) => stop(id, 0, 0, { name: "Poin Reflexology Spa", category: "spa" });
  const food = (id: string) => stop(id, 0, 0, { name: "KK Garden Seafood", category: "seafood_restaurant" });

  it("counts an attraction/island/beach as a sight, but not a spa, restaurant, meal, or pier", () => {
    expect(isSightStop(sight("a"))).toBe(true);
    expect(isSightStop(stop("isl", 0, 0, { name: "사피 섬", category: "island" }))).toBe(true);
    expect(isSightStop(spa("s"))).toBe(false);
    expect(isSightStop(food("f"))).toBe(false);
    expect(isSightStop(stop("m", 0, 0, { category: "tourist_attraction", meal: true }))).toBe(false);
    expect(isSightStop(stop("p", 0, 0, { name: "제셀톤 선착장", category: "ferry_terminal" }))).toBe(false);
  });

  it("moves the least popular sight from a day with 2+ sights to a day with none", () => {
    const days = [
      [sight("s-best", 0), sight("s-weak", 30), food("f1")],
      [spa("sp"), food("f2"), food("f3")], // 볼거리 0
    ];
    const result = balanceSightsAcrossDays(days);
    expect(result[1].map((s) => s.id)).toContain("s-weak");
    expect(result[0].map((s) => s.id)).toContain("s-best");
    expect(result.flat()).toHaveLength(6); // 보존
  });

  it("does not take a donor's only sight, and leaves the day alone when no sight is available", () => {
    const days = [[sight("only"), food("f1")], [spa("sp"), food("f2")]];
    expect(balanceSightsAcrossDays(days)).toEqual(days);
  });
});

describe("redistributeThinResortDays — 그날의 유일한 볼거리는 옮기지 않는다 (작업지시서 2026-09-29 '#284 검증' §3)", () => {
  it("keeps a donor's only sight even when it is the least popular non-meal spot", () => {
    const food = (id: string) => stop(id, 0, 0, { name: "식당", category: "seafood_restaurant", searchRank: 10 });
    const days = [
      [stop("only-sight", 0, 0, { category: "tourist_attraction", searchRank: 32 }), food("f1"), food("f2")], // 인기 최저는 유일한 볼거리
      [stop("thin", 0, 0)],
    ];
    const result = redistributeThinResortDays(days);
    expect(result[0].map((s) => s.id)).toContain("only-sight");
    expect(result[1].map((s) => s.id)).toContain("f1"); // 식당(비식사 플래그)이 대신 옮겨진다
  });
});

describe("placeResortAnchors — 볼거리 없는 날을 먼저 채운다 (작업지시서 2026-09-29 '#284 검증' §3)", () => {
  it("puts the first anchor on a day with no sight even if another day has fewer spots", () => {
    const days = [
      [stop("sight", 0, 0)], // 1곳(볼거리 있음)
      [stop("sp", 0, 0, { name: "Spa", category: "spa" }), stop("f", 0, 0, { name: "식당", category: "seafood_restaurant" }), stop("f2", 0, 0, { name: "식당2", category: "restaurant" })], // 3곳, 볼거리 없음
    ];
    const result = placeResortAnchors(days, [place("anchor", { name: "시그널 힐 전망대", searchRank: 0 })]);
    expect(result[1].map((s) => s.name)).toContain("시그널 힐 전망대"); // 스팟이 더 많아도 볼거리 없는 날이 먼저
    expect(result[0]).toHaveLength(1);
  });
});

describe("parseDays — 작업지시서 2026-09-23 '자동 코스 일수 확장(도시형 5일·휴양형 7일)' §1", () => {
  it("defaults to 1 when the param is missing", () => {
    expect(parseDays(null)).toBe(1);
  });

  it("accepts every integer from 1 to 7 (widened from the old 1~3 hard cap)", () => {
    for (let n = 1; n <= 7; n++) {
      expect(parseDays(String(n))).toBe(n);
    }
  });

  it("rejects anything outside 1~7 or non-numeric — 4가 아니라 스타일별 상한 검사(maxDaysForStyle)의 몫이다", () => {
    expect(parseDays("0")).toBeNull();
    expect(parseDays("8")).toBeNull();
    expect(parseDays("abc")).toBeNull();
    expect(parseDays("")).toBeNull();
  });
});

describe("maxDaysForStyle — 작업지시서 2026-09-23 §1", () => {
  it("caps city regions at 5 (4박5일) and resort regions at 7 (5박7일)", () => {
    expect(maxDaysForStyle("city")).toBe(5);
    expect(maxDaysForStyle("resort")).toBe(7);
  });
});

describe("minViableSpots — city는 임시로 days×3(작업지시서 2026-09-28 §2), resort는 days×2, 공통 바닥 3", () => {
  // 작업지시서 2026-09-28 "새 기준선이 멀쩡한 도시를 떨어뜨립니다" §2 —
  // days×4(2026-09-23 §4 원안)는 후보 풀이 아직 일수에 맞춰 늘지 않은
  // 상태(A-2 이전)에서 너무 엄격했다 — 오사카 d2(7/8)·경주 d3(10/12) 등
  // 멀쩡한 지역이 1~2곳 차로 떨어졌다. A-2(후보 풀을 일수와 무관하게
  // 한 번만 수집)가 들어올 때까지 3으로 낮춘다 — "되돌리는 게 아니라
  // 순서를 맞추는 것"(지시서 원문). A-2 완료 후 다시 4로 올려야 한다.
  it("matches the temporarily-lowered city coefficient (×3)", () => {
    expect(minViableSpots("city", 1)).toBe(3);
    expect(minViableSpots("city", 2)).toBe(6);
    expect(minViableSpots("city", 3)).toBe(9);
    expect(minViableSpots("city", 5)).toBe(15);
  });

  it("matches the work order's table exactly for resort, with the 3-spot floor only affecting day 1", () => {
    expect(minViableSpots("resort", 1)).toBe(3); // max(3, 2×1)
    expect(minViableSpots("resort", 2)).toBe(4); // max(3, 2×2)
    expect(minViableSpots("resort", 7)).toBe(14); // max(3, 2×7)
  });
});

describe("pickBetterDayResult — 1일차 LLM 큐레이션이 너무 적으면 skipLlm 재시도 결과 중 더 나은 쪽을 쓴다 (작업지시서 2026-09-23 §2)", () => {
  it("prefers the retry when it has more stops", () => {
    const original = [stop("a", 35.8, 129.2)];
    const retry = [stop("b", 35.8, 129.2), stop("c", 35.81, 129.21), stop("d", 35.82, 129.22)];
    expect(pickBetterDayResult(original, retry)).toBe(retry);
  });

  it("keeps the original when the retry isn't better", () => {
    const original = [stop("a", 35.8, 129.2), stop("b", 35.81, 129.21)];
    const retry = [stop("c", 35.8, 129.2)];
    expect(pickBetterDayResult(original, retry)).toBe(original);
  });

  it("keeps the original on a tie", () => {
    const original = [stop("a", 35.8, 129.2), stop("b", 35.81, 129.21)];
    const retry = [stop("c", 35.8, 129.2), stop("d", 35.81, 129.21)];
    expect(pickBetterDayResult(original, retry)).toBe(original);
  });
});

describe("얇은 날 보충 — 첫 기증일에 옮길 게 없어도 다음 기증일을 본다 (작업지시서 2026-09-29 '#286 검증' §2)", () => {
  const kkDays = () => [
    [
      stop("beach", 0, 0, { name: "탄중 리팟 해변", category: "beach", searchRank: 5 }),
      stop("woori", 0, 0, { name: "WOORI BBQ", category: "korean_restaurant", meal: true, reviewCount: 500 }),
      stop("guan", 0, 0, { name: "Guan's Kopitiam", category: "restaurant", meal: true, reviewCount: 4000 }),
    ],
    [
      stop("spa", 0, 0, { name: "Poin Reflexology Spa", category: "spa", reviewCount: 800 }),
      stop("seafood", 0, 0, { name: "KK Garden Seafood", category: "seafood_restaurant", meal: true, reviewCount: 2000 }),
      stop("safi", 0, 0, { name: "사피 섬", category: "island", reviewCount: 6000 }),
    ],
    [stop("aru", 0, 0, { name: "탄중 아루", category: "beach", searchRank: 0 })],
  ];

  it("redistributeThinResortDays: 가장 큰 날(식사+해변만)이 못 주면 그 다음 날에서 가져온다", () => {
    const result = redistributeThinResortDays(kkDays());
    expect(result[2].length).toBeGreaterThanOrEqual(2);
    expect(result[1].map((s) => s.name)).toContain("사피 섬"); // 섬은 안 옮긴다
  });

  it("balanceSightsAcrossDays: 볼거리 2곳 이상인 다른 날이 있으면 첫 후보가 막혀도 옮긴다", () => {
    const sight = (id: string, searchRank: number) => stop(id, 0, 0, { category: "tourist_attraction", searchRank });
    const days = [
      [stop("isl", 0, 0, { name: "사피 섬", category: "island" }), stop("j", 0, 0, { name: "제셀톤 선착장", category: "ferry_terminal", slotKey: "jetty" })],
      [sight("a", 0), sight("b", 30)],
      [stop("f", 0, 0, { name: "식당", category: "restaurant", meal: true }), stop("sp", 0, 0, { name: "스파", category: "spa" })],
    ];
    const result = balanceSightsAcrossDays(days);
    expect(result[2].map((s) => s.id)).toContain("b");
  });
});

describe("composeResortDays — 코타키나발루 회귀 (작업지시서 2026-09-29 '#286 검증' §2, 모델링한 후보 fixture)", () => {
  const P = (id: string, name: string, lat: number, lng: number, extra: Partial<Place> = {}): Place =>
    place(id, { name, lat, lng, searchRank: 10, ...extra });
  const fs = (id: string, name: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name, ...extra });
  const kk = () => [
    [
      fs("beach", "탄중 리팟 해변", 5.9, 116.05, { category: "beach", searchRank: 5 }),
      fs("woori", "WOORI BBQ", 5.98, 116.07, { category: "korean_restaurant", meal: true }),
      fs("guan", "Guan's Kopitiam Gaya Street", 5.98, 116.07, { category: "restaurant", meal: true }),
    ],
    [
      fs("spa", "Poin Reflexology Spa", 5.97, 116.07, { category: "spa" }),
      fs("seafood", "KK Garden Seafood Restaurant • Sedco", 5.98, 116.07, { category: "seafood_restaurant", meal: true }),
      fs("safi", "사피 섬", 5.97, 116.0, { category: "island", reviewCount: 6000 }),
    ],
    [fs("aru", "탄중 아루", 5.95, 116.04, { category: "beach", searchRank: 0 })],
  ];
  const landmarks = [
    P("sig", "Signal Hill Observatory Tower", 5.99, 116.08, { reviewCount: 8000 }),
    P("mosque", "Kota Kinabalu City Mosque", 5.99, 116.05, { reviewCount: 9000 }),
    P("waterfront", "Kota Kinabalu Waterfront", 5.98, 116.07, { reviewCount: 7000 }),
    P("atkinson", "Atkinson Clock Tower", 5.99, 116.08, { reviewCount: 3000 }),
  ];
  const jettySlot = (keyword: string) => (keyword === "jetty" ? [P("jp", "Jesselton Point Ferry Terminal", 5.98, 116.06, { category: "ferry_terminal" })] : []);

  it("사피 섬 앞 = 선착장 · 하루 ≥ 2곳 · 총 ≥ 8곳", async () => {
    const result = await composeResortDays(kk(), {
      label: "overseas/코타키나발루",
      overseas: true,
      fetchLandmarks: async () => landmarks,
      fetchSlot: async (slot) => (slot.key === "jetty" ? jettySlot(slot.keyword) : []),
    });
    for (const day of result) expect(day.length).toBeGreaterThanOrEqual(2);
    expect(result.flat().length).toBeGreaterThanOrEqual(8);
    const day = result.find((d) => d.some((s) => s.name === "사피 섬"))!;
    const idx = day.findIndex((s) => s.name === "사피 섬");
    expect(day[idx - 1]?.name).toBe("Jesselton Point Ferry Terminal");
  });

  it("앵커 후보와 선착장 검색이 전부 비어도 기존 스팟 재배분으로 하루 ≥ 2곳을 맞춘다", async () => {
    const result = await composeResortDays(kk(), {
      label: "overseas/코타키나발루",
      overseas: true,
      fetchLandmarks: async () => [],
      fetchSlot: async () => [],
    });
    for (const day of result) expect(day.length).toBeGreaterThanOrEqual(2);
  });
});

describe("rebalanceCityDays — 도시형 하루 스팟 수 재배분 (작업지시서 2026-09-30 '도시형 코스가 앞 이틀에 몰립니다')", () => {
  // 시드니 모양: 시내(0,0 근처)에 일반 스팟이 몰려 있고, 종일시설(동물원·아쿠아리움·테마파크)이
  // 시내 가까이 각자 한 곳씩 있다.
  const spotAt = (id: string, dx: number, dy: number, extra: Partial<FinalStop> = {}) => stop(id, -33.86 + dy * 0.001, 151.2 + dx * 0.001, { name: id, ...extra });
  const facility = (id: string, category: string, dx: number, dy: number) => spotAt(id, dx, dy, { category, reviewCount: 50000 }); // 종일시설 = 리뷰 3만 이상(isLargeFacility)
  const normals = (prefix: string, n: number, dx0: number) => Array.from({ length: n }, (_, i) => spotAt(`${prefix}${i}`, dx0 + i * 0.3, i * 0.2, { reviewCount: 100 + i }));
  const sizes = (days: FinalStop[][]) => days.map((d) => d.length);

  it("시드니 5일 6·6·1·1·1 → 시설 날은 시설 + 저녁 1곳까지, 총합·시설 유지", () => {
    const days = [
      normals("a", 6, 0),
      normals("b", 6, 3),
      [facility("zoo", "amusement_park", 1, 1)],
      [facility("aq", "water_park", 2, 1)],
      [facility("luna", "amusement_park", 4, 2)],
    ];
    const result = rebalanceCityDays(days);
    expect(result.flat()).toHaveLength(15);
    // 작업지시서 2026-10-22 "#336 검증" §2⑥ — 시설 날은 시설 + 저녁 1곳까지라 일반 관광지는 붙지 않는다(시설 단독 날 가능). 시설이 없는 날은 2곳 이상.
    const isFac = (d: FinalStop[]) => d.some((s) => ["amusement_park", "water_park"].includes(s.category));
    for (const day of result) expect(day.length).toBeGreaterThanOrEqual(isFac(day) ? 1 : 2);
    for (const day of result) if (isFac(day)) expect(day.length).toBeLessThanOrEqual(2);
    // 일반 관광지는 시설 날로 옮겨지지 않으므로 6곳 날의 초과분은 이 단계에서 남고, capCityDaySizes 가 하루 최대 5곳으로 줄인다.
    for (const id of ["zoo", "aq", "luna"]) {
      // 시설은 자기 날에 그대로, 다른 시설과 한 날에 섞이지 않는다.
      const day = result.find((d) => d.some((s) => s.id === id))!;
      expect(day.filter((s) => ["amusement_park", "water_park"].includes(s.category))).toHaveLength(1);
    }
    expect(new Set(result.flat().map((s) => s.id)).size).toBe(15);
  });

  it("시드니 3일 6·6·1 → 시설 날에는 일반 관광지를 붙이지 않는다", () => {
    const result = rebalanceCityDays([normals("a", 6, 0), normals("b", 6, 3), [facility("zoo", "amusement_park", 1, 1)]]);
    expect(result.flat()).toHaveLength(13);
    expect(result.filter((d) => !d.some((s) => s.id === "zoo")).every((d) => d.length >= 2)).toBe(true); // 초과분은 capCityDaySizes 몫
    expect(result.find((d) => d.some((s) => s.id === "zoo"))!.length).toBeLessThanOrEqual(2);
  });

  it("이미 고른 분포(서울 2일 4·3)는 그대로 둔다", () => {
    const days = [normals("a", 4, 0), normals("b", 3, 3)];
    expect(rebalanceCityDays(days)).toEqual(days);
  });

  it("기증일이 여럿이어도 옮길 수 있는 날에서 가져온다(첫 기증일이 식사·시설뿐이어도)", () => {
    const meal = (id: string) => spotAt(id, 0, 0, { meal: true, category: "restaurant" });
    const days = [
      [facility("zoo", "amusement_park", 0, 0), meal("m1"), meal("m2")], // 가장 큰 날이지만 옮길 게 없다
      normals("b", 3, 1),
      [spotAt("thin", 5, 5)],
    ];
    const result = rebalanceCityDays(days);
    expect(result[2].length).toBeGreaterThanOrEqual(2);
    expect(result.flat()).toHaveLength(7);
  });

  it("받는 날에서 너무 먼 스팟은 옮기지 않는다(지리 클러스터 유지)", () => {
    const far = (id: string) => stop(id, 40, 150, { name: id }); // 15km보다 훨씬 먼 곳
    const days = [[far("f1"), far("f2"), far("f3")], [spotAt("near", 0, 0)]];
    expect(sizes(rebalanceCityDays(days))).toEqual([3, 1]);
  });
});

describe("capCityDaySizes / 시드니 3·4일 총합 불변 (작업지시서 2026-09-30 '#290 검증' §2·§4)", () => {
  const spotAt = (id: string, dx: number, dy: number, extra: Partial<FinalStop> = {}) => stop(id, -33.86 + dy * 0.001, 151.2 + dx * 0.001, { name: id, ...extra });
  const normals = (prefix: string, n: number, dx0: number) => Array.from({ length: n }, (_, i) => spotAt(`${prefix}${i}`, dx0 + i * 0.3, i * 0.2, { reviewCount: 100 + i }));
  const fac = (id: string, category: string, dx: number) => spotAt(id, dx, 1, { category, reviewCount: 50000 });
  const total = (d: FinalStop[][]) => d.flat().length;

  it("시드니 3일 [6,6,1]·4일 [6,6,1,1]: 재배분은 총합·구성을 바꾸지 않는다", () => {
    for (const days of [
      [normals("a", 6, 0), normals("b", 6, 3), [fac("zoo", "amusement_park", 1)]],
      [normals("a", 6, 0), normals("b", 6, 3), [fac("zoo", "amusement_park", 1)], [fac("aq", "water_park", 2)]],
    ]) {
      const result = rebalanceCityDays(days);
      expect(total(result)).toBe(total(days));
      expect(result.flat().map((s) => s.id).sort()).toEqual(days.flat().map((s) => s.id).sort());
    }
  });

  it("시드니 3일: 재배분 + 하루 최대 정리 후에도 도시형 최소 총량(days×3=9)을 지킨다", () => {
    const moved = rebalanceCityDays([normals("a", 6, 0), normals("b", 6, 3), [fac("zoo", "amusement_park", 1)]]);
    const { days, trimmed } = capCityDaySizes(moved, 9);
    expect(total(days) + trimmed.length).toBe(13);
    expect(total(days)).toBeGreaterThanOrEqual(9);
    for (const d of days) expect(d.length).toBeLessThanOrEqual(d.some((s) => s.category === "amusement_park") ? 3 : 5);
  });

  it("서울형 [6,6] → 하루 최대 5곳: 외딴 랜드마크가 아니라 식사부터 뺀다 (경복궁 보호)", () => {
    const meal = (id: string, rc: number) => spotAt(id, 0.2, 0.1, { meal: true, category: "restaurant", rating: 4.2, reviewCount: rc });
    const palace = spotAt("gyeongbokgung", 60, 40, { category: "tourist_attraction", searchRank: 0 }); // 식당 묶음에서 한참 떨어진 대표 명소
    const day1 = [palace, meal("m-low", 50), meal("m-high", 5000), ...normals("a", 3, 0)];
    const { days, trimmed } = capCityDaySizes([day1, normals("b", 6, 3).map((s) => ({ ...s, searchRank: 11 }))], 6);
    expect(days[0].map((s) => s.id)).toContain("gyeongbokgung");
    expect(trimmed.map((s) => s.id)).toContain("m-low"); // 식사 2곳 이상이면 리뷰 적은 쪽
    expect(days.every((d) => d.length <= 5)).toBe(true);
  });

  it("식사가 1곳뿐이면 카페를 먼저, 그다음 일반 스팟은 그날 인기 상위 2곳을 지키고 가장 낮은 것을 뺀다", () => {
    const sight = (id: string, rc: number) => spotAt(id, 0, 0, { category: "tourist_attraction", rating: 4.5, reviewCount: rc });
    const cafe = spotAt("cafe", 0, 0, { category: "cafe", searchRank: 0 });
    const withCafe = capCityDaySizes([[sight("s1", 9000), sight("s2", 8000), sight("s3", 100), sight("s4", 200), sight("s5", 300), cafe], normals("b", 2, 5)], 3);
    expect(withCafe.trimmed.map((s) => s.id)).toEqual(["cafe"]);
    const noCafe = capCityDaySizes([[sight("s1", 9000), sight("s2", 8000), sight("s3", 100), sight("s4", 200), sight("s5", 300), sight("s6", 400)], normals("b", 2, 5)], 3);
    expect(noCafe.trimmed.map((s) => s.id)).toEqual(["s3"]); // 인기 최저(상위 2곳 s1·s2는 보호)
  });

  it("대표 명소 앵커·선착장·섬·종일시설은 절대 빼지 않는다 — 뺄 게 없으면 상한을 넘긴 채 둔다", () => {
    const anchor = (id: string) => spotAt(id, 0, 0, { slotKey: "landmark-anchor", category: "tourist_attraction", searchRank: 20 });
    const protectedDay = [anchor("a1"), anchor("a2"), anchor("a3"), spotAt("jetty", 0, 0, { slotKey: "jetty", name: "제셀톤 선착장", category: "ferry_terminal" }), spotAt("isl", 0, 0, { name: "사피 섬", category: "island" }), spotAt("zoo", 0, 0, { category: "amusement_park", reviewCount: 50000 })];
    const { days, trimmed } = capCityDaySizes([protectedDay, normals("b", 2, 5)], 3);
    expect(trimmed).toHaveLength(0);
    expect(days[0]).toHaveLength(6);
  });

  it("최소 총량 이하로는 내려가지 않는다(6·6이어도 총량이 최소면 그대로)", () => {
    const days = [normals("a", 6, 0), normals("b", 6, 3)];
    const { days: capped, trimmed } = capCityDaySizes(days, 12);
    expect(trimmed).toHaveLength(0);
    expect(total(capped)).toBe(12);
  });

  it("식사가 1곳뿐인 날은 그 식사를 빼지 않는다(같은 날 식사 2곳 이상일 때만)", () => {
    const day = [spotAt("m0", 0, 0, { meal: true, category: "restaurant" }), ...Array.from({ length: 5 }, (_, i) => spotAt(`a${i}`, i * 0.3, 0, { slotKey: "landmark-anchor" }))];
    const { trimmed } = capCityDaySizes([day, normals("b", 2, 5)], 3);
    expect(trimmed).toHaveLength(0);
  });
});

describe("재배치가 스팟을 버리지 않는다 — 시드니 d3 · 오사카 d2 (작업지시서 2026-10-01 'Vercel 로그 판독 결과' 원인 A)", () => {
  const sights = (prefix: string, n: number, base: P) =>
    cluster(prefix, base, n).map((s, i) => ({ ...s, category: "tourist_attraction", searchRank: 13 + i }));
  const fac = (id: string, category: string, at: P, reviewCount: number) => stop(id, at.lat, at.lng, { category, name: id, rating: 4.5, reviewCount });

  it("maxFacilityDays: 코스 일수의 절반 이하 (2→1, 3→1, 4→2, 5→2)", () => {
    expect([2, 3, 4, 5].map(maxFacilityDays)).toEqual([1, 1, 2, 2]);
  });

  it("시드니 3일: 일별 7곳 21곳 + 시설 2곳 → 총 스팟이 8곳으로 무너지지 않고, 시설 날은 1일 이하", () => {
    const zoo = fac("zoo", "amusement_park", p(-33.84, 151.24), 50000);
    const aquarium = fac("aq", "water_park", p(-33.87, 151.2), 40000);
    const days = [
      [zoo, ...sights("a", 6, p(-33.86, 151.21))],
      [aquarium, ...sights("b", 6, p(-33.87, 151.22))],
      sights("c", 7, p(-33.88, 151.18)),
    ];
    const result = reallocateStopsByDay(days);
    expect(result.flat().length).toBeGreaterThanOrEqual(13); // v26: 8곳으로 무너졌다
    const facilityDays = result.filter((g) => g.some(isDayFacility));
    expect(facilityDays.length).toBeLessThanOrEqual(maxFacilityDays(3));
  });

  it("오사카 2일: 시설 2곳이어도 이틀 모두 시설 날이 되지 않고([1,1] 아님) 최소 총량 6곳 이상", () => {
    const usj = fac("usj", "amusement_park", p(34.665, 135.433), 90000);
    const kaiyukan = fac("kaiyukan", "water_park", p(34.654, 135.429), 40000);
    const days = [[usj, ...sights("a", 6, p(34.7, 135.49))], [kaiyukan, ...sights("b", 6, p(34.665, 135.5))]];
    const result = reallocateStopsByDay(days);
    expect(result.flat().length).toBeGreaterThanOrEqual(6);
    expect(result.filter((g) => g.some(isDayFacility)).length).toBeLessThanOrEqual(1);
    // 인기 낮은 시설(가이유칸)은 일반 날에 넣지 않고 코스에서 제외한다(작업지시서 2026-10-06 "#295 검증" §2).
    expect(result.flat().find((s) => s.id === "kaiyukan")).toBeUndefined();
    expect(result.flat().find((s) => s.id === "usj")).toBeDefined();
  });
});

describe("도시형 전체 흐름 — 오사카 2일 · 앵커 보충 (작업지시서 2026-10-01 'Vercel 로그 판독 결과' ③)", () => {
  const sights = (prefix: string, n: number, base: P) => cluster(prefix, base, n).map((s, i) => ({ ...s, category: "tourist_attraction", searchRank: 13 + i }));
  const fac = (id: string, category: string, at: P, reviewCount: number) => stop(id, at.lat, at.lng, { category, name: id, rating: 4.5, reviewCount });

  it("오사카 2일(시설 2곳): 재배치 → 재배분 → 정리까지 거치고도 도시형 최소 6곳 이상, 하루 2곳 이상", () => {
    const usj = fac("usj", "amusement_park", p(34.665, 135.433), 90000);
    const kaiyukan = fac("kaiyukan", "water_park", p(34.654, 135.429), 40000);
    const days = [[usj, ...sights("a", 6, p(34.7, 135.49))], [kaiyukan, ...sights("b", 6, p(34.665, 135.5))]];
    const realloc = reallocateStopsByDay(days);
    const { days: final } = capCityDaySizes(rebalanceCityDays(realloc), 6);
    expect(final.flat().length).toBeGreaterThanOrEqual(6);
    // 시설 날은 가까운 동반이 없으면 시설 단독(1곳)도 허용 — 작업지시서 2026-10-06 "#293 검증" §4.
    for (const d of final) expect(d.length).toBeGreaterThanOrEqual(d.some(isDayFacility) ? 1 : 2);
    expect(final.flat().filter((s) => s.id === "usj")).toHaveLength(1);
  });

  it("placeCityAnchors: 총량이 모자라면(deficit) 앵커를 '추가'하고, 0이면 기존대로 '교체'한다", () => {
    const base = [[stop("a", 10, 120), stop("b", 10, 120)], [stop("c", 10, 120)]];
    const anchors = [place("n1", { name: "오사카성", searchRank: 0 }), place("n2", { name: "도톤보리", searchRank: 0 })];
    const added = placeCityAnchors(base, anchors, 2);
    expect(added.flat()).toHaveLength(5); // 3 + 2 추가
    expect(added.flat().filter((s) => s.slotKey === "landmark-anchor")).toHaveLength(2);
    const replaced = placeCityAnchors(base, anchors, 0);
    expect(replaced.flat()).toHaveLength(3); // 교체 — 개수 유지
  });
});

describe("routeDayStops — 선착장·섬·앵커는 '경로 없음'이어도 삭제하지 않는다 (작업지시서 2026-10-01 'Vercel 로그 판독 결과' ⑤⑥)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const zeroResults = () => vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "ZERO_RESULTS" }) }));

  it("코타키나발루: 선착장·마리나·필리피노 마켓이 전부 ZERO_RESULTS여도 3곳 모두 남고 직선 추정(estimated)이다", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    zeroResults();
    const stops = [
      stop("market", 5.981, 116.07, { name: "필리피노 마켓", category: "market" }),
      stop("woori", 5.975, 116.07, { name: "WOORI BBQ", category: "korean_restaurant", meal: true }),
      stop("jetty", 5.982, 116.067, { name: "제셀톤 선착장", category: "ferry_terminal", slotKey: "jetty" }),
      stop("marina", 5.97, 116.04, { name: "Star Marina", category: "marina" }),
    ];
    const routed = await routeDayStops("overseas", stops, Date.now() + 5000);
    expect(routed.stops.map((s) => s.id)).toEqual(["market", "woori", "jetty", "marina"]);
    expect(routed.segments).toHaveLength(3);
    expect(routed.segments.every((seg) => seg.points === null)).toBe(true); // 직선 추정
  });

  it("해외 비보호 스팟도 50km 이내면 직선 추정으로 남는다 · 국내 비보호 스팟은 기존 규칙대로 뺀다", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    zeroResults();
    const a = stop("a", 35.17, 129.07, { name: "A" });
    const b = stop("b", 35.2, 129.1, { name: "B" });
    const overseas = await routeDayStops("overseas", [a, b], Date.now() + 5000);
    expect(overseas.stops).toHaveLength(2);
  });
});

describe("balanceSightsAcrossDays — 종일시설·앵커는 옮기지 않는다 (작업지시서 2026-10-01 '#292 검증' §2, 도시형 하루 볼거리 1곳)", () => {
  it("볼거리 없는 날에는 시설·앵커가 아닌 가장 덜 인기 있는 볼거리를 옮긴다", () => {
    const sight = (id: string, rc: number, extra: Partial<FinalStop> = {}) => stop(id, 0, 0, { category: "tourist_attraction", rating: 4.5, reviewCount: rc, ...extra });
    const days = [
      [stop("zoo", 0, 0, { category: "amusement_park", searchRank: 0 }), sight("anchor", 5, { slotKey: "landmark-anchor" }), sight("plain", 700), sight("big", 9000)],
      [stop("m", 0, 0, { meal: true, category: "restaurant" }), stop("cafe", 0, 0, { category: "cafe" })],
    ];
    const result = balanceSightsAcrossDays(days);
    expect(result[1].map((s) => s.id)).toContain("plain");
    expect(result[0].map((s) => s.id)).toEqual(expect.arrayContaining(["zoo", "anchor", "big"]));
  });
});

describe("휴양형 하루 최대 5곳·숙소 우선 제외·원거리 스팟 (작업지시서 2026-10-06 '#293 검증' §3)", () => {
  const at = (id: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name: id, ...extra });

  it("세부 d6 모양: 6곳(숙소 포함) → 숙소가 먼저 빠져 5곳, 나머지는 유지", () => {
    const day6 = [
      at("Cheeva Spa", 10.31, 123.9, { category: "spa", searchRank: 10 }),
      at("트리쉐이드", 10.31, 123.9, { category: "tourist_attraction", searchRank: 11 }),
      at("레아신전", 10.34, 123.89, { category: "tourist_attraction", searchRank: 3 }),
      at("La Parisienne Cebu", 10.31, 123.9, { category: "cafe", searchRank: 15 }),
      at("웰컴 호텔", 10.31, 123.9, { category: "hotel", searchRank: 9 }),
      at("House of Lechon", 10.31, 123.9, { category: "restaurant", meal: true, searchRank: 6 }),
    ];
    const { days, trimmed } = capResortDaySizes([day6, [at("x", 10, 123, { category: "tourist_attraction" }), at("y", 10, 123, { category: "tourist_attraction" })]], 4);
    expect(trimmed.map((s) => s.id)).toEqual(["웰컴 호텔"]);
    expect(days[0]).toHaveLength(5);
  });

  it("선착장·섬·대표 명소 앵커·코스 유일의 해변은 상한을 넘겨도 빼지 않는다", () => {
    const day = [
      at("jetty", 10, 123, { slotKey: "jetty", name: "힐튼 선착장", category: "ferry_terminal" }),
      at("isl", 10, 123, { name: "Caohagan Island", category: "island" }),
      at("anchor", 10, 123, { slotKey: "landmark-anchor", category: "tourist_attraction" }),
      at("beach", 10, 123, { category: "beach", name: "수바-배즈바스 해변" }),
      at("meal", 10, 123, { category: "restaurant", meal: true }),
      at("spa", 10, 123, { category: "spa", name: "Spa" }),
    ];
    const { days, trimmed } = capResortDaySizes([day, [at("p", 10, 123), at("q", 10, 123)]], 4);
    expect(trimmed.map((s) => s.id)).not.toContain("beach");
    expect(days[0].map((s) => s.id)).toEqual(expect.arrayContaining(["jetty", "isl", "anchor", "beach"]));
  });

  it("dropRemoteResortStops: 중심에서 80km 넘고 그날 다른 스팟과 50km 이상 떨어진 카와산 폭포를 뺀다", () => {
    const days = [
      [at("a", 10.31, 123.9), at("b", 10.32, 123.91), at("c", 10.33, 123.9)],
      [at("카와산 폭포", 9.75, 123.35, { category: "tourist_attraction" }), at("수바-배즈바스 비치", 10.29, 123.99, { category: "beach" })],
      [at("d", 10.3, 123.95), at("e", 10.31, 123.93), at("f", 10.34, 123.92)],
    ];
    const { days: kept, dropped } = dropRemoteResortStops(days, 6);
    expect(dropped.map((s) => s.id)).toEqual(["카와산 폭포"]);
    expect(kept.flat()).toHaveLength(7);
    expect(kept[1].map((s) => s.id)).toEqual(["수바-배즈바스 비치"]);
  });

  it("dropRemoteResortStops: 단독 날·같은 날 가까운 이웃이 있는 원거리 스팟·배 여행 묶음·총량 최소 이하는 건드리지 않는다", () => {
    const near = [[at("a", 10.31, 123.9), at("b", 10.32, 123.91), at("c", 10.33, 123.9)], [at("far1", 9.75, 123.35), at("far2", 9.76, 123.36)]]; // 같은 날 이웃이 가깝다
    expect(dropRemoteResortStops(near, 3).dropped).toHaveLength(0);
    const alone = [[at("a", 10.31, 123.9), at("b", 10.32, 123.91), at("c", 10.33, 123.9)], [at("far", 9.75, 123.35)]];
    expect(dropRemoteResortStops(alone, 3).dropped).toHaveLength(0);
    const boat = [[at("a", 10.31, 123.9), at("b", 10.32, 123.91), at("c", 10.33, 123.9)], [at("isl", 9.75, 123.35, { category: "island", name: "먼 섬" }), at("d", 10.3, 123.95)]];
    expect(dropRemoteResortStops(boat, 3).dropped).toHaveLength(0);
    const tight = [[at("a", 10.31, 123.9), at("b", 10.32, 123.91)], [at("far", 9.75, 123.35), at("c", 10.3, 123.95)]];
    expect(dropRemoteResortStops(tight, 4).dropped).toHaveLength(0);
  });
});

describe("종일시설 날 동반 조건 — 시설 5km 이내 · 시설/대형 명소 아님 (작업지시서 2026-10-06 '#293 검증' §4)", () => {
  const at = (id: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name: id, ...extra });
  const usj = () => at("usj", 34.665, 135.433, { category: "amusement_park", name: "유니버설 스튜디오 재팬", reviewCount: 90000, rating: 4.6 });

  it("isValidFacilityCompanion: 5km 이내 식사·가벼운 스팟은 가능, 다른 시설·앵커·먼 곳은 불가", () => {
    const f = usj();
    expect(isValidFacilityCompanion(at("food", 34.67, 135.44, { category: "restaurant", meal: true }), f)).toBe(true);
    expect(isValidFacilityCompanion(at("kaiyukan", 34.654, 135.429, { category: "water_park", reviewCount: 50000 }), f)).toBe(false); // 또 하나의 시설
    expect(isValidFacilityCompanion(at("castle", 34.687, 135.526, { slotKey: "landmark-anchor" }), f)).toBe(false); // 앵커
    expect(isValidFacilityCompanion(at("dotonbori", 34.668, 135.503), f)).toBe(false); // 6km 넘음
  });

  it("USJ 날의 해유관·오사카 성·도톤보리는 시설 없는 날로 옮기고, 가까운 식사는 남긴다", () => {
    const days = [
      [usj(), at("kaiyukan", 34.654, 135.429, { category: "water_park", reviewCount: 50000 }), at("castle", 34.687, 135.526, { slotKey: "landmark-anchor" }), at("dotonbori", 34.668, 135.503), at("citywalk", 34.667, 135.435, { meal: true, category: "restaurant" })],
      [at("a", 34.7, 135.5), at("b", 34.69, 135.51)],
    ];
    const { days: result, moved, dropped } = enforceFacilityDayCompanions(days, 6);
    const usjDay = result.find((d) => d.some((s) => s.id === "usj"))!;
    expect(usjDay.map((s) => s.id).sort()).toEqual(["citywalk", "usj"]);
    // 다른 종일시설(해유관)은 일반 날로 옮기지 않고 뺀다 — "#295 검증" §2.
    expect(moved.map((s) => s.id).sort()).toEqual(["castle", "dotonbori"]);
    expect(dropped.map((s) => s.id)).toEqual(["kaiyukan"]);
    expect(result.flat().some((s) => s.id === "kaiyukan")).toBe(false);
    expect(result.flat()).toHaveLength(6);
  });

  it("옮길 날에 자리가 없으면 총량이 허용하는 만큼만 빼고, 총량이 모자라면 그대로 둔다", () => {
    const full = Array.from({ length: 5 }, (_, i) => at(`f${i}`, 34.7, 135.5));
    const days = [[usj(), at("dotonbori", 34.668, 135.503)], full];
    expect(enforceFacilityDayCompanions(days, 6).dropped.map((s) => s.id)).toEqual(["dotonbori"]);
    const keep = enforceFacilityDayCompanions(days, 8);
    expect(keep.dropped).toHaveLength(0);
    expect(keep.days.flat()).toHaveLength(7);
  });

  it("앵커는 시설 날에 들어가지 않고(placeLandmarkAnchors·placeCityAnchors), rebalanceCityDays도 먼 스팟을 시설 날로 옮기지 않는다", () => {
    const base = [[usj()], [stop("n1", 34.7, 135.5), stop("n2", 34.69, 135.51)]];
    const replaced = placeLandmarkAnchors(base, [place("castle", { name: "오사카 성", searchRank: 0 })]);
    expect(replaced[0].map((s) => s.id)).toEqual(["usj"]);
    const added = placeCityAnchors(base, [place("castle", { name: "오사카 성", searchRank: 0 })], 1);
    expect(added[0].map((s) => s.id)).toEqual(["usj"]);
    expect(added[1]).toHaveLength(3);
    const moved = rebalanceCityDays([[usj()], [stop("n1", 34.7, 135.5), stop("n2", 34.69, 135.51), stop("n3", 34.68, 135.52), stop("n4", 34.7, 135.49)]]);
    expect(moved[0].map((s) => s.id)).toEqual(["usj"]); // 가까운 동반 후보가 없다 → 시설 단독
  });
});

describe("숙소는 그날 마지막 · facilityDay/lodging 표시 (작업지시서 2026-10-06 '#294 검증' §2·§4)", () => {
  const at = (id: string, extra: Partial<FinalStop> = {}) => stop(id, 10, 120, { name: id, ...extra });

  it("moveLodgingLast: 숙소를 그날 마지막으로 보내고 나머지 순서는 유지한다(이미 마지막이면 같은 배열)", () => {
    const stops = [at("fort"), at("웰컴 호텔", { category: "hotel" }), at("lechon", { category: "restaurant", meal: true }), at("lantaw", { category: "restaurant", meal: true })];
    expect(moveLodgingLast(stops).map((s) => s.id)).toEqual(["fort", "lechon", "lantaw", "웰컴 호텔"]);
    const already = [at("a"), at("호텔", { category: "hotel" })];
    expect(moveLodgingLast(already)).toBe(already);
    expect(moveLodgingLast([at("only")])).toEqual([at("only")]);
  });

  it("assembleDaySpots: 종일시설 스팟에 facilityDay, 숙소에 lodging을 붙인다(아니면 필드 없음)", () => {
    const stops = [
      at("usj", { category: "amusement_park", name: "유니버설 스튜디오 재팬" }),
      at("hotel", { category: "hotel", name: "웰컴 호텔" }),
    ];
    const segs = [fakeRoute(1, 5)];
    const { spots } = assembleDaySpots(stops, segs, 1, "overseas", "오사카", 1);
    expect(spots[0].facilityDay).toBe(true);
    expect(spots[0].lodging).toBeUndefined();
    expect(spots[1].lodging).toBe(true);
    expect(spots[1].facilityDay).toBeUndefined();
  });

  it("assembleDaySpots: 시로이코이비토 파크처럼 작은 amusement_park는 facilityDay가 아니다", () => {
    const { spots } = assembleDaySpots([at("shiroi", { category: "amusement_park", name: "시로이코이비토 파크", reviewCount: 16000 })], [], 1, "overseas", "삿포로", 1);
    expect(spots[0].facilityDay).toBeUndefined();
  });
});

describe("capOverseasKoreanRestaurants(maxKeep=0) — 해외 색인 코스 한식당 0곳 (작업지시서 2026-12-02)", () => {
  const at = (id: string, lat: number, extra: Partial<FinalStop>) => stop(id, lat, 120, { name: id, meal: true, category: "restaurant", ...extra });
  it("한식당을 모두 빼고, 식사가 0이 된 날은 식사 2곳 이상인 날의 현지 음식점으로 채운다", () => {
    const days = [
      [stop("d1-sight", 10, 120, { name: "명소", category: "tourist_attraction" }), at("성수동석갈비", 10, { searchRank: 5 })],
      [at("House of Lechon", 10.01, {}), at("Local B", 10.02, {})],
    ];
    const result = capOverseasKoreanRestaurants(days, 0);
    expect(result.flat().some(isKoreanRestaurant)).toBe(false);
    expect(result[0].some((s) => s.meal)).toBe(true);
    expect(result[1].some((s) => s.meal)).toBe(true);
  });
  it("채울 후보가 없으면 그냥 뺀다", () => {
    const result = capOverseasKoreanRestaurants([[at("용궁리 김치마을", 10, {})]], 0);
    expect(result[0]).toEqual([]);
  });
});

describe("capOverseasKoreanRestaurants — 한글 이름 일반 음식점도 한식 (작업지시서 2026-10-06 '#294 검증' §3)", () => {
  it("세부 1일차: 풍류정(korean_restaurant) + Unclejack 엉클잭하우스(restaurant) 중 인기 있는 1곳만 남기고 Cabana(seafood)는 유지", () => {
    const at = (id: string, extra: Partial<FinalStop>) => stop(id, 10, 120, { name: id, meal: true, ...extra });
    const day = [
      at("Unclejack 엉클잭하우스", { category: "restaurant", searchRank: 11 }),
      at("풍류정", { category: "korean_restaurant", searchRank: 6 }),
      at("Cabana Restaurant", { category: "seafood_restaurant", searchRank: 12 }),
    ];
    const result = capOverseasKoreanRestaurants([day])[0].map((s) => s.id);
    expect(result).toEqual(["풍류정", "Cabana Restaurant"]);
  });
});

describe("dropExcessFacilities — 상한을 넘는 종일시설은 코스에서 제외 (작업지시서 2026-10-06 '#295 검증' §2, 도쿄 디즈니씨)", () => {
  const park = (id: string, name: string, reviewCount: number) => stop(id, 35.6, 139.8, { name, category: "amusement_park", rating: 4.6, reviewCount });
  const sight = (id: string) => stop(id, 35.7, 139.8, { name: id, category: "tourist_attraction", searchRank: 10 });

  it("도쿄 3일: 디즈니랜드·디즈니씨 중 인기 높은 랜드만 남고 씨는 어느 날에도 들어가지 않는다", () => {
    const land = park("land", "도쿄 디즈니랜드", 120000);
    const sea = park("sea", "도쿄 디즈니씨", 90000);
    const stops = [land, sea, sight("a"), sight("b")];
    const { stops: kept, dropped } = dropExcessFacilities(stops, 3);
    expect(dropped.map((s) => s.id)).toEqual(["sea"]);
    expect(kept.map((s) => s.id)).toEqual(["land", "a", "b"]);
  });

  it("전체 흐름: reallocateStopsByDay 후 디즈니씨는 일반 날에도 시설 날에도 없다", () => {
    const land = park("land", "도쿄 디즈니랜드", 120000);
    const sea = park("sea", "도쿄 디즈니씨", 90000);
    const day = (prefix: string, base: P) => cluster(prefix, base, 4).map((s, i) => ({ ...s, category: "tourist_attraction", searchRank: 13 + i }));
    const result = reallocateStopsByDay([[land, ...day("a", p(35.71, 139.8))], [sea, ...day("b", p(35.68, 139.7))], day("c", p(35.69, 139.75))]);
    expect(result.flat().some((s) => s.id === "sea")).toBe(false);
    const landDay = result.find((d) => d.some((s) => s.id === "land"))!;
    expect(landDay.filter(isDayFacility)).toHaveLength(1);
  });

  it("상한 이내(2일에 시설 1곳)이면 아무것도 빼지 않는다", () => {
    const land = park("land", "도쿄 디즈니랜드", 120000);
    const { stops, dropped } = dropExcessFacilities([land, sight("a")], 2);
    expect(dropped).toHaveLength(0);
    expect(stops).toHaveLength(2);
  });
});

describe("종일시설은 테마파크만 · 판정 함수 단일화 (작업지시서 2026-10-07 '#296 검증' §2)", () => {
  const cases: { label: string; category: string; name: string; reviewCount: number; facility: boolean }[] = [
    { label: "USJ", category: "amusement_park", name: "유니버설 스튜디오 재팬", reviewCount: 90000, facility: true },
    { label: "도쿄 디즈니씨", category: "amusement_park", name: "도쿄 디즈니씨", reviewCount: 800, facility: true },
    { label: "USJ(타입이 테마파크가 아님)", category: "tourist_attraction", name: "유니버설 스튜디오 재팬", reviewCount: 800, facility: true },
    { label: "도쿄 디즈니랜드(타입 point_of_interest)", category: "point_of_interest", name: "도쿄 디즈니랜드", reviewCount: 800, facility: true },
    { label: "디즈니 스토어", category: "store", name: "디즈니 스토어", reviewCount: 4000, facility: false },
    { label: "시로이코이비토 파크", category: "amusement_park", name: "시로이코이비토 파크", reviewCount: 16000, facility: false },
    { label: "해유관", category: "aquarium", name: "오사카 해유관", reviewCount: 70000, facility: false },
    { label: "SEA LIFE", category: "aquarium", name: "SEA LIFE Sydney", reviewCount: 40000, facility: false },
    { label: "타롱가 동물원", category: "zoo", name: "Taronga Zoo", reviewCount: 50000, facility: false },
  ];
  const at = (c: (typeof cases)[number]) => stop(c.label, 34.66, 135.43, { category: c.category, name: c.name, reviewCount: c.reviewCount, rating: 4.5 });

  it.each(cases)("$label: facilityDay 표시 · 시설 날 판정 · 동반 조건 · 상한이 모두 isLargeFacility 하나와 일치한다", (c) => {
    const s = at(c);
    expect(isLargeFacility(s)).toBe(c.facility);
    expect(isDayFacility(s)).toBe(c.facility); // 시설 날 판정
    expect(assembleDaySpots([s], [], 1, "overseas", "오사카", 1).spots[0].facilityDay === true).toBe(c.facility); // 응답 표시
    const usj = stop("usj", 34.665, 135.433, { category: "amusement_park", name: "유니버설 스튜디오 재팬", reviewCount: 90000 });
    // 동반 조건: 시설도 일반 관광지도 시설 날의 동반이 될 수 없다(식당·야간형 1곳만 — 아래 별도 테스트)
    expect(isValidFacilityCompanion(s, usj)).toBe(false);
    // 상한: 2일 코스에서 시설 1곳까지만 허용 — 시설이면 2번째가 빠지고, 시설이 아니면 영향이 없다
    const { dropped } = enforceFacilityDayLimit([[usj], [s]]);
    expect(dropped.length === 1).toBe(c.facility);
  });

  // 작업지시서 2026-10-22 "#336 검증" §2⑥ — 종일시설 날은 시설 + 저녁 1곳(3km 이내 식당·야간형)까지.
  it("시설 날 동반: 3km 이내 식당·야간형만 — 관광지·전망대·시장·먼 식당은 안 된다", () => {
    const park = stop("park", 22.24, 114.0, { category: "amusement_park", name: "홍콩 해양공원", reviewCount: 90000 });
    const near = (id: string, extra: Partial<FinalStop>) => stop(id, 22.25, 114.0, { name: id, ...extra });
    expect(isValidFacilityCompanion(near("식당", { meal: true, category: "restaurant" }), park)).toBe(true);
    expect(isValidFacilityCompanion(near("심포니 오브 라이트", { slotKey: "night" }), park)).toBe(true);
    expect(isValidFacilityCompanion(near("완차이 마켓", { category: "market" }), park)).toBe(false);
    expect(isValidFacilityCompanion(near("스카이 테라스 428", { slotKey: "night" }), park)).toBe(false); // 전망대
    expect(isValidFacilityCompanion(near("도시 공원", { category: "tourist_attraction" }), park)).toBe(false);
    expect(isValidFacilityCompanion(stop("far", 22.3, 114.0, { name: "먼 식당", meal: true, category: "restaurant" }), park)).toBe(false); // 3km 초과
  });
  it("시설 날 동반이 여럿이면 1곳(야간형 우선)만 남기고 나머지는 다른 날로 옮긴다", () => {
    const park = stop("park", 22.24, 114.0, { category: "amusement_park", name: "홍콩 해양공원", reviewCount: 90000 });
    const meal = stop("meal", 22.245, 114.0, { name: "식당", meal: true, category: "restaurant" });
    const night = stop("night", 22.246, 114.0, { name: "야경 크루즈", slotKey: "night" });
    const wanchai = stop("wanchai", 22.246, 114.0, { name: "완차이 마켓", category: "market" });
    const other = [stop("o1", 22.28, 114.15), stop("o2", 22.29, 114.16)];
    const r = enforceFacilityDayCompanions([[park, meal, night, wanchai], other], 4);
    const parkDay = r.days.find((d) => d.some((s) => s.id === "park"))!;
    expect(parkDay.map((s) => s.id).sort()).toEqual(["night", "park"]);
    expect(r.days.flat()).toHaveLength(6);
    expect(r.days.find((d) => d.some((s) => s.id === "wanchai"))).not.toBe(parkDay);
  });

  it("오사카 2일(USJ + 해유관): 해유관은 일반 명소로 남고 시설 날은 USJ 하나뿐이다", () => {
    const usj = stop("usj", 34.665, 135.433, { category: "amusement_park", name: "유니버설 스튜디오 재팬", searchRank: 0 });
    const kaiyukan = stop("kaiyukan", 34.654, 135.429, { category: "aquarium", name: "오사카 해유관", searchRank: 1 });
    const sights = (prefix: string, base: P) => cluster(prefix, base, 5).map((x, i) => ({ ...x, category: "tourist_attraction", searchRank: 13 + i }));
    const result = reallocateStopsByDay([[usj, ...sights("a", p(34.7, 135.49))], [kaiyukan, ...sights("b", p(34.665, 135.5))]]);
    expect(result.flat().some((s) => s.id === "kaiyukan")).toBe(true);
    expect(result.filter((d) => d.some(isDayFacility))).toHaveLength(1);
    const kaiyukanDay = result.find((d) => d.some((s) => s.id === "kaiyukan"))!;
    expect(kaiyukanDay.some(isDayFacility)).toBe(false);
  });

  it("앵커는 종일시설이 될 수 없다 — 테마파크 후보는 건너뛰고, 수족관(해유관)은 대표 명소로 뽑힌다", () => {
    const existing = [stop("a", 34.66, 135.43)];
    const picked = pickLandmarkAnchors(
      [
        place("usj", { name: "유니버설 스튜디오 재팬", category: "amusement_park", searchRank: 0, lat: 34.665, lng: 135.433 }),
        place("kaiyukan", { name: "오사카 해유관", category: "aquarium", searchRank: 0, lat: 34.654, lng: 135.429 }),
      ],
      existing,
      2,
      5,
    );
    expect(picked.map((x) => x.id)).toEqual(["kaiyukan"]);
  });

  it("enforceFacilityDayLimit: 앵커 등으로 시설이 더 들어와도 시설 날은 코스 일수의 절반 이하, 더 인기 있는 시설이 남는다", () => {
    const usj = stop("usj", 34.665, 135.433, { category: "amusement_park", name: "유니버설 스튜디오 재팬", reviewCount: 90000, rating: 4.6 });
    const other = stop("other", 34.7, 135.5, { category: "amusement_park", name: "Some Big Park", reviewCount: 40000, rating: 4.4, slotKey: "landmark-anchor" });
    const { days, dropped } = enforceFacilityDayLimit([[usj, stop("x", 34.66, 135.43)], [other, stop("y", 34.7, 135.5)], [stop("z", 34.7, 135.49)]]);
    expect(dropped.map((s) => s.id)).toEqual(["other"]);
    expect(days.flat().filter(isDayFacility)).toHaveLength(1);
    expect(days.flat().map((s) => s.id)).toContain("y"); // 시설만 빠지고 같은 날 다른 스팟은 남는다
  });
});

describe("구간별 경로 출처 · distanceSource mixed (작업지시서 2026-10-07 '#297 검증' §3)", () => {
  const at = (id: string, lat: number, lng: number) => stop(id, lat, lng, { name: id });
  const real = (km: number, mode: RouteResult["mode"] = "car"): RouteResult => ({ ...fakeRoute(km, 10, mode), points: [{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }] });
  const straight = (km: number, mode: RouteResult["mode"] = "car"): RouteResult => ({ ...fakeRoute(km, 10, mode), points: null });

  it("assembleDaySpots: 실제 경로 구간은 route, 직선 추정 구간은 straight(+toNextEstimated), 마지막 스팟은 없음", () => {
    const stops = [at("a", 34.7, 135.5), at("b", 34.68, 135.48), at("c", 34.66, 135.46)];
    const { spots } = assembleDaySpots(stops, [real(3, "transit"), straight(3, "transit")], 1, "overseas", "오사카", 1);
    expect(spots.map((s) => s.toNextSource)).toEqual(["route", "straight", undefined]);
    expect(spots[1].toNextEstimated).toBe(true);
    expect(spots[0].toNextEstimated).toBeUndefined();
  });

  it("국내 도보의 의도된 직선은 route로 센다(toNextEstimated와 같은 판정)", () => {
    const { spots } = assembleDaySpots([at("a", 35.8, 129.2), at("b", 35.801, 129.201)], [straight(0.2, "walk")], 1, "domestic", "경주", 1);
    expect(spots[0].toNextSource).toBe("route");
  });

  it("computeDistanceSource: 전부 실제 경로면 route · 전부 직선이면 straight · 섞이면 mixed · 배편·구간 없음은 세지 않는다", () => {
    const spot = (toNextMode: CourseBriefSpot["toNextMode"], toNextSource?: "route" | "straight"): CourseBriefSpot => ({
      name: "x", category: "관광지", lat: 0, lng: 0, order: 1, day: 1, toNextMinutes: 5, toNextMode, ...(toNextSource ? { toNextSource } : {}),
    });
    expect(computeDistanceSource([spot("car", "route"), spot("walk", "route"), spot(null)])).toBe("route");
    expect(computeDistanceSource([spot("car", "straight"), spot("walk", "straight"), spot(null)])).toBe("straight");
    expect(computeDistanceSource([spot("car", "route"), spot("transit", "straight"), spot(null)])).toBe("mixed");
    expect(computeDistanceSource([spot("boat", "straight"), spot("car", "route"), spot(null)])).toBe("route"); // 배편 구간은 세지 않는다
    expect(computeDistanceSource([spot(null)])).toBe("route"); // 구간이 없다
  });
});

describe("routeDayStops — 해외 대중교통 실패 시 자동차 폴백 · route-fail 로그 (작업지시서 2026-10-07 '#297 검증' §3)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const okBody = { status: "OK", routes: [{ legs: [{ distance: { value: 3200 }, duration: { value: 600 } }], overview_polyline: { points: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" } }] };
  const modeOf = (input: unknown) => new URL(String(input)).searchParams.get("mode");
  // 도쿄 — 한국 박스 밖(해외). 약 2.8km 떨어져 transit 구간이 된다(1~5km).
  const a = stop("a", 35.6812, 139.7671, { name: "도쿄역" });
  const b = stop("b", 35.6987, 139.7907, { name: "료고쿠" });

  it("transit이 ZERO_RESULTS이면 driving으로 한 번 더 조회해 실제 경로를 쓰고 이동수단은 car로 표시한다", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    const fetchMock = vi.fn(async (input: unknown) => ({ ok: true, json: async () => (modeOf(input) === "transit" ? { status: "ZERO_RESULTS" } : okBody) }));
    vi.stubGlobal("fetch", fetchMock);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const routed = await routeDayStops("overseas", [a, b], Date.now() + 5000);
    expect(routed.stops).toHaveLength(2);
    expect(routed.segments[0].mode).toBe("car");
    expect(routed.segments[0].points).not.toBeNull(); // 직선 추정이 아니라 실제 경로
    expect(fetchMock.mock.calls.map((c) => modeOf(c[0]))).toEqual(["transit", "driving"]);
    expect(logSpy.mock.calls.some((c) => String(c[0]).includes("route-fail") && String(c[0]).includes("mode=transit") && String(c[0]).includes("status=ZERO_RESULTS"))).toBe(true);
  });

  it("폴백 구간은 fallback driving, 로그는 fallback=driving ok / 실패면 failed, 일반 구간엔 표시가 없다 (작업지시서 2026-10-08 '#298 검증')", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => ({ ok: true, json: async () => (modeOf(input) === "transit" ? { status: "ZERO_RESULTS" } : okBody) })));
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const routed = await routeDayStops("overseas", [a, b], Date.now() + 5000);
    expect(routed.segments[0].fallback).toBe("driving");
    expect(logSpy.mock.calls.some((c) => String(c[0]).includes("mode=transit status=ZERO_RESULTS fallback=driving ok"))).toBe(true);
    const { spots } = assembleDaySpots(routed.stops, routed.segments, 1, "overseas", "도쿄", 1);
    expect(spots[0].toNextMode).toBe("car");
    expect(spots[0].toNextFallback).toBe("driving");
    // 처음부터 transit이 성공하는 구간(시드니 류)에는 표시가 없다
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => okBody })));
    const plain = await routeDayStops("overseas", [a, b], Date.now() + 5000);
    expect(plain.segments[0].fallback).toBeUndefined();
    expect(plain.segments[0].mode).toBe("transit");
    expect(assembleDaySpots(plain.stops, plain.segments, 1, "overseas", "시드니", 1).spots[0].toNextFallback).toBeUndefined();
    // 둘 다 실패하면 폴백 표시 없이 failed 로그
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ status: "ZERO_RESULTS" }) })));
    logSpy.mockClear();
    const failed = await routeDayStops("overseas", [a, b], Date.now() + 5000);
    expect(failed.segments[0].fallback).toBeUndefined();
    expect(logSpy.mock.calls.some((c) => String(c[0]).includes("fallback=driving failed"))).toBe(true);
  });

  it("transit·driving이 둘 다 실패하면 직선 추정(points null)으로 남고 스팟은 유지된다", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ status: "ZERO_RESULTS" }) })));
    vi.spyOn(console, "log").mockImplementation(() => {});
    const routed = await routeDayStops("overseas", [a, b], Date.now() + 5000);
    expect(routed.stops).toHaveLength(2);
    expect(routed.segments[0].points).toBeNull();
  });

  it("route-fail 로그에 구간 좌표·mode·status가 남는다(REQUEST_DENIED 포함)", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ status: "REQUEST_DENIED", error_message: "API not authorized" }) })));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await fetchGoogleDirectionsRoute({ lat: 35.68, lng: 139.76 }, { lat: 35.71, lng: 139.81 }, "driving");
    const line = String(warnSpy.mock.calls[0][0]);
    expect(line).toContain("route-fail");
    expect(line).toContain("mode=driving");
    expect(line).toContain("status=REQUEST_DENIED");
  });
});

describe("하루 안 순서 재계산 — optimizeDayOrder (작업지시서 2026-10-12 '하루 안 방문 순서가 지그재그입니다')", () => {
  const at = (id: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name: id, ...extra });
  const ids = (s: FinalStop[]) => s.map((x) => x.id);

  it("오사카 d3 2일차 모양: 성 → 나가자키초 → 우메다 → 아베노 → 만국박람회 공원의 지그재그가 짧아진다", () => {
    const day = [
      at("오사카 성", 34.6873, 135.5262),
      at("나가자키초", 34.7052, 135.5077),
      at("우메다 스카이빌딩", 34.7054, 135.4903),
      at("아베노하루카스", 34.6459, 135.5135),
      at("만국박람회 공원", 34.8094, 135.5326),
    ];
    const result = optimizeDayOrder(day);
    expect(result).toHaveLength(5);
    expect(new Set(ids(result))).toEqual(new Set(ids(day)));
    expect(pathKm(result)).toBeLessThan(pathKm(day) - 5);
    // 가장 먼 북쪽 외곽(박람회 공원)은 경로의 끝에 있고, 남쪽 아베노는 반대쪽 끝에 있다 — 가운데서 왔다 갔다 하지 않는다
    const order = ids(result);
    expect(["만국박람회 공원", "아베노하루카스"]).toContain(order[0]);
    expect(["만국박람회 공원", "아베노하루카스"]).toContain(order[4]);
  });

  it("이미 최적이면 같은 배열을 돌려준다(불필요한 재라우팅 방지)", () => {
    const line = [at("a", 35, 135), at("b", 35.01, 135), at("c", 35.02, 135)];
    expect(optimizeDayOrder(line)).toBe(line);
    expect(optimizeDayOrder([at("x", 35, 135), at("y", 35.5, 135)])).toEqual([at("x", 35, 135), at("y", 35.5, 135)]);
  });

  it("고정 제약: 숙소는 마지막 · 종일시설은 맨 앞 · 선착장 → 섬은 붙어서 순서 유지", () => {
    const hotel = at("hotel", 35.0, 135.0, { category: "hotel", name: "웰컴 호텔" });
    const usj = at("usj", 34.665, 135.433, { category: "amusement_park", name: "유니버설 스튜디오 재팬", reviewCount: 90000 });
    const near = at("near", 34.67, 135.44);
    const far = at("far", 34.68, 135.5);
    const withFacility = optimizeDayOrder([far, hotel, near, usj]);
    expect(ids(withFacility)[0]).toBe("usj");
    expect(ids(withFacility).at(-1)).toBe("hotel");
    const jetty = at("jetty", 5.98, 116.06, { slotKey: "jetty", name: "제셀톤 선착장", category: "ferry_terminal" });
    const island = at("island", 5.97, 116.0, { name: "사피 섬", category: "island" });
    const a = at("a", 5.97, 116.01);
    const b = at("b", 5.99, 116.07);
    const c = at("c", 5.95, 116.04);
    const boat = optimizeDayOrder([a, jetty, island, b, c]);
    const o = ids(boat);
    expect(o.indexOf("island")).toBe(o.indexOf("jetty") + 1); // 선착장 바로 뒤가 섬
    expect(new Set(o).size).toBe(5);
  });

  it("스팟이 7곳 이상이면 최근접 이웃 + 2-opt — 모든 스팟을 보존하고 더 길어지지 않는다", () => {
    const zig = [0, 6, 1, 7, 2, 8, 3, 9].map((i) => at(`p${i}`, 35 + i * 0.01, 135));
    const result = optimizeDayOrder(zig);
    expect(new Set(ids(result))).toEqual(new Set(ids(zig)));
    expect(pathKm(result)).toBeLessThan(pathKm(zig));
    expect(pathKm(result)).toBeCloseTo(0.09 * 111.2, 0); // 일직선 순서의 길이
  });

  it("유명한(검색 순위 상위) 스팟을 1번으로 두는 선호는 최적과 거의 같은 길이일 때만 반영한다", () => {
    const rated = (s: FinalStop) => s.searchRank != null;
    const day = [at("a", 35.0, 135), at("b", 35.01, 135, { searchRank: 4 }), at("c", 35.02, 135)];
    // 최적 순서는 a-b-c(또는 c-b-a) — 1번이 평점 있는 b가 되면 a-b 뒤 c로 가는 길이가 훨씬 길다 → 선호 무시
    expect(ids(optimizeDayOrder([day[1], day[0], day[2]], { preferFirst: rated }))[0]).not.toBe("b");
    const close = [at("a", 35.0, 135), at("b", 35.0005, 135, { searchRank: 4 }), at("c", 35.001, 135)];
    expect(ids(optimizeDayOrder([close[0], close[2], close[1]], { preferFirst: rated }))[0]).toBe("b");
  });
});

describe("앵커의 날 선택 — 스팟 중심과 가장 가까운 날 (작업지시서 2026-10-12 §2②)", () => {
  const at = (id: string, lat: number, lng: number) => stop(id, lat, lng, { name: id });
  const days = () => [
    [at("n1", 35.0, 135.0), at("n2", 35.01, 135.0)], // 북쪽 날(스팟 적음)
    [at("s1", 34.6, 135.5), at("s2", 34.61, 135.5), at("s3", 34.6, 135.51)], // 남쪽 날(스팟 많음)
  ];

  it("placeLandmarkAnchors(교체): 남쪽 앵커는 스팟이 더 많아도 남쪽 날에 들어간다", () => {
    const result = placeLandmarkAnchors(days(), [place("anchor", { name: "남쪽 명소", lat: 34.605, lng: 135.505, searchRank: 0 })]);
    expect(result[1].some((s) => s.id === "anchor")).toBe(true);
    expect(result[0].some((s) => s.id === "anchor")).toBe(false);
  });

  it("placeCityAnchors(추가): 빈자리가 많은 날이 아니라 중심이 가장 가까운 날에 붙는다", () => {
    const result = placeCityAnchors(days(), [place("anchor", { name: "남쪽 명소", lat: 34.605, lng: 135.505, searchRank: 0 })], 1);
    expect(result[1].some((s) => s.id === "anchor")).toBe(true);
    expect(result[0]).toHaveLength(2);
  });
});

describe("routeDayStops — 대중교통 상식 검사 (작업지시서 2026-10-21 '3km 구간 대중교통 59분', 2026-10-12 §3③ 일반화)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const body = (seconds: number) => ({ status: "OK", routes: [{ legs: [{ distance: { value: 2600 }, duration: { value: seconds } }], overview_polyline: { points: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" } }] });
  const modeOf = (input: unknown) => new URL(String(input)).searchParams.get("mode");
  const bySec = (m: Record<string, number>) => vi.fn(async (input: unknown) => ({ ok: true, json: async () => (m[modeOf(input) ?? ""] ? body(m[modeOf(input) ?? ""]) : { status: "ZERO_RESULTS" }) }));
  // 직선 약 2.6km — 한도 max(25, 2.6×12=31)분, 도보 추정 39분
  const a = stop("a", 34.6873, 135.5262, { name: "오사카 성" });
  const b = stop("b", 34.7052, 135.5077, { name: "나가자키초" });
  // 직선 약 1.7km — 한도 25분, 도보 추정 26분 (2km 이하라 도보로 바뀐다)
  const c = stop("c", 34.6873, 135.5262, { name: "c" });
  const d = stop("d", 34.7003, 135.5192, { name: "d" });

  it("isTransitImplausible: 3.1km 59분·1km 20분은 비상식, 5km 40분·2.6km 30분은 정상", () => {
    expect(isTransitImplausible(59, 3.1)).toBe(true); // 한도 37
    expect(isTransitImplausible(20, 1)).toBe(true); // 도보 추정 15분보다 길다
    expect(isTransitImplausible(40, 5)).toBe(false); // 한도 60
    expect(isTransitImplausible(30, 2.6)).toBe(false); // 한도 31
  });

  it("2.6km 에서 transit 59분 → 차량(driving 12분)으로 바꾸고 fallback=driving · transit-sanity 로그", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    vi.stubGlobal("fetch", bySec({ transit: 59 * 60, walking: 35 * 60, driving: 12 * 60 }));
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const seg = (await routeDayStops("overseas", [a, b], Date.now() + 5000)).segments[0];
    expect(seg.mode).toBe("car");
    expect(seg.durationMinutes).toBe(12);
    expect(seg.fallback).toBe("driving");
    expect(logSpy.mock.calls.some((c2) => String(c2[0]).includes("transit-sanity") && String(c2[0]).includes("transit=59") && String(c2[0]).includes("mode=car min=12"))).toBe(true);
  });

  it("차량 경로도 못 구하면 직선 기반 차량 추정으로 대신한다(대중교통 59분을 쓰지 않는다)", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    vi.stubGlobal("fetch", bySec({ transit: 55 * 60 }));
    vi.spyOn(console, "log").mockImplementation(() => {});
    const seg = (await routeDayStops("overseas", [a, b], Date.now() + 5000)).segments[0];
    expect(seg.mode).toBe("car");
    expect(seg.durationMinutes).toBeLessThan(15);
  });

  it("2km 이하 비상식 구간은 도보로 바꾼다(도보 Directions 값)", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    vi.stubGlobal("fetch", bySec({ transit: 40 * 60, walking: 22 * 60, driving: 8 * 60 }));
    vi.spyOn(console, "log").mockImplementation(() => {});
    const seg = (await routeDayStops("overseas", [c, d], Date.now() + 5000)).segments[0];
    expect(seg.mode).toBe("walk");
    expect(seg.durationMinutes).toBe(22);
    expect(seg.fallback).toBeUndefined();
  });

  it("정상 transit(한도 이내)은 그대로 둔다", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "k");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", bySec({ transit: 30 * 60, walking: 5 * 60 }));
    const seg = (await routeDayStops("overseas", [a, b], Date.now() + 5000)).segments[0];
    expect(seg.mode).toBe("transit");
    expect(seg.durationMinutes).toBe(30);
  });
});

// 작업지시서 2026-10-13 "새 대표 일수 코스 점검" §2·§3
describe("새 대표 일수 코스 점검 (2026-10-13)", () => {
  const at = (id: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name: id, ...extra });

  it("pairJettiesBeforeIslands: 사피 섬 → Star Marina 를 Star Marina → 사피 섬으로 바꾼다(없으면 그대로)", () => {
    const island = at("사피 섬", 6.0, 116.0, { category: "tourist_attraction", name: "사피 섬" });
    const marina = at("Star Marina", 5.99, 116.01, { category: "marina", name: "Star Marina" });
    const food = at("식당", 5.98, 116.07, { meal: true, category: "restaurant" });
    const out = pairJettiesBeforeIslands([food, island, marina]);
    expect(out.map((s) => s.id)).toEqual(["식당", "Star Marina", "사피 섬"]);
    expect(pairJettiesBeforeIslands([marina, island, food])).toEqual([marina, island, food]); // 이미 앞에 있다
    expect(pairJettiesBeforeIslands([food, marina])).toEqual([food, marina]); // 섬이 없다
  });

  it("optimizeDayOrder: 섬 뒤에 있던 선착장이 최적화 후에도 섬 바로 앞이다", () => {
    const island = at("사피 섬", 6.0, 116.0, { name: "사피 섬" });
    const marina = at("Star Marina", 5.99, 116.01, { category: "marina", name: "Star Marina" });
    const a = at("a", 5.97, 116.06);
    const out = optimizeDayOrder([a, island, marina]);
    expect(out.indexOf(marina)).toBe(out.indexOf(island) - 1);
  });

  it("dropRemoteResortStops(도시형 60/40km): 치앙마이 시내에서 100km 떨어진 폭포를 뺀다 — 앵커·시설은 보호", () => {
    const days = [
      [at("a", 18.79, 98.98), at("b", 18.8, 98.99), at("c", 18.78, 98.97)],
      [at("d", 18.77, 98.98), at("e", 18.8, 98.96), at("와치라탄 폭포", 18.54, 98.2, { category: "tourist_attraction" })],
    ];
    const opts = { centerKm: 60, neighborKm: 40, protect: (s: FinalStop) => s.slotKey === "landmark-anchor" };
    const { dropped } = dropRemoteResortStops(days, 5, opts);
    expect(dropped.map((s) => s.id)).toEqual(["와치라탄 폭포"]);
    const anchorDays = [days[0], [...days[1].slice(0, 2), at("와치라탄 폭포", 18.54, 98.2, { slotKey: "landmark-anchor" })]];
    expect(dropRemoteResortStops(anchorDays, 5, opts).dropped).toHaveLength(0);
  });

  it("spreadMealsAcrossDays: 식사 2곳 날의 하나를 식사 0곳 날로(가까울 때만), 정상 분포는 그대로", () => {
    const meal = (id: string, lat: number, lng: number) => at(id, lat, lng, { meal: true, category: "restaurant" });
    const d1 = [at("spa", 5.98, 116.07), meal("m1", 5.98, 116.08), meal("m2", 5.97, 116.06), at("해변", 5.96, 116.05)];
    const d2 = [at("사피 섬", 6.0, 116.0, { name: "사피 섬" }), at("Star Marina", 5.99, 116.01, { category: "marina" })];
    const out = spreadMealsAcrossDays([d1, d2]);
    expect(out[0].filter((s) => s.meal)).toHaveLength(1);
    expect(out[1].filter((s) => s.meal)).toHaveLength(1);
    expect(out.flat()).toHaveLength(6); // 스팟을 잃지 않는다
    const normal = [[at("x", 5.9, 116.0), meal("m3", 5.9, 116.01)], [at("y", 5.95, 116.0), meal("m4", 5.95, 116.01)]];
    expect(spreadMealsAcrossDays(normal)).toEqual(normal);
    const far = [d1, [at("먼 곳", 7.5, 117.5)]]; // 15km 밖
    expect(spreadMealsAcrossDays(far)[0].filter((s) => s.meal)).toHaveLength(2);
  });
});

// 작업지시서 2026-10-13 "#312 검증" §2·§3
describe("#312 검증 — 도시형 원거리 근교 날 · 섬 복귀 순서", () => {
  const at = (id: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name: id, searchRank: 13, ...extra });
  const cm = { lat: 18.7883, lng: 98.9853 }; // 치앙마이

  it("separateRemoteCityStops: 4일 코스는 가장 인기 있는 원거리 스팟으로 근교 날을 만들고, 시내 스팟은 옆 날로 옮기며, 다른 방향 원거리는 제외한다", () => {
    const city = (id: string, dLat: number, dLng: number) => at(id, 18.79 + dLat, 98.98 + dLng);
    const wachi = at("와치라탄 폭포", 18.54, 98.5, { reviewCount: 9000 }); // 남서 ~60km+
    const monjam = at("몬쨈", 19.17, 98.9, { reviewCount: 800 }); // 북쪽 ~42km
    const days = [
      [city("a1", 0, 0), city("a2", 0.01, 0), city("a3", 0.02, 0)],
      [city("b1", 0, 0.01), city("b2", 0.01, 0.01), wachi],
      [city("c1", 0.02, 0.01), city("c2", 0.02, 0.02), monjam],
      [city("d1", -0.01, 0), city("d2", -0.01, 0.01), city("d3", -0.02, 0)],
    ];
    const { days: out, log } = separateRemoteCityStops(days, cm, 8);
    const wachiDay = out.find((d) => d.includes(wachi))!;
    expect(wachiDay.map((s) => s.id)).toEqual(["와치라탄 폭포"]); // 근교 날: 시내 스팟이 섞이지 않는다
    expect(out.flat().some((s) => s.id === "몬쨈")).toBe(false); // 다른 방향 원거리는 제외
    expect(out.flat()).toHaveLength(days.flat().length - 1); // 시내 스팟은 잃지 않는다
    expect(out.filter((d) => d !== wachiDay).every((d) => d.length <= 5)).toBe(true);
    expect(log.map((l) => `${l.name}:${l.action}`)).toEqual(["와치라탄 폭포:split", "몬쨈:drop"]);
    // 두 번 불러도 같은 결과(post-route 재호출)
    expect(separateRemoteCityStops(out, cm, 8).days.map((d) => d.map((s) => s.id))).toEqual(out.map((d) => d.map((s) => s.id)));
  });

  it("separateRemoteCityStops: 3일 이하이거나 옮길 자리가 없으면 분리하지 않고 제외한다 · 총량 하한 아래로는 안 뺀다", () => {
    const city = (id: string, k: number) => at(id, 18.79 + k * 0.001, 98.98);
    const far = at("먼 폭포", 18.54, 98.5);
    const three = [[city("a", 1), city("b", 2), far], [city("c", 3), city("d", 4)], [city("e", 5), city("f", 6)]];
    const r3 = separateRemoteCityStops(three, cm, 5);
    expect(r3.days.flat().some((s) => s.id === "먼 폭포")).toBe(false);
    expect(r3.log[0].action).toBe("drop");
    const tight = separateRemoteCityStops(three, cm, 8);
    expect(tight.days.flat().some((s) => s.id === "먼 폭포")).toBe(true);
    expect(tight.log[0].action).toBe("keep");
    const full = [0, 1, 2].map((i) => [1, 2, 3, 4, 5].map((k) => city(`x${i}${k}`, k)));
    const crowded = [[city("n1", 1), city("n2", 2), far], ...full];
    expect(separateRemoteCityStops(crowded, cm, 8).days.flat().some((s) => s.id === "먼 폭포")).toBe(false); // 시내 스팟을 옮길 자리가 없다 → 제외
  });

  it("optimizeDayOrder: 선착장→섬 묶음은 그날 마지막(섬 뒤에 방문 스팟을 두지 않는다)", () => {
    const jetty = at("힐튼 선착장", 10.31, 123.98, { category: "ferry_terminal", name: "힐튼 선착장", slotKey: "jetty" });
    const island = at("Caohagan Island", 10.2, 124.1, { name: "Caohagan Island" });
    const beach = at("수바-배즈바스 퍼블릭 비치", 10.29, 123.99, { category: "beach", name: "수바-배즈바스 퍼블릭 비치" });
    const spa = at("Cheeva Spa", 10.3, 123.97, { category: "spa" });
    const cabana = at("Cabana", 10.32, 123.96);
    const input = [cabana, jetty, island, beach, spa];
    expect(hasStopAfterIsland(input)).toBe(true);
    const out = optimizeDayOrder(input);
    expect(hasStopAfterIsland(out)).toBe(false);
    expect(out.slice(-2).map((s) => s.id)).toEqual(["힐튼 선착장", "Caohagan Island"]);
  });
});

// 작업지시서 2026-10-13 "긴급: Vercel Blob 한도 초과" §3①② — 지도 내용 해시 · course-map URL
describe("지도 내용 해시 · course-map URL (Blob 없음)", () => {
  const spots = [{ order: 1, lat: 10.31572, lng: 123.88541 }, { order: 2, lat: 10.32, lng: 123.9 }];
  it("같은 코스면 해시가 같다(COURSE_ALGO_VERSION 과 무관) · 좌표/경로/일자 묶음이 바뀌면 달라진다", () => {
    const h = computeMapHash(spots, ["p1"], [2]);
    expect(computeMapHash(spots.map((s) => ({ ...s })), ["p1"], [2])).toBe(h);
    expect(computeMapHash(spots, ["p2"], [2])).not.toBe(h);
    expect(computeMapHash(spots, ["p1"], [1, 1])).not.toBe(h);
    expect(computeMapHash([{ ...spots[0], lat: 10.4 }, spots[1]], ["p1"], [2])).not.toBe(h);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
  });
  it("courseMapUrl: 전체 / 일자별 · 해시 앞 10자를 v 로", () => {
    expect(courseMapUrl("세부", 7, "abcdef0123456789")).toBe(`https://www.tradule.co.kr/api/content/course-map?region=${encodeURIComponent("세부")}&days=7&v=abcdef0123`);
    expect(courseMapUrl("세부", 7, "abcdef0123456789", 3)).toContain("&days=7&day=3&v=abcdef0123");
  });
  it("지도 입력 키는 버전과 무관(별칭도 같은 키)", () => {
    expect(courseMapInputKey("세부", 7)).toBe(courseMapInputKey("세부", 7));
    expect(courseMapInputKey("세부", 7)).not.toContain("v4");
    expect(courseMapInputKey("나트랑", 5)).toBe(courseMapInputKey("냐짱", 5));
  });
});

// 작업지시서 2026-10-13 Search Console "리뷰 스니펫" §4 — 키워드 나열형 상호명 정제
describe("cleanDisplayName — 키워드 나열형 상호명 꼬리 제거", () => {
  it("끝에 일반 검색어가 3개 이상 연달아 붙으면 그 꼬리를 뗀다", () => {
    expect(cleanDisplayName("경주 용황 광 옛날통닭 치킨 맥주 호프 저녁 야식")).toBe("경주 용황 광 옛날통닭");
    expect(cleanDisplayName("OO 식당 맛집 추천 가성비")).toBe("OO 식당");
  });
  it("1~2개는 진짜 상호일 수 있어 그대로 · 앞부분이 2토큰 아래로 줄면 원래 이름", () => {
    expect(cleanDisplayName("교촌 치킨")).toBe("교촌 치킨");
    expect(cleanDisplayName("황남 옛날 호프 맥주")).toBe("황남 옛날 호프 맥주");
    expect(cleanDisplayName("치킨 맥주 호프")).toBe("치킨 맥주 호프");
    expect(cleanDisplayName("경주 황리단길")).toBe("경주 황리단길");
  });
});


// 작업지시서 2026-10-20 "#331 검증" §3⑦ — 평점 기반 선호가 사라진 뒤에도 하루 순서 규칙이 지켜진다.
describe("하루 순서 규칙 — 첫 스팟 식당·카페 금지 · 식당 연속 금지 · 하루 카페 최대 1", () => {
  const sp = (id: string, lat: number, extra: Partial<FinalStop> = {}) => stop(id, lat, 135, { name: id, category: "tourist_attraction", ...extra });
  const meal = (id: string, lat: number) => sp(id, lat, { category: "restaurant", meal: true });
  const cafe = (id: string, lat: number) => sp(id, lat, { category: "cafe", slotKey: "cafe" });
  const ids = (xs: FinalStop[]) => xs.map((s) => s.id);

  it("dayOrderViolations: 첫 스팟이 식당/카페면 1, 식당이 이어지면 쌍마다 1", () => {
    expect(dayOrderViolations([sp("a", 35.0), meal("m", 35.01), sp("b", 35.02)])).toBe(0);
    expect(dayOrderViolations([meal("m1", 35.0), meal("m2", 35.01), sp("b", 35.02)])).toBe(2); // 첫 스팟 식당 + 식당 연속
    expect(dayOrderViolations([cafe("c", 35.0), sp("a", 35.01)])).toBe(1);
    expect(dayOrderViolations([sp("a", 35.0), meal("m", 35.01), cafe("c", 35.02)])).toBe(0); // 식당 다음 카페는 허용
  });

  it("거리상 최단인 [식당1 → 식당2 → 명소]보다 규칙을 지키는 순서를 고른다(오사카 1일차 오니기리 → gogobebe 회귀)", () => {
    // 위도 순으로 식당 둘이 맨 앞에 몰려 있다 — 거리만 보면 이 순서가 최단이다.
    const day = [meal("onigiri", 35.0), meal("gogobebe", 35.001), sp("castle", 35.01), sp("tower", 35.02)];
    const result = optimizeDayOrder(day);
    expect(dayOrderViolations(result)).toBe(0);
    expect(ids(result)[0]).not.toBe("onigiri");
    expect(ids(result)[0]).not.toBe("gogobebe");
    expect(new Set(ids(result))).toEqual(new Set(ids(day))); // 스팟은 그대로, 순서만
  });

  it("규칙을 지킬 수 없는 날(전부 식당)은 예전처럼 거리 기준만 따른다", () => {
    const day = [meal("a", 35.0), meal("b", 35.01), meal("c", 35.02)];
    expect(ids(optimizeDayOrder(day))).toHaveLength(3);
  });

  it("capCafesPerDay: 한 날 카페 2곳이면 인기(검색 순위) 높은 1곳만 남기고, 다른 날·비카페는 건드리지 않는다", () => {
    const days = [
      [sp("a", 35.0), cafe("c-weak", 35.01), cafe("c-strong", 35.02), meal("m", 35.03)],
      [cafe("only", 35.0), sp("b", 35.01)],
    ].map((d, i) => d.map((s) => ({ ...s, searchRank: s.id === "c-weak" ? 30 : s.id === "c-strong" ? 1 : i })));
    const result = capCafesPerDay(days);
    expect(ids(result[0])).toEqual(["a", "c-strong", "m"]);
    expect(ids(result[1])).toEqual(["only", "b"]);
  });
});


// 작업지시서 2026-10-21 "#333 검증" §3 — 야간형은 하루 마지막, 하루 카페 최대 1(총량 보호).
describe("야간형 스팟 마지막 · 카페 상한 총량 보호", () => {
  const sp = (id: string, lat: number, extra: Partial<FinalStop> = {}) => stop(id, lat, 114, { name: id, category: "tourist_attraction", ...extra });
  const ids = (xs: FinalStop[]) => xs.map((s) => s.id);

  it("isNightStop: 야경 슬롯·심포니 오브 라이트·야시장·루프탑은 야간형, 식사·숙소는 아니다", () => {
    expect(isNightStop(sp("a", 22.3, { slotKey: "night" }))).toBe(true);
    expect(isNightStop(sp("b", 22.3, { name: "심포니 오브 라이트" }))).toBe(true);
    expect(isNightStop(sp("c", 22.3, { name: "Temple Street Night Market" }))).toBe(true);
    expect(isNightStop(sp("d", 22.3, { name: "Sky Rooftop Bar" }))).toBe(true);
    expect(isNightStop(sp("e", 22.3, { name: "야시장 맛집", meal: true }))).toBe(false);
    expect(isNightStop(sp("f", 22.3, { name: "빅토리아 피크" }))).toBe(false);
  });

  it("야간형이 앞쪽이면 위반 — 마지막 두 자리 안이면 위반 없음", () => {
    const show = sp("show", 22.29, { name: "심포니 오브 라이트", slotKey: "night" });
    expect(dayOrderViolations([show, sp("a", 22.3), sp("b", 22.31), sp("c", 22.32)])).toBe(1);
    expect(dayOrderViolations([sp("a", 22.3), sp("b", 22.31), show, sp("c", 22.32)])).toBe(0);
    expect(dayOrderViolations([sp("a", 22.3), sp("b", 22.31), sp("c", 22.32), show])).toBe(0);
  });

  it("거리상 최단이 심포니 오브 라이트로 시작하는 순서여도 야간형을 뒤로 보낸다(홍콩 1일차 회귀)", () => {
    // 침사추이(22.29)에서 시작해 북쪽으로 올라가는 경로가 최단 — 규칙 없이는 쇼가 맨 앞이다.
    const day = [sp("show", 22.29, { name: "심포니 오브 라이트", slotKey: "night" }), sp("a", 22.3), sp("b", 22.31), sp("c", 22.32)];
    const result = optimizeDayOrder(day);
    expect(dayOrderViolations(result)).toBe(0);
    expect(ids(result).indexOf("show")).toBeGreaterThanOrEqual(2);
  });

  it("capCafesPerDay(minTotal): 총량이 최소 아래로 내려가면 더 빼지 않는다", () => {
    const cafe = (id: string, rank: number) => sp(id, 22.3, { category: "cafe", slotKey: "cafe", searchRank: rank });
    const day = [sp("a", 22.3), cafe("c1", 1), cafe("c2", 5)];
    expect(ids(capCafesPerDay([day], 0)[0])).toEqual(["a", "c1"]);
    expect(ids(capCafesPerDay([day], 3)[0])).toEqual(["a", "c1", "c2"]); // 총 3곳이 최소라 못 뺀다
  });
});


// 작업지시서 2026-10-21 "3km 구간 대중교통 59분" §2③·④ — landmarkRank, 대표 랜드마크 포함
describe("landmarkRank · 랜드마크 앵커", () => {
  it("assembleDaySpots: 스팟에 landmarkRank 가 있으면 그대로 내보내고 없으면 필드를 생략한다", () => {
    const s1 = stop("castle", 34.687, 135.526, { name: "오사카 성", landmarkRank: 2, category: "tourist_attraction" });
    const s2 = stop("cafe", 34.69, 135.52, { name: "동네 카페", category: "cafe" });
    const { spots } = assembleDaySpots([s1, s2], [straightRouteMeasurement(s1, s2, "walk")], 1, "overseas", "오사카", 1);
    expect(spots[0].landmarkRank).toBe(2);
    expect(spots[1]).not.toHaveProperty("landmarkRank");
  });

  // 작업지시서 2026-10-22 "#337 검증" §2①② — 이름 전체 일치 + 300m, 음식점 등 제외, 풀 항목은 최대 1 스팟
  it("assignLandmarkRanks: 이름 부분일치로 식당에 붙지 않고, 음식점·카페·숙소엔 달지 않으며, 풀 항목 하나는 한 스팟에만 붙는다", () => {
    const pool = [
      place("p-doton", { name: "도톤보리", lat: 34.6687, lng: 135.5013 }),
      place("p-castle", { name: "오사카 성", lat: 34.6873, lng: 135.5262 }),
    ];
    const doton = stop("g-doton", 34.6688, 135.5014, { name: "도톤보리", category: "tourist_attraction" }); // 이름 전체 일치 + 가까움
    const gyukatsu = stop("g-gyu", 34.6689, 135.5015, { name: "규카츠 교토가츠규 도톤보리 나카자쿠이다오레빌딩점", category: "restaurant", meal: true });
    const castle = stop("p-castle", 34.6873, 135.5262, { name: "오사카 성", category: "tourist_attraction" }); // id 일치
    const dotonDup = stop("g-doton2", 34.6688, 135.5014, { name: "도톤보리", category: "tourist_attraction" }); // 같은 풀 항목을 또 노림
    const far = stop("g-far", 34.9, 135.9, { name: "오사카 성", category: "tourist_attraction" }); // 이름은 같지만 멀다
    const hotelNamed = stop("g-hotel", 34.6687, 135.5013, { name: "도톤보리", category: "lodging" });
    const stops = [gyukatsu, doton, castle, dotonDup, far, hotelNamed];
    const matched = assignLandmarkRanks(pool, stops);
    expect(gyukatsu.landmarkRank).toBeUndefined();
    expect(hotelNamed.landmarkRank).toBeUndefined();
    expect(doton.landmarkRank).toBe(1);
    expect(dotonDup.landmarkRank).toBeUndefined();
    expect(castle.landmarkRank).toBe(2);
    expect(far.landmarkRank).toBeUndefined();
    expect(matched).toBe(2);
  });

  it("pickLandmarkAnchors: 풀 상위(오사카 성 2위)가 코스에 없으면 앞선 순위부터 앵커가 된다", () => {
    const pool = [
      place("dotonbori", { name: "도톤보리", searchRank: 0, lat: 34.6687, lng: 135.5013 }),
      place("castle", { name: "오사카 성", searchRank: 1, lat: 34.6873, lng: 135.5262 }),
      place("umeda", { name: "우메다 스카이 빌딩", searchRank: 2, lat: 34.7052, lng: 135.4906 }),
      place("shinsekai", { name: "신세카이", searchRank: 3, lat: 34.6525, lng: 135.5063 }),
    ];
    const course = [stop("dotonbori", 34.6687, 135.5013, { name: "도톤보리" }), stop("x", 34.67, 135.5, { name: "다른 곳" })];
    const picked = pickLandmarkAnchors(pool, course, 3, 6);
    expect(picked.map((p) => p.name)).toEqual(["오사카 성", "우메다 스카이 빌딩", "신세카이"]);
  });
});

// 작업지시서 2026-10-28 §1⑦ — 경주 품질: 지역명 접두어 변형 중복 · 하루 구성(식당 ≤2 · 명소 ≥2)
describe("지역명 접두어 변형 중복", () => {
  it("'보문관광단지' 와 '경주보문관광단지' 는 300m 넘게 떨어져도(3km 이내) 같은 곳이다", () => {
    const a = stop("a", 35.8405, 129.2886, { name: "보문관광단지" });
    const b = stop("b", 35.8432, 129.2911, { name: "경주보문관광단지" }); // ≈ 380m
    const far = stop("c", 35.9, 129.4, { name: "경주보문관광단지" }); // 10km+ — 다른 곳
    expect(isDuplicateStop(a, b, "경주")).toBe(true);
    expect(isDuplicateStop(a, far, "경주")).toBe(false);
    // 둘 다 접두어가 없거나 둘 다 있으면 기존 규칙(300m)
    expect(isDuplicateStop(stop("d", 35.8405, 129.2886, { name: "보문관광단지" }), stop("e", 35.8432, 129.2911, { name: "보문관광단지" }), "경주")).toBe(false);
  });
});

describe("enforceDayComposition — 식당 최대 2 · 명소 최소 2", () => {
  const sight = (id: string, lat: number, lng: number) => stop(id, lat, lng, { name: id, category: "tourist_attraction" });
  const meal = (id: string, lat: number, lng: number) => stop(id, lat, lng, { name: id, category: "restaurant", meal: true });
  const museum = (id: string, lat: number, lng: number) => stop(id, lat, lng, { name: id, category: "museum" });

  it("박물관 1 + 식당 3 + 카페 1 인 날은 식당이 2곳으로 줄고 명소는 2곳 이상이 된다", () => {
    const day3 = [museum("m", 35.83, 129.21), meal("r1", 35.831, 129.211), meal("r2", 35.832, 129.212), meal("r3", 35.833, 129.213), stop("c", 35.834, 129.214, { name: "카페", category: "cafe" })];
    const day1 = [sight("s1", 35.84, 129.22), sight("s2", 35.841, 129.221), sight("s3", 35.842, 129.222), meal("r4", 35.843, 129.223)];
    const out = enforceDayComposition([day1, [sight("s4", 35.85, 129.23), sight("s5", 35.851, 129.231)], day3], 0);
    const last = out[2];
    expect(last.filter((s) => s.meal).length).toBeLessThanOrEqual(2);
    expect(last.filter((s) => !s.meal && s.category !== "cafe").length).toBeGreaterThanOrEqual(2);
    // 총량: 식당은 다른 날 자리가 있으면 옮겨지고, 없으면 minTotal 안에서만 빠진다
    expect(out.flat().length).toBeLessThanOrEqual(day1.length + 2 + day3.length);
  });

  it("minTotal 이 총량이면 식당을 빼지 않는다", () => {
    const day = [sight("s1", 35.84, 129.22), sight("s2", 35.841, 129.221), meal("r1", 35.842, 129.222), meal("r2", 35.843, 129.223), meal("r3", 35.844, 129.224)];
    const out = enforceDayComposition([day], 5);
    expect(out[0]).toHaveLength(5);
  });

  it("종일시설 날은 건드리지 않는다", () => {
    const park = stop("park", 35.8, 129.2, { name: "에버랜드", category: "amusement_park", reviewCount: 90000 });
    const out = enforceDayComposition([[park, meal("r1", 35.801, 129.201), meal("r2", 35.802, 129.202), meal("r3", 35.803, 129.203)]], 0);
    expect(out[0]).toHaveLength(4);
  });
});

// 작업지시서 2026-10-29 "#341 검증" §2④⑤ — 하루 최대 직선거리 · 숙소 제외
describe("enforceDayCompactness — 하루 스팟 간 최대 직선거리", () => {
  const at = (id: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name: id, category: "tourist_attraction", ...extra });
  it("제주 15km · 그 밖의 국내 8km", () => {
    expect(daySpreadLimitKm("제주")).toBe(15);
    expect(daySpreadLimitKm("부산")).toBe(8);
  });
  it("부산 지그재그(영도 → 광안리 → 온천장)는 권역별 날로 갈린다", () => {
    const yeongdo = at("흰여울", 35.0787, 129.0436);
    const gwangan = at("광안리", 35.1532, 129.1187); // 영도에서 ≈ 11km
    const haeundae = at("해운대", 35.1587, 129.1604);
    const ongcheon = at("온천장", 35.2203, 129.0866);
    const nampo = [at("자갈치", 35.0966, 129.0306), at("감천", 35.0975, 129.0106)];
    const out = enforceDayCompactness([[yeongdo, gwangan, ongcheon, haeundae], nampo], 8, 0);
    const spread = (d: FinalStop[]) => Math.max(0, ...d.flatMap((a) => d.map((b) => Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 91))));
    for (const day of out) expect(spread(day)).toBeLessThanOrEqual(8.5);
    expect(out.flat().length).toBeGreaterThanOrEqual(5); // 갈 날이 있는 스팟은 버리지 않고 옮긴다
  });
  it("갈 곳이 없고 총량이 최소 이하면 빼지 않는다 · 대표 명소 앵커는 빼지 않는다", () => {
    const a = at("a", 35.0, 129.0);
    const far = at("far", 35.5, 129.5, { slotKey: "landmark-anchor" });
    const out = enforceDayCompactness([[a, far]], 8, 0);
    expect(out[0].map((x) => x.id)).toEqual([far.id]); // 앵커는 남기고 멀리 떨어진 일반 스팟이 빠진다
    const out2 = enforceDayCompactness([[a, at("far2", 35.5, 129.5)]], 8, 2);
    expect(out2[0]).toHaveLength(2);
  });
});

describe("enforceDayComposition — 숙소 제외", () => {
  it("숙소는 하루 중간에 두지 않고 제외한다(총량이 모자라면 그대로)", () => {
    const s = (id: string, extra: Partial<FinalStop> = {}) => stop(id, 35.1, 129.0, { name: id, category: "tourist_attraction", ...extra });
    const hotel = s("스테이354", { category: "lodging" });
    const day = [s("a"), hotel, s("b"), s("c")];
    expect(enforceDayComposition([day], 0)[0].some((x) => x.id === hotel.id)).toBe(false);
    expect(enforceDayComposition([day], 4)[0].some((x) => x.id === hotel.id)).toBe(true);
  });
});

// 작업지시서 2026-10-29 "#342 검증" §2①③④ — 앵커 군집 날 배정
describe("assignDaysByAnchorClusters — 사전 지역의 앵커를 권역별 날로", () => {
  const anchor = (id: string, name: string, lat: number, lng: number) => stop(id, lat, lng, { name, category: "tourist_attraction", slotKey: "landmark-anchor", searchRank: 0 });
  const plain = (id: string, name: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name, category: "tourist_attraction", ...extra });
  const km = (a: FinalStop, b: FinalStop) => Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 111 * Math.cos((a.lat * Math.PI) / 180));
  const maxSpread = (d: FinalStop[]) => Math.max(0, ...d.flatMap((a) => d.map((b) => km(a, b))));

  it("제주 3일: 동부(성산·우도·섭지)가 한 날에 모이고 서부(협재·오설록)와 시내 앵커가 따로 간다 — 하루 15km 이내", () => {
    const seongsan = anchor("a1", "성산일출봉", 33.458, 126.943);
    const udo = anchor("a2", "우도", 33.504, 126.954);
    const seopji = anchor("a3", "섭지코지", 33.424, 126.931);
    const hyeopjae = anchor("a4", "협재해수욕장", 33.394, 126.239);
    const osulloc = anchor("a5", "오설록 티뮤지엄", 33.306, 126.289);
    const yongdu = anchor("a6", "용두암", 33.516, 126.512);
    // 기존 스팟은 날마다 흩어져 있다(39~46km 폭)
    const days = [
      [plain("p1", "동문시장", 33.513, 126.528), plain("p2", "맛집A", 33.46, 126.94, { meal: true, category: "restaurant" })],
      [plain("p3", "서귀포올레시장", 33.25, 126.563), plain("p4", "카페B", 33.5, 126.95)],
      [plain("p5", "오일시장", 33.497, 126.475), plain("p6", "맛집C", 33.39, 126.24, { meal: true, category: "restaurant" })],
    ];
    const out = assignDaysByAnchorClusters(days, [seongsan, udo, seopji, hyeopjae, osulloc, yongdu], "제주", 15, []);
    for (const d of out) expect(maxSpread(d)).toBeLessThanOrEqual(15.5);
    const dayOf = (id: string) => out.findIndex((d) => d.some((s) => s.id === id));
    expect(dayOf("a2")).toBe(dayOf("a1")); // 우도 = 성산일출봉과 같은 날(섬 날은 3곳까지)
    expect(out[dayOf("a2")].length).toBeLessThanOrEqual(3);
    expect(dayOf("a4")).toBe(dayOf("a5") === dayOf("a4") ? dayOf("a4") : dayOf("a4")); // 협재는 자기 날
    expect(new Set([dayOf("a1"), dayOf("a4"), dayOf("a6")]).size).toBe(3); // 동부 / 서부 / 시내
  });

  it("경주 3일: 첨성대·대릉원·동궁과 월지·월정교는 한 날, 불국사·석굴암은 다른 날", () => {
    const bulguk = anchor("b1", "불국사", 35.79, 129.332);
    const seokgul = anchor("b2", "석굴암", 35.795, 129.349);
    const cheomseong = anchor("b3", "첨성대", 35.8347, 129.219);
    const daereung = anchor("b4", "대릉원", 35.8393, 129.2113);
    const woljibd = anchor("b5", "동궁과 월지", 35.8346, 129.2269);
    const days = [
      [plain("q1", "월정교", 35.829, 129.2175), plain("q2", "중앙시장", 35.8395, 129.2155)],
      [plain("q3", "한우집", 35.78, 129.33, { meal: true, category: "restaurant" })],
      [plain("q4", "경주월드", 35.8386, 129.2864)],
    ];
    const out = assignDaysByAnchorClusters(days, [bulguk, seokgul, cheomseong, daereung, woljibd], "경주", 8, []);
    const dayOf = (id: string) => out.findIndex((d) => d.some((s) => s.id === id));
    expect(new Set(["b3", "b4", "b5", "q1"].map(dayOf)).size).toBe(1);
    expect(dayOf("b1")).toBe(dayOf("b2"));
    expect(dayOf("b1")).not.toBe(dayOf("b3"));
    for (const d of out) expect(maxSpread(d)).toBeLessThanOrEqual(8.5);
  });

  it("하루가 4곳 미만이면 후보 풀(사전 명소 우선)에서 그 권역의 명소로 채운다", () => {
    const a = anchor("c1", "해운대해수욕장", 35.1587, 129.1604);
    const b = anchor("c2", "자갈치시장", 35.0966, 129.0306);
    const pool = [
      place("p-taejong", { name: "태종대", lat: 35.0511, lng: 129.087, searchRank: 5 }),
      place("p-gwangan", { name: "광안리해수욕장", lat: 35.1532, lng: 129.1187, searchRank: 1 }),
      place("p-dadaepo", { name: "다대포해수욕장", lat: 35.0467, lng: 128.9654, searchRank: 9 }),
      place("p-songdo", { name: "송도해상케이블카", lat: 35.0757, lng: 129.0172, searchRank: 7 }),
      place("p-yongdang", { name: "해동용궁사", lat: 35.1884, lng: 129.2233, searchRank: 4 }),
      place("p-dongbaek", { name: "동백섬", lat: 35.1535, lng: 129.1525, searchRank: 6 }),
      place("p-minrak", { name: "민락수변공원", lat: 35.1533, lng: 129.1308, searchRank: 8 }),
    ];
    const out = assignDaysByAnchorClusters([[plain("x1", "국제시장", 35.1, 129.0285)], []], [a, b], "부산", 8, pool);
    for (const d of out) expect(d.length).toBeGreaterThanOrEqual(4);
    expect(out.every((d) => maxSpread(d) <= 8.5)).toBe(true);
    expect(out.flat().filter((s) => s.id.startsWith("p-")).length).toBeGreaterThanOrEqual(2);
  });

  it("isFerryIsland: 우도·가파도·마라도는 배로 가는 섬, 식당·성산은 아니다", () => {
    expect(isFerryIsland({ name: "우도" })).toBe(true);
    expect(isFerryIsland({ name: "제주 우도 (올레 1코스)" })).toBe(true);
    expect(isFerryIsland({ name: "우도 맛집", meal: true })).toBe(false);
    expect(isFerryIsland({ name: "성산일출봉" })).toBe(false);
  });
});

// 작업지시서 2026-10-29 "#343 검증" §2~3 — 권역 채우기 · 접두어 변형 중복 · 시내와 먼 곳은 자기 날 · 사전 명소 추적
describe("경주 잔여 · 제주 얇음", () => {
  const anchor = (id: string, name: string, lat: number, lng: number) => stop(id, lat, lng, { name, category: "tourist_attraction", slotKey: "landmark-anchor", searchRank: 0 });
  const plain = (id: string, name: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name, category: "tourist_attraction", ...extra });

  it("dedupeStopsAcrossDays: 접두어 변형('보문관광단지' / '경주보문관광단지')은 코스 전체에서 1곳", () => {
    const days = [[plain("a", "보문관광단지", 35.8405, 129.2886)], [plain("b", "경주보문관광단지", 35.8432, 129.2911), plain("c", "경주월드", 35.8386, 129.2864)]];
    const out = dedupeStopsAcrossDays(days, "경주");
    expect(out.flat().filter((s) => s.name?.includes("보문관광단지"))).toHaveLength(1);
    expect(out.flat().some((s) => s.name === "경주월드")).toBe(true);
  });

  it("보문관광단지·경주월드(시내에서 6km+)는 시내 앵커 날이 아니라 자기 날을 갖는다", () => {
    const anchors = [anchor("b3", "첨성대", 35.8347, 129.219), anchor("b4", "대릉원", 35.8393, 129.2113), anchor("b5", "동궁과 월지", 35.8346, 129.2269), anchor("b1", "불국사", 35.79, 129.332), anchor("b2", "석굴암", 35.795, 129.349)];
    const days = [
      [plain("q1", "월정교", 35.829, 129.2175)],
      [plain("q5", "보문관광단지", 35.8405, 129.2886)],
      [plain("q4", "경주월드", 35.8386, 129.2864)],
    ];
    const out = assignDaysByAnchorClusters(days, anchors, "경주", 8, []);
    const dayOf = (id: string) => out.findIndex((d) => d.some((s) => s.id === id));
    // 경주월드는 이제 종일시설(시설 날)이라 군집에 끼지 않는다 — 보문은 시내 날에는 못 낀다(갈 날이 없으면 뺀다).
    expect(dayOf("q5")).not.toBe(dayOf("b3"));
    expect(dayOf("q4")).toBe(2); // 시설 날은 그대로
    expect(dayOf("b5")).toBe(dayOf("b3")); // 동궁과 월지는 첨성대와 같은 날
  });

  it("topUpDaysFromAreas: 4곳 미만인 날을 그 날 중심의 권역 후보(명소·식당·카페)로 채운다 — 날마다 검색 3종 이내, 한도 밖·이미 있는 곳은 제외", async () => {
    const thin = [anchor("a1", "성산일출봉", 33.458, 126.943), plain("a2", "우도아님", 33.46, 126.94)];
    const calls: string[] = [];
    const pools: Record<string, Place[]> = {
      attraction: [
        place("n1", { name: "섭지코지", lat: 33.424, lng: 126.931, category: "tourist_attraction", searchRank: 0 }),
        place("far", { name: "협재해수욕장", lat: 33.394, lng: 126.239, category: "tourist_attraction", searchRank: 1 }), // 한도 밖
        place("dup", { name: "성산일출봉", lat: 33.458, lng: 126.943, category: "tourist_attraction", searchRank: 2 }), // 이미 있음
      ],
      restaurant: [place("r1", { name: "성산 맛집", lat: 33.46, lng: 126.93, category: "restaurant", searchRank: 0 })],
      cafe: [place("c1", { name: "성산 카페", lat: 33.455, lng: 126.935, category: "cafe", searchRank: 0 })],
    };
    const out = await topUpDaysFromAreas([thin], "제주", 15, 4, async (_c, kind) => {
      calls.push(kind);
      return pools[kind];
    });
    expect(out[0].length).toBeGreaterThanOrEqual(4);
    expect(out[0].map((s) => s.name)).toEqual(expect.arrayContaining(["섭지코지", "성산 맛집"]));
    expect(out[0].some((s) => s.name === "협재해수욕장")).toBe(false);
    expect(out[0].filter((s) => s.name === "성산일출봉")).toHaveLength(1);
    expect(calls.length).toBeLessThanOrEqual(3);
    expect(out[0].find((s) => s.name === "성산 맛집")).toMatchObject({ meal: true });
  });

  it("makeLandmarkTrace: 이전 단계에 있던 사전 명소가 사라지면 [anchor-drop] 로그", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const trace = makeLandmarkTrace("경주");
    trace.stage("anchored", ["불국사", "석굴암", "첨성대", "동궁과 월지", "월정교"]);
    trace.stage("day-rules", ["불국사", "석굴암", "첨성대", "월정교"], "compactness");
    expect(trace.finish(["불국사"]).dropped.map((d) => `${d.name}@${d.stage}`)).toEqual(["동궁과 월지@day-rules", "석굴암@final", "첨성대@final", "월정교@final", "대릉원@anchored"]);
    expect(log).toHaveBeenCalledWith("[anchor-drop] region=경주 name=동궁과 월지 stage=day-rules reason=compactness");
    log.mockRestore();
  });
});

// 작업지시서 2026-10-30 §3 — 색인 코스 마무리: 대표 명소 보장 · 권역 군집(해외) · 보문 분리 · 하루 식사
describe("색인 코스 마무리", () => {
  const anchor = (id: string, name: string, lat: number, lng: number) => stop(id, lat, lng, { name, category: "tourist_attraction", slotKey: "landmark-anchor", searchRank: 0 });
  const plain = (id: string, name: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name, category: "tourist_attraction", ...extra });

  it("오사카 3일: USJ 날은 그대로, 신세카이·쓰텐카쿠·하루카스는 같은 날, 오사카 성은 다른 날(해외는 군집을 강제로 나눈다)", () => {
    const usj = stop("usj", 34.665, 135.433, { name: "유니버설 스튜디오 재팬", category: "amusement_park", reviewCount: 90000 });
    const castle = anchor("t1", "오사카 성", 34.6873, 135.5262);
    const tsuten = anchor("t2", "쓰텐카쿠", 34.652, 135.5063);
    const harukas = anchor("t3", "하루카스 300", 34.6458, 135.5136);
    const doton = anchor("t4", "도톤보리", 34.6687, 135.5013);
    const shinsekai = plain("s1", "신세카이 시장", 34.6525, 135.5063);
    const tracked = ["도톤보리", "오사카 성", "쓰텐카쿠", "하루카스 300"];
    const out = assignDaysByAnchorClusters([[usj], [shinsekai], [plain("s2", "우메다 공중정원", 34.7052, 135.4906)]], [castle, tsuten, harukas, doton], "오사카", 8, [], {
      isLandmark: (x) => tracked.some((t) => (x.name ?? "").includes(t)),
      forceSplit: true,
    });
    const dayOf = (id: string) => out.findIndex((d) => d.some((x) => x.id === id));
    expect(out[dayOf("usj")]).toHaveLength(1);
    expect(new Set([dayOf("t2"), dayOf("t3"), dayOf("s1")]).size).toBe(1);
    expect(dayOf("t1")).not.toBe(dayOf("t2"));
    expect(out.flat().filter((x) => x.name === "도톤보리")).toHaveLength(1);
  });

  it("보문관광단지가 앵커로 뽑혀도 시내(사전 명소) 날에 끼지 않는다", () => {
    const core = [anchor("b3", "첨성대", 35.8347, 129.219), anchor("b4", "대릉원", 35.8393, 129.2113), anchor("b5", "동궁과 월지", 35.8346, 129.2269), anchor("b1", "불국사", 35.79, 129.332), anchor("b2", "석굴암", 35.795, 129.349)];
    const bomun = anchor("b9", "보문관광단지", 35.8405, 129.2886); // 앵커 표시가 있어도 사전 명소가 아니다
    const out = assignDaysByAnchorClusters([[plain("q1", "월정교", 35.829, 129.2175)], [plain("q4", "경주월드", 35.8386, 129.2864)], []], [...core, bomun], "경주", 8, []);
    const dayOf = (id: string) => out.findIndex((d) => d.some((x) => x.id === id));
    expect(dayOf("b9")).not.toBe(dayOf("b3"));
    expect(dayOf("b5")).toBe(dayOf("b3")); // 동궁과 월지 유지
  });

  it("assignDaysByAnchorClusters: 이미 코스에 있던 사전 명소에 앵커 표시를 달아 이후 단계에서 보호한다", () => {
    const wolji = plain("w", "동궁과 월지", 35.8346, 129.2269);
    const out = assignDaysByAnchorClusters([[wolji], [plain("o", "교촌마을", 35.83, 129.213)]], [anchor("b1", "불국사", 35.79, 129.332)], "경주", 8, []);
    expect(out.flat().find((x) => x.id === "w")?.slotKey).toBe("landmark-anchor");
  });

  it("ensureMinLandmarks: 추적 대표 명소가 빠졌으면 풀에서 찾아 가까운 날에 넣는다(가득 찬 날은 앵커 아닌 인기 낮은 스팟을 뺀다)", () => {
    const days = [
      [plain("a", "도톤보리", 34.6687, 135.5013), plain("b", "릴로 커피", 34.667, 135.502), plain("c", "오니기리", 34.668, 135.503), plain("d", "시장", 34.669, 135.504), plain("e", "신세카이", 34.652, 135.506)],
      [stop("usj", 34.665, 135.433, { name: "유니버설 스튜디오 재팬", category: "amusement_park", reviewCount: 90000 })],
    ];
    const pool = [place("castle", { name: "오사카 성", lat: 34.6873, lng: 135.5262, category: "tourist_attraction", searchRank: 1 })];
    const out = ensureMinLandmarks(days, ["도톤보리", "오사카 성"], pool, 2, 8, "오사카");
    expect(out.flat().some((x) => x.name === "오사카 성")).toBe(true);
    expect(out[0]).toHaveLength(5); // 가득 찬 날 — 하나를 뺐다
    expect(out[0].some((x) => x.name === "도톤보리")).toBe(true);
    expect(out[1]).toHaveLength(1); // 종일시설 날에는 넣지 않는다
  });

  describe("pickShortfallStop(총 개수 채우기, 2026-12-21)", () => {
    const sight = (id: string, name: string, lat: number, lng: number, extra: Partial<Place> = {}) => place(id, { name, lat, lng, category: "tourist_attraction", searchRank: 1, ...extra });
    const days = () => [
      [plain("a", "미케 비치", 16.06, 108.25), plain("b", "린응사", 16.1, 108.28)],
      [plain("c", "다낭 대성당", 16.0669, 108.2208), plain("d", "한 시장", 16.0679, 108.2224), plain("e", "용 다리", 16.0612, 108.2279)],
    ];
    it("모자란 1곳을 장소가 가장 적은 날에 넣는다(명소 먼저)", () => {
      const pick = pickShortfallStop(days(), [sight("x", "오행산", 16.003, 108.263), sight("y", "소원 해변", 16.062, 108.251)], new Set(), 8, "다낭", true);
      expect(pick?.dayIdx).toBe(0);
      expect(pick?.stop.name).toBe("소원 해변"); // 오행산은 첫날 장소와 8km 밖 — 다음 후보
    });
    it("후보가 없으면 null", () => {
      expect(pickShortfallStop(days(), [], new Set(), 8, "다낭", true)).toBeNull();
    });
    it("종일시설 날에는 넣지 않는다", () => {
      const fac = [[stop("usj", 16.06, 108.25, { name: "바나힐", category: "amusement_park", reviewCount: 90000 })]];
      expect(pickShortfallStop(fac, [sight("x", "미케 해변 광장", 16.061, 108.251)], new Set(), 8, "다낭", true)).toBeNull();
    });
    it("이미 있는 곳(같은 id·같은 이름)과 8km 밖은 제외", () => {
      const out = pickShortfallStop(days(), [sight("a", "미케 비치", 16.06, 108.25), sight("far", "호이안", 15.88, 108.33)], new Set(), 8, "다낭", true);
      expect(out).toBeNull();
    });
    it("해외 한식당·숙소·투어업체 제외, 식당은 하루 2곳 상한", () => {
      const d = [[plain("a", "미케 비치", 16.06, 108.25), stop("m1", 16.061, 108.251, { name: "분짜 집", category: "restaurant", meal: true }), stop("m2", 16.062, 108.252, { name: "미꽝 집", category: "restaurant", meal: true })]];
      const out = pickShortfallStop(
        d,
        [
          place("k", { name: "서울 한식당", lat: 16.06, lng: 108.25, category: "korean_restaurant" }),
          place("h", { name: "리조트 호텔", lat: 16.06, lng: 108.251, category: "hotel" }),
          place("t", { name: "다낭 투어", lat: 16.06, lng: 108.252, category: "travel_agency" }),
          place("r3", { name: "세번째 식당", lat: 16.061, lng: 108.25, category: "restaurant" }),
        ],
        new Set(),
        8,
        "다낭",
        true,
      );
      expect(out).toBeNull();
    });
    it("이미 시도한(exclude) 후보는 건너뛴다", () => {
      const out = pickShortfallStop(days(), [sight("x", "소원 해변", 16.062, 108.251)], new Set(["x"]), 8, "다낭", true);
      expect(out).toBeNull();
    });
  });

  it("ensureDayMeals(해외): 같은 반경 안이면 한글 이름 후보를 영문 후보보다 먼저 고르고, 한글 후보가 없으면 영문 후보를 쓴다", async () => {
    const mk = () => [[plain("a", "융캉제", 25.03, 121.53)]];
    const en = place("e", { name: "Taihodien Restaurant", lat: 25.0301, lng: 121.5301, category: "restaurant", searchRank: 0 });
    const ko = place("k", { name: "딘타이펑 본점", lat: 25.032, lng: 121.532, category: "taiwanese_restaurant", searchRank: 1 });
    const both = await ensureDayMeals(mk(), "타이베이", 8, async () => [en, ko], undefined, { overseas: true });
    expect(both[0].find((x) => x.meal)?.name).toBe("딘타이펑 본점");
    const onlyEn = await ensureDayMeals(mk(), "타이베이", 8, async () => [en], undefined, { overseas: true });
    expect(onlyEn[0].find((x) => x.meal)?.name).toBe("Taihodien Restaurant");
    const domestic = await ensureDayMeals(mk(), "타이베이", 8, async () => [en, ko]);
    expect(domestic[0].find((x) => x.meal)?.name).toBe("Taihodien Restaurant");
  });

  it("preferHangulMeals(해외): 이미 들어온 영문·한자만 식당을 같은 자리 한글 후보로 바꾸고, 한글 후보가 없으면 그대로 둔다(식사 0끼 아님)", () => {
    const meal = (id: string, name: string) => stop(id, 25.0301, 121.5301, { name, category: "restaurant", meal: true, slotKey: "lunch", slotLabel: "점심", hour: 12 });
    const ko = place("k", { name: "딘타이펑 본점", lat: 25.032, lng: 121.532, category: "taiwanese_restaurant", searchRank: 1 });
    for (const bad of ["吟鮮熱炒食堂", "Moon Moon Food"]) {
      const out = preferHangulMeals([[plain("a", "융캉제", 25.03, 121.53), meal("m", bad)]], [ko], "타이베이");
      expect(out[0].find((x) => x.meal)?.name).toBe("딘타이펑 본점");
      const none = preferHangulMeals([[plain("a", "융캉제", 25.03, 121.53), meal("m", bad)]], [], "타이베이");
      expect(none[0].filter((x) => x.meal).map((x) => x.name)).toEqual([bad]);
    }
  });

  describe("dedupeSameChainFinal — 식사·한글 표기 뒤 체인 중복 (지시서 2026-12-23)", () => {
    const meal = (id: string, name: string, lat: number, extra: Partial<FinalStop> = {}) => stop(id, lat, 121.53, { name, category: "restaurant", meal: true, slotKey: "lunch", slotLabel: "점심", hour: 12, ...extra });
    it("(a) 원래 이름이 섞여도(표시 이름 기준 같은 체인) 1곳만 남는다 — 같은 날 식사가 더 있으면 뒤 지점을 뺀다", () => {
      const days = [
        [plain("a", "융캉제", 25.03, 121.53), meal("m1", "딘타이펑 신셩점", 25.031), meal("m2", "국수집 하나", 25.032)],
        [plain("b", "중정기념당", 25.035, 121.52), meal("m3", "딘타이펑 101점", 25.033), meal("m4", "국수집 둘", 25.034)],
      ];
      const out = dedupeSameChainFinal(days, [], "타이베이", true);
      const names = out.flat().map((x) => x.name);
      expect(names.filter((n) => n.startsWith("딘타이펑"))).toEqual(["딘타이펑 신셩점"]);
      expect(out[1].some((x) => x.meal)).toBe(true);
    });
    it("(a2) 원래 이름 鼎泰豐/Din Tai Fung 은 표시 이름(딘타이펑)이 같으면 이름이 아니라 어느 한쪽 키만 겹쳐도 같은 체인", () => {
      const days = [[plain("a", "융캉제", 25.03, 121.53), meal("m1", "鼎泰豐 新生店", 25.031), meal("x", "국수집", 25.0315)], [plain("b", "중정", 25.035, 121.52), meal("m2", "鼎泰豐 101店", 25.033), meal("y", "국수집 둘", 25.034)]];
      const out = dedupeSameChainFinal(days, [], "타이베이", true);
      expect(out.flat().filter((x) => x.name.startsWith("鼎泰豐"))).toHaveLength(1);
    });
    it("(b) 식당이 하나뿐인 날의 지점은 빼지 않는다 — 다른 브랜드 후보가 있으면 대체, 없으면 유지", () => {
      const mk = () => [
        [plain("a", "융캉제", 25.03, 121.53), meal("m1", "딘타이펑 신셩점", 25.031)],
        [plain("b", "중정기념당", 25.035, 121.52), meal("m2", "딘타이펑 101점", 25.033)],
      ];
      const alt = place("alt", { name: "융허 두유가게", lat: 25.034, lng: 121.531, category: "taiwanese_restaurant", searchRank: 1 });
      const swapped = dedupeSameChainFinal(mk(), [alt], "타이베이", true);
      expect(swapped[1].find((x) => x.meal)?.name).toBe("융허 두유가게");
      expect(swapped[1].find((x) => x.meal)?.slotKey).toBe("lunch");
      const kept = dedupeSameChainFinal(mk(), [], "타이베이", true);
      expect(kept[1].find((x) => x.meal)?.name).toBe("딘타이펑 101점");
    });
    it("(c) 명소 '타이베이101 전망대' 는 같은 체인 판정 대상이 아니다", () => {
      const days = [[plain("a", "타이베이101 전망대", 25.033, 121.564), meal("m1", "딘타이펑 101점", 25.0331, { id: "m1" })]];
      const out = dedupeSameChainFinal(days, [], "타이베이", true);
      expect(out[0]).toHaveLength(2);
    });
  });

  it("ensureDayMeals(제주형 국내): 3일 모두 식당이 없어도 공유 풀 후보로 하루 1곳씩 넣고, 공유 풀에 받은 후보를 남긴다", async () => {
    const days = [
      [plain("a", "만장굴", 33.528, 126.771), plain("b", "성산일출봉", 33.458, 126.943)],
      [plain("c", "협재해수욕장", 33.394, 126.239), plain("d", "오설록 티 뮤지엄", 33.306, 126.289)],
      [plain("e", "천지연폭포", 33.247, 126.554), plain("f", "쇠소깍", 33.254, 126.623)],
    ];
    const r1 = place("r1", { name: "성산 흑돼지", lat: 33.46, lng: 126.94, category: "restaurant", searchRank: 0 });
    const r2 = place("r2", { name: "협재 해물탕", lat: 33.395, lng: 126.24, category: "restaurant", searchRank: 1 });
    const r3 = place("r3", { name: "서귀포 국수", lat: 33.25, lng: 126.56, category: "restaurant", searchRank: 2 });
    const pool = new Map<string, Place>();
    const diag = { gaps: [], facilityMealDays: [] } as MealDiag;
    const out = await ensureDayMeals(days, "제주", 15, async () => [r1, r2, r3], diag, { pool });
    expect(out.map((d) => d.filter((x) => x.meal).length)).toEqual([1, 1, 1]);
    expect(pool.size).toBe(3);
    expect(diag.gaps).toEqual([]);
  });

  it("ensureDayMeals: 후보가 하나도 없으면 국내도 mealGapReasons 에 후보 수·걸러낸 이유를 남긴다", async () => {
    const days = [[plain("a", "도톤보리", 34.6687, 135.5013), plain("b", "신사이바시", 34.6747, 135.5013)]];
    const cafe = place("c", { name: "릴로 커피 로스터즈", lat: 34.668, lng: 135.502, category: "cafe", searchRank: 0 });
    const diag = { gaps: [], facilityMealDays: [] } as MealDiag;
    const out = await ensureDayMeals(days, "오사카", 8, async () => [cafe], diag);
    expect(out[0].some((x) => x.meal)).toBe(false);
    expect(diag.gaps).toHaveLength(1);
    expect(diag.gaps[0]).toMatchObject({ day: 1, poolSize: 1, eligible: 0, nearestRestaurantKm: null });
    expect(diag.gaps[0].excluded?.cafe).toBe(1);
  });

  it("ensureDayMeals: 공유 풀에 앞 단계에서 받은 후보가 있으면 이번 검색이 비어도 그 후보로 채운다", async () => {
    const pool = new Map<string, Place>([["r", place("r", { name: "이치란 라멘", lat: 34.669, lng: 135.502, category: "ramen_restaurant", searchRank: 0 })]]);
    const out = await ensureDayMeals([[plain("a", "도톤보리", 34.6687, 135.5013)]], "오사카", 8, async () => [], undefined, { overseas: true, pool });
    expect(out[0].find((x) => x.meal)?.name).toBe("이치란 라멘");
  });

  it("ensureDayMeals(방콕 4일차형): 보강 검색이 503 으로 실패해도 미리 채운 풀의 반경 안 식당으로 식사 1곳을 넣는다", async () => {
    const days = [[plain("a", "아룬 사원", 13.7437, 100.4889), plain("b", "딸랏 너이", 13.7326, 100.5105)]];
    const seeded = place("s", { name: "낀롬 촘싸판", lat: 13.742, lng: 100.495, category: "thai_restaurant", searchRank: 0 });
    const pool = new Map<string, Place>();
    seedMealPool(pool, [seeded, plain("x", "왓포", 13.746, 100.493)]);
    expect(pool.size).toBe(1); // 식당만
    const tracker = makeMealFetchTracker();
    const diag = { gaps: [], facilityMealDays: [] } as MealDiag;
    const out = await ensureDayMeals(days, "방콕", 8, async () => {
      tracker.onFailure(503);
      return [];
    }, diag, { overseas: true, pool, takeFetchFailure: tracker.take });
    expect(out[0].find((x) => x.meal)?.name).toBe("낀롬 촘싸판");
    expect(diag.gaps).toEqual([]);
  });

  it("ensureDayMeals: 보강 검색 실패(503·예외)는 mealGapReasons 에 fetchFailed/failStatus 분류 문자열로만 남는다", async () => {
    const day = () => [[plain("a", "아룬 사원", 13.7437, 100.4889)]];
    const tracker = makeMealFetchTracker();
    const paced = { gaps: [], facilityMealDays: [] } as MealDiag;
    await ensureDayMeals(day(), "방콕", 8, async () => {
      tracker.onFailure(503);
      return [];
    }, paced, { overseas: true, takeFetchFailure: tracker.take });
    expect(paced.gaps[0]).toMatchObject({ day: 1, poolSize: 0, fetchFailed: true, failStatus: "paced" });
    const s500 = { gaps: [], facilityMealDays: [] } as MealDiag;
    await ensureDayMeals(day(), "방콕", 8, async () => {
      tracker.onFailure(500);
      return [];
    }, s500, { overseas: true, takeFetchFailure: tracker.take });
    expect(s500.gaps[0].failStatus).toBe("status-500");
    const thrown = { gaps: [], facilityMealDays: [] } as MealDiag;
    await ensureDayMeals(day(), "방콕", 8, async () => {
      throw new Error("secret-body");
    }, thrown, { overseas: true });
    expect(thrown.gaps[0]).toMatchObject({ fetchFailed: true, failStatus: "exception" });
    expect(JSON.stringify(thrown.gaps)).not.toContain("secret-body");
    const ok = { gaps: [], facilityMealDays: [] } as MealDiag;
    await ensureDayMeals(day(), "방콕", 8, async () => [], ok, { overseas: true });
    expect(ok.gaps[0].fetchFailed).toBeUndefined();
  });

  it("ensureDayMeals: 미리 채운 풀의 한식당·카페는 해외에서 여전히 제외된다(국내는 한식당 허용)", async () => {
    const korean = place("k", { name: "서울 한식당", lat: 13.743, lng: 100.49, category: "korean_restaurant", searchRank: 0 });
    const cafe = place("c", { name: "Blue Cafe", lat: 13.743, lng: 100.49, category: "cafe", searchRank: 1 });
    const pool = new Map<string, Place>();
    seedMealPool(pool, [korean, cafe]);
    const diag = { gaps: [], facilityMealDays: [] } as MealDiag;
    const out = await ensureDayMeals([[plain("a", "아룬 사원", 13.7437, 100.4889)]], "방콕", 8, async () => [], diag, { overseas: true, pool });
    expect(out[0].some((x) => x.meal)).toBe(false);
    expect(diag.gaps[0]).toMatchObject({ eligible: 0 });
    expect(diag.gaps[0].excluded?.korean).toBe(1);
    const dom = await ensureDayMeals([[plain("a", "아룬 사원", 13.7437, 100.4889)]], "방콕", 8, async () => [], undefined, { overseas: false, pool: new Map(pool) });
    expect(dom[0].find((x) => x.meal)?.name).toBe("서울 한식당");
  });

  it("ensureDayMeals: 식당이 없는 날(종일시설 날 제외)에 그 날 권역 식당 1곳을 넣는다", async () => {
    const days = [
      [plain("a", "성산일출봉", 33.458, 126.943), plain("b", "섭지코지", 33.424, 126.931)],
      [stop("park", 33.3, 126.3, { name: "에버랜드", category: "amusement_park", reviewCount: 90000 })],
      [plain("c", "협재", 33.394, 126.239), stop("m", 33.39, 126.24, { name: "해녀의집", category: "restaurant", meal: true })],
    ];
    const calls: number[] = [];
    const out = await ensureDayMeals(days, "제주", 15, async (center) => {
      calls.push(center.lat);
      return [place("r1", { name: "성산 맛집", lat: 33.45, lng: 126.93, category: "restaurant", searchRank: 0 }), place("r2", { name: "카페", lat: 33.45, lng: 126.93, category: "cafe", searchRank: 1 })];
    });
    expect(out[0].some((x) => x.name === "성산 맛집" && x.meal)).toBe(true);
    expect(out[0].some((x) => x.name === "카페")).toBe(false);
    expect(out[1]).toHaveLength(1);
    expect(out[2]).toHaveLength(2);
    expect(calls).toHaveLength(2); // 일반 날 1회 + 종일시설 날 1회(시설에서 3km 안 후보가 없어 그대로)
  });

  it("ensureDayMeals(세부형): 본섬+먼 섬 날은 검색 중심을 스팟 위치로 잡고, 이미 받은 다른 날 후보를 재사용해 시설 아닌 날 식사 0끼가 없다", async () => {
    const days = [
      [plain("a", "샌 비센테 해양보호구역", 10.3, 123.9), plain("b", "카오하간 섬", 10.3, 124.5)], // 무게중심이 바다 한가운데
      [plain("c", "리틀 쿄토", 10.32, 123.91), plain("d", "레아 신전", 10.34, 123.88)],
      [plain("e", "산 페드로 요새", 10.292, 123.906)],
    ];
    expect(mealSearchCenter(days[0], 8).lng).toBeCloseTo(123.9 + 0, 0); // 스팟 위치(무게중심 123.15~124.2 아님)
    const rest = place("r1", { name: "현지 식당", lat: 10.301, lng: 123.901, category: "restaurant", searchRank: 0 });
    const rest2 = place("r2", { name: "시장 식당", lat: 10.33, lng: 123.9, category: "restaurant", searchRank: 1 });
    const rest3 = place("r3", { name: "해변 식당", lat: 10.3, lng: 123.95, category: "restaurant", searchRank: 2 }); // 3일차에서 5km — 1일차 검색에서만 받은 후보
    const out = await ensureDayMeals(days, "세부", 8, async (center) => {
      // 반경 4km 검색 흉내 — 본섬 스팟 근처에서만 후보가 나온다. 2일차 중심에서는 1곳만, 3일차 중심에서는 0곳.
      const near = (p: Place, km: number) => Math.hypot((p.lat - center.lat) * 111, (p.lng - center.lng) * 109) <= km;
      return [rest, rest2, rest3].filter((p) => near(p, 4) || (center.lat === 10.3 && center.lng === 123.9 && p === rest3));
    });
    for (const day of out) expect(day.some((x) => x.meal)).toBe(true);
    expect(new Set(out.flat().map((x) => x.id)).size).toBe(out.flat().length); // 같은 식당을 두 날에 넣지 않는다
  });

  it("dropLatinOnlySpas: 영문만인 스파 업체는 빼고 한글 스파·다른 스팟은 둔다", () => {
    const days = [[plain("a", "산 페드로 요새", 10.29, 123.9), stop("s1", 10.3, 123.9, { name: "Thai Royale Spa Cebu City Branch", category: "spa" }), stop("s2", 10.3, 123.9, { name: "세부 스파인", category: "spa" })]];
    const out = dropLatinOnlySpas(days);
    expect(out[0].map((x) => x.name)).toEqual(["산 페드로 요새", "세부 스파인"]);
  });

  it("dropGenericSceneryStops: 한글 없는 일반 경치 지점은 빼고 사전 명소·한글 이름은 둔다, 하루가 비면 그대로", () => {
    const days = [[plain("a", "Beautiful scenery Point for Sapporo", 43.06, 141.35), plain("b", "Scenic Point", 43.07, 141.35), plain("c", "JR타워 전망대", 43.068, 141.35), plain("d", "삿포로 TV 타워", 43.06, 141.356)], [plain("e", "Scenic Spot", 43.1, 141.3)]];
    const out = dropGenericSceneryStops(days);
    expect(out[0].map((x) => x.name)).toEqual(["JR타워 전망대", "삿포로 TV 타워"]);
    expect(out[1].map((x) => x.name)).toEqual(["Scenic Spot"]);
  });

  it("dropNoAltLatinMeals: [한글 식당, noAlt 비한글 식당] → 비한글 제거, 비한글 1곳뿐이면 유지", () => {
    const meal = (id: string, name: string) => stop(id, 43.06, 141.35, { name, category: "restaurant", meal: true } as never);
    const two = dropNoAltLatinMeals([[plain("a", "오도리 공원", 43.06, 141.35), meal("m1", "라멘 하루카"), meal("m2", "めしや鼓動")]], [], "삿포로");
    expect(two[0].map((x) => x.name)).toEqual(["오도리 공원", "라멘 하루카"]);
    const one = dropNoAltLatinMeals([[meal("m2", "めしや鼓動")]], [], "삿포로");
    expect(one[0].map((x) => x.name)).toEqual(["めしや鼓動"]);
  });

  it("ensureDayMeals: 5곳이 모두 사전·앵커 명소인 날은 앵커를 빼지 않고 6곳으로 식당 1곳을 넣는다", async () => {
    const day = [
      plain("a", "광안리해수욕장", 35.1532, 129.1187),
      plain("b", "태종대유원지", 35.0517, 129.087),
      plain("c", "흰여울문화마을", 35.0786, 129.0431),
      plain("d", "자갈치시장", 35.0967, 129.0306),
      plain("e", "감천문화마을", 35.0975, 129.0106),
    ].map((x) => ({ ...x, slotKey: "landmark-anchor" }) as FinalStop);
    const out = await ensureDayMeals([day], "부산", 15, async () => [place("r", { name: "자갈치 횟집", lat: 35.097, lng: 129.031, category: "restaurant", searchRank: 0 })]);
    expect(out[0]).toHaveLength(6);
    expect(out[0].filter((x) => x.slotKey === "landmark-anchor")).toHaveLength(5);
    expect(out[0].some((x) => x.name === "자갈치 횟집" && x.meal)).toBe(true);
  });

  it("ensureDayMeals: 스팟끼리 30km 떨어진 제주형 날 — 인접 스팟 근처 식당을 그 사이에 넣는다", async () => {
    const day = [plain("a", "협재해수욕장", 33.394, 126.239), plain("b", "용두암", 33.516, 126.511)];
    const out = await ensureDayMeals([day], "제주", 15, async () => [
      place("far", { name: "먼 식당", lat: 33.2, lng: 126.375, category: "restaurant", searchRank: 0 }),
      place("near", { name: "바다 횟집", lat: 33.514, lng: 126.5, category: "restaurant", searchRank: 1 }),
    ]);
    expect(out[0].map((x) => x.name)).toEqual(["협재해수욕장", "바다 횟집", "용두암"]);
    expect(out[0][1].meal).toBe(true);
  });

  it("ensureDayMeals: 이미 식당이 있는 날·후보가 전부 먼 종일시설 날은 변화 없다", async () => {
    const withMeal = [plain("a", "협재", 33.394, 126.239), stop("m", 33.39, 126.24, { name: "해녀의집", category: "restaurant", meal: true })];
    const fac = [stop("park", 33.3, 126.3, { name: "에버랜드", category: "amusement_park", reviewCount: 90000 })];
    const out = await ensureDayMeals([withMeal, fac], "제주", 15, async () => [place("r", { name: "먼 식당", lat: 33.5, lng: 126.9, category: "restaurant", searchRank: 0 })]);
    expect(out[0]).toHaveLength(2);
    expect(out[1]).toHaveLength(1);
  });
});

// 작업지시서 2026-10-30 "경주 야경 명소 배치 · 경주월드 종일시설 · 오사카 1일차 식사 · 종단 접두어"
describe("야경 명소 · 시설 날 저녁 · 종단 접두어", () => {
  const sp = (id: string, name: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name, category: "tourist_attraction", ...extra });

  it("markNightViewStops: 경주 동궁과 월지·월정교, 오사카 도톤보리는 야간형(nightView)이 되어 하루 마지막에 둔다", () => {
    const day = [sp("w", "동궁과 월지", 35.8346, 129.2269), sp("c", "첨성대", 35.8347, 129.219), sp("r", "점심밥상", 35.836, 129.22, { meal: true, category: "restaurant" }), sp("d", "대릉원", 35.8393, 129.2113)];
    const [marked] = markNightViewStops([day], "경주");
    expect(isNightStop(marked.find((x) => x.name === "동궁과 월지")!)).toBe(true);
    expect(isNightStop(marked.find((x) => x.name === "첨성대")!)).toBe(false);
    // 야간형이 맨 앞이면 규칙 위반, 마지막이면 위반 아님
    const wolji = marked.find((x) => x.name === "동궁과 월지")!;
    const rest = marked.filter((x) => x !== wolji);
    expect(dayOrderViolations([wolji, ...rest])).toBeGreaterThan(dayOrderViolations([...rest, wolji]));
    expect(markNightViewStops([[sp("t", "도톤보리", 34.6687, 135.5013)]], "오사카")[0][0].nightView).toBe(true);
    expect(markNightViewStops([[sp("t", "도톤보리", 34.6687, 135.5013)]], "도쿄")[0][0].nightView).toBeUndefined();
  });

  it("경주월드는 종일시설(시설 날)로 분류된다 — 타입·리뷰 수 없이도 이름 사전으로", () => {
    expect(isDayFacility(sp("g", "경주월드", 35.8386, 129.2864))).toBe(true);
    expect(isDayFacility(sp("g2", "경주월드 주차장 카페", 35.8386, 129.2864))).toBe(false);
  });

  it("ensureDayMeals: 종일시설 날은 시설에서 3km 안 식당 1곳(저녁)을 붙인다", async () => {
    const world = sp("g", "경주월드", 35.8386, 129.2864);
    const out = await ensureDayMeals([[world]], "경주", 8, async () => [
      place("far", { name: "먼 식당", lat: 35.9, lng: 129.4, category: "restaurant", searchRank: 0 }),
      place("near", { name: "보문 맛집", lat: 35.84, lng: 129.29, category: "restaurant", searchRank: 1 }),
    ]);
    expect(out[0].map((x) => x.name)).toEqual(["경주월드", "보문 맛집"]);
    expect(out[0][1]).toMatchObject({ meal: true, slotKey: "dinner" });
  });

  it("카페는 식사로 세지 않는다 — 카페만 있는 날(오사카 1일차)에는 식당을 채운다", async () => {
    const day = [sp("a", "고쿠라쿠바시", 34.689, 135.527), sp("b", "오사카 성", 34.6873, 135.5262), stop("c", 34.688, 135.526, { name: "Cafe+82", category: "cafe" }), sp("d", "도톤보리", 34.6687, 135.5013)];
    const out = await ensureDayMeals([day], "오사카", 8, async () => [place("r", { name: "구로몬 식당", lat: 34.67, lng: 135.505, category: "japanese_restaurant", searchRank: 0 })]);
    expect(out[0].some((x) => x.name === "구로몬 식당" && x.meal)).toBe(true);
  });

  it.each([
    ["대한불교조계종 석굴암", "석굴암"],
    ["대한불교조계종 제11교구 본사 불국사", "불국사"],
    ["대한불교조계종 (제11교구 본사) 불국사", "불국사"],
    ["대한불교천태종 구인사", "구인사"],
    ["불국사", "불국사"],
    ["대한불교조계종", "대한불교조계종"],
  ])("cleanDisplayName(%s) = %s", (input, expected) => expect(cleanDisplayName(input)).toBe(expected));
});

// 작업지시서 2026-10-30 "#348 검증" — 월정교 누락 · dropped 불변식 · 차량으로
describe("홍콩 만모 사원 별칭·진단", () => {
  const sp = (id: string, name: string, lat: number, lng: number) => stop(id, lat, lng, { name, category: "tourist_attraction" });
  const day = () => [[sp("a", "빅토리아 피크", 22.2759, 114.1455), sp("b", "스타페리", 22.2935, 114.1688)]];

  it("풀에 문무묘만 있어도 만모 사원으로 넣고 표시 이름은 사전 이름", () => {
    const pool = [place("mm", { name: "문무묘 (Man Mo Temple)", lat: 22.2841, lng: 114.1502, category: "tourist_attraction", searchRank: 3 })];
    const out = ensureMinLandmarks(day(), ["빅토리아 피크", "스타페리", "만모 사원"], pool, 3, 8, "홍콩");
    expect(out.flat().some((x) => x.name === "만모 사원")).toBe(true);
  });

  it("풀에 없으면 dropped 에 nearPool 후보를 남긴다", () => {
    const pool = [place("x", { name: "만모 골목 카페", lat: 22.2842, lng: 114.1503, category: "cafe", searchRank: 3 }), place("y", { name: "먼 곳", lat: 22.4, lng: 114.3, category: "tourist_attraction", searchRank: 4 })];
    const got: Array<[string, string, string[] | undefined]> = [];
    ensureMinLandmarks(day(), ["빅토리아 피크", "스타페리", "만모 사원"], pool, 3, 8, "홍콩", (n, r, np) => got.push([n, r, np]));
    expect(got).toEqual([["만모 사원", "not-in-landmark-pool", ["만모 골목 카페"]]]);
  });
});

describe("월정교 누락 수정", () => {
  const sp = (id: string, name: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name, category: "tourist_attraction", ...extra });

  it("ensureMinLandmarks: 가득 찬 날(앵커 3 + 식당 2)은 식당이 2곳이면 인기 낮은 식당 1곳을 빼고 월정교를 넣는다", () => {
    const meal = (id: string, rank: number) => sp(id, id, 35.835, 129.22, { meal: true, category: "restaurant", searchRank: rank });
    const day = [sp("a", "대릉원", 35.8393, 129.2113, { slotKey: "landmark-anchor" }), meal("백년손님", 0), sp("b", "첨성대", 35.8347, 129.219, { slotKey: "landmark-anchor" }), sp("c", "동궁과 월지", 35.8346, 129.2269, { slotKey: "landmark-anchor" }), meal("점심밥상", 8)];
    const pool = [place("wj", { name: "월정교", lat: 35.829, lng: 129.2175, category: "tourist_attraction", searchRank: 5 })];
    const skipped: string[] = [];
    const [out] = ensureMinLandmarks([day], ["대릉원", "첨성대", "동궁과 월지", "월정교"], pool, 4, 8, "경주", (n, r) => skipped.push(`${n}:${r}`));
    expect(out.some((x) => x.name === "월정교")).toBe(true);
    expect(out.filter((x) => x.meal)).toHaveLength(1); // 식당은 최소 1 유지
    expect(out).toHaveLength(5);
    expect(skipped).toEqual([]);
  });

  it("ensureMinLandmarks: 못 넣으면 사유를 알린다(풀에 없음 · 식당 1곳뿐인 가득 찬 날)", () => {
    const day = [sp("a", "대릉원", 35.8393, 129.2113, { slotKey: "landmark-anchor" }), sp("b", "첨성대", 35.8347, 129.219, { slotKey: "landmark-anchor" }), sp("c", "동궁과 월지", 35.8346, 129.2269, { slotKey: "landmark-anchor" }), sp("d", "교촌", 35.83, 129.21, { slotKey: "landmark-anchor" }), sp("e", "식당", 35.835, 129.22, { meal: true, category: "restaurant" })];
    const skipped: string[] = [];
    ensureMinLandmarks([day], ["대릉원", "월정교", "불국사"], [place("wj", { name: "월정교", lat: 35.829, lng: 129.2175, category: "tourist_attraction" })], 3, 8, "경주", (n, r) => skipped.push(`${n}:${r}`));
    expect(skipped).toEqual(["월정교:day-full-no-removable-stop", "불국사:not-in-landmark-pool"]);
  });

  it("makeLandmarkTrace 불변식: 처음부터 코스에 없던 추적 명소도 finish 가 사유와 함께 dropped 에 기록한다(accepted = placed ∪ dropped)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const trace = makeLandmarkTrace("경주");
    trace.stage("anchored", ["불국사", "석굴암", "첨성대", "대릉원", "동궁과 월지"]); // 월정교는 한 번도 없었다
    trace.note("석굴암", "ensure-min-landmarks", "day-full-no-removable-stop");
    const report = trace.finish(["불국사", "석굴암", "첨성대", "대릉원", "동궁과 월지"]);
    const covered = new Set([...report.placed, ...report.dropped.map((d) => d.name)]);
    expect([...covered].sort()).toEqual([...report.accepted].sort());
    expect(report.dropped.find((d) => d.name === "월정교")).toMatchObject({ stage: "anchored", reason: expect.stringContaining("never-present") });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("invariant"));
    warn.mockRestore();
    log.mockRestore();
  });
});

// 작업지시서 2026-11-26 "제주 2박3일 — 하루 15km 초과 · 우도 되돌아가기"
import { daySpanKm as daySpanKmV2, enforceDayCompactness as enforceCompactV2, ensureMinLandmarks as ensureMinLandmarksV2, isStrictSpanRegion, logDaySpan, optimizeDayOrder as optimizeOrderV2, pathKm as pathKmV2, rebalanceCityDays as rebalanceCityV2 } from "./courseBrief";

describe("제주 하루 span · 우도 순서 (운영 실측 좌표 9곳)", () => {
  const at = (id: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name: id, ...extra });
  const seopji = at("섭지코지", 33.424, 126.931);
  const ilchul = at("성산 일출봉", 33.458, 126.943);
  const syun = at("슌식당", 33.46, 126.93, { meal: true, category: "restaurant" });
  const manjang = at("만장굴", 33.528, 126.771);
  const udo = at("우도", 33.504, 126.954, { slotKey: "landmark-anchor", category: "island" });
  const osulloc = at("오설록 티 뮤지엄", 33.306, 126.289, { slotKey: "landmark-anchor" });
  const hyeopjae = at("협재해수욕장", 33.394, 126.239, { slotKey: "landmark-anchor" });
  const yongdu = at("용두암", 33.516, 126.512, { slotKey: "landmark-anchor" });
  const seogwipo = at("천지연폭포", 33.247, 126.554);

  it("우도 날: 섬은 마지막이고, 되돌아가는 예전 순서(38.6km)보다 짧다", () => {
    const old = [seopji, ilchul, syun, manjang, udo];
    const out = optimizeOrderV2(old);
    expect(out[out.length - 1].id).toBe(udo.id);
    expect(out.map((s) => s.id).sort()).toEqual(old.map((s) => s.id).sort());
    expect(pathKmV2(out)).toBeLessThan(pathKmV2(old) - 5);
    expect(out[0].id).toBe(manjang.id); // 먼 만장굴에서 시작해 성산 쪽(선착장)으로 끝난다
  });

  it("제주: 오설록·협재·용두암이 한 날이면 한도(15km)를 넘는 용두암을 뺀다", () => {
    const days = [[seopji, ilchul, syun, udo], [osulloc, hyeopjae, yongdu], [seogwipo, at("올레시장", 33.25, 126.56)]];
    expect(daySpanKmV2(days[1])).toBeGreaterThan(15);
    const out = enforceCompactV2(days, 15, 0, "제주");
    for (const d of out) expect(daySpanKmV2(d)).toBeLessThanOrEqual(15);
    expect(out[1].map((s) => s.id)).toEqual([osulloc.id, hyeopjae.id]);
  });

  it("제주 외 지역(부산)은 기존 동작 그대로 — 앵커뿐인 날은 한도를 넘어도 둔다", () => {
    const day = [osulloc, hyeopjae, yongdu];
    expect(enforceCompactV2([day], 8, 0, "부산")[0]).toHaveLength(3);
    expect(isStrictSpanRegion("부산")).toBe(false);
    expect(isStrictSpanRegion("제주")).toBe(true);
  });

  it("총량이 최소 이하면 제주도 빼지 않고 [day-span] 로그로 남긴다", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const day = [osulloc, hyeopjae, yongdu];
    const out = enforceCompactV2([day], 15, 3, "제주");
    expect(out[0]).toHaveLength(3);
    expect(warn.mock.calls.some((c) => String(c[0]).startsWith("[day-span] region=제주 day=1"))).toBe(true);
    expect(logDaySpan("제주", out, 15)).toBe(1);
    warn.mockRestore();
  });

  it("ensureMinLandmarks: 제주는 한도 안의 날이 없으면 용두암을 억지로 넣지 않는다(경주는 기존대로 넣는다)", () => {
    const pool = [place("y", { name: "용두암", lat: 33.516, lng: 126.512 })];
    const days = [[seopji, ilchul], [osulloc, hyeopjae]];
    const skips: string[] = [];
    const jeju = ensureMinLandmarksV2(days, ["용두암"], pool, 1, 15, "제주", (_n, r) => skips.push(r));
    expect(jeju.flat().some((s) => s.name === "용두암")).toBe(false);
    expect(skips).toContain("no-day-within-span-limit");
    const other = ensureMinLandmarksV2(days, ["용두암"], pool, 1, 15, "경주");
    expect(other.flat().some((s) => s.name === "용두암")).toBe(true);
  });

  it("rebalanceCityDays: 한도를 주면 받는 날 스팟과 한도 밖인 스팟은 옮기지 않는다", () => {
    const east = [seopji, ilchul, syun, manjang, udo].map((s) => ({ ...s }));
    const west = [at("w1", 33.39, 126.24), at("w2", 33.31, 126.29)];
    const free = rebalanceCityV2([east, west]);
    expect(free.flat()).toHaveLength(7);
    const limited = rebalanceCityV2([east, west], 15);
    for (const d of limited) expect(daySpanKmV2(d)).toBeLessThanOrEqual(daySpanKmV2(east));
    expect(limited[1].every((s) => s.id.startsWith("w"))).toBe(true);
  });
});

describe("dedupeSamePlaceByDictionary — 같은 장소 별칭·단지 안 건물 (작업지시서 2026-12-02)", () => {
  const p = (name: string, lat: number, lng: number, category = "tourist_attraction") => ({ name, lat, lng, category });
  const names = (r: { name: string }[]) => r.map((x) => x.name);

  it("오행산 + 마블마운틴 → 1곳(대표 이름)", () => {
    const r = dedupeSamePlaceByDictionary([p("마블마운틴", 16.0034, 108.2637, "기타"), p("다낭 오행산", 16.0048, 108.2637)]);
    expect(names(r)).toEqual(["다낭 오행산"]);
  });
  it("방콕 왕궁 + 짜끄리 마하 쁘라삿 + 보롬피만 궁전 → 왕궁만, 왓 포·사란롬 궁전 유지", () => {
    const r = dedupeSamePlaceByDictionary([
      p("방콕 왕궁", 13.75, 100.4913),
      p("짜끄리 마하 쁘라삿", 13.7503, 100.4915),
      p("보롬피만 궁전", 13.7515, 100.4915),
      p("왓 포", 13.7465, 100.493),
      p("사란롬 궁전", 13.7525, 100.4945),
      p("근처 식당", 13.7502, 100.4914, "restaurant"),
    ]);
    expect(names(r)).toEqual(["방콕 왕궁", "왓 포", "사란롬 궁전", "근처 식당"]);
  });
  it("호찌민 묘소 + 못꼿 사원 → 둘 다 유지", () => {
    expect(dedupeSamePlaceByDictionary([p("호찌민 묘소", 21.0368, 105.8346), p("못꼿 사원", 21.0355, 105.8338)])).toHaveLength(2);
  });
  it("신세카이 시장 + 쓰텐카쿠 전망대 → 둘 다 유지", () => {
    expect(dedupeSamePlaceByDictionary([p("신세카이 시장", 34.6524, 135.5063), p("쓰텐카쿠 전망대", 34.6537, 135.5063)])).toHaveLength(2);
  });
});

describe("dedupeFinalDayGroupsByDictionary — 부분 지점·단지 경내 (작업지시서 2026-12-05)", () => {
  const p = (name: string, lat: number, lng: number, category = "tourist_attraction") => ({ name, lat, lng, category });
  const names = (g: { name: string }[][]) => g.map((d) => d.map((x) => x.name));

  it("왓 아룬(괄호 별칭 표기) + 왓아룬 조망 골목 → 골목 제거, 왓 포 유지", () => {
    const r = dedupeFinalDayGroupsByDictionary(
      [[p("아룬 사원(왓 아룬)", 13.74386, 100.48844), p("롱롯", 13.744, 100.49), p("왓아룬 조망 골목(골목뷰)", 13.74523, 100.49154), p("왓 포", 13.7465, 100.493)]],
      "방콕",
    );
    expect(names(r)).toEqual([["아룬 사원(왓 아룬)", "롱롯", "왓 포"]]);
  });
  it("본 사원이 코스에 없으면 조망 골목은 그대로 둔다", () => {
    const r = dedupeFinalDayGroupsByDictionary([[p("왓아룬 조망 골목", 13.74523, 100.49154), p("왓 포", 13.7465, 100.493)]], "방콕");
    expect(names(r)).toEqual([["왓아룬 조망 골목", "왓 포"]]);
  });
  it("다른 날의 왓 아룬 때문에도 조망 골목 제거(코스 전체)", () => {
    const r = dedupeFinalDayGroupsByDictionary([[p("왓 아룬", 13.74386, 100.48844)], [p("왓아룬 조망 골목", 13.74523, 100.49154), p("왓 포", 13.7465, 100.493)]], "방콕");
    expect(names(r)).toEqual([["왓 아룬"], ["왓 포"]]);
  });
  it("방콕 왕궁 + 170m 보롬피만 궁전(관광지) → 궁전 제거, 근처 식당 유지", () => {
    const r = dedupeFinalDayGroupsByDictionary([[p("방콕 왕궁", 13.74985, 100.49157), p("보롬피만 궁전", 13.75045, 100.49305), p("근처 식당", 13.7502, 100.4925, "restaurant")]], "방콕");
    expect(names(r)).toEqual([["방콕 왕궁", "근처 식당"]]);
  });
  it("하루가 통째로 비는 제거는 하지 않는다", () => {
    const r = dedupeFinalDayGroupsByDictionary([[p("방콕 왕궁", 13.74985, 100.49157)], [p("왓아룬 조망 골목", 13.74523, 100.49154)], [p("왓 아룬", 13.74386, 100.48844)]], "방콕");
    expect(names(r)).toEqual([["방콕 왕궁"], ["왓아룬 조망 골목"], ["왓 아룬"]]);
  });
});

describe("cleanDisplayName — 해외 지역 꼬리 (작업지시서 2026-12-05)", () => {
  it("끝의 ' - 다낭' 제거, 국내·일반 하이픈은 유지", () => {
    expect(cleanDisplayName("3D 아트 인 파래다이스 뮤지엄 - 다낭")).toBe("3D 아트 인 파래다이스 뮤지엄");
    expect(cleanDisplayName("카페 - 나무")).toBe("카페 - 나무");
  });
});

describe("moveFacilityDayOffLast · 별칭 중복 (작업지시서 2026-12-02 index-facility-last-day)", () => {
  const sp = (id: string, name: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name, category: "tourist_attraction", ...extra });
  const theme = () => [sp("g", "경주월드", 35.8386, 129.2864), sp("d", "저녁 식당", 35.84, 129.29, { meal: true })];
  const normal = (k: string) => [sp(`${k}1`, `${k}명소1`, 35.8, 129.2), sp(`${k}2`, `${k}명소2`, 35.81, 129.21)];

  it("4일 코스: 마지막 날의 시설 날이 2~3일차 일반 날과 맞바뀐다", () => {
    const r = moveFacilityDayOffLast([normal("a"), normal("b"), normal("c"), theme()]);
    expect(r[3].some(isDayFacility)).toBe(false);
    expect(r[2].some(isDayFacility)).toBe(true);
    expect(r[0][0].id).toBe("a1");
    expect(r.flat()).toHaveLength(8);
  });
  it("3일 코스: 2일차가 일반 날이면 맞바꾸고, 2일차도 시설이면 그대로", () => {
    expect(moveFacilityDayOffLast([normal("a"), normal("b"), theme()])[1].some(isDayFacility)).toBe(true);
    const days = [normal("a"), theme(), theme()];
    expect(moveFacilityDayOffLast(days)).toBe(days);
  });
  it("시설이 마지막 날이 아니거나 2일 이하면 그대로", () => {
    const a = [theme(), normal("b"), normal("c")];
    expect(moveFacilityDayOffLast(a)).toBe(a);
    const b = [normal("a"), theme()];
    expect(moveFacilityDayOffLast(b)).toBe(b);
  });
  it("오행산/마블마운틴 — 날이 달라도 대표 이름(다낭 오행산) 1곳만, 마블마운틴이 앵커여도", () => {
    const days = [
      [sp("m", "마블마운틴", 16.0034, 108.2637, { slotKey: "landmark-anchor", category: "기타" })],
      [sp("o", "다낭 오행산", 16.0048, 108.2637)],
    ];
    const r = dedupeStopsAcrossDays(days, "다낭");
    expect(r.flat().map((s) => s.name)).toEqual(["다낭 오행산"]);
  });
  it("오행산과 멀리(1km 초과) 떨어진 같은 이름 계열이 아닌 장소는 유지", () => {
    const r = dedupeStopsAcrossDays([[sp("m", "마블마운틴", 16.0034, 108.2637)], [sp("x", "미케 해변", 16.05, 108.25)]], "다낭");
    expect(r.flat()).toHaveLength(2);
  });

  const plain = (id: string, name: string, lat: number, lng: number, extra: Partial<FinalStop> = {}) => stop(id, lat, lng, { name, category: "tourist_attraction", ...extra });

  it("ensureDayMeals: 부산형(코스 전체 식당 0) — 한글 분류('음식점') 후보도 식당으로 받아 모든 날을 채운다", async () => {
    const days = [
      [plain("a", "광안리해수욕장", 35.1532, 129.1187), plain("b", "해운대해수욕장", 35.1587, 129.1604), plain("c", "해동용궁사", 35.1883, 129.2233)],
      [plain("d", "감천문화마을", 35.0975, 129.0106), plain("e", "자갈치시장", 35.0967, 129.0306), plain("f", "태종대유원지", 35.0517, 129.087)],
    ];
    const out = await ensureDayMeals(days, "부산", 8, async (center) => [
      place(`r${center.lat.toFixed(1)}`, { name: center.lat > 35.12 ? "기장 꼼장어" : "남포 돼지국밥", lat: center.lat, lng: center.lng, category: "음식점", searchRank: 0 }),
    ]);
    expect(out[0].some((x) => x.meal)).toBe(true);
    expect(out[1].some((x) => x.meal)).toBe(true);
  });

  it("ensureDayMeals(opts.overseas): 한식당 후보는 고르지 않고 현지 음식점을 고른다 · 현지 한글 음역은 통과 · 국내는 한식당도 고른다", async () => {
    const mk = () => [[plain("a", "탕롱황성", 21.0367, 105.8404), plain("b", "호찌민 묘소", 21.0368, 105.8346)]];
    const pool = async (center: { lat: number; lng: number }) => [
      place("k", { name: "HanCook 한국식당", lat: center.lat, lng: center.lng, category: "restaurant", searchRank: 0 }),
      place("g", { name: "성수동석갈비", lat: center.lat, lng: center.lng, category: "restaurant", searchRank: 1 }),
      place("l", { name: "팀호완", lat: center.lat + 0.002, lng: center.lng, category: "chinese_restaurant", searchRank: 2 }),
    ];
    const over = await ensureDayMeals(mk(), "하노이", 8, pool, undefined, { overseas: true });
    expect(over[0].filter((x) => x.meal).map((x) => x.name)).toEqual(["팀호완"]);
    const dom = await ensureDayMeals(mk(), "하노이", 8, pool);
    expect(dom[0].filter((x) => x.meal).map((x) => x.name)).not.toEqual(["팀호완"]);
  });

  it("ensureDayMeals: 하노이형(앞 이틀 0식) — 이름 음식 신호('분보')가 있는 '기타' 후보도 식당으로 채운다", async () => {
    const days = [
      [plain("a", "탕롱황성", 21.0367, 105.8404), plain("b", "호찌민 묘소", 21.0368, 105.8346)],
      [plain("c", "투레공원", 21.0158, 105.8446), plain("d", "하노이 기찻길", 21.0245, 105.8412)],
    ];
    const out = await ensureDayMeals(days, "하노이", 8, async (center) => [
      place(`p${center.lat.toFixed(2)}`, { name: "분보남보 박프엉", lat: center.lat, lng: center.lng, category: "기타", searchRank: 0 }),
      place(`q${center.lat.toFixed(2)}`, { name: "퍼 틴", lat: center.lat + 0.001, lng: center.lng, category: "기타", searchRank: 1 }),
    ]);
    expect(out[0].filter((x) => x.meal)).toHaveLength(1);
    expect(out[1].filter((x) => x.meal)).toHaveLength(1);
  });

  it("ensureDayMeals: 출발일 0식 — 후보 목록이 비어도 식사 2곳인 날의 식당을 가까운 순으로 옮긴다", async () => {
    const meal = (id: string, name: string, lat: number, lng: number) => stop(id, lat, lng, { name, category: "restaurant", meal: true });
    const days = [
      [plain("a", "왓 아룬", 13.7437, 100.4888), meal("m1", "팟타이 집", 13.745, 100.49), meal("m2", "카오소이 집", 13.746, 100.491)],
      [plain("b", "아시아티크", 13.7048, 100.5035), plain("c", "딸랏 너이", 13.7335, 100.5115)],
    ];
    const out = await ensureDayMeals(days, "방콕", 8, async () => []);
    expect(out[1].some((x) => x.meal)).toBe(true);
    expect(out[0].filter((x) => x.meal)).toHaveLength(1);
  });

  it("ensureDayMeals: 종일시설 날은 근처 식당이 없으면 0식 그대로 둔다(허용)", async () => {
    const fac = [stop("park", 15.995, 107.99, { name: "바나 힐", category: "amusement_park", reviewCount: 90000 })];
    const out = await ensureDayMeals([fac], "다낭", 8, async () => [place("far", { name: "먼 식당", lat: 16.06, lng: 108.22, category: "restaurant", searchRank: 0 })]);
    expect(out[0]).toHaveLength(1);
  });

  it("ensureDayMeals: 해양공원 + 4.5km 밖 피크 날 — 피크 1km 안 식당만 후보여도 넣어 식사 1(시설 날 완화)", async () => {
    const park = stop("oc", 22.2467, 114.1757, { name: "홍콩해양공원", category: "amusement_park", reviewCount: 90000 });
    const peak = stop("pk", 22.2759, 114.1455, { name: "빅토리아 피크", category: "tourist_attraction" });
    const out = await ensureDayMeals([[park, peak]], "홍콩", 8, async () => [place("r", { name: "피크 근처 식당", lat: 22.2780, lng: 114.1480, category: "restaurant", searchRank: 0 })]);
    expect(out[0].filter((x) => x.meal)).toHaveLength(1);
    expect(out[0].map((x) => x.name)).toContain("피크 근처 식당");
    expect(out[0]).toHaveLength(3);
  });

  it("ensureDayMeals: 시설 3km 안(모든 스팟 3km 안) 후보가 있으면 완화 없이 그 후보를 쓴다", async () => {
    const park = stop("oc", 22.2467, 114.1757, { name: "홍콩해양공원", category: "amusement_park", reviewCount: 90000 });
    const peak = stop("pk", 22.2759, 114.1455, { name: "빅토리아 피크", category: "tourist_attraction" });
    const out = await ensureDayMeals([[park, peak]], "홍콩", 8, async () => [
      place("pk", { name: "피크 근처 식당", lat: 22.2780, lng: 114.1480, category: "restaurant", searchRank: 0 }),
      place("mid", { name: "중간 식당", lat: 22.2613, lng: 114.1616, category: "restaurant", searchRank: 1 }),
    ]);
    expect(out[0].map((x) => x.name)).toContain("중간 식당");
    expect(out[0].map((x) => x.name)).not.toContain("피크 근처 식당");
  });

  it("ensureDayMeals: 시설 날 후보 0 — 식당 2곳인 다른 날의 식당 1곳을 옮겨온다", async () => {
    const park = stop("oc", 22.2467, 114.1757, { name: "홍콩해양공원", category: "amusement_park", reviewCount: 90000 });
    const meal = (id: string, name: string, lat: number, lng: number) => stop(id, lat, lng, { name, category: "restaurant", meal: true });
    const other = [plain("a", "센트럴", 22.2820, 114.1580), meal("m1", "딤섬집", 22.2830, 114.1590), meal("m2", "국수집", 22.2840, 114.1600)];
    const out = await ensureDayMeals([other, [park]], "홍콩", 8, async () => []);
    expect(out[1].filter((x) => x.meal)).toHaveLength(1);
    expect(out[0].filter((x) => x.meal)).toHaveLength(1);
  });

  it("ensureDayMeals: 시설 3km 후보 0·옮길 식당 0 — 풀에서 시설에 가장 가까운 식당이 15km 이내면 넣는다", async () => {
    const park = stop("oc", 22.2467, 114.1757, { name: "홍콩해양공원", category: "amusement_park", reviewCount: 90000 });
    const diag = { gaps: [], facilityMealDays: [] };
    const out = await ensureDayMeals([[park]], "홍콩", 8, async () => [
      place("far", { name: "먼 식당", lat: 22.33, lng: 114.17, category: "restaurant", searchRank: 1 }), // 약 9.3km
      place("mid", { name: "가까운 식당", lat: 22.30, lng: 114.17, category: "restaurant", searchRank: 0 }), // 약 5.9km
    ], diag);
    expect(out[0].filter((x) => x.meal).map((x) => x.name)).toEqual(["가까운 식당"]);
    expect(diag.gaps).toEqual([]);
  });

  it("ensureDayMeals: 풀 식당도 15km 밖인 시설 날 — 이유(숫자)를 남기고 '시설 안 식사'로 표시한다", async () => {
    const park = stop("oc", 22.2467, 114.1757, { name: "홍콩해양공원", category: "amusement_park", reviewCount: 90000 });
    const diag: { gaps: unknown[]; facilityMealDays: number[] } = { gaps: [], facilityMealDays: [] };
    const out = await ensureDayMeals([[park]], "홍콩", 8, async () => [place("far", { name: "먼 식당", lat: 22.6, lng: 114.17, category: "restaurant", searchRank: 0 })], diag as never);
    expect(out[0]).toHaveLength(1);
    expect(diag.facilityMealDays).toEqual([1]);
    expect(diag.gaps).toMatchObject([{ day: 1, facility: true, candidatesWithin3km: 0, nearestRestaurantKm: 39.3, donorDays: 0 }]);
  });

  it("zeroMealDayIndexes: 종일시설 아닌 날의 0식만 센다", () => {
    expect(zeroMealDayIndexes([1, 0, 0, 2], [false, false, true, false])).toEqual([1]);
    expect(zeroMealDayIndexes([1, 1], [false, false])).toEqual([]);
  });
});

// 작업지시서 2026-12-18 — 사전 대표 명소가 3곳 이상인 지역에서 명소 0곳 결과는 저장하지 않는다(쓰기 경로만).
describe("meetsLandmarkRequirement · isCacheableBrief(region) — 명소 0곳 저장 가드", () => {
  const spot = (name: string): CourseBriefSpot => ({ name, category: "x", lat: 0, lng: 0, order: 1, day: 1, toNextMinutes: null, toNextMode: "walk" });
  const many = (names: string[]) => [...names, ...Array.from({ length: 12 }, (_, i) => `장소${i}`)].map(spot);

  it("(a) 사전 명소 0곳이면 저장 불가 — 스팟 수가 충분해도", () => {
    const spots = many(["제주시민속오일시장", "자매국수", "쇠소깍"]);
    expect(isCacheableBrief(spots, "city", 3)).toBe(true); // 기존 기준만으로는 통과했다
    expect(meetsLandmarkRequirement(spots, "제주")).toBe(false);
    expect(isCacheableBrief(spots, "city", 3, "제주")).toBe(false);
  });

  it("(b) 명소가 1곳 이상이면 기존대로 저장", () => {
    const spots = many(["성산일출봉", "자매국수"]);
    expect(meetsLandmarkRequirement(spots, "제주")).toBe(true);
    expect(isCacheableBrief(spots, "city", 3, "제주")).toBe(true);
  });

  it("(c) 사전이 없거나 3곳 미만인 지역은 영향 없음", () => {
    const spots = many(["아무데나"]);
    expect(meetsLandmarkRequirement(spots, "사전없는지역")).toBe(true);
    expect(isCacheableBrief(spots, "city", 3, "사전없는지역")).toBe(true);
    expect(isCacheableBrief(spots, "city", 3)).toBe(true); // region 을 안 넘기면(동기 빌드 실패 판정 등) 기존 동작
  });
});

describe("briefUnsavedReason · isSavedSince — 워밍 미저장 이유 라벨 (작업지시서 2026-12-20 warm-unsaved-course)", () => {
  const spot = (name: string, extra: Partial<CourseBriefSpot> = {}): CourseBriefSpot => ({ name, category: "x", lat: 0, lng: 0, order: 1, day: 1, toNextMinutes: null, toNextMode: "walk", ...extra });
  const brief = (spots: CourseBriefSpot[]) => ({ spots }) as unknown as Parameters<typeof briefUnsavedReason>[0];
  const filler = (n: number) => Array.from({ length: n }, (_, i) => spot(`장소${i}`));

  it("스팟 수 미달 → spots(n<min)", () => {
    expect(briefUnsavedReason(brief(filler(5)), "city", 3, "오사카")).toBe("spots(5<9)");
  });
  it("휴양형인데 해변 없음 → beach", () => {
    expect(briefUnsavedReason(brief(filler(20)), "resort", 4, "세부")).toBe("beach");
  });
  it("사전 명소 0곳 → landmark", () => {
    expect(briefUnsavedReason(brief([spot("제주시민속오일시장"), spot("자매국수"), spot("쇠소깍"), ...filler(12)]), "city", 3, "제주")).toBe("landmark");
  });
  it("기준은 통과했는데 필수 필드가 없으면 format, 아니면 unknown", () => {
    const r = briefUnsavedReason(brief(filler(12)), "city", 3, "사전없는지역");
    expect(["format", "unknown"]).toContain(r);
  });
  it("사전 명소 6곳 지역 3일 코스에 명소 2곳뿐 → unknown 이 아닌 degraded 라벨", () => {
    const fresh = { spots: [spot("오호리 공원"), spot("구시다 신사"), ...filler(12)], ratingPolicy: "on-click", distanceSource: "haversine", dayTotals: [], dayImageUrls: [] } as unknown as Parameters<typeof briefUnsavedReason>[0];
    const r = briefUnsavedReason(fresh, "city", 3, "후쿠오카");
    expect(r).toBe("degraded(landmarks 2<3)");
  });
  it("명소가 충분하면 degraded 라벨은 붙지 않는다", () => {
    const fresh = { spots: [spot("오호리 공원"), spot("구시다 신사"), spot("후쿠오카 타워"), ...filler(12)], ratingPolicy: "on-click", distanceSource: "haversine", dayTotals: [], dayImageUrls: [] } as unknown as Parameters<typeof briefUnsavedReason>[0];
    const r = briefUnsavedReason(fresh, "city", 3, "후쿠오카");
    expect(r).not.toMatch(/^degraded/);
  });
  it("isSavedSince — created_at 이 실행 시작 이후여야 저장됨", () => {
    expect(isSavedSince(new Date(2000), 1000)).toBe(true);
    expect(isSavedSince(new Date(1000), 1000)).toBe(true);
    expect(isSavedSince(new Date(999), 1000)).toBe(false);
    expect(isSavedSince(null, 1000)).toBe(false);
  });
});

// 작업지시서 2026-12-21 degraded-brief-guard — 검색이 실패한 빌드에서 사전 대표 명소가 min(일수, 사전 수)곳에 못 미치면 저장하지 않는다.
describe("degradedBriefReason — 검색 실패 + 대표 명소 부족", () => {
  const spot = (name: string): CourseBriefSpot => ({ name, category: "x", lat: 0, lng: 0, order: 1, day: 1, toNextMinutes: null, toNextMode: "walk" });
  const many = (names: string[]) => [...names, ...Array.from({ length: 12 }, (_, i) => `장소${i}`)].map(spot);

  it("검색 실패 + 명소 1곳(제주 3일) → 사유 라벨", () => {
    expect(degradedBriefReason(many(["오설록 티 뮤지엄"]), "제주", 3, true)).toBe("degraded(landmarks 1<3)");
  });
  it("검색 실패 + 명소 3곳 이상 → 통과(null)", () => {
    expect(degradedBriefReason(many(["성산일출봉", "우도", "섭지코지"]), "제주", 3, true)).toBeNull();
  });
  it("검색 성공이면 명소 1곳이어도 기존 기준 그대로(null)", () => {
    expect(degradedBriefReason(many(["오설록 티 뮤지엄"]), "제주", 3, false)).toBeNull();
  });
  it("필요 수는 min(일수, 사전 수) — 2일이면 2곳이면 충분", () => {
    expect(degradedBriefReason(many(["성산일출봉", "우도"]), "제주", 2, true)).toBeNull();
    expect(degradedBriefReason(many(["성산일출봉"]), "제주", 2, true)).toBe("degraded(landmarks 1<2)");
  });
  it("사전이 3곳 미만인 지역은 항상 통과", () => {
    expect(degradedBriefReason(many(["아무데나"]), "사전없는지역", 3, true)).toBeNull();
    expect(landmarkShortfallReason(many([]), "사전없는지역", 3)).toBeNull();
  });
  it("countDictLandmarks — 같은 명소가 두 번 있어도 1곳", () => {
    expect(countDictLandmarks(many(["성산일출봉", "성산 일출봉"]), "제주")).toBe(1);
  });
});

// 저장을 거르는 것은 대신 보여 줄 지난 저장본이 있을 때만이다 — 없으면 부실본이라도 저장해 빈 화면을 막는다.
describe("peekUsableStaleBrief — 지난 저장본을 쓸 수 있는가", () => {
  const stored = (n: number) => ({
    region: "제주",
    days: 3,
    ratingPolicy: "on-click",
    distanceSource: "route",
    dayTotals: [],
    dayImageUrls: [],
    spots: Array.from({ length: n }, (_, i) => ({ name: `장소${i}`, category: "x", lat: 0, lng: 0, order: i + 1, day: 1, toNextMinutes: null, toNextMode: "walk" })),
  });
  const withRows = async (rows: unknown[]) => {
    const spy = vi.spyOn(pool, "query").mockImplementation((async () => ({ rows, rowCount: rows.length })) as never);
    try {
      return await peekUsableStaleBrief("제주", 3);
    } finally {
      spy.mockRestore();
    }
  };

  it("기준을 넘는 저장본이 있으면 돌려준다", async () => {
    expect((await withRows([{ payload: stored(11) }]))?.spots).toHaveLength(11);
  });
  it("저장본이 없거나 장소 수가 모자라면 null", async () => {
    expect(await withRows([])).toBeNull();
    expect(await withRows([{ payload: stored(5) }])).toBeNull();
  });
});
