"use client";

import { useEffect, useRef, useState } from "react";
import { Share2 } from "lucide-react";

/**
 * 코스 상세 요약 카드의 "공유" — P1-1 · 12/18 합의(저장 버튼 제거).
 * 예전 "저장" 은 로그인까지 요구하고 이 기기의 localStorage(`tradule_saved_courses`)에만 적었는데,
 * 이 값을 다시 보여 주는 화면이 저장소 어디에도 없어 사실과 다른 약속이었다 — 이번 PR 에서 저장·로그인 유도·localStorage 를 들어냈다.
 * 공유: Web Share API 가 있으면 공유 시트, 없으면 현재 주소를 클립보드에 복사한다.
 *
 * 2026-12-25 — 768px 미만에서는 요약 카드(GhCard)를 숨기므로, 제목 오른쪽의 아이콘 전용 버튼(`iconOnly`)으로 같은 공유를 쓴다.
 * 아이콘 버튼은 터치 영역 44px(h-11 w-11) · aria-label="공유" · 복사 안내(role=status "링크를 복사했어요")까지 그대로다.
 */
export function CourseSummaryActions({ iconOnly = false, className = "" }: { iconOnly?: boolean; className?: string }) {
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  const showNotice = (msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 1800);
  };

  const share = async () => {
    const url = window.location.href;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: document.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      showNotice("링크를 복사했어요");
    } catch (err) {
      if ((err as { name?: string } | null)?.name === "AbortError") return;
      showNotice("공유하지 못했어요");
    }
  };

  if (iconOnly) {
    return (
      <div className={`relative shrink-0 ${className}`}>
        <button
          type="button"
          onClick={share}
          aria-label="공유"
          className="gh-focus inline-flex h-11 min-h-11 w-11 min-w-11 items-center justify-center rounded-full border border-gh-line bg-white text-gh-ink transition-colors hover:bg-gh-cream-deep dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
        >
          <Share2 size={18} aria-hidden="true" />
        </button>
        <p
          role="status"
          aria-live="polite"
          className={`pointer-events-none absolute bottom-full right-0 z-20 mb-1 whitespace-nowrap rounded-full bg-gh-ink px-2.5 py-1 text-[12px] font-medium text-white shadow-lg transition-opacity dark:bg-slate-100 dark:text-slate-900 ${
            notice ? "opacity-100" : "opacity-0"
          }`}
        >
          {notice}
        </p>
      </div>
    );
  }

  const actionClass =
    "gh-focus inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-full border border-gh-line bg-white px-4 text-[13px] font-semibold text-gh-ink transition-colors hover:bg-gh-cream-deep dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800";

  return (
    <div className={`mt-2 ${className}`}>
      <button type="button" onClick={share} className={actionClass}>
        <Share2 size={15} aria-hidden="true" />
        공유
      </button>
      <p role="status" aria-live="polite" className="mt-1 min-h-[18px] text-center text-[12px] font-medium text-gh-muted">
        {notice}
      </p>
    </div>
  );
}
