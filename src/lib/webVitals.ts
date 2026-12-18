// 실제 방문자 속도(Core Web Vitals) 계측 — 작업지시서 2026-12-09 course-page-web-vitals.
// 클라이언트(CourseWebVitals)·서버(feature-event 라우트)·health 집계가 같이 쓰는 순수 함수.
// LCP·INP·CLS 는 판단 지표, TTFB·FCP 는 앱 안 이동 이탈 전에도 거의 항상 생겨 최소 표본을 확보하는 보조 지표.
export const WEB_VITAL_METRICS = ["LCP", "INP", "CLS", "TTFB", "FCP"] as const;
export type WebVitalMetric = (typeof WEB_VITAL_METRICS)[number];

/** 코스 페이지에서 계측이 시작됐다는 표시(분모) — direct=하드 로드, soft=앱 안 이동 진입. 값은 항상 0. */
export const WEB_VITAL_LOAD = "LOAD" as const;
export const WEB_VITAL_ENTRIES = ["direct", "soft"] as const;
export type WebVitalEntry = (typeof WEB_VITAL_ENTRIES)[number];
export function isWebVitalEntry(v: unknown): v is WebVitalEntry {
  return typeof v === "string" && (WEB_VITAL_ENTRIES as readonly string[]).includes(v);
}

/** 이 표본 수 미만이면 p75 를 내지 않고 표본 수만 보인다. */
export const WEB_VITALS_MIN_SAMPLES = 5;

export function isWebVitalMetric(v: unknown): v is WebVitalMetric {
  return typeof v === "string" && (WEB_VITAL_METRICS as readonly string[]).includes(v);
}

/** 서버가 저장할 props 만 남긴다 — 알 수 없는 지표·비정상 값(음수·NaN·터무니없이 큼)이면 null(버린다). 자유 입력은 저장하지 않는다. */
export function sanitizeWebVitalProps(
  props: Record<string, unknown> | null | undefined,
): ({ metric: WebVitalMetric; value: number } & TtfbParts) | { metric: typeof WEB_VITAL_LOAD; value: 0; entry: WebVitalEntry; hiddenAtLoad?: true } | null {
  const metric = props?.metric;
  const value = props?.value;
  if (metric === WEB_VITAL_LOAD) {
    if (!isWebVitalEntry(props?.entry)) return null;
    // hiddenAtLoad 는 boolean true 일 때만 통과(그 외 값은 버림 — 자유 입력 금지).
    return { metric: WEB_VITAL_LOAD, value: 0, entry: props.entry, ...(props?.hiddenAtLoad === true ? { hiddenAtLoad: true as const } : {}) };
  }
  if (!isWebVitalMetric(metric) || typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const max = metric === "CLS" ? 10 : 60_000;
  if (value > max) return null;
  const base = { metric, value: metric === "CLS" ? Math.round(value * 1000) / 1000 : Math.round(value) };
  if (metric !== "TTFB") return base;
  // TTFB 일 때만 구간 3칸 통과 — 0 이상 60,000 이하 정수만(그 외 값은 그 칸만 버림).
  const parts: TtfbParts = {};
  for (const k of TTFB_PART_KEYS) {
    const v = props?.[k];
    if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 60_000) parts[k] = v;
  }
  return { ...base, ...parts };
}

/** TTFB 구간(ms 정수) — 리다이렉트·연결(DNS+TLS)·서버 대기. 작업지시서 2026-12-19 ttfb-breakdown. */
export const TTFB_PART_KEYS = ["redirectMs", "connectMs", "serverMs"] as const;
export type TtfbParts = { redirectMs?: number; connectMs?: number; serverMs?: number };

/** navigation 항목에서 TTFB 세 구간을 계산한다. 항목이 없거나 값이 음수·NaN 이면 그 칸을 뺀다. */
export function computeTtfbParts(
  nav: { redirectStart: number; redirectEnd: number; domainLookupStart: number; connectEnd: number; requestStart: number; responseStart: number } | null | undefined,
): TtfbParts {
  if (!nav) return {};
  const parts: TtfbParts = {};
  const put = (k: (typeof TTFB_PART_KEYS)[number], v: number) => {
    if (Number.isFinite(v) && v >= 0) parts[k] = Math.round(v);
  };
  put("redirectMs", nav.redirectEnd - nav.redirectStart);
  put("connectMs", nav.connectEnd - nav.domainLookupStart);
  put("serverMs", nav.responseStart - nav.requestStart);
  return parts;
}

/**
 * 첫 그리기 전에 숨겨졌던(새 탭·백그라운드 탭) 문서나 prerender 문서의 LCP·FCP 는 "탭을 연 시각" 이라 표본에서 뺀다.
 * prerender 는 activationStart 보정 대신 표본을 버리는 쪽(단순). TTFB·INP·CLS 는 영향 없어 그대로 보낸다.
 */
export function shouldSendWebVital(metric: string, state: { hiddenBeforePaint: boolean; prerendered: boolean }): boolean {
  if (metric === "LCP" || metric === "FCP") return !state.hiddenBeforePaint && !state.prerendered;
  return true;
}

/** 50번째 백분위수(nearest-rank). 값이 없으면 null. */
export function p50(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.5) - 1];
}

/** 75번째 백분위수(nearest-rank). 값이 없으면 null. */
export function p75(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.75) - 1];
}

export type WebVitalStat = { samples: number } | { samples: number; p75: number; p50: number };
export type WebVitalsBucket = Record<WebVitalMetric, WebVitalStat> & { pageLoads: { direct: number; soft: number; hiddenAtLoad: number } };
export type WebVitalsBucketWithParts = WebVitalsBucket & { TTFBParts: { redirect: WebVitalStat; connect: WebVitalStat; server: WebVitalStat } };
export interface WebVitalsHealth {
  today: WebVitalsBucketWithParts;
  last7d: WebVitalsBucketWithParts;
}

/** 표본이 WEB_VITALS_MIN_SAMPLES 개 미만이면 {samples} 만, 아니면 p75(LCP·INP=ms 정수, CLS=소수 3자리) 를 더한다. */
export function summarizeWebVital(metric: WebVitalMetric, values: readonly number[]): WebVitalStat {
  const samples = values.length;
  if (samples < WEB_VITALS_MIN_SAMPLES) return { samples };
  const v = p75(values) as number;
  const m = p50(values) as number;
  const round = (x: number) => (metric === "CLS" ? Math.round(x * 1000) / 1000 : Math.round(x));
  return { samples, p75: round(v), p50: round(m) };
}

type WebVitalRow = { metric: string; value: number; entry?: string | null; hiddenAtLoad?: boolean | null } & TtfbParts;

/** TTFB 구간별 집계 — 해당 칸이 없는(옛) 행은 세지 않는다. */
export function summarizeTtfbParts(rows: ReadonlyArray<WebVitalRow>): WebVitalsBucketWithParts["TTFBParts"] {
  const pick = (k: (typeof TTFB_PART_KEYS)[number]) =>
    summarizeWebVital("TTFB", rows.filter((r) => r.metric === "TTFB" && typeof r[k] === "number" && Number.isFinite(r[k])).map((r) => r[k] as number));
  return { redirect: pick("redirectMs"), connect: pick("connectMs"), server: pick("serverMs") };
}

export function summarizeWebVitals(rows: ReadonlyArray<WebVitalRow>): WebVitalsBucketWithParts {
  const out = { pageLoads: { direct: 0, soft: 0, hiddenAtLoad: 0 } } as WebVitalsBucketWithParts;
  out.TTFBParts = summarizeTtfbParts(rows);
  for (const m of WEB_VITAL_METRICS) out[m] = summarizeWebVital(m, rows.filter((r) => r.metric === m).map((r) => r.value));
  for (const r of rows) {
    if (r.metric === WEB_VITAL_LOAD && isWebVitalEntry(r.entry)) {
      out.pageLoads[r.entry] += 1;
      if (r.hiddenAtLoad === true) out.pageLoads.hiddenAtLoad += 1;
    }
  }
  return out;
}
