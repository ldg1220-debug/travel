# [Cowork 지시서] 자동 브라우저(webdriver) 제휴 클릭이 사람 클릭으로 집계됨

작성: 2026-12-23 · Cowork 자동 검증 · 이슈 #796

## 근거
- 2026-12-23 12:2x KST Cowork 점검(Playwright, `navigator.webdriver === true`, 아이폰 Safari UA)이 `/course/도쿄/2박3일` 제휴 링크 4개를 눌렀고, 30초 뒤 health `affiliateClicks` 에 lodging_click 2 · esim_click 1 · ticket_click 1 이 사람 클릭으로 집계됨(그 전 7일 0건).
- `site_visit`·`web_vital` 은 `isRobotVisit(navigator.userAgent, navigator.webdriver === true)` 로 걸러지나 `trackFeatureEvent` 는 판정이 없었음.

## 할 것
1. `src/lib/trackFeatureEvent.ts` 의 `trackFeatureEvent` 맨 앞(window 확인 다음)에서 `isRobotVisit(...)` 가 true 면 전송하지 않는다.
2. 테스트: webdriver true → fetch 미호출 / false·undefined + 사람 UA → 호출 / 로봇 UA → 미호출.
3. 서버(`api/track/feature-event/route.ts`)·health 집계 형식은 바꾸지 않는다.

## 확인할 것
- 배포 뒤 Playwright(표식 없이)로 제휴 링크 클릭 시 `/api/track/feature-event` 요청이 나가지 않는지.
- 일반 브라우저에서는 `lodging_click` 등이 health `affiliateClicks` 에 잡히는지.
- tsc · eslint · vitest · next build 통과.

## 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 저장된 이벤트 삭제·DB 작업, 비밀값·환경변수·`claude.yml` 변경, 새 유료 API·외부 분석 도구 추가.
