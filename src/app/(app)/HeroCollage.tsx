import { courseCoverPhoto, type CourseCoverPhoto } from "@/lib/courseCoverPhotos";

/** 1024px 미만에서 <img> 가 고르는 1×1 투명 data URI — 휴대폰·태블릿에선 사진 요청이 없다. */
export const COLLAGE_EMPTY_SRC = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
export const COLLAGE_MEDIA = "(min-width: 1024px)";

/** 히어로 사진 콜라주에 쓰는 도시 — 코스 표지 실사진(위키미디어 공용, 출처 표기)만 쓴다. 다른 도시 사진으로 바꾸지 않는다. */
export const COLLAGE_CITIES = { main: "도쿄", sub: "오사카" } as const;

function Photo({ photo, className, eager }: { photo: CourseCoverPhoto; className: string; eager?: boolean }) {
  return (
    <figure className={`absolute overflow-hidden rounded-[28px] border-[6px] border-white bg-gh-cream-deep shadow-[0_44px_90px_-40px_rgba(53,28,66,0.42)] ${className}`}>
      <picture>
        <source media={COLLAGE_MEDIA} srcSet={photo.src} width={1600} height={900} />
        <img
          src={COLLAGE_EMPTY_SRC}
          alt={photo.spot}
          width={1600}
          height={900}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          decoding="async"
          className="block h-full w-full object-cover"
        />
      </picture>
      <figcaption className="absolute bottom-2 right-3 rounded-full bg-black/45 px-2 py-0.5 text-[10px] text-white">
        사진 {photo.credit} · {photo.license}
      </figcaption>
    </figure>
  );
}

/**
 * 홈 히어로 오른쪽 사진 콜라주(Golden Hour Editorial 1단계) — PC(1024px 이상) 전용.
 * 휴대폰은 글자만(사진 요청 0, 예전 히어로와 같은 원칙). 자리는 부모 그리드가 lg 에서만 잡아 CLS 가 없다.
 */
export function HeroCollage({ courseCount }: { courseCount: number }) {
  const main = courseCoverPhoto(COLLAGE_CITIES.main);
  const sub = courseCoverPhoto(COLLAGE_CITIES.sub);
  if (!main || !sub) return null;
  return (
    <div className="relative hidden h-[460px] lg:block">
      <Photo photo={main} eager className="right-0 top-0 h-[340px] w-[86%] rotate-[2deg]" />
      <Photo photo={sub} className="bottom-0 left-0 h-[200px] w-[52%] -rotate-[4deg]" />
      {/* 여권 스탬프 모티프 — 숫자는 실제 색인 도시 수. 사진 출처 표기를 가리지 않게 왼쪽 위 빈 자리에 둔다. */}
      <div className="absolute left-0 top-6 flex h-28 w-28 -rotate-[8deg] flex-col items-center justify-center rounded-full border-2 border-dashed border-gh-coral/70 bg-gh-cream/90 text-center text-gh-plum">
        <span className="text-[10px] font-bold tracking-[0.18em]">TRADULE</span>
        <span className="font-editorial text-[40px] leading-none">{courseCount}</span>
        <span className="text-[10px] font-bold">개 도시 코스</span>
      </div>
    </div>
  );
}
