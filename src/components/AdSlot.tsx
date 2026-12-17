"use client";

import { useEffect } from "react";
import { adsenseClientId, adsenseSlot, type AdSlotKind } from "@/lib/adsense";

/**
 * 애드센스 광고 1칸 — 작업지시서(2026-12-14, "트레쥴 수익화·SEO 점검") 초안.
 *
 * - env(NEXT_PUBLIC_ADSENSE_CLIENT·_SLOT_*)가 비어 있으면 **아무것도 렌더하지
 *   않는다**(승인 전 배포 안전).
 * - 광고 스크립트는 첫 슬롯이 마운트될 때 한 번만 head 에 꽂는다(id 로 중복
 *   방지). 루트 레이아웃에 걸지 않는 이유: 앱 화면(계획·MY·메시지)은 광고가
 *   없는 편이 좋고, 광고가 있는 페이지만 스크립트를 받게 하려는 것.
 * - AdSense 는 <ins class="adsbygoogle"> 마다 push({}) 를 요구한다. 스크립트가
 *   아직 로드 전이면 큐에 쌓였다가 로드 시 일괄 처리된다(공식 동작).
 *
 * 접근성: 광고 영역은 <aside aria-label="광고"> 로 감싸 본문과 구분한다.
 * 광고가 안 뜨는 경우(승인 전·광고 차단·재고 없음)에도 빈 회색 박스를 남기지
 * 않도록 min-height 를 주지 않는다 — 레이아웃 점프(CLS)보다 빈 공간이 낫다.
 */
const SCRIPT_ID = "adsbygoogle-js";

function ensureAdsenseScript(client: string) {
  if (typeof document === "undefined") return;
  if (document.getElementById(SCRIPT_ID)) return;
  const s = document.createElement("script");
  s.id = SCRIPT_ID;
  s.async = true;
  s.crossOrigin = "anonymous";
  s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
  document.head.appendChild(s);
}

export function AdSlot({
  kind = "inline",
  className = "mt-6",
}: {
  kind?: AdSlotKind;
  className?: string;
}) {
  const client = adsenseClientId();
  const slot = adsenseSlot(kind);

  useEffect(() => {
    if (!client || !slot) return;
    ensureAdsenseScript(client);
    try {
      const w = window as unknown as { adsbygoogle?: unknown[] };
      w.adsbygoogle = w.adsbygoogle || [];
      w.adsbygoogle.push({});
    } catch {
      // 광고 스크립트가 차단된 환경(확장 프로그램 등)에서 페이지를 막지 않는다.
    }
  }, [client, slot]);

  if (!client || !slot) return null;

  return (
    <aside aria-label="광고" className={className}>
      <ins
        className="adsbygoogle"
        style={{ display: "block" }}
        data-ad-client={client}
        data-ad-slot={slot}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </aside>
  );
}
