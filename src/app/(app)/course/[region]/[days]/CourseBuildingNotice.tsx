/**
 * 코스 페이지 첫 방문 대기 안내 — 작업지시서 2026-12-13 warm-diet-user-search §1-3(#679) 의 문구·모양 그대로.
 * 저장본이 없어 그 자리에서 코스를 새로 만들 때만 page.tsx 의 <Suspense fallback> 으로 보인다(최대 약 20초).
 * 2026-12-21: 제목은 <h1> 이 아니라 <p> — 이 안내가 원본 HTML 의 첫 제목이 되지 않게 한다.
 * 2026-12-18 PR #701 합의: 로딩 화면도 Golden Hour 토큰·본문과 같은 폭(max-w-6xl px-4 sm:px-6)으로 맞춘다.
 */
export function CourseBuildingNotice() {
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-6xl px-4 py-16 text-center sm:px-6">
      <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-gh-line border-t-gh-plum" aria-hidden="true" />
      <p className="mt-4 text-lg font-bold text-gh-ink dark:text-slate-100">코스를 만드는 중이에요</p>
      <p className="mt-2 text-[13.5px] text-gh-ink-2 dark:text-slate-300">최대 약 20초 걸려요. 잠시만 기다려 주세요.</p>
    </div>
  );
}
