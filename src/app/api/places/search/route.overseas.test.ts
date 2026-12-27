import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// 작업지시서 2026-12-13 "계획 화면 장소 검색 — 국내 모드 해외 도시 0건 · 한도 소진 안내 · 해외 검색 횟수".
const { guardMock, queryMock } = vi.hoisted(() => ({ guardMock: vi.fn(), queryMock: vi.fn() }));

vi.mock("@/lib/server/db", () => ({ pool: { query: queryMock } }));
vi.mock("@/lib/server/mapsBudget", async (orig) => {
  const actual = await orig<typeof import("@/lib/server/mapsBudget")>();
  return { ...actual, chooseGuardedMask: guardMock, settleGuarded: vi.fn(async () => undefined) };
});
vi.mock("@/lib/server/placesSearchCache", async (orig) => {
  const actual = await orig<typeof import("@/lib/server/placesSearchCache")>();
  return { ...actual, getStoredSearch: vi.fn(async () => null), setStoredSearch: vi.fn(async () => undefined) };
});

import { GET, FANOUT_AUG_LABELS, hasOverseasName } from "./route";
import { clearSearchCache } from "@/lib/server/placesSearchCache";
import { limitedSearchMessage } from "@/lib/placeSearchNotice";

const googlePlace = (id: string, name: string) => ({ id, displayName: { text: name }, formattedAddress: "addr", location: { latitude: 43.06, longitude: 141.35 }, primaryType: "tourist_attraction" });

function req(qs: string) {
  // 현지어 이름 조회는 native=1 을 보낸 화면(탐색)만 — 작업지시서 2026-12-27
  return new NextRequest(`http://localhost/api/places/search?${qs}&native=1`, { headers: { "user-agent": "Mozilla/5.0 (iPhone)" } });
}

describe("/api/places/search — 해외 검색 개선", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    clearSearchCache();
    guardMock.mockReset();
    guardMock.mockImplementation(async (_kind: string, mask: string) => ({ mask, degraded: false, sku: "text-enterprise", kind: "text" }));
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "g-key");
    vi.stubEnv("KAKAO_REST_API_KEY", "k-key");
    fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("kakao")) return { ok: true, status: 200, json: async () => ({ documents: [] }) };
      return { ok: true, status: 200, json: async () => ({ places: [googlePlace("p1", "삿포로 시계탑")] }) };
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("국내 모드 '삿포로'(opt-in) → 카카오 0건 뒤 해외(Google)로 다시 찾고 overseasFallback 표시", async () => {
    const res = await GET(req("region=domestic&q=%EC%82%BF%ED%8F%AC%EB%A1%9C&overseasFallback=1"));
    const body = await res.json();
    expect(body.overseasFallback).toBe(true);
    expect(body.source).toBe("google");
    expect(body.places.length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("places.googleapis.com"))).toBe(true);
  });

  it("opt-in 이 없으면 국내 모드 '삿포로'는 Google 을 부르지 않는다", async () => {
    const res = await GET(req("region=domestic&q=%EC%82%BF%ED%8F%AC%EB%A1%9C"));
    const body = await res.json();
    expect(body.places).toEqual([]);
    expect(body.overseasFallback).toBeUndefined();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("places.googleapis.com"))).toBe(false);
  });

  it("국내 모드 '해운대'는 카카오 결과만 쓰고 Google 을 부르지 않는다", async () => {
    const docs = Array.from({ length: 20 }, (_, i) => ({ id: `k${i}`, place_name: `해운대 ${i}`, x: "129.1", y: "35.1" }));
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes("kakao") ? { ok: true, status: 200, json: async () => ({ documents: docs }) } : { ok: true, status: 200, json: async () => ({ places: [] }) },
    );
    const res = await GET(req("region=domestic&q=%ED%95%B4%EC%9A%B4%EB%8C%80&overseasFallback=1"));
    const body = await res.json();
    expect(body.source).toBe("kakao");
    expect(body.overseasFallback).toBeUndefined();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("places.googleapis.com"))).toBe(false);
  });

  it("해외 이름이 아닌 질의로 0건이면 해외 재검색을 하지 않는다", () => {
    expect(hasOverseasName("삿포로")).toBe(true);
    expect(hasOverseasName("삿포로 맛집")).toBe(true);
    expect(hasOverseasName("해운대")).toBe(false);
    expect(hasOverseasName("")).toBe(false);
  });

  it("하루 몫이 차서 Google 을 못 부르면 limited:true 와 리셋 시각을 돌려준다", async () => {
    guardMock.mockResolvedValue(null);
    const res = await GET(req("region=international&q=%EC%8B%A0%EC%B9%98%ED%86%A0%EC%84%B8%20%EA%B3%B5%ED%95%AD"));
    const body = await res.json();
    expect(body.limited).toBe(true);
    expect(body.places).toEqual([]);
    expect(typeof body.quotaResetAt).toBe("string");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("한도 문구는 요청한 내용 그대로", () => {
    const now = new Date("2026-12-13T12:00:00Z"); // KST 21:00
    const reset = new Date("2026-12-14T08:00:00Z"); // PT 자정(12월 = PST) = KST 17:00
    expect(limitedSearchMessage(reset.toISOString(), now)).toBe("오늘 해외 장소 검색이 많아 잠시 쉬고 있어요. 내일 오후 5시 이후 다시 시도해 주세요.");
  });

  it("현지어 이름 호출은 Enterprise 가 아닌 Pro 마스크(평점 필드 없음)로 부른다", async () => {
    await GET(req("region=international&q=%EC%82%BF%ED%8F%AC%EB%A1%9C%20%EC%8B%9C%EA%B3%84%ED%83%91&category=attraction"));
    const masks = guardMock.mock.calls.map(([, m]) => m as string);
    expect(masks.some((m) => m === "places.id,places.displayName")).toBe(true);
    const nativeCalls = masks.filter((m) => m === "places.id,places.displayName").length;
    const koCalls = masks.filter((m) => /rating|userRatingCount|priceLevel/.test(m)).length;
    expect(nativeCalls).toBe(1); // 검색 1번에 현지어 호출은 최대 1회
    expect(koCalls).toBeGreaterThanOrEqual(1); // 평점(Enterprise) 마스크는 ko 쪽에만
  });

  it("넓혀 찾기 라벨은 2개(관광명소·맛집)", () => {
    expect([...FANOUT_AUG_LABELS]).toEqual(["관광명소", "맛집"]);
  });
});
