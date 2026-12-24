"use client";

import { coupangGearLinks, type GearLink } from "@/lib/coupangPartners";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";

/**
 * "여행 준비물" 제휴 칩(쿠팡 파트너스) — 작업지시서 2026-12-14_coupang-gear-slot.
 * env(NEXT_PUBLIC_COUPANG_GEAR_LINKS)가 비면 아무 노드도 그리지 않는다(여백·구분선 포함).
 * 상품명·링크는 전부 env 에서 온다. 클릭은 gear_click 이벤트로 집계.
 */
export function TravelGearLinks({
  region,
  surface = "course",
  className = "mt-4",
  links = coupangGearLinks(),
}: {
  region: string;
  surface?: "course" | "planner";
  className?: string;
  links?: GearLink[];
}) {
  if (links.length === 0) return null;
  return (
    <section aria-label="여행 준비물" className={className}>
      <p className="mb-1 text-[13px] font-semibold text-gh-ink-2 dark:text-slate-200">여행 준비물</p>
      <p className="mb-2 text-[11px] text-gh-muted">이 링크는 제휴 링크이며, 구매 시 트레쥴에 수수료가 지급될 수 있어요. 가격·재고는 구매처에서 확인하세요.</p>
      <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {links.map((p) => (
          <li key={`${p.kind}-${p.url}`} className="shrink-0">
            <a
              href={p.url}
              target="_blank"
              rel="sponsored nofollow noopener"
              onClick={() => trackFeatureEvent("gear_click", surface, { provider: "coupang", kind: p.kind, region })}
              className="inline-flex min-h-11 items-center whitespace-nowrap rounded-full border border-gh-line bg-white px-3.5 text-[12.5px] font-semibold text-gh-ink-2 hover:bg-gh-cream-deep dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
            >
              {p.label}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
