import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { REQUIRED_LANDMARK_NAMES } from "@/lib/requiredLandmarkNames";
import type { CourseBrief } from "./courseBrief";
import { buildCourseSkeleton, courseSkeletonKey, landmarkOutline, readCourseSkeleton, writeCourseSkeleton } from "./courseSkeleton";

const spot = (name: string, category: string, day: number, order: number, placeId?: string) =>
  ({ name, category, day, order, lat: 22.3, lng: 114.1, originalName: `${name} (Google)`, address: "주소", ...(placeId ? { placeId } : {}) }) as unknown as CourseBrief["spots"][number];
const brief = (region: string, days: number, spots: CourseBrief["spots"]) => ({ region, days, spots }) as Pick<CourseBrief, "region" | "days" | "spots">;
const KEY = "content-brief:overseas:홍콩:3:v52";

describe("courseSkeleton", () => {
  beforeEach(() => {
    queryMock.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("Google 에서 받은 이름·주소·종류는 담지 않고 사전 이름만 담는다", () => {
    const sk = buildCourseSkeleton(brief("홍콩", 3, [spot("빅토리아 피크 전망", "전망대", 1, 1, "p1"), spot("어느 딤섬집", "음식점", 1, 2, "p2"), spot("어느 카페", "카페", 1, 3, "p3"), spot("모르는 공원", "공원", 2, 4, "p4")]));
    expect(sk.stops).toEqual([
      { day: 1, order: 1, slot: "place", placeId: "p1", lat: 22.3, lng: 114.1, landmark: "빅토리아 피크" },
      { day: 1, order: 2, slot: "meal", placeId: "p2", lat: 22.3, lng: 114.1 },
      { day: 1, order: 3, slot: "cafe", placeId: "p3", lat: 22.3, lng: 114.1 },
      { day: 2, order: 4, slot: "place", placeId: "p4", lat: 22.3, lng: 114.1 },
    ]);
    const json = JSON.stringify(sk);
    for (const leaked of ["딤섬집", "모르는 공원", "Google", "주소", "음식점"]) expect(json).not.toContain(leaked);
  });

  it("place_id 가 없는 곳(국내 Kakao)은 좌표도 담지 않는다", () => {
    expect(buildCourseSkeleton(brief("부산", 2, [spot("해운대해수욕장", "해변", 1, 1)])).stops).toEqual([{ day: 1, order: 1, slot: "place", landmark: "해운대해수욕장" }]);
  });

  it("키에는 알고리즘 버전이 없고 content-brief 로 시작하지 않는다", () => {
    expect(courseSkeletonKey(KEY)).toBe("course-skeleton:overseas:홍콩:3");
  });

  it("쓰기·읽기가 실패해도 던지지 않는다", async () => {
    queryMock.mockRejectedValue(new Error("db down"));
    await expect(writeCourseSkeleton(KEY, brief("홍콩", 3, []))).resolves.toBeUndefined();
    await expect(readCourseSkeleton(KEY)).resolves.toBeNull();
  });

  it("모양이 깨진 행은 null", async () => {
    queryMock.mockResolvedValue({ rows: [{ payload: { region: "홍콩" } }] });
    expect(await readCourseSkeleton(KEY)).toBeNull();
  });

  it("모든 날에 명소가 있으면 일차별(중복 제거·순서대로), 하루라도 비면 사전 목록", () => {
    const sk = buildCourseSkeleton(brief("홍콩", 2, [spot("스타페리", "명소/유적", 2, 5, "c"), spot("만모 사원", "사원·성당", 1, 2, "b"), spot("빅토리아 피크", "전망대", 1, 1, "a")]));
    expect(landmarkOutline("홍콩", 2, sk)).toEqual({ kind: "days", groups: [{ day: 1, names: ["빅토리아 피크", "만모 사원"] }, { day: 2, names: ["스타페리"] }] });
    expect(landmarkOutline("홍콩", 3, sk)).toEqual({ kind: "list", names: [...REQUIRED_LANDMARK_NAMES["홍콩"]] });
    expect(landmarkOutline("홍콩", 3, null)?.kind).toBe("list");
  });

  it("삿포로는 화면 전용 목록을 쓰고(이름 검색 사전에는 없음), 사전이 없는 지역은 null", () => {
    expect(REQUIRED_LANDMARK_NAMES["삿포로"]).toBeUndefined();
    expect(landmarkOutline("삿포로", 4, null)).toMatchObject({ kind: "list" });
    expect(landmarkOutline("통영", 2, null)).toBeNull();
  });
});
