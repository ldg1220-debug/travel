import { describe, expect, it, vi } from "vitest";
import { classifyLcpElement, computeLcpParts, computeTtfbParts, summarizeTtfbParts, p50, p75, shouldSendWebVital, sanitizeWebVitalProps, summarizeWebVital, summarizeWebVitals } from "./webVitals";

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
    expect(summarizeWebVital("LCP", [1000, 2000, 3000, 4000, 5000])).toEqual({ samples: 5, p75: 4000, p50: 3000 });
    expect(summarizeWebVital("LCP", [])).toEqual({ samples: 0 });
  });
  it("CLS 는 소수 3자리, 지표별로 따로 센다", () => {
    const b = summarizeWebVitals([
      ...[0.01, 0.02, 0.03, 0.04, 0.12345].map((value) => ({ metric: "CLS", value })),
      { metric: "LCP", value: 2500 },
      { metric: "FID", value: 9 },
    ]);
    expect(b.CLS).toEqual({ samples: 5, p75: 0.04, p50: 0.03 });
    expect(b.LCP).toMatchObject({ samples: 1 });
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
    expect(b.pageLoads).toEqual({ direct: 2, soft: 1, hiddenAtLoad: 0 });
    expect(b.FCP).toEqual({ samples: 1 });
    expect(b.TTFB).toEqual({ samples: 0 });
  });
});

describe("hiddenAtLoad·p50·숨김 표본 제외", () => {
  it("숨김 상태 로드면 LCP·FCP 를 보내지 않는다(다른 지표는 보냄)", () => {
    const hidden = { hiddenBeforePaint: true, prerendered: false };
    expect(shouldSendWebVital("LCP", hidden)).toBe(false);
    expect(shouldSendWebVital("FCP", hidden)).toBe(false);
    expect(shouldSendWebVital("TTFB", hidden)).toBe(true);
    expect(shouldSendWebVital("CLS", hidden)).toBe(true);
    expect(shouldSendWebVital("LCP", { hiddenBeforePaint: false, prerendered: true })).toBe(false);
  });
  it("보이는 상태 로드는 지금처럼 보낸다", () => {
    const visible = { hiddenBeforePaint: false, prerendered: false };
    for (const m of ["LCP", "FCP", "TTFB", "INP", "CLS"]) expect(shouldSendWebVital(m, visible)).toBe(true);
  });
  it("sanitize 는 hiddenAtLoad 가 boolean true 일 때만 통과", () => {
    expect(sanitizeWebVitalProps({ metric: "LOAD", entry: "direct", hiddenAtLoad: true })).toEqual({ metric: "LOAD", value: 0, entry: "direct", hiddenAtLoad: true });
    expect(sanitizeWebVitalProps({ metric: "LOAD", entry: "direct", hiddenAtLoad: "true" })).toEqual({ metric: "LOAD", value: 0, entry: "direct" });
    expect(sanitizeWebVitalProps({ metric: "LOAD", entry: "direct", hiddenAtLoad: false })).toEqual({ metric: "LOAD", value: 0, entry: "direct" });
  });
  it("p50 계산과 pageLoads.hiddenAtLoad 집계", () => {
    expect(p50([])).toBeNull();
    expect(p50([400, 100, 300, 200])).toBe(200);
    expect(p50([1, 2, 3, 4, 5])).toBe(3);
    const b = summarizeWebVitals([
      { metric: "LOAD", value: 0, entry: "direct", hiddenAtLoad: true },
      { metric: "LOAD", value: 0, entry: "direct" },
      ...[1, 2, 3, 4, 5].map((v) => ({ metric: "LCP", value: v * 1000 })),
    ]);
    expect(b.pageLoads).toEqual({ direct: 2, soft: 0, hiddenAtLoad: 1 });
    expect(b.LCP).toMatchObject({ samples: 5, p75: 4000, p50: 3000 });
  });
});

const logMock = vi.fn();
vi.mock("@/lib/server/featureEvents", () => ({ logFeatureEvent: (...a: unknown[]) => logMock(...a) }));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/server/rateLimit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/server/featureEventWrites", () => ({ recordFeatureEventSkip: async () => {} }));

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

describe("TTFB 구간(작업지시서 2026-12-19 ttfb-breakdown)", () => {
  const nav = { redirectStart: 0, redirectEnd: 0, domainLookupStart: 5, connectEnd: 5, requestStart: 20, responseStart: 220.4 };
  it("리다이렉트 없음·재사용 연결이면 0, 서버 구간은 반올림", () => {
    expect(computeTtfbParts(nav)).toEqual({ redirectMs: 0, connectMs: 0, serverMs: 200 });
  });
  it("리다이렉트·연결 있음", () => {
    expect(computeTtfbParts({ ...nav, redirectStart: 10, redirectEnd: 310.6, connectEnd: 105 })).toEqual({ redirectMs: 301, connectMs: 100, serverMs: 200 });
  });
  it("navigation 없음·음수·NaN 이면 해당 칸 제외", () => {
    expect(computeTtfbParts(undefined)).toEqual({});
    expect(computeTtfbParts({ ...nav, requestStart: NaN, connectEnd: 1 })).toEqual({ redirectMs: 0 });
  });
  it("서버 정제: TTFB 만 0~60000 정수 통과, 그 외 버림", () => {
    expect(sanitizeWebVitalProps({ metric: "TTFB", value: 300, redirectMs: 0, connectMs: 60000, serverMs: 200 })).toEqual({ metric: "TTFB", value: 300, redirectMs: 0, connectMs: 60000, serverMs: 200 });
    expect(sanitizeWebVitalProps({ metric: "TTFB", value: 300, redirectMs: -1, connectMs: 60001, serverMs: 1.5 })).toEqual({ metric: "TTFB", value: 300 });
    expect(sanitizeWebVitalProps({ metric: "TTFB", value: 300, redirectMs: "5" })).toEqual({ metric: "TTFB", value: 300 });
    expect(sanitizeWebVitalProps({ metric: "FCP", value: 300, serverMs: 200 })).toEqual({ metric: "FCP", value: 300 });
  });
  it("health 집계: 옛 행 제외, 표본 5 미만이면 samples 만", () => {
    const old = { metric: "TTFB", value: 1000 };
    const rows = [old, old, ...[1, 2, 3, 4, 5].map((i) => ({ metric: "TTFB", value: 1000, redirectMs: 0, connectMs: i * 10, serverMs: i * 100 })), { metric: "FCP", value: 1, serverMs: 9 }];
    const b = summarizeWebVitals(rows);
    expect(b.TTFB.samples).toBe(7);
    expect(b.TTFBParts.redirect).toEqual({ samples: 5, p75: 0, p50: 0 });
    expect(b.TTFBParts.connect).toEqual({ samples: 5, p75: 40, p50: 30 });
    expect(b.TTFBParts.server).toEqual({ samples: 5, p75: 400, p50: 300 });
    expect(summarizeTtfbParts([old, rows[2]]).server).toEqual({ samples: 1 });
  });
});

describe("LCP 구간·종류(작업지시서 2026-12-20 lcp-breakdown)", () => {
  it("이미지 + resource timing: 4구간", () => {
    expect(computeLcpParts({ lcpTime: 5000, ttfb: 900.4, res: { startTime: 1500, responseEnd: 4200.6 }, isImage: true })).toEqual({ ttfbMs: 900, loadDelayMs: 600, loadMs: 2701, renderDelayMs: 799 });
  });
  it("텍스트면 render 만(load 두 칸 없음)", () => {
    expect(computeLcpParts({ lcpTime: 1800, ttfb: 800, isImage: false })).toEqual({ ttfbMs: 800, renderDelayMs: 1000 });
  });
  it("resource timing 없으면 load 두 칸 제외", () => {
    expect(computeLcpParts({ lcpTime: 3000, ttfb: 800, res: null, isImage: true })).toEqual({ ttfbMs: 800, renderDelayMs: 2200 });
  });
  it("음수·범위 초과 칸은 뺀다", () => {
    expect(computeLcpParts({ lcpTime: 100, ttfb: 800, res: { startTime: 900, responseEnd: 1000 }, isImage: true })).toEqual({ ttfbMs: 800, loadDelayMs: 100, loadMs: 100 });
  });
  it("종류 판정", () => {
    expect(classifyLcpElement({ tagName: "IMG", dataLcp: "map" })).toBe("map");
    expect(classifyLcpElement({ tagName: "IMG", dataLcp: "cover" })).toBe("cover");
    expect(classifyLcpElement({ tagName: "IMG", url: "https://x/api/content/course-map?a=1" })).toBe("map");
    expect(classifyLcpElement({ tagName: "IMG", url: "https://x/a.jpg" })).toBe("img");
    expect(classifyLcpElement({ tagName: "H1" })).toBe("text");
    expect(classifyLcpElement(null)).toBe("other");
  });
  it("서버 정제: LCP 만 종류·구간 통과, 범위 밖은 버림", () => {
    expect(sanitizeWebVitalProps({ metric: "LCP", value: 4000, lcpKind: "map", ttfbMs: 900, loadMs: 120000, renderDelayMs: 120001, loadDelayMs: -1 })).toEqual({ metric: "LCP", value: 4000, lcpKind: "map", ttfbMs: 900, loadMs: 120000 });
    expect(sanitizeWebVitalProps({ metric: "LCP", value: 4000, lcpKind: "https://evil" })).toEqual({ metric: "LCP", value: 4000 });
    expect(sanitizeWebVitalProps({ metric: "FCP", value: 4000, lcpKind: "map" })).toEqual({ metric: "FCP", value: 4000 });
  });
  it("health: 표본 5 미만이면 표본 수만, 이상이면 p50·p75", () => {
    const mk = (i: number) => ({ metric: "LCP", value: i * 1000, lcpKind: "map", ttfbMs: 900, loadMs: i * 100, renderDelayMs: i * 10 });
    const few = summarizeWebVitals([1, 2, 3].map(mk)).LCP;
    expect(few.samples).toBe(3);
    expect(few.byKind.map).toEqual({ samples: 3 });
    expect(few.parts.load).toEqual({ samples: 3 });
    const many = summarizeWebVitals([1, 2, 3, 4, 5].map(mk)).LCP;
    expect(many).toMatchObject({ samples: 5, p75: 4000, p50: 3000 });
    expect(many.byKind.map).toEqual({ samples: 5, p75: 4000 });
    expect(many.byKind.text).toEqual({ samples: 0 });
    expect(many.parts.load).toEqual({ samples: 5, p75: 400, p50: 300 });
    expect(many.parts.loadDelay).toEqual({ samples: 0 });
  });
});
