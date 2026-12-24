import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { classifyLandmarkFailure, landmarkRecordForBuild, recordLandmarkRegion, zeroLandmarkWarning, type LandmarkRegionRecord } from "./courseBuildStatus";
import { fetchLandmarkPoolTraced } from "./courseBrief";
import type { Place } from "@/lib/types";

const rec = (over: Partial<LandmarkRegionRecord> = {}): LandmarkRegionRecord => ({
  at: "2026-12-19T00:00:00.000Z",
  poolSize: 12,
  namedFound: 3,
  namedFailed: [{ name: "석굴암", reason: "no-results" }],
  placedDict: ["불국사"],
  dictSize: 5,
  fetchFailed: false,
  ...over,
});

// 작업지시서 2026-12-19 — 지역별 명소 풀 기록
describe("landmarksByRegion 기록", () => {
  beforeEach(() => queryMock.mockReset());

  it("(a) 지역·일수 키 하나만 jsonb 로 합치고(다른 지역을 지우지 않음) 기록 형태를 그대로 싣는다", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await recordLandmarkRegion("경주/2박3일", rec());
    await recordLandmarkRegion("경주/2박3일", rec({ poolSize: 0, placedDict: [] }));
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain("coalesce(place_candidate_cache.payload->'landmarksByRegion'");
    expect(Object.keys(JSON.parse(params[1]))).toEqual(["경주/2박3일"]);
    expect(JSON.parse(params[1])["경주/2박3일"]).toMatchObject({ poolSize: 12, namedFound: 3, namedFailed: [{ name: "석굴암", reason: "no-results" }], placedDict: ["불국사"], fetchFailed: false });
    // 같은 키는 새 값이 || 로 덮어쓴다
    expect(JSON.parse(queryMock.mock.calls[1][1][1])["경주/2박3일"].poolSize).toBe(0);
  });

  it("DB 오류는 삼킨다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryMock.mockRejectedValueOnce(new Error("db down"));
    await expect(recordLandmarkRegion("경주/2박3일", rec())).resolves.toBeUndefined();
  });

  it("(c) placedDict 0개 코스는 한 줄 경고", () => {
    expect(zeroLandmarkWarning({ "경주/2박3일": rec({ placedDict: [] }), "제주/2박3일": rec({ placedDict: [] }), "부산/2박3일": rec() })).toBe("대표 명소 0곳 코스: 경주/2박3일, 제주/2박3일");
    expect(zeroLandmarkWarning({ "부산/2박3일": rec() })).toBeNull();
    expect(zeroLandmarkWarning(null)).toBeNull();
  });

  it("(d) 사전 없는 지역(dictSize 0)은 경고 대상 아님", () => {
    expect(zeroLandmarkWarning({ "삿포로/2박3일": rec({ dictSize: 0, placedDict: [] }) })).toBeNull();
  });

  it("(2026-12-21 a) paced 실패는 직전 기록을 덮어쓰지 않고 lastPacedAt 만 덧붙인다", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await recordLandmarkRegion("경주/2박3일", rec({ at: "2026-12-20T14:56:00.000Z", poolSize: 0, placedDict: [], fetchFailed: true, failStatus: "paced" }));
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain("|| ($2::jsonb->$3::text)");
    expect(JSON.parse(params[1])).toEqual({ "경주/2박3일": { lastPacedAt: "2026-12-20T14:56:00.000Z" } });
    expect(params[2]).toBe("경주/2박3일");
  });

  it("(2026-12-21 a) paced 기록·lastPacedAt 만 있는 기록은 경고 없음", () => {
    expect(zeroLandmarkWarning({ "경주/2박3일": rec({ placedDict: [], fetchFailed: true, failStatus: "paced" }) })).toBeNull();
    expect(zeroLandmarkWarning({ "경주/2박3일": { lastPacedAt: "2026-12-20T14:56:00.000Z" } as unknown as LandmarkRegionRecord })).toBeNull();
    expect(zeroLandmarkWarning({ "경주/2박3일": rec({ lastPacedAt: "2026-12-20T14:56:00.000Z" }) })).toBeNull();
  });

  it("(2026-12-21 b) 저장된 빌드에서 placedDict 0 이면 경고 유지(다른 실패 포함)", () => {
    expect(zeroLandmarkWarning({ "경주/2박3일": rec({ placedDict: [] }) })).toBe("대표 명소 0곳 코스: 경주/2박3일");
    expect(zeroLandmarkWarning({ "제주/2박3일": rec({ placedDict: [], fetchFailed: true, failStatus: "status-500" }) })).toBe("대표 명소 0곳 코스: 제주/2박3일");
  });

  it("(2026-12-21 c) status-500·exception 실패는 지금처럼 전체 기록", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    for (const failStatus of ["status-500", "exception"]) await recordLandmarkRegion("경주/2박3일", rec({ placedDict: [], fetchFailed: true, failStatus }));
    for (const i of [0, 1]) {
      expect(JSON.parse(queryMock.mock.calls[i][1][1])["경주/2박3일"]).toMatchObject({ placedDict: [], fetchFailed: true });
      expect(queryMock.mock.calls[i][1]).toHaveLength(2);
    }
  });

  it("실패 사유는 분류 문자열만", () => {
    expect(classifyLandmarkFailure(503)).toBe("paced");
    expect(classifyLandmarkFailure(500)).toBe("status-500");
    expect(classifyLandmarkFailure(null)).toBe("exception");
  });
});

describe("fetchLandmarkPoolTraced — 조용한 실패 표시", () => {
  const place = { id: "p1", name: "불국사" } as unknown as Place;
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it("(b) 예외면 빈 풀로 계속하되 fetchFailed·exception 을 남기고 warn 한 줄", async () => {
    const r = await fetchLandmarkPoolTraced(async () => {
      throw new Error("boom");
    }, "domestic/경주");
    expect(r).toMatchObject({ pool: [], fetchFailed: true, failStatus: "exception", namedFound: 0, namedFailed: [] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain("boom"); // 분류 문자열만
  });

  it("(b) 호출 실패 콜백(503)은 paced 로 분류하고, 풀은 그대로 돌려주며 상위 콜백도 부른다", async () => {
    const upstream = vi.fn();
    const r = await fetchLandmarkPoolTraced(async (onFail, onNamed) => {
      onFail(503);
      onNamed({ namedFound: 0, namedFailed: [{ name: "불국사", reason: "search-failed(status=503)" }] });
      return [place];
    }, "domestic/경주", upstream);
    expect(r).toMatchObject({ pool: [place], fetchFailed: true, failStatus: "paced", namedFailed: [{ name: "불국사", reason: "search-failed(status=503)" }] });
    expect(upstream).toHaveBeenCalledWith(503);
  });

  it("정상이면 fetchFailed false · failStatus 없음 · warn 없음", async () => {
    const r = await fetchLandmarkPoolTraced(async (_f, onNamed) => {
      onNamed({ namedFound: 1, namedFailed: [] });
      return [place];
    }, "domestic/경주");
    expect(r).toEqual({ pool: [place], namedFound: 1, namedFailed: [], fetchFailed: false });
    expect(warn).not.toHaveBeenCalled();
  });
});

// 작업지시서 2026-12-24 — 저장 안 된 빌드가 직전 기록을 덮어쓰지 않게
describe("landmarkRecordForBuild", () => {
  it("① 저장되는 빌드는 그대로 기록한다", () => {
    const r = rec();
    expect(landmarkRecordForBuild(r, { searchFailed: true, cacheable: true })).toEqual(r);
    expect(landmarkRecordForBuild(r, { searchFailed: false, cacheable: true })).toEqual(r);
  });

  it("② 검색 실패 + 저장 안 되는 빌드(장소 0곳)는 paced 경로로 바꿔 lastPacedAt 만 남게 한다", async () => {
    const out = landmarkRecordForBuild(rec({ placedDict: [] }), { searchFailed: true, cacheable: false });
    expect(out).toMatchObject({ fetchFailed: true, failStatus: "paced" });
    expect(zeroLandmarkWarning({ "홍콩/2박3일": out })).toBeNull();
    queryMock.mockReset();
    queryMock.mockResolvedValue({ rows: [] });
    await recordLandmarkRegion("홍콩/2박3일", out);
    expect(JSON.parse(queryMock.mock.calls[0][1][1])["홍콩/2박3일"]).toEqual({ lastPacedAt: out.at });
  });

  it("③ 검색 실패 없이 명소 0곳인 빌드는 그대로 기록한다(진짜 경고 유지)", () => {
    const out = landmarkRecordForBuild(rec({ placedDict: [] }), { searchFailed: false, cacheable: false });
    expect(out.fetchFailed).toBe(false);
    expect(zeroLandmarkWarning({ "제주/2박3일": out })).toContain("제주/2박3일");
  });
});
