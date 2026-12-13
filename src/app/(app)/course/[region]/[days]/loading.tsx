/**
 * 코스 페이지 첫 방문 대기 화면 — 작업지시서 2026-12-13 warm-diet-user-search §1-3.
 * 미리 만들어 두지 않은 해외 코스를 사람이 처음 열면 서버가 그 자리에서 코스를 만든다(최대 약 20초). 그동안 빈 화면 대신 이 안내를 보여준다.
 */
export default function CoursePageLoading() {
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-2xl px-4 py-16 text-center">
      <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-brand-700" aria-hidden="true" />
      <h1 className="mt-4 text-lg font-bold text-slate-900 dark:text-slate-100">코스를 만드는 중이에요</h1>
      <p className="mt-2 text-[13.5px] text-slate-600 dark:text-slate-300">최대 약 20초 걸려요. 잠시만 기다려 주세요.</p>
    </div>
  );
}
