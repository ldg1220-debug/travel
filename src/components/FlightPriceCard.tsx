"use client";

import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import type { FlightCard } from "@/lib/server/flightPrices";

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** "항공권 최저가(참고)" 1줄 카드 — 코스 페이지·계획 화면 공용. 가격 데이터가 있을 때만 렌더한다(호출부가 card 를 null 로 두면 숨김). */
export function FlightPriceCard({ card, region, days, surface, className = "mt-6 border-t border-slate-100 pt-4 dark:border-slate-800" }: { card: FlightCard | null; region: string; days?: number; surface: "course" | "planner"; className?: string }) {
  if (!card) return null;
  const dates = card.returnDate ? `${md(card.departDate)}~${md(card.returnDate)}` : md(card.departDate);
  const route = card.transfers === 0 ? "직항" : `경유 ${card.transfers}회`;
  return (
    <section aria-label="항공권 최저가(참고)" className={className}>
      <p className="mb-1 text-[13px] font-semibold text-slate-700 dark:text-slate-200">항공권 최저가(참고)</p>
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-[12.5px] text-slate-600 dark:text-slate-300">
          {card.fromLabel} → {card.city} {card.returnDate ? "왕복" : "편도"} <strong className="text-slate-900 dark:text-slate-100">{card.price.toLocaleString("ko-KR")}원~</strong> · {dates} · {route}
          {card.daysAgo != null && ` · ${card.daysAgo === 0 ? "오늘" : `${card.daysAgo}일 전`} 검색 기준`}
          <span className="block text-[11px] text-slate-500">참고 가격 · 실제 가격은 예매 화면에서 확인 · 제휴 링크로 수수료가 지급될 수 있어요.</span>
        </p>
        <a
          href={card.url}
          target="_blank"
          rel="sponsored nofollow noopener noreferrer"
          onClick={() => trackFeatureEvent("flight_click", surface, { provider: card.provider, region, days: days ?? null })}
          className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-brand-700/40 bg-white px-3.5 text-[12.5px] font-semibold text-brand-700 hover:bg-slate-50 dark:bg-slate-900"
        >
          항공권 검색
        </a>
      </div>
    </section>
  );
}
