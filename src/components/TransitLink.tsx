"use client";

import { trackFeatureEvent } from "@/lib/trackFeatureEvent";

/** 코스 페이지 차량 폴백 구간 옆 "대중교통 경로 보기" — Google Maps 대중교통 길찾기(새 창, 무료 URL). 클릭 시 transit_link_click. */
export function TransitLink({ url, region, days }: { url: string; region: string; days: number }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener nofollow"
      onClick={() => trackFeatureEvent("transit_link_click", "course", { region, days })}
      className="inline-flex min-h-11 items-center text-[12px] font-medium text-brand-700 hover:underline"
    >
      대중교통 경로 보기 ↗<span className="sr-only"> (새 창)</span>
    </a>
  );
}
