import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { CourseBrief, CourseMapInput } from "@/lib/server/courseBrief";

// 작업지시서 2026-10-13 "긴급: Vercel Blob 한도 초과" §3② — course-map 은 Blob 없이 PNG 를 직접 응답한다(CDN 캐시 헤더 + 해시 ETag).
// courseBrief.ts 는 Postgres pool 을 끌고 오므로 getCourseBrief · loadCourseMapInput · renderCourseMapPng 만 모킹한다.

const getCourseBriefMock = vi.fn<(region: string, days: number) => Promise<CourseBrief>>();
const loadInputMock = vi.fn<(region: string, days: number) => Promise<CourseMapInput | null>>();
const renderMock = vi.fn<(input: CourseMapInput, day: number | null) => Promise<Buffer | null>>();

vi.mock("@/lib/server/courseBrief", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/courseBrief")>();
  return {
    ...actual,
    getCourseBrief: (region: string, days: number) => getCourseBriefMock(region, days),
    loadCourseMapInput: (region: string, days: number) => loadInputMock(region, days),
    renderCourseMapPng: (input: CourseMapInput, day: number | null) => renderMock(input, day),
  };
});

const recordMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/server/courseMapRenderStats", () => ({ recordCourseMapRenderAfter: recordMock }));

import { GET, parseWebpVariant } from "./route";

const INPUT: CourseMapInput = {
  hash: "abcdef0123456789",
  spots: [
    { order: 1, lat: 10.3, lng: 123.9 },
    { order: 2, lat: 10.31, lng: 123.91 },
    { order: 1, lat: 10.4, lng: 123.95 },
  ],
  mapPaths: ["path1"],
  dayLengths: [2, 1, 0],
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function request(query: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`https://www.tradule.co.kr/api/content/course-map?${query}`, { headers });
}

const sharpMock = vi.hoisted(() => ({ widths: [] as number[], qualities: [] as number[], fail: false }));
vi.mock("sharp", () => ({
  default: () => ({
    resize: (o: { width: number }) => {
      sharpMock.widths.push(o.width);
      if (sharpMock.fail) throw new Error("boom");
      return { webp: (w: { quality: number }) => { sharpMock.qualities.push(w.quality); return { toBuffer: async () => Buffer.from("RIFFwebp") }; } };
    },
  }),
}));

describe("GET /api/content/course-map — WebP 변형 (2026-12-03)", () => {
  beforeEach(() => {
    loadInputMock.mockReset();
    renderMock.mockReset();
    loadInputMock.mockResolvedValue(INPUT);
    renderMock.mockResolvedValue(PNG);
    sharpMock.widths.length = 0;
    sharpMock.qualities.length = 0;
    sharpMock.fail = false;
  });

  it("변환이 throw 하면 파라미터 없는 PNG 주소로 307 · s-maxage=300", async () => {
    sharpMock.fail = true;
    const res = await GET(request("region=세부&days=7&v=abc&day=2&fmt=webp&w=640"));
    expect(res.status).toBe(307);
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=300");
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/api/content/course-map");
    expect(Object.fromEntries(loc.searchParams)).toEqual({ region: "세부", days: "7", v: "abc", day: "2" });
  });

  it.each([640, 828, 1080])("fmt=webp&w=%i: image/webp · 30일 캐시 · 변형별 ETag", async (w) => {
    const res = await GET(request(`region=세부&days=7&fmt=webp&w=${w}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=2592000, stale-while-revalidate=86400");
    expect(res.headers.get("etag")).toBe(`"abcdef0123456789-webp${w}"`);
    expect(sharpMock.widths).toEqual([w]);
    expect(sharpMock.qualities).toEqual([60]); // q 없는 주소는 예전과 같은 품질
    expect(renderMock).toHaveBeenCalledTimes(1);
  });

  it.each([[828, 30], [1080, 35]])("w=%i&q=%i: 그 품질로 변환 · q 별 ETag", async (w, q) => {
    const res = await GET(request(`region=세부&days=7&fmt=webp&w=${w}&q=${q}`));
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("etag")).toBe(`"abcdef0123456789-webp${w}q${q}"`);
    expect(sharpMock.qualities).toEqual([q]);
  });

  it.each(["fmt=webp&w=1080&q=10", "fmt=webp&w=1080&q=abc", "fmt=webp&w=1080&q=100", "fmt=webp&w=700&q=35"])("허용 밖(%s)은 기존 PNG", async (q) => {
    const res = await GET(request(`region=세부&days=7&${q}`));
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("etag")).toBe('"abcdef0123456789"');
    expect(sharpMock.widths).toEqual([]);
  });

  it("parseWebpVariant: 허용 폭·품질 파싱", () => {
    expect(parseWebpVariant("webp", "828", "30")).toEqual({ width: 828, quality: 30, explicitQuality: true });
    expect(parseWebpVariant("webp", "640")).toEqual({ width: 640, quality: 60, explicitQuality: false });
    expect(parseWebpVariant("webp", "640", "7")).toBeNull();
    expect(parseWebpVariant("png", "640")).toBeNull();
    expect(parseWebpVariant("webp", null)).toBeNull();
  });

  it.each(["fmt=webp&w=500", "fmt=webp", "fmt=avif&w=640", "fmt=png&w=640", "w=640", "fmt=webp&w=9999"])("허용 밖(%s)은 기존 PNG", async (q) => {
    const res = await GET(request(`region=세부&days=7&${q}`));
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("etag")).toBe('"abcdef0123456789"');
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=2592000, stale-while-revalidate=86400");
    expect(sharpMock.widths).toEqual([]);
  });
});

describe("GET /api/content/course-map — Blob 없이 PNG 직접 응답", () => {
  beforeEach(() => {
    getCourseBriefMock.mockReset();
    loadInputMock.mockReset();
    renderMock.mockReset();
    loadInputMock.mockResolvedValue(INPUT);
    renderMock.mockResolvedValue(PNG);
  });

  it("전체 지도: 200 image/png · s-maxage 30일 · ETag = 지도 해시, 코스를 다시 만들지 않는다", async () => {
    const res = await GET(request("region=세부&days=7"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=2592000, stale-while-revalidate=86400");
    expect(res.headers.get("etag")).toBe('"abcdef0123456789"');
    expect(renderMock).toHaveBeenCalledWith(INPUT, null);
    expect(getCourseBriefMock).not.toHaveBeenCalled();
  });

  it("일자별 지도: ETag 에 일자가 들어가고 그날을 그린다", async () => {
    const res = await GET(request("region=세부&days=7&day=2"));
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBe('"abcdef0123456789-d2"');
    expect(renderMock).toHaveBeenCalledWith(INPUT, 2);
  });

  it("If-None-Match 가 ETag 와 같으면 304 — Static Maps 를 부르지 않는다", async () => {
    const res = await GET(request("region=세부&days=7", { "if-none-match": '"abcdef0123456789"' }));
    expect(res.status).toBe(304);
    expect(renderMock).not.toHaveBeenCalled();
  });

  it("저장된 지도 입력이 없으면 코스를 만들어(입력이 함께 저장된다) 다시 읽는다", async () => {
    loadInputMock.mockResolvedValueOnce(null).mockResolvedValueOnce(INPUT);
    getCourseBriefMock.mockResolvedValue({} as CourseBrief);
    const res = await GET(request("region=세부&days=7"));
    expect(getCourseBriefMock).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
  });

  it("코스를 만들어도 지도 입력이 없으면(키 미설정·422 …) 404", async () => {
    loadInputMock.mockResolvedValue(null);
    getCourseBriefMock.mockResolvedValue({} as CourseBrief);
    expect((await GET(request("region=세부&days=7"))).status).toBe(404);
    expect((await GET(request("region=세부&days=7&day=1"))).status).toBe(404);
  });

  it("범위 밖 day 는 400 — 코스도 지도도 만들지 않는다", async () => {
    for (const day of ["0", "8", "-1", "1.5", "abc"]) {
      const res = await GET(request(`region=세부&days=7&day=${day}`));
      expect(res.status).toBe(400);
    }
    expect(loadInputMock).not.toHaveBeenCalled();
    expect(getCourseBriefMock).not.toHaveBeenCalled();
  });

  it("그 날 지도가 없으면(스팟 0개) 404", async () => {
    expect((await GET(request("region=세부&days=7&day=3"))).status).toBe(404);
    expect((await GET(request("region=세부&days=7&day=6"))).status).toBe(404); // dayLengths 밖
  });

  it("PNG 를 못 만들면 502 · no-store (실패가 CDN 에 캐시되지 않는다)", async () => {
    renderMock.mockResolvedValue(null);
    const res = await GET(request("region=세부&days=7"));
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("GET /api/content/course-map — 브라우저 캐시 · 렌더 계측 (2026-12-19)", () => {
  const CDN = "s-maxage=2592000, stale-while-revalidate=86400";
  beforeEach(() => {
    loadInputMock.mockReset();
    renderMock.mockReset();
    recordMock.mockClear();
    loadInputMock.mockResolvedValue(INPUT);
    renderMock.mockResolvedValue(PNG);
    sharpMock.fail = false;
  });

  it("v= 있는 webp 응답: max-age 1일 + CDN 규칙 유지 · ETag 그대로", async () => {
    const res = await GET(request("region=세부&days=7&v=abc&fmt=webp&w=828&q=30"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(`public, max-age=86400, ${CDN}`);
    expect(res.headers.get("etag")).toBe('"abcdef0123456789-webp828q30"');
  });

  it("v= 있는 PNG · 일자 지도도 max-age", async () => {
    expect((await GET(request("region=세부&days=7&v=abc&day=2"))).headers.get("cache-control")).toBe(`public, max-age=86400, ${CDN}`);
  });

  it("v= 없는 주소는 예전 규칙 그대로(max-age 없음)", async () => {
    expect((await GET(request("region=세부&days=7&fmt=webp&w=828&q=30"))).headers.get("cache-control")).toBe(`public, ${CDN}`);
    expect((await GET(request("region=세부&days=7&v="))).headers.get("cache-control")).toBe(`public, ${CDN}`);
  });

  it("If-None-Match 일치: 304 · 렌더·계측 없음 · 같은 캐시 헤더", async () => {
    const res = await GET(request("region=세부&days=7&v=abc&fmt=webp&w=828&q=30", { "if-none-match": '"abcdef0123456789-webp828q30"' }));
    expect(res.status).toBe(304);
    expect(res.headers.get("cache-control")).toBe(`public, max-age=86400, ${CDN}`);
    expect(renderMock).not.toHaveBeenCalled();
    expect(recordMock).not.toHaveBeenCalled();
  });

  it("실패 응답은 캐시 규칙 불변: 502 no-store · 307 s-maxage=300 · 404/400 에 max-age 없음", async () => {
    renderMock.mockResolvedValue(null);
    const bad = await GET(request("region=세부&days=7&v=abc&fmt=webp&w=828"));
    expect(bad.status).toBe(502);
    expect(bad.headers.get("cache-control")).toBe("no-store");
    expect(recordMock).not.toHaveBeenCalled();

    renderMock.mockResolvedValue(PNG);
    sharpMock.fail = true;
    const redirect = await GET(request("region=세부&days=7&v=abc&fmt=webp&w=828"));
    expect(redirect.status).toBe(307);
    expect(redirect.headers.get("cache-control")).toBe("public, s-maxage=300");

    loadInputMock.mockResolvedValue(null);
    getCourseBriefMock.mockResolvedValue({} as CourseBrief);
    const notFound = await GET(request("region=세부&days=7&v=abc"));
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get("cache-control") ?? "").not.toContain("max-age");
  });

  it("렌더 성공 1번마다 계측 1번(캐시 헤더와 무관)", async () => {
    await GET(request("region=세부&days=7&v=abc"));
    expect(recordMock).toHaveBeenCalledTimes(1);
  });
});
