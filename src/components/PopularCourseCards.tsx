"use client";

import { useState } from "react";
import Image from "next/image";
import CourseLink from "@/components/CourseLink";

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
  cover: { src: string; credit: string; license: string; spot: string } | null;
}

export interface FeaturedItem extends PopularCardItem {
  label: string;
  title: string;
  subtitle: string;
}

/** 카드 사진 표시 폭: 홈 휴대폰 가로 줄 272px, sm 2열 ≈ 50vw, lg 3열 ≈ 400px. 원본 1600px 대신 맞는 크기를 받게 한다. */
export const POPULAR_COVER_SIZES = "(max-width: 640px) 272px, (max-width: 1024px) 50vw, 400px";

type Filter = "all" | "overseas" | "domestic";

function CourseCard({ p, small }: { p: PopularCardItem; small?: boolean }) {
  const photoH = small ? "h-[230px] lg:h-[200px]" : "h-[230px] lg:h-[250px]";
  return (
    <CourseLink
      href={p.href}
      className="group flex h-full flex-col overflow-hidden rounded-[20px] border border-slate-200 bg-white shadow-sm transition hover:shadow-md dark:border-slate-700 dark:bg-slate-900"
    >
      <span className="relative block">
        {p.cover ? (
          <Image src={p.cover.src} alt={`${p.region} ${p.cover.spot} 사진`} width={1600} height={900} sizes={POPULAR_COVER_SIZES} quality={60} loading="lazy" className={`${photoH} w-full object-cover`} />
        ) : (
          <span aria-hidden="true" className={`${photoH} flex w-full items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 text-2xl font-bold text-brand-700 dark:from-slate-800 dark:to-slate-900 dark:text-brand-400`}>
            {p.region}
          </span>
        )}
        <span className="absolute left-3 top-3 rounded-full bg-white px-3 py-1 text-[12.5px] font-bold text-slate-800 shadow-sm">
          {p.scope === "domestic" ? "국내" : "해외"} · {p.badgeDays}
        </span>
      </span>
      <span className="flex flex-1 flex-col px-4 pb-4 pt-3.5">
        <span className="text-[22px] font-extrabold leading-tight text-slate-900 dark:text-slate-100">
          {p.region} <span className="text-base font-normal text-slate-500 dark:text-slate-400">{p.dayLabel}</span>
        </span>
        <span className="mt-1.5 block text-[15px] leading-snug text-slate-700 dark:text-slate-300">{p.reps}</span>
        <span className="mt-auto flex items-end justify-between gap-3 pt-3.5">
          <span className="text-[11.5px] leading-tight text-slate-600 dark:text-slate-400">{p.cover ? `사진 ${p.cover.credit} · ${p.cover.license}` : ""}</span>
          <span className="shrink-0 text-[14px] font-bold text-brand-700 dark:text-brand-400">코스 보기 →</span>
        </span>
      </span>
    </CourseLink>
  );
}

const rowClass = (embedded: boolean) =>
  embedded
    ? "flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2 sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-visible sm:pb-0"
    : "grid grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-6";
const itemClass = (embedded: boolean) => (embedded ? "w-[272px] shrink-0 snap-start sm:w-auto" : "");

/** 시안 A — 거르기 버튼 + 카드 목록. 12개 링크는 처음 HTML 에 모두 있고, 거르기는 hidden 으로 보이기만 바꾼다. */
export function PopularCourseGrid({ items, embedded }: { items: PopularCardItem[]; embedded: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const overseas = items.filter((i) => i.scope === "overseas").length;
  const domestic = items.length - overseas;
  const tabs: { id: Filter; label: string }[] = [
    { id: "all", label: `전체 ${items.length}` },
    { id: "overseas", label: `해외 ${overseas}` },
    { id: "domestic", label: `국내 ${domestic}` },
  ];
  return (
    <>
      <div role="group" aria-label="코스 거르기" className="mt-4 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={filter === t.id}
            onClick={() => setFilter(t.id)}
            className={`min-h-11 rounded-full border px-4 text-[14px] font-semibold ${
              filter === t.id
                ? "border-brand-700 bg-brand-700 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <ul className={`mt-4 lg:grid-cols-3 ${rowClass(embedded)}`}>
        {items.map((p) => (
          <li key={p.key} className={`${itemClass(embedded)} ${filter === "all" || filter === p.scope ? "" : "hidden"}`}>
            <CourseCard p={p} />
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
    <div className="mt-4 flex flex-col gap-5 lg:grid lg:grid-cols-12 lg:gap-6">
      <div className="lg:col-span-8 lg:row-span-2">
        <CourseLink href={featured.href} className="group relative block min-h-[420px] overflow-hidden rounded-[20px] bg-slate-800 shadow-sm lg:h-full lg:min-h-[520px]">
          {featured.cover && (
            <Image src={featured.cover.src} alt={`${featured.region} ${featured.cover.spot} 사진`} fill sizes="(max-width: 1024px) 100vw, 800px" quality={60} loading="lazy" className="object-cover" />
          )}
          <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" aria-hidden="true" />
          <span className="absolute inset-x-0 bottom-0 flex flex-col items-start gap-3 p-5 lg:p-8">
            {featured.label && <span className="rounded-full bg-white px-3 py-1 text-[12.5px] font-bold text-slate-800">{featured.label}</span>}
            <span className="text-[28px] font-extrabold leading-tight text-white lg:text-[42px]">{title}</span>
            {featured.subtitle && <span className="text-[15px] text-white lg:text-[17px]">{featured.subtitle}</span>}
            <span className="inline-flex h-12 items-center rounded-xl bg-brand-600 px-6 text-[15px] font-bold text-white">이 코스로 일정 만들기</span>
          </span>
        </CourseLink>
        {featured.cover && <p className="mt-1.5 text-[11.5px] text-slate-600 dark:text-slate-400">사진 {featured.cover.credit} · {featured.cover.license}</p>}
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
