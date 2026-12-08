import type { ReactNode } from "react";

/**
 * 홈 히어로 레이아웃 공통부 — 마운트 전 자리표시자와 마운트 뒤 상태(new/returning/active)가
 * 같은 h1(두 줄 높이 확보) · 같은 문단 최소 높이 · 같은 버튼 줄 높이를 갖게 해 CLS(레이아웃 밀림)를 막는다.
 * (작업지시서 2026-11-30 home-cls · 2026-12-08 Golden Hour Editorial 리디자인 1단계)
 */
export const HERO_H1_CLASS =
  "min-h-[2.24em] text-[32px] font-extrabold leading-[1.12] tracking-[-0.04em] text-gh-ink sm:text-5xl lg:text-[60px] dark:text-slate-50";
// 설명 문단은 모바일 2줄(14px×1.6) · 데스크톱 2줄(16px×1.65) 높이를 최소로 확보.
export const HERO_P_CLASS =
  "mt-4 min-h-[45px] max-w-[34rem] text-[14px] leading-[1.6] text-gh-ink-2 sm:min-h-[53px] sm:text-base sm:leading-[1.65] dark:text-slate-300";
export const HERO_BUTTON_ROW_CLASS = "mt-5 flex flex-wrap gap-2.5";
// 버튼 한 줄 = min-h-12(48px).
export const HERO_BUTTON_PLACEHOLDER_CLASS = "mt-5 min-h-12";

/** 주 버튼(노을 그라데이션, 흰 글자 대비 4.7:1+) · 보조 버튼(흰 바탕 테두리). */
export const HERO_PRIMARY_BTN_CLASS =
  "inline-flex min-h-12 items-center gap-1.5 rounded-full bg-[image:var(--sunset-gradient-strong)] px-5 text-[15px] font-bold text-white shadow-[0_16px_36px_-14px_rgba(240,80,110,0.55)] transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gh-plum motion-reduce:transition-none motion-reduce:hover:translate-y-0";
export const HERO_SECONDARY_BTN_CLASS =
  "inline-flex min-h-12 items-center gap-1.5 rounded-full border border-gh-line bg-white px-5 text-[15px] font-bold text-gh-ink transition-colors hover:border-gh-ink/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gh-plum dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100";

export function HeroText({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <>
      <h1 className={HERO_H1_CLASS}>{title}</h1>
      <p className={HERO_P_CLASS}>{children}</p>
    </>
  );
}

/** 처음 온 방문자·자리표시자 공통 문구 — 두 상태가 같은 글자라 마운트 뒤에도 높이가 바뀌지 않는다. */
export function NewVisitorHeroText({ nickname }: { nickname?: string | null }) {
  return (
    <HeroText
      title={
        <>
          설렘은 짜고,
          <br />
          <span className="text-sunset">여행</span>은 떠나세요.
        </>
      }
    >
      {nickname ? `${nickname}님, ` : ""}관광지부터 맛집·카페까지 지도 위에서 하루 동선을 완성하세요. 트레쥴이 다니기 편한 순서로 정리해드려요.
    </HeroText>
  );
}

/** SSR·마운트 전 자리표시자 — 처음 온 방문자 문구와 같고, 버튼 줄 높이만큼 빈 자리를 둔다. */
export function HeroPlaceholder({ nickname }: { nickname?: string | null }) {
  return (
    <>
      <NewVisitorHeroText nickname={nickname} />
      <div aria-hidden="true" data-hero-buttons-placeholder className={HERO_BUTTON_PLACEHOLDER_CLASS} />
    </>
  );
}

/** 후기 섹션: 불러오는 중(null)·0건은 자리를 차지하지 않는다. */
export function shouldRenderLatestFeed(posts: readonly unknown[] | null): boolean {
  return posts !== null && posts.length > 0;
}
