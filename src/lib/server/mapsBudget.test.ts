import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import {
  WARM_SHARE_OF_DAILY,
  warmCap,
  aggLimit,
  chooseGuardedMask,
  formatKst,
  nextQuotaResetAt,
  ptDateString,
  reserveAggregate,
  dailyPacingLimit,
  daysRemainingInMonth,
  mapsBudgetLimit,
  hasMapsHeadroom,
  mapsDayKey,
  mapsOpsKey,
  mapsQuota429Key,
  mapsRouteDayKey,
  mapsSourceDayKey,
  runWithMapsRoute,
  placesFieldTier,
  reserveMapsOp,
  runWithFullWarmShare,
  fullWarmCap,
  USER_MIN_RESERVE,
  runWithTextProTally,
  releaseMapsOp,
  runWithMapsSource,
  settleGuarded,
  stripEnterpriseFields,
} from "./mapsBudget";
import { isCourseBriefThin } from "@/lib/coursePages";
import type { CourseBriefSpot } from "./courseBrief";

// 작업지시서 2026-10-14 "긴급: #319 이후 Places 호출 비용" — 월 무료 한도 가드.
describe("placesFieldTier / stripEnterpriseFields", () => {
  it("rating · userRatingCount · priceLevel · 영업시간 · 리뷰는 Enterprise, 이름·좌표·사진은 Pro, id 만은 IDs Only", () => {
    expect(placesFieldTier("places.id,places.displayName,places.location,places.rating,places.userRatingCount")).toBe("enterprise");
    expect(placesFieldTier("photos,reviews,rating,userRatingCount,currentOpeningHours.openNow")).toBe("enterprise");
    expect(placesFieldTier("id,displayName,formattedAddress,location,primaryType,photos,googleMapsUri")).toBe("pro");
    expect(placesFieldTier("places.photos")).toBe("pro");
    expect(placesFieldTier("places.id")).toBe("ids");
    expect(placesFieldTier("rating,userRatingCount,priceLevel")).toBe("enterprise");
  });
  it("강등 마스크는 Enterprise 필드만 뺀다", () => {
    expect(stripEnterpriseFields("places.id,places.displayName,places.rating,places.userRatingCount,places.photos,nextPageToken")).toBe("places.id,places.displayName,places.photos,nextPageToken");
    expect(stripEnterpriseFields("photos,reviews,rating,userRatingCount,currentOpeningHours.openNow")).toBe("photos");
    expect(stripEnterpriseFields("rating,userRatingCount,priceLevel")).toBe("");
  });
});

describe("한도: 무료 한도의 90% · MAPS_BUDGET_OVERRIDE", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("기본 상한 — Enterprise 900 · Pro 4,500 · Photos 900 · Static 9,000 · Routes 9,000", () => {
    expect(mapsBudgetLimit("text-enterprise")).toBe(900);
    expect(mapsBudgetLimit("details-enterprise")).toBe(900);
    expect(mapsBudgetLimit("text-pro")).toBe(4500);
    expect(mapsBudgetLimit("photos")).toBe(900);
    expect(mapsBudgetLimit("static")).toBe(9000);
    expect(mapsBudgetLimit("routes")).toBe(9000);
  });
  it("환경 변수로 SKU 별 상한을 덮어쓴다(가드 테스트용)", () => {
    vi.stubEnv("MAPS_BUDGET_OVERRIDE", '{"text-enterprise":0}');
    expect(mapsBudgetLimit("text-enterprise")).toBe(0);
    expect(mapsBudgetLimit("text-pro")).toBe(4500);
  });
  it("키는 SKU·달력 월", () => {
    expect(mapsOpsKey("static", new Date("2026-10-14T00:00:00Z"))).toBe("maps-ops:static:2026-10");
  });
});

// 인메모리 가짜 DB — 카운터 키 → 값. SQL 모양으로 reserve(returning) · bump(greatest) · mark429 · select 를 흉내 낸다.
function fakeStore(initial: Record<string, number> = {}) {
  const store = new Map<string, number>(Object.entries(initial));
  queryMock.mockImplementation(async (sql: string, params: unknown[]) => {
    const key = params[0] as string;
    if (/^\s*select/i.test(sql)) return store.has(key) ? { rows: [{ n: store.get(key) }] } : { rows: [] };
    if (/returning/i.test(sql)) {
      const limit = params[1] as number;
      const cur = store.get(key) ?? 0;
      if (cur >= limit) return { rows: [] };
      store.set(key, cur + 1);
      return { rows: [{ n: cur + 1 }] };
    }
    if (/greatest/i.test(sql)) {
      store.set(key, Math.max((store.get(key) ?? 0) + (params[1] as number), 0));
      return { rows: [] };
    }
    store.set(key, store.get(key) ?? 1); // mark429
    return { rows: [] };
  });
  return store;
}
const NOW = new Date("2026-10-15T15:00:00Z"); // 태평양 시간 10/15 08:00 (KST 10/16 00:00)

describe("reserveMapsOp / chooseGuardedMask", () => {
  beforeEach(() => {
    queryMock.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("한도 안이면 허용하고 월·일 카운터를 올린다", async () => {
    const store = fakeStore();
    expect(await reserveMapsOp("text-enterprise", NOW)).toEqual({ allowed: true, count: 1, limit: 900 });
    expect(store.get(mapsOpsKey("text-enterprise", NOW))).toBe(1);
    expect(store.get(mapsDayKey("text-enterprise", NOW))).toBe(1);
  });
  it("월 한도에 닿으면 거절한다(카운터는 오르지 않는다)", async () => {
    const store = fakeStore({ [mapsOpsKey("static", NOW)]: 9000 });
    expect((await reserveMapsOp("static", NOW)).allowed).toBe(false);
    expect(store.get(mapsOpsKey("static", NOW))).toBe(9000);
  });
  it("한도 0 이면 DB 를 건드리지 않고 거절한다", async () => {
    vi.stubEnv("MAPS_BUDGET_OVERRIDE", '{"text-enterprise":0}');
    expect((await reserveMapsOp("text-enterprise", NOW)).allowed).toBe(false);
    expect(queryMock).not.toHaveBeenCalled();
  });
  it("DB 오류면 막지 않는다(추정 불가)", async () => {
    queryMock.mockImplementation(async () => {
      throw new Error("db down");
    });
    expect((await reserveMapsOp("static", NOW)).allowed).toBe(true);
  });

  const FULL = "places.id,places.displayName,places.location,places.rating,places.userRatingCount,places.photos";
  it("평소엔 요청한 마스크 그대로(정산용 sku 포함)", async () => {
    fakeStore();
    expect(await chooseGuardedMask("text", FULL)).toMatchObject({ mask: FULL, degraded: false, sku: "text-enterprise" });
  });
  it("Enterprise 한도에 닿으면 평점 없이 Pro 마스크로 강등", async () => {
    vi.stubEnv("MAPS_BUDGET_OVERRIDE", '{"text-enterprise":0}');
    fakeStore();
    const chosen = await chooseGuardedMask("text", FULL);
    expect(chosen).toMatchObject({ mask: "places.id,places.displayName,places.location,places.photos", degraded: true, sku: "text-pro" });
    expect(chosen!.mask).not.toContain("rating");
  });
  it("Pro 한도도 닿으면 null(호출 안 함) — 한도 0 가드 테스트에서 호출 0", async () => {
    vi.stubEnv("MAPS_BUDGET_OVERRIDE", '{"text-enterprise":0,"text-pro":0}');
    expect(await chooseGuardedMask("text", FULL)).toBeNull();
    expect(queryMock).not.toHaveBeenCalled();
  });
  it("IDs Only 는 SKU 요금은 없지만 콘솔 하루 상한(SearchTextRequest per day)은 같이 쓰므로 집계만 예약한다", async () => {
    const store = fakeStore();
    expect(await chooseGuardedMask("text", "places.id")).toMatchObject({ mask: "places.id", degraded: false, ids: true, kind: "text" });
    expect(store.get(mapsDayKey("text-search-all"))).toBe(1);
    expect(store.get(mapsOpsKey("text-pro"))).toBeUndefined(); // 월 SKU 카운터는 올리지 않는다
  });
});

// 작업지시서 2026-10-15 "긴급: 평점 검색(Enterprise) 하루 만에 243/900"
describe("일 단위 페이싱", () => {
  beforeEach(() => {
    queryMock.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("오늘 상한 = floor((월 상한 − 오늘 이전 사용) / 남은 날수), 최소 10 — 10/15 (900−243)/17 ≈ 38", () => {
    expect(daysRemainingInMonth(NOW)).toBe(17);
    expect(dailyPacingLimit(900, 243, 17)).toBe(38);
    expect(dailyPacingLimit(900, 890, 5)).toBe(10); // 예산이 바닥이어도 하루 최소 10
    expect(dailyPacingLimit(900, 0, 31)).toBe(29);
  });

  it("사용자 요청은 오늘 상한까지, 워밍은 오늘 상한의 50%까지", async () => {
    const monthKey = mapsOpsKey("text-enterprise", NOW);
    const dayKey = mapsDayKey("text-enterprise", NOW);
    // 월 243(오늘 이전 243 − 오늘 0 → 오늘 상한 38). 오늘 이미 28건 → 월 271
    fakeStore({ [monthKey]: 271, [dayKey]: 28, [mapsSourceDayKey("text-enterprise", "warm", NOW)]: 28 });
    // 오늘 이전 사용 = 271 − 28 = 243 → 상한 floor(657/17) = 38
    expect((await runWithMapsSource("warm", () => reserveMapsOp("text-enterprise", NOW))).allowed).toBe(false); // 워밍 상한 floor(38×0.5)=19 도달
    expect((await reserveMapsOp("text-enterprise", NOW)).allowed).toBe(true); // 사용자는 38 까지
  });
  // 작업지시서 2026-12-13 warm-diet-user-search §1-2 — full share 안에서도 워밍은 오늘 상한의 50%까지만. 나머지는 이용자 몫.
  it("runWithFullWarmShare 안의 워밍도 오늘 상한의 50% 에서 거절하고 이용자는 계속 가능", async () => {
    const day20 = new Date("2026-10-20T15:00:00Z"); // text-pro 오늘 상한 261
    expect(fullWarmCap(261)).toBe(warmCap(261));
    expect(fullWarmCap(261)).toBe(130);
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1365 + 129, [mapsDayKey("text-pro", day20)]: 129, [mapsSourceDayKey("text-pro", "warm", day20)]: 129 });
    expect((await runWithMapsSource("warm", () => runWithFullWarmShare(() => reserveMapsOp("text-pro", day20)))).allowed).toBe(true); // 130 번째까지
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1365 + 130, [mapsDayKey("text-pro", day20)]: 130, [mapsSourceDayKey("text-pro", "warm", day20)]: 130 });
    expect((await runWithMapsSource("warm", () => runWithFullWarmShare(() => reserveMapsOp("text-pro", day20)))).allowed).toBe(false); // 50% 도달
    expect((await reserveMapsOp("text-pro", day20)).allowed).toBe(true); // 이용자는 계속 가능
  });
  it("full share 상한은 기본 워밍 몫과 같다(오늘 상한 38 · 155)", () => {
    expect(fullWarmCap(38)).toBe(warmCap(38));
    expect(fullWarmCap(155)).toBe(77);
    expect(155 - fullWarmCap(155)).toBeGreaterThanOrEqual(USER_MIN_RESERVE); // 이용자 몫은 최소 몫 이상
  });
  it("오늘 상한에 닿으면 사용자도 거절", async () => {
    fakeStore({ [mapsOpsKey("text-enterprise", NOW)]: 281, [mapsDayKey("text-enterprise", NOW)]: 38 });
    expect((await reserveMapsOp("text-enterprise", NOW)).allowed).toBe(false);
  });
  // 작업지시서 2026-10-20 "#331 검증" §2① — text-pro 도 같은 일 페이싱. 10/20 기준 (4500−1365)/12 ≈ 261/일, 워밍은 50%.
  it("text-pro 도 일 페이싱 — 사용자는 오늘 상한까지, 워밍은 50%까지, 상한에 닿으면 거절", async () => {
    const day20 = new Date("2026-10-20T15:00:00Z"); // 태평양 10/20 → 남은 날 12
    expect(dailyPacingLimit(4500, 1365, daysRemainingInMonth(day20))).toBe(261);
    // 오늘 이전 사용 1,365, 오늘 195건 → 월 1,560
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1560, [mapsDayKey("text-pro", day20)]: 195, [mapsSourceDayKey("text-pro", "warm", day20)]: 195 });
    expect((await runWithMapsSource("warm", () => reserveMapsOp("text-pro", day20))).allowed).toBe(false); // 워밍 상한(130) 넘음
    expect((await reserveMapsOp("text-pro", day20)).allowed).toBe(true); // 사용자는 261 까지
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1626, [mapsDayKey("text-pro", day20)]: 261 });
    expect((await reserveMapsOp("text-pro", day20)).allowed).toBe(false);
  });
  // 작업지시서 2026-10-21 "#333 검증" §2② — 하루 Pro 사용량을 출처(user · warm · rebuild)별로 센다. rebuild(사용자 방문이 응답 뒤 일으킨 재생성)는 워밍과 같은 50% 몫.
  it("출처별 오늘 호출 수를 세고, rebuild 도 워밍처럼 오늘 상한의 50% 까지만", async () => {
    const day20 = new Date("2026-10-20T15:00:00Z");
    const store = fakeStore({ [mapsOpsKey("text-pro", day20)]: 1560, [mapsDayKey("text-pro", day20)]: 195, [mapsSourceDayKey("text-pro", "rebuild", day20)]: 195 });
    expect((await runWithMapsSource("rebuild", () => reserveMapsOp("text-pro", day20))).allowed).toBe(false); // 50%(130) 넘음
    expect((await reserveMapsOp("text-pro", day20)).allowed).toBe(true);
    expect(store.get(mapsSourceDayKey("text-pro", "user", day20))).toBe(1);
    expect(store.get(mapsSourceDayKey("text-pro", "rebuild", day20))).toBe(195); // 거절된 호출은 세지 않는다
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1400, [mapsDayKey("text-pro", day20)]: 40 });
    expect((await runWithMapsSource("rebuild", () => reserveMapsOp("text-pro", day20))).allowed).toBe(true);
  });
  // 작업지시서 2026-11-03 "text-pro user 일일 상한 소진" §1① — 사용자 출처는 경로(user:search …)별로도 센다. 되돌릴 때도 같은 경로 키를 뺀다.
  it("사용자 출처 호출은 경로별 카운터도 올리고, 정산 실패(429/5xx)면 되돌린다. 백그라운드 출처는 경로를 세지 않는다", async () => {
    const day20 = new Date("2026-10-20T15:00:00Z");
    const store = fakeStore({});
    await runWithMapsRoute("search", () => reserveMapsOp("text-pro", day20));
    await runWithMapsRoute("search", () => reserveMapsOp("text-pro", day20));
    await runWithMapsRoute("spot-photo", () => reserveMapsOp("text-pro", day20));
    await reserveMapsOp("text-pro", day20); // 경로 표시 없음 → other
    expect(store.get(mapsRouteDayKey("text-pro", "search", day20))).toBe(2);
    expect(store.get(mapsRouteDayKey("text-pro", "spot-photo", day20))).toBe(1);
    expect(store.get(mapsRouteDayKey("text-pro", "other", day20))).toBe(1);
    expect(store.get(mapsSourceDayKey("text-pro", "user", day20))).toBe(4);
    await runWithMapsRoute("search", () => settleGuarded({ sku: "text-pro", kind: "text" }, 503, day20));
    expect(store.get(mapsRouteDayKey("text-pro", "search", day20))).toBe(1);
    await runWithMapsSource("warm", () => runWithMapsRoute("search", () => reserveMapsOp("text-pro", day20)));
    expect(store.get(mapsRouteDayKey("text-pro", "search", day20))).toBe(1); // warm 은 경로를 세지 않는다
  });
  // 작업지시서 2026-10-22 "#336 검증" §2① — 워밍·재생성 몫은 warm+rebuild 사용분만으로 센다. 사용자 사용이 오늘 상한의 절반을 넘어도 재생성은 자기 몫(50%)까지 돈다.
  it("사용자 요청이 먼저 절반을 넘겨도 재생성·워밍은 자기 몫만큼 돈다(총 사용이 오늘 상한 안일 때)", async () => {
    const day20 = new Date("2026-10-20T15:00:00Z"); // 오늘 상한 261, 백그라운드 몫 195
    const user = mapsSourceDayKey("text-pro", "user", day20);
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1365 + 147, [mapsDayKey("text-pro", day20)]: 147, [user]: 147 });
    expect((await runWithMapsSource("rebuild", () => reserveMapsOp("text-pro", day20))).allowed).toBe(true);
    expect((await runWithMapsSource("warm", () => reserveMapsOp("text-pro", day20))).allowed).toBe(true);
    // 백그라운드가 자기 몫(195)을 다 쓰면 거절
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1365 + 200, [mapsDayKey("text-pro", day20)]: 200, [mapsSourceDayKey("text-pro", "rebuild", day20)]: 100, [mapsSourceDayKey("text-pro", "warm", day20)]: 95 });
    expect((await runWithMapsSource("rebuild", () => reserveMapsOp("text-pro", day20))).allowed).toBe(false);
    // 총 사용이 오늘 상한이면 백그라운드도 거절(사용자 몫을 침범하지 않는다)
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1365 + 261, [mapsDayKey("text-pro", day20)]: 261, [user]: 261 });
    expect((await runWithMapsSource("rebuild", () => reserveMapsOp("text-pro", day20))).allowed).toBe(false);
  });
  // 작업지시서 2026-12-13 user-share-now — 워밍이 오늘 몫을 다 써도 이용자 몫(상한−워밍 몫)은 남는다.
  it("워밍이 오늘 상한을 다 써도 이용자는 자기 몫(50%) 안에서 허용 · 소진 시 거절 · 백그라운드는 기존대로", async () => {
    const day20 = new Date("2026-10-20T15:00:00Z"); // text-pro 오늘 상한 261, 워밍 몫 130, 이용자 몫 131
    const warm = mapsSourceDayKey("text-pro", "warm", day20);
    const user = mapsSourceDayKey("text-pro", "user", day20);
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1365 + 261, [mapsDayKey("text-pro", day20)]: 261, [warm]: 261 });
    expect((await reserveMapsOp("text-pro", day20)).allowed).toBe(true); // 이용자 사용 0 < 131
    expect(await hasMapsHeadroom("text-pro", day20)).toBe(true);
    expect((await runWithMapsSource("warm", () => reserveMapsOp("text-pro", day20))).allowed).toBe(false); // 백그라운드는 그대로
    // 이용자 몫 소진: 총 261 중 워밍 130 + 이용자 131 → 거절
    fakeStore({ [mapsOpsKey("text-pro", day20)]: 1365 + 261, [mapsDayKey("text-pro", day20)]: 261, [warm]: 130, [user]: 131 });
    expect((await reserveMapsOp("text-pro", day20)).allowed).toBe(false);
    expect(await hasMapsHeadroom("text-pro", day20)).toBe(false);
  });
  it("월 한도에 닿으면 이용자 몫이 남아도 거절", async () => {
    const day20 = new Date("2026-10-20T15:00:00Z");
    const limit = mapsBudgetLimit("text-pro");
    fakeStore({ [mapsOpsKey("text-pro", day20)]: limit, [mapsDayKey("text-pro", day20)]: 261, [mapsSourceDayKey("text-pro", "warm", day20)]: 261 });
    expect((await reserveMapsOp("text-pro", day20)).allowed).toBe(false);
  });
  it("페이싱 SKU 가 아닌 것(static 등)은 일 상한 없이 월 한도만", async () => {
    fakeStore({ [mapsOpsKey("static", NOW)]: 8000, [mapsDayKey("static", NOW)]: 5000 });
    expect((await reserveMapsOp("static", NOW)).allowed).toBe(true);
  });
});

describe("정산: Google 이 실제 처리한 호출만 센다 (429 = 오늘 상한 도달)", () => {
  beforeEach(() => {
    queryMock.mockReset();
  });
  const sku = "text-enterprise" as const;
  const guarded = { mask: "x", degraded: false, sku };
  it("2xx 는 그대로 센다", async () => {
    const store = fakeStore();
    await reserveMapsOp(sku, NOW);
    await settleGuarded(guarded, 200, NOW);
    expect(store.get(mapsOpsKey(sku, NOW))).toBe(1);
  });
  it("5xx · 타임아웃(null) · 4xx 는 되돌린다", async () => {
    const store = fakeStore();
    for (const status of [500, null, 400]) {
      await reserveMapsOp(sku, NOW);
      await settleGuarded(guarded, status, NOW);
    }
    expect(store.get(mapsOpsKey(sku, NOW))).toBe(0);
    expect(store.get(mapsDayKey(sku, NOW))).toBe(0);
  });
  it("429 는 되돌리고 오늘 남은 호출을 건너뛰게 표시한다(action=quota429)", async () => {
    const store = fakeStore();
    await reserveMapsOp(sku, NOW);
    await settleGuarded(guarded, 429, NOW);
    expect(store.get(mapsOpsKey(sku, NOW))).toBe(0);
    expect(store.get(mapsQuota429Key("text-search-all", NOW))).toBe(1); // Text Search 는 SKU 와 무관하게 같은 콘솔 상한 — 집계 키에 표시
    expect((await reserveMapsOp(sku, NOW)).allowed).toBe(false);
    expect((await reserveMapsOp("text-pro", NOW)).allowed).toBe(false); // Pro 도 같은 상한이라 함께 막힌다
    // 내일은 다시 시도한다
    expect((await reserveMapsOp(sku, new Date("2026-10-16T15:00:00Z"))).allowed).toBe(true);
  });
  it("sku 가 없는 선택(IDs Only · 강등 IDs)은 정산하지 않는다", async () => {
    fakeStore();
    await settleGuarded({}, 500);
    await settleGuarded(null, 500);
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe("코스는 평점이 아니라 스팟 수로만 얇은지 본다 (작업지시서 2026-10-20)", () => {
  const spot = (i: number): CourseBriefSpot => ({ name: `s${i}`, category: "관광지", lat: 0, lng: 0, order: i, day: 1, toNextMinutes: null, toNextMode: "walk" });
  const spots = Array.from({ length: 8 }, (_, i) => spot(i + 1));
  it("스팟 수가 기준 이상이면 얇지 않고, 모자라면 얇다", () => {
    expect(isCourseBriefThin(spots, 5)).toBe(false);
    expect(isCourseBriefThin(spots.slice(0, 3), 5)).toBe(true);
  });
});

// 작업지시서 2026-10-16 "긴급(장애 원인 확정): 콘솔 하루 상한 100 소진 → 모든 Text Search 429"
describe("태평양 시간 날짜 · 콘솔 리셋", () => {
  it("날짜 키는 America/Los_Angeles 기준 — UTC 10/16 03:00 은 태평양 10/15", () => {
    expect(ptDateString(new Date("2026-10-16T03:00:00Z"))).toBe("2026-10-15");
    expect(ptDateString(new Date("2026-10-16T08:00:00Z"))).toBe("2026-10-16"); // 서머타임(PDT=UTC-7) 자정 직후
    expect(mapsDayKey("text-search-all", new Date("2026-10-16T03:00:00Z"))).toBe("maps-ops-day:text-search-all:2026-10-15");
  });
  it("리셋 시각은 다음 태평양 자정 = 서머타임 중 KST 16:00, 서머타임이 끝나면 17:00", () => {
    expect(formatKst(nextQuotaResetAt(new Date("2026-10-15T15:00:00Z")))).toBe("2026-10-16 16:00 KST");
    expect(formatKst(nextQuotaResetAt(new Date("2026-12-10T15:00:00Z")))).toBe("2026-12-11 17:00 KST");
  });
  it("남은 날 수·월 키도 태평양 달력", () => {
    expect(daysRemainingInMonth(new Date("2026-11-01T05:00:00Z"))).toBe(1); // 태평양 10/31 22:00 → 10월의 마지막 날
    expect(daysRemainingInMonth(new Date("2026-10-01T10:00:00Z"))).toBe(31); // 태평양 10/01 03:00
    expect(mapsOpsKey("text-pro", new Date("2026-11-01T05:00:00Z"))).toBe("maps-ops:text-pro:2026-10"); // 월 키도 태평양 달력
  });
});

describe("콘솔 하루 상한 집계 (text-search-all · get-place-all)", () => {
  beforeEach(() => {
    queryMock.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("기본 상한 = 콘솔 100 × 0.9 = 90, 환경 변수 GOOGLE_TEXT_SEARCH_DAILY_QUOTA 로 콘솔 값을 따라간다", () => {
    expect(aggLimit("text-search-all")).toBe(90);
    expect(aggLimit("get-place-all")).toBe(90);
    vi.stubEnv("GOOGLE_TEXT_SEARCH_DAILY_QUOTA", "1000");
    expect(aggLimit("text-search-all")).toBe(900);
    expect(aggLimit("get-place-all")).toBe(90);
  });

  it("Enterprise · Pro · IDs Only 가 같은 집계를 나눠 쓰고, 상한에 닿으면 429 를 맞기 전에 멈춘다", async () => {
    const store = fakeStore({ [mapsDayKey("text-search-all", NOW)]: 89 });
    expect((await reserveMapsOp("text-enterprise", NOW)).allowed).toBe(true); // 90번째
    expect(store.get(mapsDayKey("text-search-all", NOW))).toBe(90);
    expect((await reserveMapsOp("text-pro", NOW)).allowed).toBe(false);
    expect(await reserveAggregate("text-search-all", NOW)).toBe(false); // IDs Only 도 막힌다
    // Place Details 는 별개 집계
    expect(await reserveAggregate("get-place-all", NOW)).toBe(true);
  });

  it("집계에서 막힌 호출은 월 카운터를 올리지 않고, 월 한도에서 막히면 집계 예약을 되돌린다", async () => {
    const store = fakeStore({ [mapsDayKey("text-search-all", NOW)]: 90 });
    expect((await reserveMapsOp("text-pro", NOW)).allowed).toBe(false);
    expect(store.get(mapsOpsKey("text-pro", NOW))).toBeUndefined();
    const store2 = fakeStore({ [mapsOpsKey("text-pro", NOW)]: 4500, [mapsDayKey("text-search-all", NOW)]: 10 });
    expect((await reserveMapsOp("text-pro", NOW)).allowed).toBe(false);
    expect(store2.get(mapsDayKey("text-search-all", NOW))).toBe(10);
  });

  it("워밍 크론은 집계 상한의 50%(45)까지만", async () => {
    fakeStore({ [mapsDayKey("text-search-all", NOW)]: 67, [mapsSourceDayKey("text-search-all", "warm", NOW)]: 67 });
    expect((await runWithMapsSource("warm", () => reserveMapsOp("text-pro", NOW))).allowed).toBe(false);
    expect((await reserveMapsOp("text-pro", NOW)).allowed).toBe(true);
  });

  it("IDs Only 호출이 429 를 맞으면 집계에 표시하고 예약을 되돌린다", async () => {
    const store = fakeStore();
    const guarded = await chooseGuardedMask("text", "places.id");
    await settleGuarded(guarded, 429, new Date());
    expect(store.get(mapsQuota429Key("text-search-all"))).toBe(1);
    expect(store.get(mapsDayKey("text-search-all"))).toBe(0);
    expect(await chooseGuardedMask("text", "places.id")).toBeNull(); // 오늘 남은 IDs Only 호출도 skip
  });
});

// 작업지시서 2026-11-22 — photos 일 페이싱 · 화면 분류
describe("photos 페이싱 · 화면 분류", () => {
  it("photos 는 페이싱 SKU 다", async () => {
    const { PACED_SKUS } = await import("./mapsBudget");
    expect(PACED_SKUS.has("photos")).toBe(true);
  });
  it("Referer 경로로 화면을 가른다", async () => {
    const { photoScreenFromReferer } = await import("./mapsBudget");
    expect(photoScreenFromReferer("https://www.tradule.co.kr/")).toBe("home");
    expect(photoScreenFromReferer("https://www.tradule.co.kr/?utm=x")).toBe("home");
    expect(photoScreenFromReferer("https://www.tradule.co.kr/discover")).toBe("discover");
    expect(photoScreenFromReferer("https://www.tradule.co.kr/scrapbook")).toBe("scrapbook");
    expect(photoScreenFromReferer("https://www.tradule.co.kr/course/osaka/3")).toBe("course");
    expect(photoScreenFromReferer("https://www.tradule.co.kr/courses-x")).toBe("other");
    expect(photoScreenFromReferer("https://www.tradule.co.kr/planner")).toBe("planner");
    expect(photoScreenFromReferer("https://www.tradule.co.kr/planner/x")).toBe("planner");
    expect(photoScreenFromReferer(null)).toBe("no-referer");
    expect(photoScreenFromReferer("not a url")).toBe("other");
  });
});

// 작업지시서 2026-12-02 warm-budget-skip §1① — 색인 12개 워밍(약 96~100회)이 들어가는 몫
describe("warmCap", () => {
  it("오늘 상한 145 → 워밍 몫 72(0.5) — 국내 + 최근 방문 해외 코스만 워밍하므로 이 안에 든다", () => {
    expect(WARM_SHARE_OF_DAILY).toBe(0.5);
    expect(warmCap(145)).toBe(72);
    expect(warmCap(10)).toBe(5);
  });
});

// 작업지시서 2026-12-08 "워밍 몫" — 코스별 text-pro tally
describe("runWithTextProTally", () => {
  beforeEach(() => {
    queryMock.mockReset();
  });
  it("tally 안의 text-pro 예약만 세고 환불은 빼며, 병렬 실행끼리 섞이지 않는다", async () => {
    fakeStore();
    const a = { textPro: 0 };
    const b = { textPro: 0 };
    await Promise.all([
      runWithTextProTally(a, () => runWithMapsSource("warm", async () => { await reserveMapsOp("text-pro", NOW); await reserveMapsOp("text-pro", NOW); await reserveMapsOp("static", NOW); })),
      runWithTextProTally(b, () => runWithMapsSource("warm", async () => { await reserveMapsOp("text-pro", NOW); await settleGuarded({ sku: "text-pro" }, 500, NOW); })),
    ]);
    expect(a.textPro).toBe(2); // text-pro 가 아닌 SKU 는 세지 않는다
    expect(b.textPro).toBe(0); // 5xx 환불은 뺀다
    await releaseMapsOp("text-pro", NOW); // tally 밖 — 영향 없음
    expect(a.textPro).toBe(2);
  });
});
