import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("./db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
vi.mock("@/auth", () => ({ auth: async () => null }));
const rateMock = vi.fn(async () => true);
vi.mock("@/lib/server/rateLimit", () => ({ checkRateLimit: (...a: unknown[]) => rateMock(...(a as [])) }));

import { classifyInsertError, featureEventWriteKey, featureEventWriteWarnings, getFeatureEventWrites, kstDateString, type FeatureEventWritesHealth } from "./featureEventWrites";
import { logFeatureEvent } from "./featureEvents";

const HUMAN_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const counterCalls = () => queryMock.mock.calls.filter((c) => String(c[0]).includes("place_candidate_cache"));

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [] });
  rateMock.mockResolvedValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("(a) insert 성공·실패 카운터와 오류 분류", () => {
  it("KST 날짜 키", () => {
    expect(kstDateString(new Date("2026-12-18T15:30:00Z"))).toBe("2026-12-19");
    expect(featureEventWriteKey("ok", new Date("2026-12-18T14:59:00Z"))).toBe("feature-event-write:2026-12-18:ok");
  });
  it("분류: SQLSTATE 코드 · timeout · connection · other (메시지 원문 없음)", () => {
    expect(classifyInsertError({ code: "42P01", message: 'relation "feature_events" does not exist' })).toBe("42P01");
    expect(classifyInsertError({ code: "53100", message: "disk full" })).toBe("53100");
    expect(classifyInsertError(new Error("Query read timeout"))).toBe("timeout");
    expect(classifyInsertError({ code: "ETIMEDOUT" })).toBe("timeout");
    expect(classifyInsertError({ code: "ECONNRESET", message: "x" })).toBe("connection");
    expect(classifyInsertError(new Error("boom secret-value"))).toBe("other");
    expect(classifyInsertError(null)).toBe("other");
  });
  it("insert 성공이면 ok 카운터만 올린다", async () => {
    await logFeatureEvent({ userId: null, sessionId: "sess-1", event: "course_plan_view" });
    const keys = counterCalls().map((c) => (c[1] as string[])[0]);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^feature-event-write:\d{4}-\d{2}-\d{2}:ok$/);
  });
  it("insert 실패면 failed 카운터에 코드만 남기고 원문·세션 ID 는 저장하지 않는다", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (String(sql).includes("insert into feature_events")) throw Object.assign(new Error("relation secret_table sess-1 missing"), { code: "42P01" });
      return { rows: [] };
    });
    await logFeatureEvent({ userId: null, sessionId: "sess-1", event: "course_plan_view" });
    const calls = counterCalls();
    expect(calls).toHaveLength(1);
    const [key, patch] = calls[0][1] as string[];
    expect(key).toMatch(/:failed$/);
    expect(JSON.parse(patch)).toMatchObject({ lastCode: "42P01" });
    expect(calls[0][1].join(" ")).not.toMatch(/secret_table|sess-1|relation/);
  });
  it("카운터 기록이 실패해도 logFeatureEvent 는 던지지 않는다", async () => {
    queryMock.mockRejectedValue(Object.assign(new Error("down"), { code: "53100" }));
    await expect(logFeatureEvent({ userId: null, sessionId: "s", event: "course_plan_view" })).resolves.toBeUndefined();
  });
});

describe("(b) 건너뛴 사유별 카운트", () => {
  async function post(body: Record<string, unknown>, ua = HUMAN_UA, lang: string | null = "ko-KR") {
    const { POST } = await import("@/app/api/track/feature-event/route");
    const { NextRequest } = await import("next/server");
    const headers: Record<string, string> = { "content-type": "application/json", "user-agent": ua };
    if (lang) headers["accept-language"] = lang;
    return POST(new NextRequest("http://localhost/api/track/feature-event", { method: "POST", headers, body: JSON.stringify(body) }));
  }
  const skipKinds = () => counterCalls().map((c) => ((c[1] as string[])[0].split(":").pop() as string));
  const OK = { event: "course_plan_view", sessionId: "s1" };

  it("bot · internal · invalid · rateLimited · webVitalNotCourse 를 각각 센다", async () => {
    await post(OK, "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)");
    await post(OK, `${HUMAN_UA} TraduleAutoPipeline/cowork`);
    await post({ event: "nope", sessionId: "s1" });
    rateMock.mockResolvedValueOnce(false);
    await post(OK);
    await post({ event: "web_vital", sessionId: "s1", surface: "home", props: { metric: "LCP", value: 1800 } });
    expect(skipKinds()).toEqual(["skip-bot", "skip-internal", "skip-invalid", "skip-rateLimited", "skip-webVitalNotCourse"]);
  });
  it("(d) 카운터 기록이 실패해도 응답은 { ok: true }", async () => {
    queryMock.mockRejectedValue(new Error("db down"));
    const res = await post(OK);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const bot = await post(OK, "Googlebot/2.1");
    expect(await bot.json()).toEqual({ ok: true });
  });
});

describe("getFeatureEventWrites", () => {
  it("카운터 행과 max(created_at) 을 합친다", async () => {
    const now = new Date("2026-12-19T00:00:00Z");
    queryMock.mockImplementation(async (sql: string) => {
      if (String(sql).includes("max(created_at)")) return { rows: [{ last: "2026-12-18T05:00:00Z" }] };
      return {
        rows: [
          { cache_key: featureEventWriteKey("ok", now), payload: { count: 3, lastAt: "2026-12-19T00:00:00.000Z" } },
          { cache_key: featureEventWriteKey("failed", now), payload: { count: 2, lastAt: "2026-12-18T23:00:00.000Z", lastCode: "53100" } },
          { cache_key: featureEventWriteKey("skip-bot", now), payload: { count: 7 } },
        ],
      };
    });
    const r = await getFeatureEventWrites(now);
    expect(r).toEqual({
      today: { ok: 3, failed: 2, skipped: { bot: 7, internal: 0, rateLimited: 0, webVitalNotCourse: 0, invalid: 0 } },
      lastOkAt: "2026-12-19T00:00:00.000Z",
      lastFailAt: "2026-12-18T23:00:00.000Z",
      lastFailCode: "53100",
      lastRowAt: "2026-12-18T05:00:00.000Z",
    });
  });
  it("읽기 실패면 null", async () => {
    queryMock.mockRejectedValue(new Error("x"));
    expect(await getFeatureEventWrites()).toBeNull();
  });
});

describe("(c) 경고 문구와 경계", () => {
  const now = new Date("2026-12-19T00:00:00Z");
  const base = (o: Partial<FeatureEventWritesHealth["today"]> = {}, rest: Partial<FeatureEventWritesHealth> = {}): FeatureEventWritesHealth => ({
    today: { ok: 0, failed: 0, skipped: { bot: 0, internal: 0, rateLimited: 0, webVitalNotCourse: 0, invalid: 0 }, ...o },
    lastOkAt: null,
    lastFailAt: null,
    lastFailCode: null,
    lastRowAt: new Date(now.getTime() - 3600_000).toISOString(),
    ...rest,
  });
  it("failed>0 이고 ok==0 이면 저장 실패 경고(코드 포함)", () => {
    expect(featureEventWriteWarnings(base({ failed: 4 }, { lastFailCode: "42P01" }), 0, now)).toEqual(["이벤트 저장 실패: 오늘 4건 (코드 42P01)"]);
  });
  it("ok>0 이면 실패가 있어도 경고 없음 · failed 0 이면 없음", () => {
    expect(featureEventWriteWarnings(base({ failed: 4, ok: 1 }, { lastFailCode: "42P01" }), 0, now)).toEqual([]);
    expect(featureEventWriteWarnings(base(), 0, now)).toEqual([]);
  });
  it("방문 20 이상 + 마지막 행 24시간 초과면 기록 멈춤(KST 표기)", () => {
    const last = new Date(now.getTime() - 24 * 3600_000 - 1000).toISOString(); // 2026-12-17 23:59:59Z → 12-18 08:59 KST
    expect(featureEventWriteWarnings(base({}, { lastRowAt: last }), 20, now)).toEqual(["이벤트 기록 멈춤: 마지막 2026-12-18 08:59 KST"]);
  });
  it("경계: 방문 19 · 정확히 24시간 · 최근 행이면 경고 없음", () => {
    const old = new Date(now.getTime() - 24 * 3600_000 - 1000).toISOString();
    expect(featureEventWriteWarnings(base({}, { lastRowAt: old }), 19, now)).toEqual([]);
    expect(featureEventWriteWarnings(base({}, { lastRowAt: new Date(now.getTime() - 24 * 3600_000).toISOString() }), 50, now)).toEqual([]);
    expect(featureEventWriteWarnings(base(), 50, now)).toEqual([]);
  });
  it("7일 안에 행이 없으면(null) 방문 20 이상에서 멈춤 경고, 읽기 실패(null 객체)·방문 null 은 경고 없음", () => {
    expect(featureEventWriteWarnings(base({}, { lastRowAt: null }), 20, now)).toHaveLength(1);
    expect(featureEventWriteWarnings(null, 50, now)).toEqual([]);
    expect(featureEventWriteWarnings(base({}, { lastRowAt: null }), null, now)).toEqual([]);
  });
});
