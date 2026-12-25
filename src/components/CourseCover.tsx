import type { CSSProperties } from "react";
import Image from "next/image";
import type { CourseCoverPhoto } from "@/lib/courseCoverPhotos";

/** 코스 도시 커버 — Golden Hour.
 *  휴대폰(768px 미만) 18:7 — 390px 화면(패딩 16px씩)에서 높이 약 139px. 16:9(약 201px)일 때는 390×664 첫 화면에서
 *  지도가 하단 고정 CTA 위로 38px 밖에 보이지 않아, 2026-12-25 피클 지시로 휴대폰 표지만 줄였다.
 *  태블릿(md, 768~1023px)은 16:9 그대로 · 데스크톱(lg, 좌측 7/12)은 16:7 그대로 — 768px 이상 레이아웃은 바뀌지 않는다.
 *  모서리 24px(--gh-radius-panel). */
export const COURSE_COVER_SIZES = "(max-width: 1023px) 100vw, 720px";
export const COURSE_COVER_CLASS = "aspect-[18/7] w-full rounded-3xl object-cover object-center md:aspect-[16/9] lg:aspect-[16/7]";
/** 휴대폰(768px 미만)에서만 도시별 세로 초점(photo.mobileFocus)으로 object-position 을 바꾼다.
 *  예: --cover-mobile-focus: 0% → object-position: 50% 0%(위쪽 붙임). 768px 이상은 object-center 그대로. */
export const COURSE_COVER_MOBILE_FOCUS_CLASS = "max-md:object-[50%_var(--cover-mobile-focus)]";

/** 표지 사진(1600×900, 16:9) — photos/ 의 파일을 그대로 쓴다.
 *  이전에 쓰던 띠 사진(strips/, 1600×480)은 16:9·16:7 칸에서 확대·잘림이 생기고, 삿포로는 strips 파일이 없어 운영에서 404 가 났다(2026-12-25 Claude Code 리뷰).
 *  photos/ 에는 13개 색인 도시가 모두 있다. 2026-12-25 미사용 strips/ 사진·생성 스크립트는 저장소에서 지웠다. */
export const COURSE_COVER_WIDTH = 1600;
export const COURSE_COVER_HEIGHT = 900;
export const COURSE_COVER_QUALITY = 60;

export default function CourseCover({ photo, region }: { photo: CourseCoverPhoto; region: string }) {
  // 첫 화면 안이라 lazy 로 두지 않고 fetchPriority=\"high\" — 2026-12-18 PR #701 합의(표지 사진 LCP).
  // 표지가 16:9·16:7 로 커지면서 390·768·1280px 모두에서 LCP 요소가 된다(로컬 실측).
  // next/image priority(preload)는 쓰지 않는다 — 지도 preload 와 겹치지 않게 우선순위는 fetchPriority 로만 다룬다.
  const focusStyle = photo.mobileFocus ? ({ "--cover-mobile-focus": photo.mobileFocus } as CSSProperties) : undefined;
  return (
    <figure className="relative m-0 mt-3 overflow-hidden rounded-3xl">
      <Image
        src={photo.src}
        alt={`${region} ${photo.spot} 사진`}
        width={COURSE_COVER_WIDTH}
        height={COURSE_COVER_HEIGHT}
        sizes={COURSE_COVER_SIZES}
        quality={COURSE_COVER_QUALITY}
        loading="eager"
        fetchPriority="high"
        data-lcp="cover"
        style={focusStyle}
        className={`${COURSE_COVER_CLASS}${photo.mobileFocus ? ` ${COURSE_COVER_MOBILE_FOCUS_CLASS}` : ""}`}
      />
      {/* 사진 출처는 사진 아래 별도 줄 대신 우하단 오버레이 칩 — 원본 링크는 칩 전체.
          작가 이름이 긴 도시(하노이 "Rolf Müller (User:Rolfmueller)")도 390px 에서 잘리지 않게 truncate 대신 줄바꿈(최대 2줄, 넘치면 …). */}
      <figcaption className="absolute bottom-2 right-2 max-w-[85%] rounded bg-black/45 px-1.5 py-0.5 text-right text-[10px] leading-tight text-white/85 backdrop-blur-sm">
        <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer" className="line-clamp-2 break-words hover:underline">
          사진: {photo.credit} · {photo.license} · 원본(Wikimedia Commons)
        </a>
      </figcaption>
    </figure>
  );
}
