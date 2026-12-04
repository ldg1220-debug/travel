import { beforeEach, describe, expect, it, vi } from "vitest";

const reserveMock = vi.fn();
vi.mock("@/lib/server/mapsBudget", () => ({
  photoScreenFromReferer: () => "other",
  reserveMapsOp: (...a: unknown[]) => reserveMock(...a),
  runWithMapsRoute: (_r: string, fn: () => unknown) => fn(),
  runWithMapsAudience: (_ua: unknown, fn: () => unknown) => fn(),
  runWithPhotoScreen: (_s: string, fn: () => unknown) => fn(),
}));

import { NextRequest } from "next/server";
import { GET } from "./route";

const NAME = "places/ChIJabc/photos/xyz";
const req = (ua: string) => new NextRequest(`https://example.com/api/places/photo?name=${NAME}`, { headers: { "user-agent": ua } });

// 작업지시서 2026-12-05 §1④ — 봇은 유료 호출(예약·Google fetch) 없이 404.
describe("GET /api/places/photo — 봇", () => {
  beforeEach(() => {
    reserveMock.mockReset();
    reserveMock.mockResolvedValue({ allowed: true, count: 1, limit: 10 });
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "k");
  });
  it.each(["Mozilla/5.0 HeadlessChrome/120.0", "Googlebot/2.1", "curl/8.0"])("%s 는 예산 예약·Google 호출 없이 404 no-store", async (ua) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await GET(req(ua));
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(reserveMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("사람 UA 는 예산 예약까지 간다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    await GET(req("Mozilla/5.0 (iPhone) AppleWebKit Safari"));
    expect(reserveMock).toHaveBeenCalledWith("photos");
  });
});
