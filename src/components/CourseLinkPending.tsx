"use client";

import { useLinkStatus } from "next/link";

/**
 * 링크를 누른 뒤 이동이 끝나기 전까지만 보이는 작은 점.
 * 안쪽은 -left-3 — flex 칩·카드에서는 링크 맨 앞이 기준점이라, 첫 글자를 가리지 않게 왼쪽 여백에 놓는다.
 * 바깥 span 은 absolute(흐름 밖)여야 한다. inline-block 이면 누르지 않았을 때도 자리를 차지해
 * block 카드는 빈 줄(+24px)이, inline-flex gap 칩은 gap 한 번 더(+4px)가 생겨 카드 겉모습이 바뀐다.
 */
export function CourseLinkPending() {
  const { pending } = useLinkStatus();
  return (
    <span aria-hidden="true" className="absolute h-0 w-0">
      {pending && <span className="absolute -top-1.5 -left-3 h-3 w-3 animate-spin rounded-full border-2 border-slate-300 border-t-brand-700" />}
    </span>
  );
}
