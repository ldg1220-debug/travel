# [Cowork 지시서] 담아가기 날짜 창 — 클릭 9건 뒤 후속 기록 0건: 창 표시·브라우저 계측 추가와 원인 점검

작성: 2026-12-18 · Cowork 자동 검증

## 0-1. 근거 (2026-12-18 10시 KST 실측)
- `/api/health` `affiliateClicks.saveFunnel` 7일: `course_page_cta_click` 9 · `course_plan_view` 14 · `plan_copy_click` 9 (9세션), 그 뒤 `plan_copy_choice`·`plan_copy_sheet_dismiss`·`plan_copy_sheet_abandon`·`plan_copy_login_shown`·`plan_copy_completed` 전부 0.
- 헤드리스 크롬(390px·1280px)에서는 정상 → iOS Safari·인앱 브라우저 확인 필요. 근거가 약하므로 계측 추가부터.

## 1. 할 것
1-1. 날짜 창이 실제로 그려졌을 때 `plan_copy_sheet_shown { source }` 1건(열 때마다 최대 1번). featureEvents·featureEventLabels·affiliateClickStats saveFunnel(plan_copy_click 다음)·관리자 라벨에 추가.
1-2. `plan_copy_click` props 에 `browser` 분류값(ios_safari / android_chrome / instagram_inapp / kakao_inapp / naver_inapp / desktop / other). UA 원문 저장 금지.
1-3. `plan_copy_sheet_abandon` 이 pagehide 외에 visibilitychange(hidden) 에서도 1회 전송되는지 확인, 아니면 추가. 창당 최대 1건.
1-4. 인앱·iOS 에서 창이 안 뜨거나 가려질 수 있는 원인 점검(`<input type="date">`, 탭바·z-index, sessionStorage 예외). 명확하면 수정, 아니면 PR 본문에 점검 결과.
1-5. 테스트: 1-1 1회 전송, 1-2 분류 함수(대표 UA 5종), 1-3 visibilitychange 시 1회만.

## 2. 확인할 것
- 운영에서 도쿄 2박3일 → '이 코스로 내 일정 만들기' → '내 계획으로 담아가기' 시 `plan_copy_click`(browser 포함) 다음 `plan_copy_sheet_shown` 이 `/api/track/feature-event` 로 전송.
- `/api/health` `affiliateClicks.saveFunnel` 에 `plan_copy_sheet_shown` 줄.
- 기존 담아가기 흐름(날짜 선택 → 로그인 → 담기) 불변.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지 · 비밀값·환경변수·결제 설정·`.github/workflows/claude.yml` 변경 금지 · UA 원문·개인 식별값 저장 금지 · 유료 API 호출 추가 금지.
