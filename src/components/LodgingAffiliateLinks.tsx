"use client";

import type { BookingProvider } from "@/lib/affiliates";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import { AffiliateDisclosureNote } from "@/components/AffiliateDisclosureNote";

/**
 * 코스 페이지 하단 "이 지역 숙소 보기" — 작업지시서 2026-10-30 "숙소 제휴 링크" §1③. 특정 호텔이 아니라 각 사의 검색 결과 페이지로만 보낸다(추천 아님).
 * 제휴 링크(rel="sponsored")가 하나라도 있을 때만 렌더하고, 제휴 고지 1줄과 클릭 이벤트(lodging_click)를 붙인다.
 */
export function LodgingAffiliateLinks({
  region,
  providers,
  surface = "course",
  title,
  theme,
  placement,
  className = "mt-8 border-t border-slate-100 pt-4 dark:border-slate-800",
}: {
  region: string;
  providers: BookingProvider[];
  surface?: "course" | "planner";
  /** 제목 덮어쓰기 — 기본 "{지역} 숙소 보기". */
  title?: string;
  /** AI 코스 테마(예: "hocance") — 주면 lodging_click 이벤트에 theme 으로 함께 남긴다. */
  theme?: string;
  /** 노출 위치 구분 — "refreshing"(저장본 없는 안내 화면)이면 lodging_click 에 placement 로 남긴다. 없으면 정상 본문. */
  placement?: "refreshing";
  className?: string;
}) {
  if (!providers.some((p) => p.isAffiliate)) return null;
  return (
    <section aria-label={`${region} 숙소 보기`} className={className}>
      <p className="mb-1 text-[13px] font-semibold text-slate-700 dark:text-slate-200">{title ?? `${region} 숙소 보기`}</p>
      <AffiliateDisclosureNote className="mb-2 text-[11px] text-slate-500" />
      <ul className="flex flex-wrap gap-2">
        {providers.map((p) => (
          <li key={p.key}>
            <a
              href={p.url}
              target="_blank"
              rel={p.isAffiliate ? "sponsored nofollow noreferrer" : "nofollow noreferrer"} // 네이버는 제휴가 아니므로 sponsored 를 달지 않는다
              onClick={() => trackFeatureEvent("lodging_click", surface, { provider: p.key, region, day: null, hasDates: false, ...(theme ? { theme } : {}), ...(placement ? { placement } : {}) })}
              style={{ borderColor: `${p.brand}55` }}
              className="inline-flex min-h-11 items-center rounded-full border bg-white px-3.5 text-[12.5px] font-semibold text-[#c2410c] hover:bg-slate-50 dark:bg-slate-900 dark:text-orange-300"
            >
              {p.label}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
