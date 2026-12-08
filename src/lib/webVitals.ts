// 실제 방문자 속도(Core Web Vitals) 계측 — 작업지시서 2026-12-09 course-page-web-vitals.
// 클라이언트(CourseWebVitals)·서버(feature-event 라우트)·health 집계가 같이 쓰는 순수 함수.
export const WEB_VITAL_METRICS = ["LCP", "INP", "CLS"] as const;
export type WebVitalMetric = (typeof WEB_VITAL_METRICS)[number];

/** 이 표본 수 미만이면 p75 를 내지 않고 표본 수만 보인다. */
export const WEB_VITALS_MIN_SAMPLES = 5;

export function isWebVitalMetric(v: unknown): v is WebVitalMetric {
  return typeof v === "string" && (WEB_VITAL_METRICS as readonly string[]).includes(v);
}

/** 서버가 저장할 props 만 남긴다 — 알 수 없는 지표·비정상 값(음수·NaN·터무니없이 큼)이면 null(버린다). 자유 입력은 저장하지 않는다. */
export function sanitizeWebVitalProps(props: Record<string, unknown> | null | undefined): { metric: WebVitalMetric; value: number } | null {
  const metric = props?.metric;
  const value = props?.value;
  if (!isWebVitalMetric(metric) || typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const max = metric === "CLS" ? 10 : 60_000;
  if (value > max) return null;
  return { metric, value: metric === "CLS" ? Math.round(value * 1000) / 1000 : Math.round(value) };
}

/** 75번째 백분위수(nearest-rank). 값이 없으면 null. */
export function p75(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.75) - 1];
}

export type WebVitalStat = { samples: number } | { samples: number; p75: number };
export type WebVitalsBucket = Record<WebVitalMetric, WebVitalStat>;
export interface WebVitalsHealth {
  today: WebVitalsBucket;
  last7d: WebVitalsBucket;
}

/** 표본이 WEB_VITALS_MIN_SAMPLES 개 미만이면 {samples} 만, 아니면 p75(LCP·INP=ms 정수, CLS=소수 3자리) 를 더한다. */
export function summarizeWebVital(metric: WebVitalMetric, values: readonly number[]): WebVitalStat {
  const samples = values.length;
  if (samples < WEB_VITALS_MIN_SAMPLES) return { samples };
  const v = p75(values) as number;
  return { samples, p75: metric === "CLS" ? Math.round(v * 1000) / 1000 : Math.round(v) };
}

export function summarizeWebVitals(rows: ReadonlyArray<{ metric: string; value: number }>): WebVitalsBucket {
  const out = {} as WebVitalsBucket;
  for (const m of WEB_VITAL_METRICS) out[m] = summarizeWebVital(m, rows.filter((r) => r.metric === m).map((r) => r.value));
  return out;
}
