"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import CourseLink from "@/components/CourseLink";
import { FilterChip } from "@/components/ui/gh";

/** 서버 섹션이 만들어 넘기는 카드 데이터(직렬화 가능한 값만). */
export interface PopularCardItem {
  key: string;
  href: string;
  region: string;
  /** 제목 옆 일수 표기(예: "2박3일") */
  dayLabel: string;
  /** 배지용 짧은 일수(예: "2박3일") */
  badgeDays: string;
  scope: "domestic" | "overseas";
  /** 대표 명소 한 줄 — 항상 채워진다 */
  reps: string;
  /** 카드 하단 실질 메타 한 줄(예: "12곳 · 이동 22.9km"). 데이터 없으면 null. */
  meta?: string | null;
  cover: { src: string; credit: string; license: string; spot: string } | null;
}

export interface FeaturedItem extends PopularCardItem {
  label: string;
  title: string;
  subtitle: string;
}

/** 카드 사진 표시 폭: 홈 휴대폰 가로 줄 272px, sm 2열 ≈ 50vw, lg 3열 ≈ 400px. 원본 1600px 대신 맞는 크기를 받게 한다. */
export const POPULAR_COVER_SIZES = "(max-width: 640px) 272px, (max-width: 1024px) 50vw, 400px";

/** 홈 카드 사진 표시 폭: 휴대폰 두 줄 넘기기 208px, sm 2열, lg 4열 ≈ 280px. */
export const HOME_COVER_SIZES = "(max-width: 640px) 208px, (max-width: 1024px) 50vw, 280px";

type Filter = "all" | "overseas" | "domestic";

function CourseCard({ p, small }: { p: PopularCardItem; small?: boolean }) {
  const photoH = small ? "h-[230px] lg:h-[200px]" : "h-[230px] lg:h-[250px]";
  return (
    <CourseLink
      href={p.href}
      className="group flex h-full flex-col overflow-hidden rounded-2xl border border-gh-line bg-white shadow-[var(--gh-shadow-card)] transition hover:shadow-[var(--gh-shadow-popover)] dark:border-slate-800 dark:bg-slate-900"
    >
      <span className="relative block">
        {p.cover ? (
          <Image src={p.cover.src} alt={`${p.region} ${p.cover.spot} 사진`} width={1600} height={900} sizes={POPULAR_COVER_SIZES} quality={60} loading="lazy" className={`${photoH} w-full object-cover`} />
        ) : (
          <span aria-hidden="true" className={`${photoH} flex w-full items-center justify-center bg-[linear-gradient(135deg,#fde6da,#fbf0e4)] text-2xl font-bold text-gh-plum`}>
            {p.region}
          </span>
        )}
        <span className="absolute left-3 top-3 rounded-full bg-white px-3 py-1 text-[12.5px] font-bold text-gh-ink shadow-sm">
          {p.scope === "domestic" ? "국내" : "해외"} · {p.badgeDays}
        </span>
        {/* 사진 크레딧 — 카드 하단 별도 줄 대신 사진 우하단 오버레이(10px). 작가 이름이 긴 도시(하노이)도 잘리지 않게 줄바꿈(최대 2줄). */}
        {p.cover && (
          <span className="absolute bottom-2 right-2 max-w-[78%] rounded bg-black/45 px-1.5 py-0.5 text-right text-[10px] leading-tight text-white/85">
            <span className="line-clamp-2 break-words">
              사진 {p.cover.credit} · {p.cover.license}
            </span>
          </span>
        )}
      </span>
      <span className="flex flex-1 flex-col px-4 pb-4 pt-3.5">
        <span className="text-[22px] font-extrabold leading-tight text-gh-ink dark:text-slate-100">
          {p.region} <span className="text-base font-normal text-gh-muted dark:text-slate-400">{p.dayLabel}</span>
        </span>
        <span className="mt-1.5 block text-[15px] leading-snug text-gh-ink-2 dark:text-slate-300">{p.reps}</span>
        <span className="mt-auto flex items-end justify-between gap-3 pt-3.5">
          <span className="text-[12px] leading-tight text-gh-muted dark:text-slate-400">{p.meta ?? ""}</span>
          <span className="shrink-0 text-[14px] font-bold text-gh-plum dark:text-brand-300">코스 보기 →</span>
        </span>
      </span>
    </CourseLink>
  );
}

/**
 * 홈 A안 카드(2026-12-29) — 테두리 없는 4:3 사진 아래 도시·일수·대표 명소·곳 수. 사진 출처는 섹션 맨 아래에 모아 적는다.
 * 첫 화면에 바로 보이는 첫 카드는 우선 불러온다(LCP).
 */
function HomeCourseCard({ p, first }: { p: PopularCardItem; first: boolean }) {
  return (
    <CourseLink href={p.href} className="gh-focus group block min-w-0 rounded-2xl">
      <span className="block aspect-[4/3] overflow-hidden rounded-2xl bg-gh-cream-deep dark:bg-slate-800">
        {p.cover ? (
          <Image
            src={p.cover.src}
            alt={`${p.region} ${p.cover.spot} 사진`}
            width={1600}
            height={900}
            sizes={HOME_COVER_SIZES}
            quality={60}
            loading={first ? "eager" : "lazy"}
            fetchPriority={first ? "high" : "auto"}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
        ) : (
          <span aria-hidden="true" className="flex h-full w-full items-center justify-center text-2xl font-bold text-gh-plum">
            {p.region}
          </span>
        )}
      </span>
      <span className="mt-2.5 block text-[18px] font-extrabold leading-tight text-gh-ink lg:text-[19px] dark:text-slate-100">
        {p.region} <span className="ml-0.5 text-[14px] font-medium text-gh-muted lg:text-[15px] dark:text-slate-400">{p.dayLabel}</span>
      </span>
      <span className="mt-1 block truncate text-[14px] text-gh-ink-2 dark:text-slate-300">{p.reps}</span>
      {p.meta && <span className="mt-0.5 block text-[13px] text-gh-muted dark:text-slate-400">{p.meta}</span>}
    </CourseLink>
  );
}

const rowClass = (embedded: boolean, mobileCarousel: boolean) =>
  embedded
    ? // 홈: 휴대폰은 두 줄을 옆으로 넘기기(화면 오른쪽 끝까지), sm 2열, lg 4열.
      "col-span-full -mr-4 grid snap-x snap-mandatory auto-cols-[208px] grid-flow-col grid-rows-2 gap-x-3 gap-y-5 overflow-x-auto pb-2 pr-4 sm:mr-0 sm:auto-cols-auto sm:grid-flow-row sm:grid-cols-2 sm:grid-rows-none sm:gap-x-5 sm:gap-y-7 sm:overflow-visible sm:pb-0 sm:pr-0 lg:grid-cols-4"
    : // /discover 전용(2026-12-26 C1): md 미만(휴대폰)에서만 가로 스냅 한 줄, md 이상은 기존 그리드 그대로.
      mobileCarousel
      ? "flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2 md:grid md:grid-cols-2 md:gap-6 md:overflow-visible md:pb-0"
      : "grid grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-6";
const itemClass = (embedded: boolean, mobileCarousel: boolean) =>
  embedded ? "min-w-0 snap-start" : mobileCarousel ? "w-[272px] shrink-0 snap-start md:w-auto" : "";

/** 시안 A — 거르기 칩 + 카드 목록. 카드 링크는 처음 HTML 에 모두 있고, 거르기는 hidden 으로 보이기만 바꾼다. */
export function PopularCourseGrid({ items, embedded, mobileCarousel = false }: { items: PopularCardItem[]; embedded: boolean; /** /discover 처럼 비embedded 위치에서 휴대폰(md 미만)만 가로 스냅 한 줄로 보일 때. 홈(embedded)·/course 는 기본값(false) 그대로. */ mobileCarousel?: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const rowRef = useRef<HTMLUListElement>(null);
  // 거르기로 카드가 줄어도 가로 스냅 줄이 보던 위치에 남지 않게 맨 앞 카드로 되돌린다(2026-12-26 후속).
  // 가로 스크롤은 휴대폰(홈 embedded·/discover mobileCarousel)에만 있고, PC 그리드에서는 overflow 가 없어 scrollLeft 가 늘 0 이라 영향 없다.
  const pickFilter = (id: Filter) => {
    setFilter(id);
    if (rowRef.current) rowRef.current.scrollLeft = 0;
  };
  const overseas = items.filter((i) => i.scope === "overseas").length;
  const domestic = items.length - overseas;
  const tabs: { id: Filter; label: string }[] = [
    { id: "all", label: `전체 ${items.length}` },
    { id: "overseas", label: `해외 ${overseas}` },
    { id: "domestic", label: `국내 ${domestic}` },
  ];
  return (
    <>
      <div role="group" aria-label="코스 거르기" className={embedded ? "col-span-2 row-start-2 flex flex-wrap gap-2 lg:col-span-1 lg:col-start-2 lg:row-start-1" : "mt-4 flex flex-wrap gap-2"}>
        {tabs.map((t) => (
          <FilterChip key={t.id} selected={filter === t.id} className={embedded ? "rounded-xl" : undefined} onClick={() => pickFilter(t.id)}>
            {t.label}
          </FilterChip>
        ))}
      </div>
      <ul ref={rowRef} className={embedded ? rowClass(embedded, mobileCarousel) : `mt-4 lg:grid-cols-3 ${rowClass(embedded, mobileCarousel)}`}>
        {items.map((p, i) => (
          <li key={p.key} className={`${itemClass(embedded, mobileCarousel)} ${filter === "all" || filter === p.scope ? "" : "hidden"}`}>
            {embedded ? <HomeCourseCard p={p} first={i === 0} /> : <CourseCard p={p} />}
          </li>
        ))}
      </ul>
    </>
  );
}

/** 시안 B — 설정으로 켠 대표 코스를 크게(PC 2열×2행), 다음 2개는 오른쪽, 나머지는 아래 4열. 휴대폰은 대표 카드 → 가로 넘기기 줄. */
export function FeaturedLayout({ featured, items, embedded }: { featured: FeaturedItem; items: PopularCardItem[]; embedded: boolean }) {
  const title = featured.title || `${featured.region} ${featured.dayLabel}`;
  return (
    <div className="col-span-full mt-4 flex min-w-0 flex-col gap-5 lg:grid lg:grid-cols-12 lg:gap-6">
      <div className="lg:col-span-8 lg:row-span-2">
        <CourseLink href={featured.href} className="group relative block min-h-[420px] overflow-hidden rounded-2xl bg-gh-ink shadow-[var(--gh-shadow-card)] lg:h-full lg:min-h-[520px]">
          {featured.cover && (
            <Image src={featured.cover.src} alt={`${featured.region} ${featured.cover.spot} 사진`} fill sizes="(max-width: 1024px) 100vw, 800px" quality={60} loading="lazy" className="object-cover" />
          )}
          {featured.cover && (
            <span className="absolute right-3 top-3 max-w-[70%] rounded bg-black/45 px-1.5 py-0.5 text-right text-[10px] leading-tight text-white/85">
              <span className="line-clamp-2 break-words">
                사진 {featured.cover.credit} · {featured.cover.license}
              </span>
            </span>
          )}
          <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" aria-hidden="true" />
          <span className="absolute inset-x-0 bottom-0 flex flex-col items-start gap-3 p-5 lg:p-8">
            {featured.label && <span className="rounded-full bg-white px-3 py-1 text-[12.5px] font-bold text-gh-ink">{featured.label}</span>}
            <span className="text-[28px] font-extrabold leading-tight text-white lg:text-[42px]">{title}</span>
            {featured.subtitle && <span className="text-[15px] text-white lg:text-[17px]">{featured.subtitle}</span>}
            <span className="inline-flex h-12 items-center rounded-full bg-[image:var(--sunset-gradient-strong)] px-6 text-[15px] font-bold text-white">이 코스로 일정 만들기</span>
          </span>
        </CourseLink>
      </div>
      <ul className={`lg:contents ${embedded ? "flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2 lg:overflow-visible" : "grid grid-cols-1 gap-5 sm:grid-cols-2"}`}>
        {items.map((p, i) => (
          <li key={p.key} className={`${embedded ? "w-[272px] shrink-0 snap-start sm:w-[320px] lg:w-auto" : ""} ${i < 2 ? "lg:col-span-4" : "lg:col-span-3"}`}>
            <CourseCard p={p} small={i >= 2} />
          </li>
        ))}
      </ul>
    </div>
  );
}
