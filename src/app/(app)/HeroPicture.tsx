"use client";

import { useEffect, useRef, useState } from "react";

/** 640px 미만에서 <img> 가 고르는 1×1 투명 data URI — 네트워크 요청이 없다. */
export const HERO_EMPTY_SRC = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/**
 * 히어로 배경 일러스트 — PC(640px 이상) 전용. 휴대폰에서는 그림을 보이지도 내려받지도 않는다
 * (<source media> 가 맞을 때만 hero-desktop 을 요청, 아니면 <img> 의 빈 data URI 를 쓰므로 요청 0).
 * 파일이 없어도 onError 로 조용히 사라질 뿐 레이아웃이 깨지지 않는다(장식용, alt 없음).
 * PC 는 섹션 높이가 sm:h-80 으로 고정이고 그림이 absolute 로 채워 CLS 가 없다.
 */
export function HeroPicture() {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      const img = ref.current;
      if (img && img.complete && img.naturalWidth === 0) setFailed(true);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  if (failed) return null;
  return (
    <picture className="pointer-events-none hidden sm:absolute sm:inset-0 sm:block">
      <source media="(min-width: 640px)" srcSet="/brand/hero-desktop.webp" width={2000} height={858} />
      <img
        ref={ref}
        src={HERO_EMPTY_SRC}
        alt=""
        width={2000}
        height={858}
        loading="eager"
        fetchPriority="high"
        onError={() => setFailed(true)}
        className="block h-full w-full object-cover object-right-bottom"
      />
    </picture>
  );
}
