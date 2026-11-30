import type { ReactNode } from "react";

/**
 * 홈 히어로 레이아웃 공통부 — 마운트 전 자리표시자와 마운트 뒤 상태(new/returning/active)가
 * 같은 max-w · 같은 문단 최소 높이 · 같은 버튼 줄 높이를 갖게 해 CLS(레이아웃 밀림)를 막는다.
 * (작업지시서 2026-11-30 home-cls)
 */
export const HERO_H1_CLASS = "max-w-[80%] text-2xl font-bold tracking-tight text-slate-900 sm:max-w-[45%] sm:text-3xl";
// 설명 문단은 모바일 2줄(13px×1.5) · 데스크톱 2줄(20px) 높이를 최소로 확보.
export const HERO_P_CLASS =
  "mt-1 min-h-[39px] max-w-[80%] text-[13px] text-slate-800 sm:min-h-10 sm:max-w-[45%] sm:text-sm";
export const HERO_BUTTON_ROW_CLASS = "mt-3 flex flex-wrap gap-2";
// 버튼 한 줄 = min-h-11(44px).
export const HERO_BUTTON_PLACEHOLDER_CLASS = "mt-3 min-h-11";

export function HeroText({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <>
      <h1 className={HERO_H1_CLASS}>{title}</h1>
      <p className={HERO_P_CLASS}>{children}</p>
    </>
  );
}

/** SSR·마운트 전 자리표시자 — 상태와 무관하게 항상 동일, 버튼 줄 높이만큼 빈 자리를 둔다. */
export function HeroPlaceholder({ nickname }: { nickname?: string | null }) {
  return (
    <>
      <HeroText title={nickname ? `안녕하세요, ${nickname}님` : "안녕하세요"}>오늘은 어디로 떠나볼까요?</HeroText>
      <div aria-hidden="true" data-hero-buttons-placeholder className={HERO_BUTTON_PLACEHOLDER_CLASS} />
    </>
  );
}

/** 후기 섹션: 불러오는 중(null)·0건은 자리를 차지하지 않는다. */
export function shouldRenderLatestFeed(posts: readonly unknown[] | null): boolean {
  return posts !== null && posts.length > 0;
}
