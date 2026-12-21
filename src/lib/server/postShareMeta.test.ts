import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("@/lib/server/db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { fetchPublicTripPostMeta } from "./postMetadata";
import { absoluteImageUrl, buildPostShareMeta, buildTripPostJsonLd, cleanDescription } from "../tripPostSeo";

beforeEach(() => queryMock.mockReset());

describe("cleanDescription", () => {
  it("줄바꿈·연속 공백을 합치고 낱말 앞 # 만 지운다", () => {
    expect(cleanDescription("1일 차\n\n공항   도착 #캐널시티하카타 로 돌진!")).toBe("1일 차 공항 도착 캐널시티하카타 로 돌진!");
    expect(cleanDescription("C# 문법")).toBe("C# 문법");
  });
  it("이모지를 반으로 자르지 않는다", () => {
    const out = cleanDescription("😀".repeat(150), 100);
    expect(Array.from(out)).toHaveLength(101);
    expect(out.endsWith("😀…")).toBe(true);
  });
  it("비면 빈 문자열", () => expect(cleanDescription(" \n # ")).toBe("#"));
});

describe("fetchPublicTripPostMeta 설명", () => {
  const row = (content: string, visibility = "public") => ({ rows: [{ title: "t", content, images: [], visibility, authorName: "철수" }] });
  it("본문이 공백뿐이면 대체 문구", async () => {
    queryMock.mockResolvedValue(row(" \n\n "));
    expect((await fetchPublicTripPostMeta(1))?.description).toBe("철수님의 여행 이야기 - 트레쥴");
  });
  it("비공개 글은 null(기본값 noindex 경로)", async () => {
    queryMock.mockResolvedValue(row("비밀", "private"));
    expect(await fetchPublicTripPostMeta(1)).toBeNull();
  });
});

describe("absoluteImageUrl / JSON-LD", () => {
  const post = (img?: string) => ({
    id: 1, title: "t", content: "", images: img ? [img] : [], authorName: "a", region: null, tripTitle: null,
    createdAt: new Date(0), updatedAt: new Date(0), days: [],
  });
  it("상대→절대", () => expect(absoluteImageUrl("/api/blob/reviews/1/a.jpg")).toBe("https://www.tradule.co.kr/api/blob/reviews/1/a.jpg"));
  it("절대 주소 유지", () => expect(absoluteImageUrl("https://x.com/a.jpg")).toBe("https://x.com/a.jpg"));
  it("인코딩된 주소 유지·한글 파일명은 한 번만 인코딩", () => {
    expect(absoluteImageUrl("/api/blob/a%20b.jpg")).toBe("https://www.tradule.co.kr/api/blob/a%20b.jpg");
    expect(absoluteImageUrl("/api/blob/한 글.jpg")).toBe("https://www.tradule.co.kr/api/blob/%ED%95%9C%20%EA%B8%80.jpg");
  });
  it("해석 불가면 null → image 생략", () => {
    expect(absoluteImageUrl("//evil.com/a.jpg")).toBeNull();
    expect(absoluteImageUrl("")).toBeNull();
    expect("image" in buildTripPostJsonLd(post("//evil.com/a.jpg"))).toBe(false);
    expect(buildTripPostJsonLd(post("/api/blob/a.jpg")).image).toEqual(["https://www.tradule.co.kr/api/blob/a.jpg"]);
  });
});

describe("buildPostShareMeta", () => {
  it("사진 있으면 og·twitter 같은 사진", () => {
    const m = buildPostShareMeta({ title: "t", description: "d", image: "/api/blob/a.jpg" }, "https://www.tradule.co.kr/trip/1");
    expect(m.openGraph).toMatchObject({ url: "https://www.tradule.co.kr/trip/1", type: "article", siteName: "Tradule 트레쥴", locale: "ko_KR", images: ["https://www.tradule.co.kr/api/blob/a.jpg"] });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", images: ["https://www.tradule.co.kr/api/blob/a.jpg"] });
  });
  it("사진 없으면 둘 다 기본 그림", () => {
    const m = buildPostShareMeta({ title: "t", description: "d", image: null }, "u");
    expect((m.openGraph as { images: { url: string }[] }).images[0].url).toBe("/opengraph-image");
    expect((m.twitter as { images: string[] }).images).toEqual(["/opengraph-image"]);
  });
});
