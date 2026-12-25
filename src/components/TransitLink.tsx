"use client";

import { trackFeatureEvent } from "@/lib/trackFeatureEvent";

/** 코스 페이지 차량 폴백 구간 이동 줄 안의 "대중교통 경로" — Google Maps 대중교통 길찾기(새 창, 무료 URL). 클릭 시 transit_link_click. */
export function TransitLink({ url, region, days }: { url: string; region: string; days: number }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener nofollow"
      onClick={() => trackFeatureEvent("transit_link_click", "course", { region, days })}
      className="text-[12px] font-medium text-gh-plum hover:underline dark:text-brand-300"
    >
      대중교통 경로 ↗<span className="sr-only"> (새 창)</span>
    </a>
  );
}
