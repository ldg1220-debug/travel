"use client";

import { trackFeatureEvent } from "@/lib/trackFeatureEvent";

/** 코스 페이지 명소 옆 "입장권 확인" — Klook 검색 결과로만 가는 제휴 링크. 클릭 시 ticket_click 이벤트. */
export function TicketLink({ url, region, spot, surface = "course", inline = false }: { url: string; region: string; spot: string; surface?: "course" | "planner"; inline?: boolean }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="sponsored nofollow noopener noreferrer"
      onClick={() => trackFeatureEvent("ticket_click", surface, { provider: "klook", region, spot })}
      className={
        inline
          ? // 이름 줄 오른쪽 — 줄 높이는 그대로, 터치 영역은 padding + 음수 margin 으로 확보
            "-my-3 shrink-0 py-3 pl-2 text-[12px] font-medium leading-[20px] text-gh-plum hover:underline dark:text-brand-300"
          : "mt-1 inline-flex min-h-11 items-center text-[12px] font-medium text-gh-plum hover:underline dark:text-brand-300"
      }
    >
      입장권 확인
    </a>
  );
}
