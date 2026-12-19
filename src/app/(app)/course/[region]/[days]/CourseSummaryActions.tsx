"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, Share2 } from "lucide-react";
import { LoginModal } from "@/components/LoginModal";

const SAVED_COURSES_KEY = "tradule_saved_courses";

function readSaved(): string[] {
  try {
    const raw = localStorage.getItem(SAVED_COURSES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** 로그인 여부 — SSR 에서 useSession(SessionProvider 필요)을 부르지 않도록 클라이언트에서 세션 엔드포인트로 확인한다. */
async function fetchSignedIn(): Promise<boolean> {
  try {
    const res = await fetch("/api/auth/session");
    if (!res.ok) return false;
    const json = (await res.json()) as { user?: unknown } | null;
    return Boolean(json?.user);
  } catch {
    return false;
  }
}

/**
 * 코스 상세 요약 카드의 "저장"·"공유" — P1-1.
 * 저장: 비로그인은 LoginModal 로 로그인을 유도하고, 로그인 상태면 이 기기에 코스 키를 보관한다(북마크 토글).
 * 공유: Web Share API 가 있으면 공유 시트, 없으면 현재 주소를 클립보드에 복사한다.
 */
export function CourseSummaryActions({ courseKey }: { courseKey: string }) {
  const [saved, setSaved] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const signedInPromise = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    // localStorage·세션 확인은 마운트 뒤에만 — SSR 과 첫 렌더를 같게 둔다.
    const t = setTimeout(() => {
      setSaved(readSaved().includes(courseKey));
      signedInPromise.current = fetchSignedIn();
    }, 0);
    return () => clearTimeout(t);
  }, [courseKey]);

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

  const toggleSave = async () => {
    const signedIn = await (signedInPromise.current ?? (signedInPromise.current = fetchSignedIn()));
    if (!signedIn) {
      setLoginOpen(true);
      return;
    }
    const next = readSaved();
    const has = next.includes(courseKey);
    const updated = has ? next.filter((k) => k !== courseKey) : [...next, courseKey];
    try {
      localStorage.setItem(SAVED_COURSES_KEY, JSON.stringify(updated));
    } catch {
      // 저장소를 못 쓰면 화면 상태만 바꾸지 않는다
      showNotice("저장하지 못했어요");
      return;
    }
    setSaved(!has);
    showNotice(has ? "저장을 취소했어요" : "코스를 저장했어요");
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

  const actionClass =
    "gh-focus inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-gh-line bg-white px-4 text-[13px] font-semibold text-gh-ink transition-colors hover:bg-gh-cream-deep dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800";

  return (
    <div className="mt-2">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={toggleSave} aria-pressed={saved} className={actionClass}>
          {saved ? <BookmarkCheck size={15} aria-hidden="true" className="text-gh-plum" /> : <Bookmark size={15} aria-hidden="true" />}
          {saved ? "저장됨" : "저장"}
        </button>
        <button type="button" onClick={share} className={actionClass}>
          <Share2 size={15} aria-hidden="true" />
          공유
        </button>
      </div>
      <p role="status" aria-live="polite" className="mt-1 min-h-[18px] text-center text-[12px] font-medium text-gh-muted">
        {notice}
      </p>
      {loginOpen && <LoginModal reason="이 코스를 저장하려면 로그인해주세요." onClose={() => setLoginOpen(false)} />}
    </div>
  );
}
