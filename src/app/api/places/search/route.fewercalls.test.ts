import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// 작업지시서 2026-12-27 "해외 장소 검색 1회당 Google 호출 줄이기".
const { guardMock } = vi.hoisted(() => ({ guardMock: vi.fn() }));

vi.mock("@/lib/server/db", () => ({ pool: { query: vi.fn() } }));
vi.mock("@/lib/server/mapsBudget", async (orig) => {
  const actual = await orig<typeof import("@/lib/server/mapsBudget")>();
  return { ...actual, chooseGuardedMask: guardMock, settleGuarded: vi.fn(async () => undefined) };
});
vi.mock("@/lib/server/placesSearchCache", async (orig) => {
  const actual = await orig<typeof import("@/lib/server/placesSearchCache")>();
  return { ...actual, getStoredSearch: vi.fn(async () => null), setStoredSearch: vi.fn(async () => undefined) };
});

import { GET } from "./route";
import { clearSearchCache } from "@/lib/server/placesSearchCache";

const gp = (id: string, name: string, lat = 34.7) => ({ id, displayName: { text: name }, formattedAddress: "addr", location: { latitude: lat, longitude: 135.5 }, primaryType: "restaurant" });
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => gp(`${prefix}${i}`, `${prefix}가게${i}`, 34.7 + i * 0.01));

type Body = { languageCode?: string; textQuery: string; includedType?: string };
function req(qs: string) {
  return new NextRequest(`http://localhost/api/places/search?${qs}`, { headers: { "user-agent": "Mozilla/5.0 (iPhone)" } });
}

describe("/api/places/search — 호출 수 줄이기", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let respond: (b: Body) => unknown[];
  const bodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse((init as { body: string }).body) as Body);
  const nativeCalls = () => bodies().filter((b) => !b.languageCode).length;

  beforeEach(() => {
    clearSearchCache();
    guardMock.mockReset();
    guardMock.mockImplementation(async (_k: string, mask: string) => ({ mask, degraded: false, sku: "text-enterprise", kind: "text" }));
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "g-key");
    respond = () => [];
    fetchMock = vi.fn(async (_url: string, init: { body: string }) => ({
      ok: true,
      status: 200,
      json: async () => ({ places: respond(JSON.parse(init.body)) }),
    }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("가게 이름 검색 — 결과가 충분하면 Google 2회(한국어 1 + 현지어 1), nativeName 이 붙는다", async () => {
    respond = (b) => (b.languageCode ? many("p", 5) : many("p", 5).map((p) => ({ ...p, displayName: { text: `魚${p.id}` } })));
    const res = await GET(req("region=international&q=" + encodeURIComponent("우오신 오사카")));
    const body = await res.json();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(nativeCalls()).toBe(1);
    expect(body.places[0].nativeName).toBe("魚p0");
  });

  it("종류 필터 검색 — 첫 결과가 4곳 이상이면 필터 없는 예비 검색이 나가지 않는다", async () => {
    respond = () => many("c", 6);
    await GET(req("region=international&q=" + encodeURIComponent("오사카 라멘") + "&category=food"));
    const qs = bodies();
    expect(qs.filter((b) => b.languageCode === "ko")).toHaveLength(1);
    expect(nativeCalls()).toBe(1);
  });

  it("첫 결과가 모자라면 예비 검색·넓혀 찾기가 나가고 결과가 합쳐지며, 현지어 호출은 1회", async () => {
    respond = (b) => {
      if (b.textQuery.includes("관광명소")) return [gp("a1", "명소A", 35.1), gp("a2", "명소B", 35.2)];
      if (b.textQuery.includes("맛집")) return [gp("m1", "맛집A", 35.3), gp("m2", "맛집B", 35.4), gp("m3", "맛집C", 35.5)];
      return [gp("x1", "하나", 35.0)];
    };
    const res = await GET(req("region=international&q=" + encodeURIComponent("우메다") + "&category=food"));
    const body = await res.json();
    const ko = bodies().filter((b) => b.languageCode === "ko");
    expect(ko.length).toBeGreaterThan(2);
    expect(nativeCalls()).toBe(1);
    expect(body.places.length).toBe(6);
    // 같은 가게(같은 한국어 이름·좌표)는 현지어 이름 유무와 상관없이 한 곳으로 합쳐진다
    expect(new Set(body.places.map((p: { id: string }) => p.id)).size).toBe(body.places.length);
  });

  it("도시 이름만 — 첫 라벨로 충분하면 두 번째 라벨을 부르지 않는다", async () => {
    respond = (b) => (b.textQuery.includes("관광명소") ? many("t", 6) : []);
    await GET(req("region=international&q=" + encodeURIComponent("우메다")));
    const ko = bodies().filter((b) => b.languageCode === "ko");
    expect(ko.some((b) => b.textQuery.includes("맛집"))).toBe(false);
    expect(nativeCalls()).toBeLessThanOrEqual(1);
  });

  it("컨셉 검색 — 라벨 2개를 그대로 함께 부른다", async () => {
    respond = () => many("k", 6);
    await GET(req("region=international&q=" + encodeURIComponent("우메다 야경")));
    const ko = bodies().filter((b) => b.languageCode === "ko");
    expect(ko.some((b) => b.textQuery.includes("관광명소"))).toBe(true);
    expect(ko.some((b) => b.textQuery.includes("맛집"))).toBe(true);
    expect(nativeCalls()).toBe(1);
  });

  it("근처 묶음 — 현지어 호출은 1회 이하", async () => {
    respond = (b) => (b.textQuery === "난바" ? [gp("anchor", "난바", 34.66)] : many("n", 3));
    await GET(req("region=international&q=" + encodeURIComponent("난바 근처")));
    expect(nativeCalls()).toBeLessThanOrEqual(1);
  });
});
