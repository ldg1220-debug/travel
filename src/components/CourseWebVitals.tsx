"use client";

import { useEffect } from "react";
import { useReportWebVitals } from "next/web-vitals";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import { isRobotVisit } from "@/lib/robotVisit";
import { classifyLcpElement, computeLcpParts, computeTtfbParts, isWebVitalMetric, shouldSendWebVital, WEB_VITAL_LOAD, type WebVitalEntry } from "@/lib/webVitals";

// 문서(하드 로드) 하나당 지표별 1회. 앱 안 이동으로 다시 마운트돼도 이미 보낸 지표는 다시 보내지 않는다.
const sent = new Set<string>();
// 이 문서에서 CourseWebVitals 가 처음 마운트됐는지 — 처음이고 문서 주소가 코스 페이지면 직접 접속(direct), 아니면 앱 안 이동 진입(soft).
let mounted = false;
let entry: WebVitalEntry | null = null;
// 앱 안 이동 이탈·첫 입력·탭 숨김 때 "그 시점 값" 을 보내기 위한 최신 값.
let lcp: number | null = null;
let lcpEl: { element?: Element | null; url?: string } | null = null;
let cls = 0;
let observing = false;
// 첫 그리기 전에 숨겨졌던 문서(새 탭·백그라운드 탭) — LCP·FCP 가 "탭을 연 시각" 이 되므로 표본에서 뺀다.
let hiddenBeforePaint = false;
// prerender 문서는 activationStart 보정 대신 LCP·FCP 표본을 버린다(단순한 쪽).
let prerendered = false;

function wasPrerendered(): boolean {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as (PerformanceNavigationTiming & { activationStart?: number }) | undefined;
    return (document as Document & { prerendering?: boolean }).prerendering === true || (nav?.activationStart ?? 0) > 0;
  } catch {
    return false;
  }
}

function isRobot(): boolean {
  return isRobotVisit(navigator.userAgent, navigator.webdriver === true);
}

function send(name: string, value: number, extra: Record<string, number | string> = {}): void {
  try {
    if (sent.has(name) || isRobot() || !shouldSendWebVital(name, { hiddenBeforePaint, prerendered })) return;
    sent.add(name);
    trackFeatureEvent("web_vital", "course", { metric: name, value, ...extra });
  } catch {
    // 계측은 부가 기능 — 실패해도 무시.
  }
}

// LCP·CLS 를 그 시점 값으로 확정해 보낸다(직접 접속일 때만). INP 는 web-vitals 가 숨김 때 보고하는 값을 그대로 쓴다.
function flushLcpCls(): void {
  if (entry !== "direct") return;
  if (lcp != null) send("LCP", lcp, lcpExtra(lcp));
  send("CLS", cls);
}

function startObserving(): void {
  if (observing || typeof PerformanceObserver === "undefined") return;
  observing = true;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        lcp = e.startTime;
        lcpEl = e as unknown as { element?: Element | null; url?: string };
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {
    // 지원하지 않는 브라우저(Safari 일부) — LCP 는 web-vitals 보고에 맡긴다.
  }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean }>) {
        if (!e.hadRecentInput) cls += e.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch {
    // 지원하지 않는 브라우저 — CLS 는 보고되는 값만.
  }
  const onFirstInput = () => flushLcpCls();
  for (const t of ["keydown", "pointerdown"]) window.addEventListener(t, onFirstInput, { once: true, capture: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      // LCP 가 잡히기 전에 숨겨졌으면 이 문서의 LCP·FCP 는 믿을 수 없다.
      if (lcp == null && !sent.has("LCP")) hiddenBeforePaint = true;
      flushLcpCls();
    }
  });
  window.addEventListener("pagehide", flushLcpCls);
}

function detectEntry(): WebVitalEntry {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (!mounted && nav && new URL(nav.name).pathname === location.pathname) return "direct";
  } catch {
    // 판정 불가면 soft(분모만 기록).
  }
  return "soft";
}

// useReportWebVitals 는 콜백 참조가 바뀌면 중복 보고하므로 모듈 수준 함수로 고정한다.
// 직접 접속에서만 표본으로 쓴다 — 앱 안 이동 진입은 LCP·CLS 가 이 페이지 값이 아니다.
function report(metric: { name: string; value: number }): void {
  if (entry !== "direct" || !isWebVitalMetric(metric.name)) return;
  send(metric.name, metric.value, metric.name === "TTFB" ? ttfbParts() : metric.name === "LCP" ? lcpExtra(metric.value) : {});
}

// LCP 이벤트에 붙일 요소 종류·구간 — 주소 원문은 보내지 않는다. 실패하면 빈 객체.
function lcpExtra(lcpTime: number): Record<string, number | string> {
  try {
    const el = lcpEl?.element ?? null;
    const url = lcpEl?.url || undefined;
    const kind = classifyLcpElement(lcpEl ? { tagName: el?.tagName, dataLcp: el?.getAttribute("data-lcp"), url } : null);
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const isImage = kind === "map" || kind === "cover" || kind === "img";
    const res = isImage && url ? (performance.getEntriesByName(url, "resource")[0] as PerformanceResourceTiming | undefined) : undefined;
    const parts = computeLcpParts({ lcpTime, ttfb: nav?.responseStart, res, isImage });
    return { lcpKind: kind, ...parts } as Record<string, number | string>;
  } catch {
    return {};
  }
}

// TTFB 이벤트에 붙일 구간(redirectMs·connectMs·serverMs) — navigation 항목이 없으면 빈 객체(TTFB 값만 보낸다).
function ttfbParts(): Record<string, number> {
  try {
    return computeTtfbParts(performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined) as Record<string, number>;
  } catch {
    return {};
  }
}

/** 색인 코스 페이지(/course/[region]/[days]) 실제 방문자 속도를 서버로 보낸다(사람만). Renders nothing. */
export function CourseWebVitals() {
  useReportWebVitals(report);
  useEffect(() => {
    // 마운트마다 1회: 진입 방식(분모) 기록. direct 면 첫 입력·이탈·숨김 때 LCP·CLS 를 확정한다.
    const first = !mounted;
    const e = detectEntry();
    mounted = true;
    if (first) entry = e;
    if (isRobot()) return;
    const hiddenAtLoad = document.visibilityState === "hidden";
    if (first && e === "direct") {
      hiddenBeforePaint = hiddenAtLoad;
      prerendered = wasPrerendered();
    }
    try {
      trackFeatureEvent("web_vital", "course", { metric: WEB_VITAL_LOAD, entry: e, ...(hiddenAtLoad ? { hiddenAtLoad: true } : {}) });
    } catch {
      // 무시
    }
    if (first && e === "direct") startObserving();
    // 앱 안 이동으로 코스 페이지를 떠날 때(언마운트)도 그 시점 값 확정.
    return () => flushLcpCls();
  }, []);
  return null;
}
