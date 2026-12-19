import Link from "next/link";
import { fetchConfirmedCoursePages, pickPopularCourses, regionMeta } from "@/lib/server/coursePageIndex";
import { courseCoverPhoto } from "@/lib/courseCoverPhotos";
import { COURSE_HUB_PATH, courseCanonicalPath, daysToLabel, dayDisplayLabel, publicCourseCounts } from "@/lib/coursePages";
import homeFeatureConfig from "@/data/homeFeature.json";
import { resolveHomeFeature, type HomeFeatureConfig } from "@/lib/homeFeature";
import { FeaturedLayout, PopularCourseGrid, PopularCourseTeaser, type PopularCardItem } from "./PopularCourseCards";

export { POPULAR_COVER_SIZES } from "./PopularCourseCards";

type Page = Awaited<ReturnType<typeof fetchConfirmedCoursePages>>[number];

/** 카드 데이터. 대표 명소 줄: 브리프 캐시의 info.reps → 없으면 표지 사진의 spot(대표 명소) → 그래도 없으면 고정 문구. 항상 한 줄이 채워진다. */
function toItem(p: Page): PopularCardItem {
  const cover = courseCoverPhoto(p.region);
  const reps = p.info && p.info.reps.length > 0 ? p.info.reps.join(" · ") : cover ? `${cover.spot} 등 대표 명소` : "명소·맛집·이동 순서까지 한눈에";
  const meta = p.info
    ? `${p.info.spotCount}곳${p.info.totalDistanceKm != null ? ` · 이동 ${p.info.totalDistanceKm.toFixed(1)}km` : ""}`
    : null;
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
 * 대표 코스 강조(시안 B, 홈 embedded 에서만). 거르기 버튼은 클라이언트에서 hidden 만 바꾸므로 링크는 처음 HTML 에 모두 있다.
 *
 * P1-2 — 필터 칩 개수(items.length)와 "전체 N개 코스 보기"(counts.courses)가 같은 화면에서 어긋나지 않게 limit 을
 * 확인된 코스 수까지 올린다. teaser 는 탐색 하단 중복 12장을 대신하는 3장 레일(P1-4).
 */
export async function PopularCoursesSection({
  limit = 12,
  embedded = false,
  teaser = false,
}: {
  limit?: number;
  /** 홈처럼 이미 본문 폭 컨테이너 안에 놓일 때 — 자체 max-w·여백을 빼고 본문과 같은 폭·배경을 쓴다. */
  embedded?: boolean;
  /** 탐색 하단용 — 3장 티저 레일 + 전체 코스 보기 링크(P1-4). */
  teaser?: boolean;
}) {
  const confirmed = await fetchConfirmedCoursePages();
  // 머리말·버튼의 숫자는 홈 여권 스탬프와 같은 분모(publicCourseCounts) — 한 화면에서 두 숫자가 어긋나지 않는다.
  const counts = publicCourseCounts(confirmed);
  const popular = pickPopularCourses(confirmed, teaser ? Math.min(limit, 3) : Math.max(limit, counts.courses));
  if (popular.length === 0) return null;
  const featuredPage = embedded && !teaser ? resolveHomeFeature(homeFeatureConfig as HomeFeatureConfig, confirmed) : null;
  const cfg = homeFeatureConfig as HomeFeatureConfig;
  const allItems = popular.filter((p) => !(featuredPage && p.region === featuredPage.region)).map(toItem);
  const items = teaser ? popular.slice(0, 3).map(toItem) : allItems;
  const seeAllLink = (
    <Link href={COURSE_HUB_PATH} className="inline-flex min-h-11 items-center rounded-full border border-gh-ink/80 px-5 text-[14px] font-bold text-gh-ink hover:bg-white dark:border-slate-500 dark:text-slate-100 dark:hover:bg-slate-800">
      전체 {counts.courses}개 코스 보기
    </Link>
  );
  return (
    <section aria-labelledby="popular-courses-heading" className={embedded ? "mb-8" : teaser ? "mx-auto max-w-6xl px-4 pb-16 pt-2 sm:px-6" : "mx-auto max-w-6xl px-4 pb-24 pt-6 sm:px-6"}>
      {embedded ? (
        // 홈(Golden Hour Editorial 1단계, 2026-12-08) — 에디토리얼 머리말.
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-gh-plum dark:text-brand-300">
              <span aria-hidden="true" className="h-px w-7 bg-[image:var(--sunset-gradient)]" />
              <span className="font-editorial text-[18px]">Curated courses</span>
            </p>
            <h2 id="popular-courses-heading" className="mt-1 text-[28px] font-extrabold tracking-[-0.03em] text-gh-ink dark:text-slate-100 lg:text-[40px]">
              인기 여행 코스
            </h2>
            <p className="mt-1.5 text-[14px] text-gh-ink-2 dark:text-slate-400">명소·맛집·이동 순서까지 일자별로 짜 둔 코스를 골라 내 일정으로 담아 가세요.</p>
          </div>
          {seeAllLink}
        </div>
      ) : (
        // 탐색 하단·/course — Golden Hour 토큰 + "N개 도시" 명칭 통일(P1-2).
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
      {teaser ? (
        <PopularCourseTeaser items={items} />
      ) : featuredPage ? (
        <FeaturedLayout featured={{ ...toItem(featuredPage), label: cfg.label, title: cfg.title, subtitle: cfg.subtitle }} items={allItems} embedded={embedded} />
      ) : (
        <PopularCourseGrid items={allItems} embedded={embedded} />
      )}
    </section>
  );
}
