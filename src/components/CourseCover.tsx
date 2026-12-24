import Image from "next/image";
import type { CourseCoverPhoto } from "@/lib/courseCoverPhotos";

/** 코스 상세 도시 커버 — Golden Hour. 모바일 16:9 · 데스크톱(좌측 7/12) 16:7, 모서리 24px(--gh-radius-panel). */
export const COURSE_COVER_SIZES = "(max-width: 1023px) 100vw, 720px";
export const COURSE_COVER_CLASS = "aspect-[16/9] w-full rounded-3xl object-cover object-center lg:aspect-[16/7]";

/** 띠 전용 사진(1600×480, 10:3) — photos 의 같은 파일명. 작업지시서 2026-12-01 course-cover-strip. */
export const COURSE_COVER_WIDTH = 1600;
export const COURSE_COVER_HEIGHT = 480;
export const COURSE_COVER_QUALITY = 60;
export const courseCoverStripSrc = (photoSrc: string) => photoSrc.replace("/course-covers/photos/", "/course-covers/strips/");

export default function CourseCover({ photo, region }: { photo: CourseCoverPhoto; region: string }) {
  // 첫 화면 안이라 lazy 로 두지 않고 fetchPriority="high" — 2026-12-18 PR #701 합의(표지 사진 LCP).
  // 표지가 16:9·16:7 로 커지면서 390·768·1280px 모두에서 LCP 요소가 된다(로컬 실측).
  // next/image priority(preload)는 쓰지 않는다 — 지도 preload 와 겹치지 않게 우선순위는 fetchPriority 로만 다룬다.
  return (
    <figure className="relative m-0 mt-3 overflow-hidden rounded-3xl">
      <Image
        src={courseCoverStripSrc(photo.src)}
        alt={`${region} ${photo.spot} 사진`}
        width={COURSE_COVER_WIDTH}
        height={COURSE_COVER_HEIGHT}
        sizes={COURSE_COVER_SIZES}
        quality={COURSE_COVER_QUALITY}
        loading="eager"
        fetchPriority="high"
        data-lcp="cover"
        className={COURSE_COVER_CLASS}
      />
      {/* 사진 출처는 사진 아래 별도 줄 대신 우하단 오버레이 칩 — 원본 링크는 칩 전체. */}
      <figcaption className="absolute bottom-2 right-2 max-w-[85%] truncate rounded bg-black/45 px-1.5 py-0.5 text-[10px] leading-tight text-white/85 backdrop-blur-sm">
        <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">
          사진: {photo.credit} · {photo.license} · 원본(Wikimedia Commons)
        </a>
      </figcaption>
    </figure>
  );
}
