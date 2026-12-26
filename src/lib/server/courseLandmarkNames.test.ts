import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cache = new Map<string, unknown>();
vi.mock("./db", () => ({
  pool: {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      if (/^\s*select/i.test(sql)) return { rows: cache.has(params[0] as string) ? [{ payload: cache.get(params[0] as string) }] : [] };
      if (/^\s*insert/i.test(sql)) {
        cache.set(params[0] as string, JSON.parse(params[1] as string));
        return { rows: [] };
      }
      return { rows: [] };
    }),
  },
}));
vi.mock("./mapsBudget", () => ({
  chooseGuardedMask: async (_kind: string, mask: string) => ({ mask, degraded: false }),
  settleGuarded: async () => undefined,
  isMapsThrottled: async () => false,
}));

import { landmarkKoreanName, matchesLandmarkName } from "../requiredLandmarkNames";
import { fetchAreaCandidates, fetchLandmarkCandidates, isTrailCourse, isWholeParkOrMountain, isValidPlace, REQUIRED_LANDMARK_NAMES } from "./courseRecommend";

// 작업지시서 2026-10-28 §1⑦ — 경주 대표 명소 이름 사전
describe("fetchLandmarkCandidates — 필수 대표 명소 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        // "경주 관광 명소" 같은 일반 검색은 사전 명소를 하나도 돌려주지 않고, 이름 검색은 그 이름의 장소를 돌려준다.
        const named = (REQUIRED_LANDMARK_NAMES["경주"] ?? []).find((name) => query.includes(name));
        const places = named
          ? [{ id: `n-${named}`, displayName: { text: named }, location: { latitude: 35.8 + n++ * 0.01, longitude: 129.2 }, primaryType: "tourist_attraction" }]
          : [{ id: "g1", displayName: { text: "경주 어느 공원" }, location: { latitude: 35.85, longitude: 129.21 }, primaryType: "park" }];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("경주 풀은 사전 명소(불국사·석굴암·첨성대·대릉원·동궁과 월지)가 사전 순서대로 맨 앞에 온다", async () => {
    const pool = await fetchLandmarkCandidates("domestic", "경주");
    expect(pool.slice(0, 5).map((p) => p.name)).toEqual(["불국사", "석굴암", "첨성대", "대릉원", "동궁과 월지"]);
    expect(pool.slice(0, 5).map((p) => p.searchRank)).toEqual([0, 1, 2, 3, 4]);
    expect(pool.some((p) => p.name === "경주 어느 공원")).toBe(true);
  });

  it("사전에 없는 지역은 이름 검색을 하지 않는다", async () => {
    await fetchLandmarkCandidates("domestic", "부산");
    const bodies = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
    expect(bodies.every((q) => !q.includes("불국사"))).toBe(true);
  });
});

// 작업지시서 2026-10-29 §2①② — 코스(올레길 등) 제외 · 제주·부산 이름 사전
describe("올레길 같은 '코스' 제외 · 제주·부산 사전", () => {
  it.each(["올레길 6코스", "올레길 1코스", "한라산 둘레길", "한라산 탐방로", "산티아고 순례길", "지리산 트레킹", "관악산 등산로", "서울 성곽 1코스"])("%s 는 장소가 아니다", (name) => {
    expect(isTrailCourse(name)).toBe(true);
    expect(isValidPlace({ id: "x", placeId: "x", name, category: "tourist_attraction", color: "#000", lat: 33.4, lng: 126.5, icon: "pin" })).toBe(false);
  });
  it.each(["성산일출봉", "서귀포매일올레시장", "우도", "협재해수욕장", "해운대해수욕장", "불국사"])("%s 는 장소다", (name) => {
    expect(isTrailCourse(name)).toBe(false);
  });
  it("제주·부산 사전에 지시서의 명소가 들어 있다", () => {
    expect(REQUIRED_LANDMARK_NAMES["제주"]).toEqual(["성산일출봉", "우도", "섭지코지", "협재해수욕장", "천지연폭포", "만장굴", "오설록 티뮤지엄", "용두암"]);
    expect(REQUIRED_LANDMARK_NAMES["부산"]).toEqual(["해운대해수욕장", "광안리해수욕장", "감천문화마을", "자갈치시장", "해동용궁사", "태종대", "흰여울문화마을", "송도해상케이블카"]);
  });
});

// 작업지시서 2026-10-29 "#343 검증" §2① — 권역(군집 중심) 후보 검색
describe("fetchAreaCandidates — 중심 좌표 주변 검색", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ places: [{ id: "z1", displayName: { text: "성산 맛집" }, location: { latitude: 33.46, longitude: 126.93 }, primaryType: "restaurant" }] }) })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it("locationBias(circle)와 종류별 includedType 으로 1회 검색하고, 같은 중심·종류는 캐시를 쓴다", async () => {
    const a = await fetchAreaCandidates("제주", { lat: 33.4567, lng: 126.9334 }, 7500, "restaurant");
    expect(a.map((p) => p.name)).toEqual(["성산 맛집"]);
    const body = JSON.parse(((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as { body: string }).body);
    expect(body).toMatchObject({ textQuery: "제주 맛집", includedType: "restaurant", locationBias: { circle: { center: { latitude: 33.4567, longitude: 126.9334 }, radius: 7500 } } });
    await fetchAreaCandidates("제주", { lat: 33.4567, lng: 126.9334 }, 7500, "restaurant");
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
  });
});

// 작업지시서 2026-10-30 §3⑤ — 국립공원·산 전체 제외
describe("isWholeParkOrMountain", () => {
  it.each([
    { name: "한라산 국립공원", category: "tourist_attraction" },
    { name: "설악산 국립공원", category: "park" },
    { name: "어떤 산", category: "national_park" },
    { name: "무슨 산길", category: "hiking_area" },
    { name: "Hallasan National Park", category: "park" },
  ])("$name 는 장소가 아니다", (p) => expect(isWholeParkOrMountain(p)).toBe(true));
  it.each([{ name: "성산일출봉" }, { name: "용두암" }, { name: "남산서울타워" }, { name: "천지연폭포" }])("$name 는 장소다", (p) => expect(isWholeParkOrMountain(p)).toBe(false));
});

// 작업지시서 2026-11-25 — 해외 색인 코스(타이베이)도 이름 사전 명소가 풀 맨 앞(앵커 우선)
describe("fetchLandmarkCandidates — 해외 지역(타이베이) 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const named = (REQUIRED_LANDMARK_NAMES["타이베이"] ?? []).find((name) => query.includes(name));
        const places = named
          ? [{ id: `t-${named}`, displayName: { text: named }, location: { latitude: 25.0 + n++ * 0.01, longitude: 121.5 }, primaryType: "tourist_attraction" }]
          : [{ id: "g1", displayName: { text: "인성원" }, location: { latitude: 25.05, longitude: 121.52 }, primaryType: "tourist_attraction" }];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("사전 명소가 사전 순서대로 일반 검색 결과보다 앞에 온다 · 이름 검색은 최대 5회", async () => {
    const pool = await fetchLandmarkCandidates("overseas", "타이베이");
    expect(pool.slice(0, 5).map((p) => p.name)).toEqual(["타이베이 101", "국립고궁박물원", "중정기념당", "스린 야시장", "용산사"]);
    expect(pool.slice(0, 5).map((p) => p.searchRank)).toEqual([0, 1, 2, 3, 4]);
    const queries = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
    expect(queries.filter((q) => (REQUIRED_LANDMARK_NAMES["타이베이"] ?? []).some((nm) => q.includes(nm))).length).toBe(5);
  });
});

// 작업지시서 2026-11-25 (세부) — 사전 명소가 풀 맨 앞 · 이름 검색 ≤5회
describe("fetchLandmarkCandidates — 세부 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const named = (REQUIRED_LANDMARK_NAMES["세부"] ?? []).find((name) => query.includes(name));
        const places = named
          ? [{ id: `c-${named}`, displayName: { text: named }, location: { latitude: 10.29 + n++ * 0.001, longitude: 123.9 }, primaryType: "tourist_attraction" }]
          : [{ id: "g1", displayName: { text: "디 패밀리 파크" }, location: { latitude: 10.35, longitude: 123.88 }, primaryType: "park" }];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("사전 명소가 일반 검색 결과보다 앞 · 이름 검색 최대 5회", async () => {
    const pool = await fetchLandmarkCandidates("overseas", "세부");
    expect(pool.slice(0, 5).map((p) => p.name)).toEqual(["산토니뇨 성당", "마젤란 십자가", "산 페드로 요새", "탑스 언덕 전망대", "도교 사원"]);
    const queries = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
    expect(queries.filter((q) => (REQUIRED_LANDMARK_NAMES["세부"] ?? []).some((nm) => q.includes(nm))).length).toBeLessThanOrEqual(5);
  });
});

// 작업지시서 2026-11-25 (다낭) — 사전 명소가 풀 맨 앞 · 이름 검색 ≤6회
describe("fetchLandmarkCandidates — 다낭 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const named = (REQUIRED_LANDMARK_NAMES["다낭"] ?? []).find((name) => query.includes(name));
        const places = named
          ? [{ id: `d-${named}`, displayName: { text: named }, location: { latitude: 16.05 + n++ * 0.001, longitude: 108.22 }, primaryType: "tourist_attraction" }]
          : [{ id: "g1", displayName: { text: "팝럼사 (法林寺)" }, location: { latitude: 16.06, longitude: 108.23 }, primaryType: "place_of_worship" }];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const names = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
  const dictQueries = () => names().filter((q) => (REQUIRED_LANDMARK_NAMES["다낭"] ?? []).some((nm) => q.includes(nm)));

  it("사전 명소가 일반 검색 결과보다 앞 · 이름 검색 최대 6회 · 캐시 뒤 0회 · 바나힐 제외", async () => {
    const pool = await fetchLandmarkCandidates("overseas", "다낭");
    expect(pool.slice(0, 6).map((p) => p.name)).toEqual(["미케 해변", "린응사", "다낭 대성당", "오행산", "한시장", "드래곤 브리지"]);
    expect(dictQueries().length).toBeLessThanOrEqual(6);
    expect(REQUIRED_LANDMARK_NAMES["다낭"]).not.toContain("바나힐");
    const before = dictQueries().length;
    await fetchLandmarkCandidates("overseas", "다낭");
    expect(dictQueries().length).toBe(before);
  });
});

// 작업지시서 2026-11-25 (도쿄) — 사전 명소가 풀 맨 앞 · 이름 검색 ≤6회 · 캐시 뒤 0회
describe("fetchLandmarkCandidates — 도쿄 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const named = (REQUIRED_LANDMARK_NAMES["도쿄"] ?? []).find((name) => query.includes(name));
        const places = named
          ? [{ id: `t-${named}`, displayName: { text: named }, location: { latitude: 35.68 + n++ * 0.001, longitude: 139.76 }, primaryType: "tourist_attraction" }]
          : [{ id: "g1", displayName: { text: "도쿄부청사 유적" }, location: { latitude: 35.675, longitude: 139.763 }, primaryType: "tourist_attraction" }];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const queries = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
  const dictQueries = () => queries().filter((q) => (REQUIRED_LANDMARK_NAMES["도쿄"] ?? []).some((nm) => q.includes(nm)));

  it("사전 명소가 일반 검색 결과보다 앞 · 이름 검색 최대 6회 · 캐시 뒤 0회", async () => {
    const pool = await fetchLandmarkCandidates("overseas", "도쿄");
    expect(pool.slice(0, 6).map((p) => p.name)).toEqual(["센소지", "메이지 신궁", "시부야 스크램블 교차로", "도쿄 스카이트리", "신주쿠 교엔", "우에노 공원"]);
    expect(dictQueries().length).toBeLessThanOrEqual(6);
    const before = dictQueries().length;
    await fetchLandmarkCandidates("overseas", "도쿄");
    expect(dictQueries().length).toBe(before);
  });
});

// 작업지시서 2026-11-25 (방콕) — 사전 명소가 풀 맨 앞 · 이름 검색 ≤6회 · 캐시 뒤 0회 · 입구·조망 골목은 본 사원으로 안 잡힘
describe("fetchLandmarkCandidates — 방콕 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const dictName = (REQUIRED_LANDMARK_NAMES["방콕"] ?? []).find((name) => query.includes(name));
        const lat = 13.7 + n++ * 0.001;
        const mk = (id: string, text: string) => ({ id, displayName: { text }, location: { latitude: lat, longitude: 100.5 }, primaryType: "tourist_attraction" });
        // 왓 포·왓 아룬은 부분 이름(입구·조망 골목)이 먼저 나오고 본 사원이 뒤에 나온다
        const places =
          dictName === "왓 포" ? [mk("p-gate", "왓 포 동쪽 입구"), mk("p-wat", "왓 포")]
          : dictName === "왓 아룬" ? [mk("a-view", "왓아룬 조망 골목(골목뷰) Night view point watarun"), mk("a-wat", "왓 아룬")]
          : dictName ? [mk(`t-${dictName}`, dictName)]
          : [mk("g1", "프라 쑤멘 요새")];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const queries = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
  const dictQueries = () => queries().filter((q) => (REQUIRED_LANDMARK_NAMES["방콕"] ?? []).some((nm) => q.includes(nm)));

  it("사전 명소가 일반 검색 결과보다 앞 · 본 사원이 잡힘 · 이름 검색 최대 6회 · 캐시 뒤 0회", async () => {
    const pool = await fetchLandmarkCandidates("overseas", "방콕");
    expect(pool.slice(0, 6).map((p) => p.name)).toEqual(["방콕 왕궁", "왓 포", "왓 아룬", "카오산로드", "짜뚜짝 주말시장", "아이콘시암"]);
    expect(dictQueries().length).toBeLessThanOrEqual(6);
    const before = dictQueries().length;
    await fetchLandmarkCandidates("overseas", "방콕");
    expect(dictQueries().length).toBe(before);
  });
});

// 작업지시서 2026-11-26 (하노이) — 사전 명소가 풀 맨 앞 · 이름 검색 ≤6회 · 캐시 뒤 0회 · 입구·주차은 본 장소로 안 잡힘
describe("fetchLandmarkCandidates — 하노이 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const dictName = (REQUIRED_LANDMARK_NAMES["하노이"] ?? []).find((name) => query.includes(name));
        const lat = 21.0 + n++ * 0.001;
        const mk = (id: string, text: string) => ({ id, displayName: { text }, location: { latitude: lat, longitude: 105.85 }, primaryType: "tourist_attraction" });
        // 호수는 부분 이름(입구·주차)이 먼저 나오고 본 장소가 뒤에 나온다
        const places =
          dictName === "호안끼엠 호수" ? [mk("h-gate", "호안끼엠 호수 입구"), mk("h-park", "호안끼엠 호수 주차장"), mk("h-lake", "호안끼엠 호수")]
          : dictName === "문묘" ? [mk("v-1", "문묘(반미에우)")]
          : dictName ? [mk(`t-${dictName}`, dictName)]
          : [mk("g1", "바익마 사원")];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const queries = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
  const dictQueries = () => queries().filter((q) => (REQUIRED_LANDMARK_NAMES["하노이"] ?? []).some((nm) => q.includes(nm)));

  it("사전 명소가 일반 검색 결과보다 앞 · 본 장소가 잡힘 · 이름 검색 최대 6회 · 캐시 뒤 0회", async () => {
    const pool = await fetchLandmarkCandidates("overseas", "하노이");
    expect(pool.slice(0, 6).map((p) => p.name)).toEqual(["호안끼엠 호수", "문묘(반미에우)", "호찌민 묘소", "탕롱황성", "36거리", "롯데센터 전망대"]);
    expect(dictQueries().length).toBeLessThanOrEqual(6);
    const before = dictQueries().length;
    await fetchLandmarkCandidates("overseas", "하노이");
    expect(dictQueries().length).toBe(before);
  });
});

// 작업지시서 2026-11-26 (후쿠오카) — 사전 명소가 풀 맨 앞 · 이름 검색 ≤6회 · 캐시 뒤 0회 · 조견로 같은 부분 지점은 본 장소로 안 잡힘
describe("fetchLandmarkCandidates — 후쿠오카 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const dictName = (REQUIRED_LANDMARK_NAMES["후쿠오카"] ?? []).find((name) => query.includes(name));
        const lat = 33.59 + n++ * 0.001;
        const mk = (id: string, text: string) => ({ id, displayName: { text }, location: { latitude: lat, longitude: 130.4 }, primaryType: "tourist_attraction" });
        const places =
          dictName === "오호리 공원" ? [mk("o-park", "오호리 공원 주차장"), mk("o-1", "오호리 공원")]
          : dictName === "나카스 포장마차" ? [mk("n-1", "나카스 포장마차 거리")]
          : dictName ? [mk(`t-${dictName}`, dictName)]
          : [mk("g1", "나가하마 공원")];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const queries = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
  const dictQueries = () => queries().filter((q) => (REQUIRED_LANDMARK_NAMES["후쿠오카"] ?? []).some((nm) => q.includes(nm)));

  it("사전 명소가 일반 검색 결과보다 앞 · 본 장소가 잡힘 · 이름 검색 최대 6회 · 캐시 뒤 0회", async () => {
    const pool = await fetchLandmarkCandidates("overseas", "후쿠오카");
    expect(pool.slice(0, 6).map((p) => p.name)).toEqual(["오호리 공원", "캐널시티 하카타", "구시다 신사", "다자이후 텐만구", "후쿠오카 타워", "나카스 포장마차 거리"]);
    expect(dictQueries().length).toBeLessThanOrEqual(6);
    const before = dictQueries().length;
    await fetchLandmarkCandidates("overseas", "후쿠오카");
    expect(dictQueries().length).toBe(before);
  });
});

// 작업지시서 2026-11-26 (홍콩) — 사전 명소가 풀 맨 앞 · 이름 검색 ≤6회 · 캐시 뒤 0회
describe("fetchLandmarkCandidates — 홍콩 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const dictName = (REQUIRED_LANDMARK_NAMES["홍콩"] ?? []).find((name) => query.includes(name));
        const lat = 22.28 + n++ * 0.001;
        const mk = (id: string, text: string) => ({ id, displayName: { text }, location: { latitude: lat, longitude: 114.16 }, primaryType: "tourist_attraction" });
        const places =
          dictName === "빅토리아 피크" ? [mk("p-tram", "피크 트램 정류장"), mk("p-1", "빅토리아 피크")]
          : dictName ? [mk(`t-${dictName}`, dictName)]
          : [mk("g1", "SKY100 홍콩 전망대")];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const queries = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
  const dictQueries = () => queries().filter((q) => (REQUIRED_LANDMARK_NAMES["홍콩"] ?? []).some((nm) => q.includes(nm)));

  it("사전 명소가 일반 검색 결과보다 앞 · 본 장소가 잡힘 · 이름 검색 최대 6회 · 캐시 뒤 0회", async () => {
    const pool = await fetchLandmarkCandidates("overseas", "홍콩");
    expect(pool.slice(0, 6).map((p) => p.name)).toEqual(["빅토리아 피크", "스타의 거리", "스타페리", "만모 사원", "템플스트리트 야시장", "빅토리아 하버"]);
    expect(dictQueries().length).toBeLessThanOrEqual(6);
    const before = dictQueries().length;
    await fetchLandmarkCandidates("overseas", "홍콩");
    expect(dictQueries().length).toBe(before);
  });
});

// 작업지시서 2026-11-26 (오사카) — 사전 명소가 풀 맨 앞 · 이름 검색 ≤6회 · 캐시 뒤 0회
describe("fetchLandmarkCandidates — 오사카 이름 사전", () => {
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const dictName = (REQUIRED_LANDMARK_NAMES["오사카"] ?? []).find((name) => query.includes(name));
        const lat = 34.69 + n++ * 0.001;
        const mk = (id: string, text: string) => ({ id, displayName: { text }, location: { latitude: lat, longitude: 135.50 }, primaryType: "tourist_attraction" });
        const places =
          dictName === "오사카 성" ? [mk("p-stn", "오사카 성 정류장"), mk("p-1", "오사카 성")]
          : dictName ? [mk(`t-${dictName}`, dictName)]
          : [mk("g1", "오사카 일반 명소")];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const queries = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);
  const dictQueries = () => queries().filter((q) => (REQUIRED_LANDMARK_NAMES["오사카"] ?? []).some((nm) => q.includes(nm)));

  it("사전 명소가 일반 검색 결과보다 앞 · 본 장소가 잡힘 · 이름 검색 최대 6회 · 캐시 뒤 0회", async () => {
    const pool = await fetchLandmarkCandidates("overseas", "오사카");
    expect(pool.slice(0, 6).map((p) => p.name)).toEqual(["오사카 성", "도톤보리", "신사이바시", "구로몬 시장", "우메다 스카이 빌딩", "쓰텐카쿠"]);
    expect(dictQueries().length).toBeLessThanOrEqual(6);
    const before = dictQueries().length;
    await fetchLandmarkCandidates("overseas", "오사카");
    expect(dictQueries().length).toBe(before);
  });
});

// 작업지시서 2026-12-26 (삿포로) — 사전·별칭 · 기본 풀에 있는 명소는 이름 검색 생략
describe("삿포로 이름 사전", () => {
  it("별칭·부분 지점 매칭", () => {
    expect(matchesLandmarkName("삿포로시 시계탑", "삿포로 시계탑")).toBe(true);
    expect(matchesLandmarkName("Sapporo Clock Tower", "삿포로 시계탑")).toBe(true);
    expect(matchesLandmarkName("Odori Park", "오도리 공원")).toBe(true);
    expect(matchesLandmarkName("大通公園", "오도리 공원")).toBe(true);
    expect(matchesLandmarkName("Susukino", "스스키노")).toBe(true);
    expect(matchesLandmarkName("오도리 공원 입구", "오도리 공원")).toBe(false);
    expect(REQUIRED_LANDMARK_NAMES["삿포로"]?.[0]).toBe("오도리 공원");
    expect((REQUIRED_LANDMARK_NAMES["삿포로"] ?? []).length).toBeLessThanOrEqual(6);
  });
  it("landmarkKoreanName", () => {
    expect(landmarkKoreanName("삿포로", "Odori Park")).toBe("오도리 공원");
  });
});

describe("fetchLandmarkCandidates — 기본 풀에 있는 사전 명소는 이름 검색 생략", () => {
  const mk = (id: string, text: string, i: number) => ({ id, displayName: { text }, location: { latitude: 43.06 + i * 0.001, longitude: 141.35 }, primaryType: "tourist_attraction" });
  beforeEach(() => {
    cache.clear();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const query = (JSON.parse(init.body) as { textQuery: string }).textQuery;
        const dict = REQUIRED_LANDMARK_NAMES["삿포로"] ?? [];
        const places = dict.some((n) => query.includes(n))
          ? [mk(`t-${query}`, query.replace("삿포로 ", ""), 9)]
          : [mk("b1", "Odori Park", 0), mk("b2", "삿포로시 시계탑", 1)];
        return { ok: true, status: 200, json: async () => ({ places }) };
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const queries = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => (JSON.parse((c[1] as { body: string }).body) as { textQuery: string }).textQuery);

  it("기본 풀에 있는 이름은 검색하지 않고, 없는 이름은 검색한다", async () => {
    const reports: Array<{ namedFound: number; namedFailed: Array<{ name: string; reason: string }> }> = [];
    const pool = await fetchLandmarkCandidates("overseas", "삿포로", undefined, { onNamedReport: (r) => reports.push(r) });
    const q = queries();
    expect(q.some((s) => s.includes("오도리 공원"))).toBe(false);
    expect(q.some((s) => s.includes("삿포로 시계탑"))).toBe(false);
    expect(q.some((s) => s.includes("스스키노"))).toBe(true);
    expect(q.some((s) => s.includes("삿포로 TV 타워"))).toBe(true);
    expect(pool.find((p) => p.id === "b1")?.searchRank).toBe(0);
    expect(pool.find((p) => p.id === "b2")?.searchRank).toBe(2);
    expect(reports[0].namedFound).toBeGreaterThanOrEqual(2);
  });
});
