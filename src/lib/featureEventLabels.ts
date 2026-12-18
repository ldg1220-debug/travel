import type { FeatureEventName } from "./featureEvents";

/** feature_events.event 값 → 관리자 대시보드에 보여줄 한글 라벨. 모든 이벤트가 있어야 한다(featureEvents.test.ts 가 검사). */
export const FEATURE_EVENT_LABELS: Record<FeatureEventName, string> = {
  course_generate: "AI 코스 생성",
  course_reroll: "코스 리롤",
  course_save: "코스 적용(저장)",
  place_search: "장소 검색",
  plan_save: "계획 저장",
  plan_share: "계획 공유",
  home_hero_cta: "홈 히어로 CTA 클릭",
  plan_copy_click: "담아가기 클릭",
  plan_copy_completed: "담아가기 완료",
  copy_plan: "계획 복사",
  course_page_cta_click: "코스 페이지 '내 일정 만들기' 클릭",
  course_plan_view: "코스 일정 열어봄",
  lodging_click: "숙소 링크 클릭",
  esim_click: "eSIM 링크 클릭",
  ticket_click: "입장권 링크 클릭",
  flight_click: "항공권 링크 클릭",
  gear_click: "준비물 링크 클릭",
  plan_copy_sheet_shown: "담아가기 — 날짜 창 표시",
  plan_copy_choice: "담아가기 — 날짜 선택",
  plan_copy_sheet_dismiss: "담아가기 — 날짜 창 닫음",
  plan_copy_login_shown: "담아가기 — 로그인 창 표시",
  plan_copy_login_dismiss: "담아가기 — 로그인 창 닫음",
  plan_copy_resume: "담아가기 — 로그인 후 이어서 담기",
  plan_copy_sheet_abandon: "담아가기 — 날짜 창 열린 채 이탈",
  plan_copy_login_return: "담아가기 — 로그인 후 돌아옴",
  login_provider_click: "로그인 버튼 클릭",
  transit_link_click: "대중교통 경로 링크 클릭",
  site_visit: "사람 방문(로봇 제외)",
  course_spot_detail: "코스 페이지 장소 상세 열기",
  web_vital: "코스 페이지 속도 측정(LCP·INP·CLS·TTFB·FCP·진입 방식)",
};

/** 화면 맨 위 "핵심 지표"에 이미 나오는 이벤트(제휴 클릭·방문·저장 퍼널) — 기능 사용 표에서 회색으로 표시. */
export const CORE_METRIC_EVENTS: ReadonlySet<string> = new Set([
  "site_visit",
  "lodging_click",
  "esim_click",
  "ticket_click",
  "flight_click",
  "gear_click",
  "course_page_cta_click",
  "course_plan_view",
  "plan_copy_click",
  "plan_copy_completed",
]);
