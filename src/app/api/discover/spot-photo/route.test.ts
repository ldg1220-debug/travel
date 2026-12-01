import { beforeEach, describe, expect, it, vi } from "vitest";

const { reserve, rate, headroom, dbQuery } = vi.hoisted(() => ({
  dbQuery: vi.fn(async (..._args: unknown[]) => ({ rows: [] as { pid: string | null }[] })), // eslint-disable-line @typescript-eslint/no-unused-vars
  headroom: vi.fn(async () => true),
  reserve: vi.fn(async () => ({ allowed: true, count: 1, limit: 100 })),
  rate: vi.fn(async () => true),
}));
vi.mock("@/lib/server/mapsBudget", () => ({
  chooseGuardedMask: vi.fn(async (_k: string, mask: string) => ({ mask })),
  photoScreenFromReferer: () => "other",
  hasMapsHeadroom: headroom,
  reserveMapsOp: reserve,
  releaseMapsOp: vi.fn(async () => {}),
  runWithMapsRoute: (_r: string, fn: () => Promise<unknown>) => fn(),
  runWithPhotoScreen: (_s: string, fn: () => Promise<unknown>) => fn(),
  settleGuarded: vi.fn(async () => {}),
}));
vi.mock("@/lib/server/db", () => ({ pool: { query: dbQuery } }));
vi.mock("@/lib/server/rateLimit", () => ({ checkRateLimit: rate }));

import { NextRequest } from "next/server";
import { GET } from "./route";
import { signSpotPhotoQ } from "@/lib/server/spotPhotoSig";

const fetchMock = vi.fn();

function req(q: string, headers: Record<string, string> = {}, sig?: string) {
  return new NextRequest(`https://example.test/api/discover/spot-photo?q=${encodeURIComponent(q)}${sig ? `&sig=${sig}` : ""}`, { headers });
}
const own = { referer: "https://example.test/discover", "user-agent": "Mozilla/5.0" };

function googleOk(q: string) {
  fetchMock.mockImplementation(async (url: string) =>
    String(url).includes("searchText")
      ? new Response(JSON.stringify({ places: [{ id: `pid-${q}`, photos: [{ name: `places/x/photos/${q}` }] }] }), { status: 200 })
      : String(url).includes("places/pid-") && !String(url).includes("/media")
        ? new Response(JSON.stringify({ photos: [{ name: `places/x/photos/${q}` }] }), { status: 200 })
      : String(url).includes("lh3.example")
        ? new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } })
        : new Response(JSON.stringify({ photoUri: "https://lh3.example/p.jpg" }), { status: 200 }),
  );
}

describe("/api/discover/spot-photo", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "k");
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    fetchMock.mockReset();
    dbQuery.mockReset();
    dbQuery.mockResolvedValue({ rows: [] });
    reserve.mockClear();
    headroom.mockReset();
    headroom.mockResolvedValue(true);
    rate.mockReset();
    rate.mockResolvedValue(true);
  });

  it("봇 UA·외부/없는 Referer 는 Google 호출 없이 404(no-store)", async () => {
    for (const h of [{ ...own, "user-agent": "Googlebot/2.1" }, { "user-agent": "Mozilla/5.0" }, { ...own, referer: "https://evil.test/" }]) {
      const res = await GET(req("아무문자열", h));
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });

  it("IP 상한 초과면 Google 호출 없이 404", async () => {
    rate.mockResolvedValue(false);
    const res = await GET(req("limit-q", own));
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("같은 q 2회: Google/photos 카운트는 1번만", async () => {
    googleOk("memo-q");
    const a = await GET(req("memo-q", own));
    const b = await GET(req("memo-q", own));
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.headers.get("cache-control")).toContain("s-maxage=86400");
    const googleCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("places.googleapis.com"));
    expect(googleCalls).toHaveLength(2); // searchText 1 + media 1, 두 번째 요청은 0
    expect(reserve).toHaveBeenCalledTimes(1);
  });

  it("photos 한도에 닿은 상태의 새 q: 검색(text-pro) 0회·404, 여유가 있으면 기존대로", async () => {
    googleOk("capped-q");
    headroom.mockResolvedValue(false);
    const res = await GET(req("capped-q", own));
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
    headroom.mockResolvedValue(true);
    expect((await GET(req("capped-q", own))).status).toBe(200);
    expect(headroom).toHaveBeenCalledWith("photos");
  });

  it("비밀값이 있으면 sig 없는/틀린 q 는 Google 호출 0·404(no-store), 맞는 sig 는 통과", async () => {
    vi.stubEnv("AUTH_SECRET", "test-secret");
    googleOk("signed-q");
    for (const sig of [undefined, "0000000000000000", "short"]) {
      const res = await GET(req("signed-q", own, sig));
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(dbQuery).not.toHaveBeenCalled();
    const sig = signSpotPhotoQ("signed-q")!;
    expect(sig).toHaveLength(16);
    expect(signSpotPhotoQ("signed-q")).toBe(sig); // 결정적
    expect((await GET(req("signed-q", own, sig))).status).toBe(200);
  });

  it("비밀값이 없으면 서명 검사를 건너뛴다", async () => {
    googleOk("nosecret-q");
    expect((await GET(req("nosecret-q", own))).status).toBe(200);
  });

  it("저장된 place_id 가 있으면 searchText 0회, Place Details(photos)로 조회", async () => {
    googleOk("stored-q");
    dbQuery.mockResolvedValue({ rows: [{ pid: "pid-stored-q" }] });
    const res = await GET(req("stored-q", own));
    expect(res.status).toBe(200);
    const urls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(urls.some((u) => u.includes("searchText"))).toBe(false);
    const details = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/places/pid-stored-q"));
    expect(details).toBeTruthy();
    expect((details![1] as { headers: Record<string, string> }).headers["X-Goog-FieldMask"]).toBe("photos");
  });

  it("처음 보는 q 는 searchText 후 place_id 를 DB 에 저장한다(사진 이름은 저장 안 함)", async () => {
    googleOk("fresh-q");
    expect((await GET(req("fresh-q", own))).status).toBe(200);
    const insert = dbQuery.mock.calls.find(([sql]) => String(sql).includes("insert into place_candidate_cache"));
    expect(insert).toBeTruthy();
    const params = insert![1] as string[];
    expect(params[0]).toMatch(/^spot-photo-pid:[0-9a-f]{32}$/);
    expect(JSON.parse(params[1])).toEqual({ placeId: "pid-fresh-q" });
  });
});
