import Image from "next/image";

/** 후기 사진 프록시 경로 — next.config images.localPatterns 와 같은 범위(후기 사진만). 작업지시서 2026-12-07 home-feed-thumb-weight. */
export const REVIEW_BLOB_PREFIX = "/api/blob/reviews/";
export const REVIEW_THUMB_QUALITY = 60;

/** 작은 칸(목록 썸네일)용 후기 사진. 후기 사진 경로면 next/image 로 칸 크기만큼만 받고, 그 외 URL 은 원본 그대로 lazy 로 받는다. */
export function ReviewThumb({ src, size, className }: { src: string; size: number; className: string }) {
  if (src.startsWith(REVIEW_BLOB_PREFIX) && !src.includes("..")) {
    return <Image src={src} alt="" width={size} height={size} sizes={`${size}px`} quality={REVIEW_THUMB_QUALITY} loading="lazy" decoding="async" className={className} />;
  }
  // eslint-disable-next-line @next/next/no-img-element -- 후기 사진 경로가 아닌 외부 URL(최적화 허용 대상 아님)
  return <img src={src} alt="" width={size} height={size} loading="lazy" decoding="async" className={className} />;
}
