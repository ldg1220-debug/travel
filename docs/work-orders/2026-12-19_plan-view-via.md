# [Cowork 지시서] 코스 CTA 클릭 7일 0 vs 일정 도착 5 — course_plan_view 진입 경로(via) 구분

작성: 2026-12-19 · Cowork 자동 검증

`course_plan_view` props 에 `via`(course_page / blog / direct / other) 추가 · 서버 /api/track/feature-event 에서 4값만 통과 · `/api/health` `affiliateClicks.coursePlanViewByVia`(오늘·7일, 옛 행 `unknown`) 추가 · vitest 3종. (원문: GitHub 이슈 #710)

금지: COURSE_ALGO_VERSION 변경, 특정 호텔 추천, 비밀값·환경변수·claude.yml 변경, 이벤트 전송 횟수 증가, 기존 feature_events 행 수정·삭제, course-open 동작 변경.

확인: 배포 후 `curl -s https://www.tradule.co.kr/api/health | jq '.affiliateClicks.coursePlanViewByVia'` → 옛 5건은 `unknown`.
