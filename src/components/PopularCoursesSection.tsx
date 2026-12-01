import Image from "next/image";
import Link from "next/link";
import { fetchConfirmedCoursePages, pickPopularCourses } from "@/lib/server/coursePageIndex";
import { courseCoverPhoto } from "@/lib/courseCoverPhotos";
import { COURSE_HUB_PATH, courseCanonicalPath, dayDisplayLabel } from "@/lib/coursePages";

/** 카드 사진 표시 폭: 휴대폰 2열 ≈ 50vw, sm 이상 3~4열은 카드당 최대 ≈ 220px. 원본 1600px 대신 맞는 크기를 받게 한다. */
export const POPULAR_COVER_SIZES = "(max-width: 640px) 50vw, 220px";

/**
 * "인기 여행 코스" 섹션 — 작업지시서 2026-10-12 "코스 페이지가 고아입니다" §2③. 홈·/discover·/course의 서버 컴포넌트
 * 페이지에 넣어, 크롤러가 JS 없이 읽는 초기 HTML에 공개 코스 페이지(/course/{지역}/{일수}) 링크가 실리게 한다. 링크는
 * 사이트맵과 같은 소스(최근 30일 200 기록)의 조합뿐이고, /planner·/trip·course-open은 넣지 않는다. 확인된 조합이 없으면
 * 아무것도 그리지 않는다. 클라이언트 화면 아래에 이어 붙는 정적 링크 목록이다.
 */
export async function PopularCoursesSection({ limit = 12, embedded = false }: { limit?: number; /** 홈처럼 이미 본문 폭 컨테이너 안에 놓일 때 — 자체 max-w·여백을 빼고 본문과 같은 폭·배경을 쓴다. */ embedded?: boolean }) {
  const popular = pickPopularCourses(await fetchConfirmedCoursePages(), limit);
  if (popular.length === 0) return null;
  return (
    <section aria-labelledby="popular-courses-heading" className={embedded ? "mb-8" : "mx-auto max-w-2xl px-4 pb-24 pt-6"}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="popular-courses-heading" className="text-[15px] font-bold text-slate-900 dark:text-slate-100">
          인기 여행 코스
        </h2>
        <Link href={COURSE_HUB_PATH} className="inline-flex min-h-11 items-center text-[12.5px] font-semibold text-brand-700 hover:underline dark:text-brand-400">
          전체 보기 →
        </Link>
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
        {popular.map((p) => {
          const cover = courseCoverPhoto(p.region);
          return (
          <li key={`${p.region}-${p.days}`}>
            <Link
              href={courseCanonicalPath(p.region, p.days)}
              className="block overflow-hidden rounded-xl border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {!cover && (
                <span aria-hidden="true" className="flex aspect-video w-full items-center justify-center rounded-t-xl bg-gradient-to-br from-brand-50 to-slate-100 text-xl font-bold text-brand-700 dark:from-slate-800 dark:to-slate-900 dark:text-brand-400">
                  {p.region}
                </span>
              )}
              {cover && (
                <span className="relative block">
                  <Image src={cover.src} alt={`${p.region} ${cover.spot} 사진`} width={1600} height={900} sizes={POPULAR_COVER_SIZES} quality={60} loading="lazy" className="aspect-video w-full rounded-t-xl object-cover" />
                  <span
                    title={`사진: ${cover.credit} · ${cover.license} (Wikimedia Commons)`}
                    className="absolute bottom-1 right-1 max-w-[70%] truncate rounded bg-black/40 px-1 py-px text-[8px] leading-tight text-white/90 backdrop-blur-sm"
                  >
                    {cover.credit} · {cover.license}
                  </span>
                </span>
              )}
              <span className="block px-3 py-2">
              <span className="font-semibold">{p.region}</span> {dayDisplayLabel(p.region, p.days)}
              {p.info && p.info.reps.length > 0 && <span className="mt-0.5 block truncate text-[11.5px] text-slate-500">{p.info.reps.join(" · ")}</span>}
              </span>
            </Link>
          </li>
          );
        })}
      </ul>
    </section>
  );
}
