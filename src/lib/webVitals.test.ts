import { describe, expect, it, vi } from "vitest";
import { p75, sanitizeWebVitalProps, summarizeWebVital, summarizeWebVitals } from "./webVitals";

describe("p75", () => {
  it("nearest-rank 75번째 백분위수", () => {
    expect(p75([])).toBeNull();
    expect(p75([100])).toBe(100);
    expect(p75([400, 100, 300, 200])).toBe(300);
    expect(p75([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toBe(8);
  });
});

describe("표본 5개 미만 처리", () => {
  it("4개면 표본 수만, 5개면 p75", () => {
    expect(summarizeWebVital("LCP", [1000, 2000, 3000, 4000])).toEqual({ samples: 4 });
    expect(summarizeWebVital("LCP", [1000, 2000, 3000, 4000, 5000])).toEqual({ samples: 5, p75: 4000 });
    expect(summarizeWebVital("LCP", [])).toEqual({ samples: 0 });
  });
  it("CLS 는 소수 3자리, 지표별로 따로 센다", () => {
    const b = summarizeWebVitals([
      ...[0.01, 0.02, 0.03, 0.04, 0.12345].map((value) => ({ metric: "CLS", value })),
      { metric: "LCP", value: 2500 },
      { metric: "FID", value: 9 },
    ]);
    expect(b.CLS).toEqual({ samples: 5, p75: 0.04 });
    expect(b.LCP).toEqual({ samples: 1 });
    expect(b.INP).toEqual({ samples: 0 });
  });
});

describe("sanitizeWebVitalProps", () => {
  it("지표·값을 정제하고 나머지 키는 버린다", () => {
    expect(sanitizeWebVitalProps({ metric: "LCP", value: 1234.6, extra: "x" })).toEqual({ metric: "LCP", value: 1235 });
    expect(sanitizeWebVitalProps({ metric: "CLS", value: 0.123456 })).toEqual({ metric: "CLS", value: 0.123 });
  });
  it("알 수 없는 지표·음수·NaN·너무 큰 값은 null", () => {
    expect(sanitizeWebVitalProps({ metric: "FID", value: 10 })).toBeNull();
    expect(sanitizeWebVitalProps({ metric: "LCP", value: -1 })).toBeNull();
    expect(sanitizeWebVitalProps({ metric: "LCP", value: Number.NaN })).toBeNull();
    expect(sanitizeWebVitalProps({ metric: "LCP", value: 999_999 })).toBeNull();
    expect(sanitizeWebVitalProps({ metric: "CLS", value: 50 })).toBeNull();
    expect(sanitizeWebVitalProps({ metric: "LCP", value: "5" })).toBeNull();
    expect(sanitizeWebVitalProps(undefined)).toBeNull();
  });
});

describe("진입 방식·보조 지표", () => {
  it("LOAD 는 entry 가 direct/soft 일 때만, 값은 0 으로 고정", () => {
    expect(sanitizeWebVitalProps({ metric: "LOAD", value: 99, entry: "soft", x: "y" })).toEqual({ metric: "LOAD", value: 0, entry: "soft" });
    expect(sanitizeWebVitalProps({ metric: "LOAD", entry: "http://x" })).toBeNull();
    expect(sanitizeWebVitalProps({ metric: "LOAD" })).toBeNull();
  });
  it("TTFB·FCP 허용, pageLoads 는 direct/soft 로 센다", () => {
    expect(sanitizeWebVitalProps({ metric: "TTFB", value: 120.4 })).toEqual({ metric: "TTFB", value: 120 });
    const b = summarizeWebVitals([
      { metric: "LOAD", value: 0, entry: "direct" },
      { metric: "LOAD", value: 0, entry: "direct" },
      { metric: "LOAD", value: 0, entry: "soft" },
      { metric: "LOAD", value: 0, entry: "bogus" },
      { metric: "FCP", value: 900 },
    ]);
    expect(b.pageLoads).toEqual({ direct: 2, soft: 1 });
    expect(b.FCP).toEqual({ samples: 1 });
    expect(b.TTFB).toEqual({ samples: 0 });
  });
});

const logMock = vi.fn();
vi.mock("@/lib/server/featureEvents", () => ({ logFeatureEvent: (...a: unknown[]) => logMock(...a) }));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/server/rateLimit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/server/trackSource", () => ({ shouldSkipTrackingRequest: () => false }));

const HUMAN_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

async function post(ua: string, body: Record<string, unknown>, lang: string | null = "ko-KR") {
  const { POST } = await import("@/app/api/track/feature-event/route");
  const headers: Record<string, string> = { "content-type": "application/json", "user-agent": ua };
  if (lang) headers["accept-language"] = lang;
  const { NextRequest } = await import("next/server");
  return POST(new NextRequest("http://localhost/api/track/feature-event", { method: "POST", headers, body: JSON.stringify(body) }));
}
const BODY = { event: "web_vital", sessionId: "s1", surface: "course", props: { metric: "LCP", value: 1800, junk: "x" } };

describe("web_vital 이벤트 라우트", () => {
  it("사람 방문은 정제된 props 로 저장", async () => {
    logMock.mockReset();
    await post(HUMAN_UA, BODY);
    expect(logMock).toHaveBeenCalledTimes(1);
    expect(logMock.mock.calls[0][0]).toMatchObject({ event: "web_vital", surface: "course", props: { metric: "LCP", value: 1800 } });
    expect(logMock.mock.calls[0][0].props).not.toHaveProperty("junk");
  });
  it("봇·Lighthouse·헤드리스·언어 없는 호출은 저장하지 않는다", async () => {
    logMock.mockReset();
    await post("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", BODY);
    await post(`${HUMAN_UA} HeadlessChrome/120`, BODY);
    await post(`${HUMAN_UA} Chrome-Lighthouse`, BODY);
    await post(HUMAN_UA, BODY, null);
    expect(logMock).not.toHaveBeenCalled();
  });
  it("LOAD(direct/soft) 도 저장하고 봇은 저장하지 않는다", async () => {
    logMock.mockReset();
    await post(HUMAN_UA, { ...BODY, props: { metric: "LOAD", entry: "soft", ip: "1.2.3.4" } });
    expect(logMock).toHaveBeenCalledTimes(1);
    expect(logMock.mock.calls[0][0].props).toEqual({ metric: "LOAD", value: 0, entry: "soft" });
    await post(`${HUMAN_UA} HeadlessChrome/120`, { ...BODY, props: { metric: "LOAD", entry: "direct" } });
    expect(logMock).toHaveBeenCalledTimes(1);
  });
  it("코스 화면이 아니거나 값이 이상하면 저장하지 않는다", async () => {
    logMock.mockReset();
    await post(HUMAN_UA, { ...BODY, surface: "home" });
    await post(HUMAN_UA, { ...BODY, props: { metric: "LCP", value: -5 } });
    expect(logMock).not.toHaveBeenCalled();
  });
});
