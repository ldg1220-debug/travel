"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ThemedLogo } from "./BrandLogo";

const SESSION_KEY = "tradule_splash_shown";

/**
 * App-start waiting screen. Shown once per browser session (sessionStorage
 * flag) so it appears on a cold open but not on every in-app navigation,
 * then fades out. Purely presentational — it never blocks interaction (it's
 * an overlay that removes itself), so a slow network can't trap the user
 * behind it. Falls back to the ✈️ brand mark until the real logo asset is
 * added at public/brand/tradule-logo.png.
 */
export function SplashScreen() {
  const pathname = usePathname();
  // 코스 페이지(/course/**)는 검색·블로그 첫 진입 경로 — 서버 렌더부터 덮개를 그리지 않는다.
  // 하나의 컴포넌트에서 상태를 유지해, /course/** → / 이동 때 덮개가 새로 마운트되어 번쩍이지 않게 한다.
  const [visible, setVisible] = useState(() => !isSplashSkipPath(pathname));

  useEffect(() => {
    if (typeof window === "undefined") return;
    // 스킵 경로로 처음 마운트 → 덮개 없이 세션 플래그만 세워 이후 홈 이동에서도 뜨지 않게 한다.
    if (!visible) {
      try {
        sessionStorage.setItem(SESSION_KEY, "1");
      } catch {
        /* storage 차단 환경 — 무시 */
      }
      return;
    }
    // Already shown this session → dismiss on the next tick (a callback, not a
    // synchronous setState in the effect body) so in-app navigation doesn't
    // re-flash the splash.
    if (sessionStorage.getItem(SESSION_KEY)) {
      const skip = setTimeout(() => setVisible(false), 0);
      return () => clearTimeout(skip);
    }
    // 사라지는 연출은 CSS(splashAutoHide, 1.2s)가 JS 와 무관하게 끝낸다.
    // 여기 타이머는 연출이 끝난 뒤 DOM 제거·세션 플래그만 담당.
    const hideAt = setTimeout(() => {
      setVisible(false);
      sessionStorage.setItem(SESSION_KEY, "1");
    }, 1300);
    return () => {
      clearTimeout(hideAt);
    };
    // 마운트 시 한 번만 — 이후 경로 변화로 다시 시작하지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!visible) return null;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-[100] flex flex-col items-center justify-center bg-white dark:bg-slate-950"
      style={{ animation: "splashAutoHide 1.2s linear forwards" }}
      aria-hidden
    >
      <div className="flex flex-col items-center gap-4">
        {/* full graffiti emblem, sized up — black in light mode, cyan neon in dark mode */}
        <ThemedLogo imgClassName="h-56 w-auto animate-[fadeInUp_0.5s_ease-out]" />
        {/* subtle loading dots */}
        <div className="mt-2 flex gap-1.5">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-1.5 w-1.5 rounded-full bg-brand-500"
              style={{ animation: `splashPulse 1s ${i * 0.15}s ease-in-out infinite` }}
            />
          ))}
        </div>
      </div>

      <style>{`
        @keyframes splashAutoHide { 0%,66%{opacity:1;visibility:visible} 100%{opacity:0;visibility:hidden} }
        @keyframes splashPulse { 0%,100%{opacity:.25;transform:scale(.8)} 50%{opacity:1;transform:scale(1)} }
        @keyframes fadeInUp { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:translateY(0)} }
      `}</style>
    </div>
  );
}

export function isSplashSkipPath(pathname: string | null | undefined): boolean {
  return !!pathname && (pathname === "/course" || pathname.startsWith("/course/"));
}
