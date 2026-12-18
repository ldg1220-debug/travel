// 담아가기 이벤트(plan_copy_*)의 source 를 정하는 단일 출처(작업지시서 2026-11-30).
// 콘텐츠 계획(코스 페이지 CTA 로 열린 계획)이면 "course", 일반 공유 계획이면 "itinerary".
// 로그인 후 이어가기는 sharedData 가 아직 없을 수 있어 저장해 둔 값을 우선한다.
export type PlanCopySource = "course" | "itinerary";

export function resolvePlanCopySource(isContentPlan: boolean | undefined | null, stored?: string | null): PlanCopySource {
  if (stored === "course" || stored === "itinerary") return stored;
  return isContentPlan === true ? "course" : "itinerary";
}

/** 코스 도시·일수 — 콘텐츠 계획 제목("{도시} 여행 코스")과 일정 날짜 수에서 얻는다. 못 얻으면 해당 키 생략. */
export function courseMeta(title?: string | null, items?: ReadonlyArray<{ date?: string | null }> | null): { courseRegion?: string; courseDays?: number } {
  const suffix = " 여행 코스";
  const out: { courseRegion?: string; courseDays?: number } = {};
  if (title && title.endsWith(suffix) && title.length > suffix.length) out.courseRegion = title.slice(0, -suffix.length);
  const days = new Set((items ?? []).map((i) => i.date).filter(Boolean)).size;
  if (days > 0) out.courseDays = days;
  return out;
}

/** 이벤트 props — 콘텐츠 계획이면 region 과 코스 도시·일수(courseRegion/courseDays)도 함께 남긴다. region 값은 그대로(기존 집계 호환). */
export function planCopyProps(
  source: PlanCopySource,
  region?: string | null,
  extra: Record<string, unknown> = {},
  course: { courseRegion?: string; courseDays?: number } = {},
): Record<string, unknown> {
  if (source !== "course") return { source, ...extra };
  return { source, ...(region ? { region } : {}), ...course, ...extra };
}

export type SheetAbandonVia = "pagehide" | "hidden" | "unmount";

/** 담아가기 시트 abandon 1건 보장 — pagehide/unmount 가 겹쳐도, 선택·닫기로 끝난 뒤에도 최대 1건. */
export function createSheetAbandonReporter(send: (via: SheetAbandonVia) => void) {
  let done = false;
  return {
    fire(via: SheetAbandonVia) {
      if (done) return;
      done = true;
      send(via);
    },
    /** 선택·닫기로 시트가 정상 종료 — 이후 abandon 을 보내지 않는다. */
    settle() {
      done = true;
    },
  };
}

/** pagehide·visibilitychange(hidden) 를 한 reporter 에 묶는다(iOS 는 pagehide 가 안 오는 경우가 있다). 해제 함수를 돌려준다. */
export function bindSheetAbandon(
  reporter: ReturnType<typeof createSheetAbandonReporter>,
  win: Pick<EventTarget, "addEventListener" | "removeEventListener">,
  doc: Pick<EventTarget, "addEventListener" | "removeEventListener"> & { visibilityState: string },
): () => void {
  const onPageHide = () => reporter.fire("pagehide");
  const onVisibility = () => {
    if (doc.visibilityState === "hidden") reporter.fire("hidden");
  };
  win.addEventListener("pagehide", onPageHide);
  doc.addEventListener("visibilitychange", onVisibility);
  return () => {
    win.removeEventListener("pagehide", onPageHide);
    doc.removeEventListener("visibilitychange", onVisibility);
  };
}

/** 뷰어 배너 문구 — 콘텐츠(코스) 계획은 작성자가 시스템 계정이라 "여행자님의 계획"이 어색해 별도 문구를 쓴다(작업지시서 2026-12-09). */
export const COURSE_VIEWER_BANNER_TEXT = "트레쥴 추천 코스예요 · 담아가면 내 일정으로 고치고 저장할 수 있어요";
export function viewerBannerKind(isContentPlan: boolean | undefined | null): "course" | "author" {
  return isContentPlan === true ? "course" : "author";
}

/** 뷰어 모드에서 "계획 저장"을 누르면 담아가기 시트로 보낸다. 어디서 눌렀는지 구분값만 더한다. */
export function viewerSaveButtonAction(isViewerMode: boolean): { openCopySheet: boolean; extra: Record<string, unknown> } {
  return isViewerMode ? { openCopySheet: true, extra: { from: "save_button" } } : { openCopySheet: false, extra: {} };
}
