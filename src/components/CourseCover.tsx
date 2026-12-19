import Image from "next/image";
import type { CourseCoverPhoto } from "@/lib/courseCoverPhotos";

/** 코스 페이지 도시 커버 — 지도(LCP)보다 작은 띠. 모바일 120px · PC 180px. 작업지시서 2026-11-30 course-cover-lcp. */
export const COURSE_COVER_SIZES = "(max-width: 640px) 100vw, 720px";
export const COURSE_COVER_CLASS = "mt-3 h-[120px] w-full rounded-2xl object-cover object-center sm:h-[180px]";

/** 띠 전용 사진(1600×480, 10:3) — photos 의 같은 파일명. 작업지시서 2026-12-01 course-cover-strip. */
export const COURSE_COVER_WIDTH = 1600;
export const COURSE_COVER_HEIGHT = 480;
export const COURSE_COVER_QUALITY = 60;
export const courseCoverStripSrc = (photoSrc: string) => photoSrc.replace("/course-covers/photos/", "/course-covers/strips/");

export default function CourseCover({ photo, region }: { photo: CourseCoverPhoto; region: string }) {
  // priority/lazy 모두 쓰지 않는다: 띠가 작아 LCP 후보가 되지 않고, 지도의 fetchPriority="high" 를 건드리지 않는다.
  return (
    <figure className="m-0">
      <Image src={courseCoverStripSrc(photo.src)} alt={`${region} ${photo.spot} 사진`} width={COURSE_COVER_WIDTH} height={COURSE_COVER_HEIGHT} sizes={COURSE_COVER_SIZES} quality={COURSE_COVER_QUALITY} data-lcp="cover" className={COURSE_COVER_CLASS} />
      <figcaption className="mt-1 text-[10.5px] text-slate-500">
        사진: {photo.credit} · {photo.license} ·{" "}
        <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">
          원본(Wikimedia Commons)
        </a>
      </figcaption>
    </figure>
  );
}
