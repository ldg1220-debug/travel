import Link from "next/link";
import { fetchConfirmedCoursePages, pickPopularCourses, regionMeta } from "@/lib/server/coursePageIndex";
import { courseCoverPhoto } from "@/lib/courseCoverPhotos";
import { COURSE_HUB_PATH, courseCanonicalPath, daysToLabel, dayDisplayLabel, publicCourseCounts } from "@/lib/coursePages";
import homeFeatureConfig from "@/data/homeFeature.json";
import { resolveHomeFeature, type HomeFeatureConfig } from "@/lib/homeFeature";
import { FeaturedLayout, PopularCourseGrid, type PopularCardItem } from "./PopularCourseCards";

export { POPULAR_COVER_SIZES } from "./PopularCourseCards";

/** 인기 코스 카드 상한(안전장치) — 확인된 코스는 이 수까지 전부 카드로 보인다. 넘으면 칩은 보이는 카드 수, 버튼은 전체 수. */
export const POPULAR_CARD_CAP = 24;

type Page = Awaited<ReturnType<typeof fetchConfirmedCoursePages>>[number];

/** 카드 데이터. 대표 명소 줄: 브리프 캐시의 info.reps → 없으면 표지 사진의 spot(대표 명소) → 그래도 없으면 고정 문구. 항상 한 줄이 채워진다. */
function toItem(p: Page): PopularCardItem {
  const cover = courseCoverPhoto(p.region);
  const reps = p.info && p.info.reps.length > 0 ? p.info.reps.join(" · ") : cover ? `${cover.spot} 등 대표 명소` : "명소·맛집·이동 순서까지 한눈에";
  // 카드 하단 실질 메타 — 사진 크레딧을 사진 위 오버레이로 옮긴 자리에 들어간다. 브리프 요약이 없으면 빈 줄.
  const meta = p.info ? `${p.info.spotCount}곳${p.info.totalDistanceKm != null ? ` · 이동 ${p.info.totalDistanceKm.toFixed(1)}km` : ""}` : null;
  return {
    key: `${p.region}-${p.days}`,
    href: courseCanonicalPath(p.region, p.days),
    region: p.region,
    dayLabel: dayDisplayLabel(p.region, p.days),
    badgeDays: daysToLabel(p.days),
    scope: regionMeta(p.region)?.scope === "domestic" ? "domestic" : "overseas",
    reps,
    meta,
    cover: cover ? { src: cover.src, credit: cover.credit, license: cover.license, spot: cover.spot } : null,
  };
}

/**
 * "인기 여행 코스" 섹션 — 작업지시서 2026-10-12 "코스 페이지가 고아입니다" §2③. 홈·/discover·/course의 서버 컴포넌트
 * 페이지에 넣어, 크롤러가 JS 없이 읽는 초기 HTML에 공개 코스 페이지(/course/{지역}/{일수}) 링크가 실리게 한다. 링크는
 * 사이트맵과 같은 소스(최근 30일 200 기록)의 조합뿐이고, /planner·/trip·course-open은 넣지 않는다. 확인된 조합이 없으면
 * 아무것도 그리지 않는다. 클라이언트 화면 아래에 이어 붙는 정적 링크 목록이다.
 *
 * 2026-12-07 popular-courses-design — 큰 카드 3열(시안 A). src/data/homeFeature.json 이 켜져 있고 기간·코스 조건이 맞을 때만
 * 대표 코스 강조(시안 B, 홈 embedded 에서만). 거르기 칩은 클라이언트에서 hidden 만 바꾸므로 링크는 처음 HTML 에 모두 있다.
 *
 * 2026-12-26 P1-2(#698) — 카드·칩·머리말을 Golden Hour 토큰으로 통일, 사진 크레딧은 사진 위 오버레이로, 카드 하단은
 * 실질 메타(곳 수·이동 km)로. 머리말 명칭은 홈 제목와 같은 "N개 도시" 로 통일한다.
 *
 * 2026-12-26 C1 — /discover 에서만 mobileCarousel: md 미만(휴대폰)에서 카드 13장을 가로 스냅 한 줄로 보인다.
 * 링크는 처음 HTML 에 13개 모두 그대로 있고(CSS 가로 스크롤), 홈(embedded)·/course·PC 그리드는 바뀌지 않는다.
 */
export async function PopularCoursesSection({ limit = POPULAR_CARD_CAP, embedded = false, mobileCarousel = false }: { limit?: number; /** 홈처럼 이미 본문 폭 컨테이너 안에 놓일 때 — 자체 max-w·여백을 빼고 본문과 같은 폭·배경을 쓴다. */ embedded?: boolean; /** /discover 전용 — 휴대폰(md 미만)에서만 인기 코스 카드를 가로 스냅 한 줄 캐러셀로 보여준다. */ mobileCarousel?: boolean }) {
  const confirmed = await fetchConfirmedCoursePages();
  const popular = pickPopularCourses(confirmed, limit, { allRegions: true });
  if (popular.length === 0) return null;
  const featuredPage = embedded ? resolveHomeFeature(homeFeatureConfig as HomeFeatureConfig, confirmed) : null;
  // 머리말·버튼의 숫자는 홈 제목와 같은 분모(publicCourseCounts) — 한 화면에서 두 숫자가 어긋나지 않는다.
  const counts = publicCourseCounts(confirmed);
  const cfg = homeFeatureConfig as HomeFeatureConfig;
  const items = popular.filter((p) => !(featuredPage && p.region === featuredPage.region)).map(toItem);
  const seeAllLink = (
    <Link href={COURSE_HUB_PATH} className="inline-flex min-h-11 items-center rounded-full border border-gh-ink/80 px-5 text-[14px] font-bold text-gh-ink hover:bg-white dark:border-slate-500 dark:text-slate-100 dark:hover:bg-slate-800">
      전체 {counts.courses}개 코스 보기
    </Link>
  );
  return (
    <section aria-labelledby="popular-courses-heading" className={embedded ? "mb-10 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-3 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:gap-y-5" : "mx-auto max-w-6xl px-4 pb-24 pt-6 sm:px-6"}>
      {embedded ? (
        // 홈 A안(2026-12-29) — 제목·거르기 칩·전체 보기를 PC 한 줄로. 아래 칩·카드 줄이 이 섹션 그리드의 칸을 나눠 쓴다.
        <>
          <h2 id="popular-courses-heading" className="text-[23px] font-extrabold tracking-[-0.03em] text-gh-ink lg:text-[28px] dark:text-slate-100">
            인기 여행 코스
          </h2>
          <Link href={COURSE_HUB_PATH} className="gh-focus inline-flex min-h-11 items-center justify-self-end rounded-lg text-[14px] font-bold text-gh-plum hover:underline lg:col-start-3 lg:text-[15px] dark:text-brand-300">
            전체 {counts.courses}개 코스 보기
          </Link>
        </>
      ) : (
        // 탐색·/course — Golden Hour 토큰 + "N개 도시" 명칭 통일(#698).
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-bold tracking-wide text-gh-plum dark:text-brand-300">{counts.cities}개 도시 · 일자별 동선</p>
            <h2 id="popular-courses-heading" className="mt-1 text-[26px] font-extrabold tracking-[-0.03em] text-gh-ink dark:text-slate-100 lg:text-[36px]">
              인기 여행 코스
            </h2>
            <p className="mt-1.5 text-[14px] text-gh-ink-2 dark:text-slate-400">명소·맛집·이동 순서까지 짜 둔 코스를 골라 내 일정으로 담아 가세요.</p>
          </div>
          {seeAllLink}
        </div>
      )}
      {featuredPage ? (
        <FeaturedLayout featured={{ ...toItem(featuredPage), label: cfg.label, title: cfg.title, subtitle: cfg.subtitle }} items={items} embedded={embedded} />
      ) : (
        <PopularCourseGrid items={items} embedded={embedded} mobileCarousel={mobileCarousel} />
      )}
      {/* 홈 카드는 사진 위에 출처를 겹치지 않는다 — CC 라이선스 표기를 여기 한곳에 모두 적는다(처음 HTML 에 포함). */}
      {embedded && !featuredPage && (
        <details className="col-span-full text-[12px] leading-[1.7] text-gh-muted dark:text-slate-400">
          <summary className="gh-focus inline-flex min-h-11 cursor-pointer items-center rounded-lg underline underline-offset-4">사진 출처</summary>
          <ul className="flex flex-wrap gap-x-4">
            {items.flatMap((i) =>
              i.cover ? [
                <li key={i.key}>
                  {i.region} {i.cover.spot} — 사진 {i.cover.credit} · {i.cover.license}
                </li>,
              ] : [],
            )}
          </ul>
        </details>
      )}
    </section>
  );
}
