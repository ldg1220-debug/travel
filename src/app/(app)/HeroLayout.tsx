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

/**
 * 처음 온 방문자 히어로 카피 2안(작업지시서 2026-12-14 home-value-copy). 사실만: 이동 시간·거리 계산, 일자별 동선, 항공·숙소·eSIM 연계.
 * 주안(main)을 쓰고, 대안(alt)은 대표가 고를 수 있게 같은 모양으로 남겨 둔다. 고르려면 HERO_COPY_VARIANT 만 바꾼다.
 */
export const HERO_COPY = {
  main: {
    line1: "하루 동선까지",
    before: "짜 주는 ",
    accent: "여행 지도",
    after: "",
    body: "명소·맛집·카페를 담으면 이동 시간과 거리를 계산해 다니기 편한 순서로 일자별 일정을 만들어 드려요. 항공 최저가와 숙소·eSIM까지 같은 화면에서 이어집니다.",
  },
  alt: {
    line1: "담기만 하세요,",
    before: "",
    accent: "동선",
    after: "은 트레쥴이.",
    body: "여행지와 일수를 고르면 관광지·맛집·카페를 하루 동선으로 묶어 지도와 타임라인에 보여 드려요. 이동 시간·거리 계산부터 항공·숙소·eSIM 연결까지 한 화면에서 이어집니다.",
  },
} as const;
export const HERO_COPY_VARIANT: keyof typeof HERO_COPY = "main";

/** 처음 온 방문자·자리표시자 공통 문구 — 두 상태가 같은 글자라 마운트 뒤에도 높이가 바뀌지 않는다. */
export function NewVisitorHeroText({ nickname }: { nickname?: string | null }) {
  const c = HERO_COPY[HERO_COPY_VARIANT];
  return (
    <HeroText
      title={
        <>
          {c.line1}
          <br />
          {c.before}
          <span className="text-sunset">{c.accent}</span>
          {c.after}
        </>
      }
    >
      {nickname ? `${nickname}님, ` : ""}
      {c.body}
    </HeroText>
  );
}

/** 히어로 통계 띠의 "트레쥴 방식" 3개 — 숫자 대신 방식으로. */
export const HERO_METHOD_POINTS = ["지도+타임라인 한 화면", "이동 시간·거리 계산", "항공·숙소·eSIM 연계"] as const;

/** 홈 후기: 같은 작성자 글은 1건까지만(작성자별 1건, 남는 자리는 다른 작성자 글). 최신순 입력을 그대로 유지한다. */
export function pickLatestFeedPosts<T extends { authorId: number }>(posts: readonly T[], max: number): { picked: T[]; authorCount: number } {
  const seen = new Set<number>();
  const picked: T[] = [];
  for (const p of posts) {
    if (seen.has(p.authorId)) continue;
    seen.add(p.authorId);
    if (picked.length < max) picked.push(p);
  }
  return { picked, authorCount: seen.size };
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
