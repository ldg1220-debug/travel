"use client";

import { useLinkStatus } from "next/link";

/** 링크를 누른 뒤 이동이 끝나기 전까지만 보이는 작은 점 — 폭·높이 0 의 자리에 absolute 로 얹어 레이아웃(CLS)과 카드 겉모습을 건드리지 않는다. */
export function CourseLinkPending() {
  const { pending } = useLinkStatus();
  return (
    <span aria-hidden="true" className="relative inline-block h-0 w-0 align-middle">
      {pending && <span className="absolute -top-1.5 left-1 h-3 w-3 animate-spin rounded-full border-2 border-slate-300 border-t-brand-700" />}
    </span>
  );
}
