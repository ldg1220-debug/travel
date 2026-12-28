import type { ReactNode } from "react";

/**
 * 홈 히어로 레이아웃 공통부 — 마운트 전 자리표시자와 마운트 뒤 상태(new/returning/active)가
 * 같은 h1(두 줄 높이 확보) · 같은 문단 최소 높이 · 같은 버튼 줄 높이를 갖게 해 CLS(레이아웃 밀림)를 막는다.
 * (작업지시서 2026-11-30 home-cls · 2026-12-08 Golden Hour Editorial 리디자인 1단계)
 */
export const HERO_H1_CLASS =
  "min-h-[2.36em] break-keep text-[32px] font-extrabold leading-[1.18] tracking-[-0.035em] text-gh-ink sm:text-[42px] lg:text-[52px] dark:text-slate-50";
// 설명 문단은 한 줄 높이를 최소로 확보.
export const HERO_P_CLASS =
  "min-h-[24px] break-keep text-[15px] leading-[1.6] text-gh-ink-2 lg:min-h-[28px] lg:text-[17px] dark:text-slate-300";
export const HERO_BUTTON_ROW_CLASS = "mt-3 flex flex-wrap items-center gap-x-5 gap-y-2";
// 버튼 한 줄 = min-h-12(48px).
export const HERO_BUTTON_PLACEHOLDER_CLASS = "mt-3 min-h-12";

/** 주 버튼(노을 그라데이션, 화면에서 한 곳에만) · 보조 버튼(밑줄 글자). 둘 다 터치 높이 48px. */
export const HERO_PRIMARY_BTN_CLASS =
  "gh-focus inline-flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-[14px] bg-[image:var(--sunset-gradient-strong)] px-6 text-[15px] font-bold text-white transition hover:brightness-110 sm:flex-none lg:text-base";
export const HERO_SECONDARY_BTN_CLASS =
  "gh-focus inline-flex min-h-12 items-center rounded-lg text-[15px] font-bold text-gh-ink underline decoration-[#cdbfb0] underline-offset-[5px] hover:decoration-gh-ink lg:text-base dark:text-slate-100 dark:decoration-slate-500";

/**
 * 히어로 틀(홈 A안 "코스 먼저", 2026-12-29) — PC 는 왼쪽 제목·오른쪽 설명+검색+버튼, 휴대폰은 위에서 아래로.
 * 모든 상태가 이 틀 하나를 써서, 마운트 뒤에 버튼만 채워지고 자리는 바뀌지 않는다.
 */
export function HeroFrame({ title, lead, search, buttons }: { title: ReactNode; lead: ReactNode; search?: ReactNode; buttons?: ReactNode }) {
  return (
    <section className="mb-7 lg:mb-9 lg:grid lg:grid-cols-[minmax(0,1fr)_500px] lg:items-start lg:gap-x-14">
      <h1 className={HERO_H1_CLASS}>{title}</h1>
      <div className="mt-2.5 min-w-0 lg:mt-0">
        <p className={HERO_P_CLASS}>{lead}</p>
        {search}
        {buttons ? <div className={HERO_BUTTON_ROW_CLASS}>{buttons}</div> : <div aria-hidden="true" data-hero-buttons-placeholder className={HERO_BUTTON_PLACEHOLDER_CLASS} />}
      </div>
    </section>
  );
}

/** 처음 온 방문자·자리표시자 공통 제목. 도시 수는 서버가 센 실제 값만 쓰고, 셀 수 없으면(0) 숫자를 빼고 쓴다. */
export function newVisitorTitle(cityCount?: number): ReactNode {
  return (
    <>
      {cityCount && cityCount > 0 ? `${cityCount}개 도시 여행 코스,` : "도시별 여행 코스,"}
      <br />
      고르면 일정이 됩니다
    </>
  );
}
export const HERO_LEAD = "이동 순서까지 짜 둔 코스를 골라 내 일정에 담으세요.";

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

/** 후기 섹션: 불러오는 중(null)·0건은 자리를 차지하지 않는다. */
export function shouldRenderLatestFeed(posts: readonly unknown[] | null): boolean {
  return posts !== null && posts.length > 0;
}
