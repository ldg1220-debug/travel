"use client";

import { useReportWebVitals } from "next/web-vitals";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import { isRobotVisit } from "@/lib/robotVisit";
import { isWebVitalMetric } from "@/lib/webVitals";

// 페이지 로드당 지표별 1회 — web-vitals 는 LCP·CLS·INP 를 최종값이 정해질 때(첫 입력·페이지 숨김) 한 번 보고한다.
const sent = new Set<string>();

// useReportWebVitals 는 콜백 참조가 바뀌면 중복 보고하므로 모듈 수준 함수로 고정한다.
function report(metric: { name: string; value: number; id: string }): void {
  try {
    if (!isWebVitalMetric(metric.name) || sent.has(metric.id)) return;
    if (isRobotVisit(navigator.userAgent, navigator.webdriver === true)) return;
    sent.add(metric.id);
    trackFeatureEvent("web_vital", "course", { metric: metric.name, value: metric.value });
  } catch {
    // 계측은 부가 기능 — 실패해도 무시.
  }
}

/** 색인 코스 페이지(/course/[region]/[days]) 실제 방문자 LCP·INP·CLS 를 서버로 보낸다(사람만). Renders nothing. */
export function CourseWebVitals() {
  useReportWebVitals(report);
  return null;
}
