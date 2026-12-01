"use client";

import { useEffect } from "react";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import { isRobotVisit } from "@/lib/robotVisit";
import { getOrCreateVisitorId } from "@/lib/visitorId";
import { classifyLanding, classifyVisitSource } from "@/lib/visitSource";

const DAY_KEY = "travel-site-visit-day-v1";

/**
 * 사람 방문(로봇 제외) 기록 — 탭 세션당 하루 1회 `site_visit` 이벤트를 남긴다(로그인 무관).
 * 자동 브라우저(navigator.webdriver·로봇 UA)는 보내지 않고, 서버도 같은 판정으로 다시 거른다.
 * 유입 경로·첫 화면은 분류 결과만 보낸다(referrer 원문·전체 URL 은 보내지 않는다). Renders nothing.
 */
export function SiteVisitPing() {
  useEffect(() => {
    try {
      if (isRobotVisit(navigator.userAgent, navigator.webdriver === true)) return;
      const today = new Date().toISOString().slice(0, 10);
      if (window.sessionStorage.getItem(DAY_KEY) === today) return;
      window.sessionStorage.setItem(DAY_KEY, today);
      let referrerHost = "";
      try {
        referrerHost = document.referrer ? new URL(document.referrer).hostname : "";
      } catch {
        referrerHost = "";
      }
      const source = classifyVisitSource({
        utmSource: new URLSearchParams(window.location.search).get("utm_source"),
        referrerHost,
        ownHost: window.location.hostname,
      });
      const vid = getOrCreateVisitorId();
      trackFeatureEvent("site_visit", undefined, {
        source,
        landing: classifyLanding(window.location.pathname),
        ...(vid ? { vid } : {}),
      });
    } catch {
      // 계측은 부가 기능 — 실패해도 무시.
    }
  }, []);

  return null;
}
