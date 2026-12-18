// 기능 사용 이벤트 이름/서라운딩 값의 단일 출처. 클라이언트
// (trackFeatureEvent.ts), 서버 검증 (api/track/feature-event/route.ts),
// 관리자 집계 (api/admin/stats/route.ts) 세 곳이 전부 이 목록을 참조한다 —
// 예전엔 각자 리터럴을 복붙해서 하나만 늘리면 나머지가 조용히 어긋날 수
// 있었다.
// plan_copy_click/plan_copy_completed — 작업지시서 2026-09-14 "공유
// 링크에도 담아가기" §5: "담아가기 클릭 수"와 "담아가기 → 가입 전환
// 수"를 최소한 남기라는 요구. trackFeatureEvent의 익명 세션 id는
// localStorage(로그인 리다이렉트 왕복에도 살아남음)에 저장되므로,
// 비로그인 클릭(plan_copy_click)과 로그인 후 실제 완료(plan_copy_completed)가
// 같은 세션 id로 남는다 — 관리자 대시보드가 이벤트별 uniqueSessions를
// 이미 집계하므로, 두 이벤트의 고유 세션 수를 비교하면 클릭→전환률을
// 볼 수 있다. props.source("trip_post" | "itinerary")로 두 담아가기
// 진입점(후기/공유 링크)을 구분한다.
export const FEATURE_EVENT_NAMES = [
  "course_generate",
  "course_reroll",
  "course_save",
  "place_search",
  "plan_save",
  "plan_share",
  "home_hero_cta",
  "plan_copy_click",
  "plan_copy_completed",
  "copy_plan",
  // 작업지시서 2026-09-18 "트레쥴이 구글에 7페이지만 올라가 있습니다" §7:
  // "코스 페이지 → 담아가기 전환율"을 보려면 최소한 클릭 자체가 남아야
  // 한다. course-open GET이 그대로 리다이렉트라 완료 여부는 그 뒤
  // /planner/{shareToken}에서의 plan_copy_click/completed로 이어서
  // 추적된다 — 이 이벤트는 "코스 페이지에서 CTA를 눌렀다"만 남긴다.
  "course_page_cta_click",
  // 작업지시서 2026-11-30 — 콘텐츠(코스) 계획을 뷰어로 열어 도착함 { region, source: "course" }.
  "course_plan_view",
  // 작업지시서 2026-10-30 "숙소 제휴 링크" §1④ — 숙소 제휴 버튼 클릭 { provider, region, day, hasDates }.
  "lodging_click",
  // DIRECTION.md 백로그 — 해외 색인 코스 페이지 eSIM 제휴 링크 클릭 { provider, region }.
  "esim_click",
  // DIRECTION.md 백로그 — 코스 페이지 명소별 입장권(Klook 검색) 링크 클릭 { provider, region, spot }.
  "ticket_click",
  // 작업지시서 2026-12-01 "항공권 최저가(참고)" — 항공권 검색 버튼 클릭 { provider, region, days, surface: course|planner(특가 칸은 course + list:true) }.
  "flight_click",
  // 작업지시서 2026-12-14 쿠팡 파트너스 여행 준비물 링크 클릭 { provider: "coupang", kind, region }.
  "gear_click",
  // 작업지시서 2026-11-27 "담아가기 클릭 6 → 완료 0" — 담아가기 중간 단계 계측(측정만).
  // plan_copy_sheet_shown { source }: 날짜 시트가 실제로 화면에 그려짐(열 때마다 최대 1건, 2026-12-18).
  "plan_copy_sheet_shown",
  // plan_copy_choice { source, undated }: 날짜 시트에서 고름.
  "plan_copy_choice",
  // plan_copy_sheet_dismiss { source }: 날짜 시트를 고르지 않고 닫음(2026-11-28).
  "plan_copy_sheet_dismiss",
  // plan_copy_login_shown { source }: 비로그인이라 로그인 창을 띄움.
  "plan_copy_login_shown",
  // plan_copy_login_dismiss { source }: 담아가기 로그인 창을 제공자 버튼 없이 닫음(2026-11-29).
  "plan_copy_login_dismiss",
  // plan_copy_resume { source, ok }: 로그인 후 돌아와 PENDING 담기를 이어가 결과가 나옴(ok=false: 담기 호출 실패).
  "plan_copy_resume",
  // plan_copy_sheet_abandon { source, via }: 담아가기 시트가 열린 채 화면이 사라짐(via=pagehide|hidden|unmount, 시트 열 때마다 최대 1건, 2026-12-02·12-11).
  "plan_copy_sheet_abandon",
  // plan_copy_login_return { pendingFound, tokenMatch, path, source }: 담아가기 로그인 후 처음 돌아온 화면(세션 있음) 1건.
  "plan_copy_login_return",
  // login_provider_click { provider, reason }: 로그인 창에서 제공자 버튼 클릭(reason: "plan_copy" | "other").
  "login_provider_click",
  // 작업지시서 2026-11-29 — 코스 페이지 차량 폴백 구간의 "대중교통 경로 보기" 링크 클릭 { region, days }.
  "transit_link_click",
  // 작업지시서 2026-12-01 — 사람 방문(로봇 제외) 세션당 하루 1회 { source, landing } (분류 결과만).
  "site_visit",
  // 작업지시서 2026-12-09 — 색인 코스 페이지 실제 방문자 속도 { metric: LCP|INP|CLS, value(ms, CLS 는 점수) }, 사람만·지표당 페이지 로드 1건.
  "web_vital",
  // 작업지시서 2026-12-11 — 코스 페이지 장소 상세 시트 열기 { region, days }.
  "course_spot_detail",
] as const;
export type FeatureEventName = (typeof FEATURE_EVENT_NAMES)[number];

export const FEATURE_EVENT_SURFACES = ["discover", "course", "planner", "scrapbook", "home"] as const;
export type FeatureEventSurface = (typeof FEATURE_EVENT_SURFACES)[number];
