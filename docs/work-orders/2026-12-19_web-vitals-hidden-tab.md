# [Cowork 지시서] 코스 페이지 실제 방문 LCP p75 24.4초 vs 실험실 3.9초 — 백그라운드 탭(새 탭 열기) 표본 걸러내기 + p50 추가

작성: 2026-12-19 · Cowork 자동 검증

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-19_web-vitals-hidden-tab.md` 로 저장하고, 완료 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-19 00시 KST 실측)
- `/api/health` `courseBuild.webVitals.last7d`: LCP p75 24,408ms(표본 13) · FCP p75 6,800ms(15) · TTFB p75 3,533ms(18) · pageLoads direct 18 / soft 7.
- 실험실(Playwright, Pixel 5, 느린 4G): 홈 LCP 3.56초, `/course/삿포로/3박4일` LCP 3.87초.
- 원인 후보: `CourseWebVitals.tsx` 의 자체 LCP 관찰자가 처음부터 숨겨진 탭이었는지 확인하지 않아 LCP 가 "탭을 연 시각" 이 됨.

## 1. 할 것
1. `CourseWebVitals.tsx`: 첫 그리기 전 숨겨진 문서면 LCP·FCP 를 보내지 않고 LOAD 에 `hiddenAtLoad: true`(boolean만, `sanitizeWebVitalProps` 허용). prerender 는 activationStart 보정 또는 표본 버림 중 단순한 쪽.
2. `getWebVitals`/`summarizeWebVitals`: 지표별 p50 추가, `pageLoads.hiddenAtLoad` 추가. 기존 필드 유지.
3. 테스트(vitest): 숨김 로드 미전송 · 보이는 로드 전송 · sanitize boolean · p50.

## 2. 확인할 것
- `curl -s https://www.tradule.co.kr/api/health | jq '.courseBuild.webVitals'` → `today.pageLoads.hiddenAtLoad` 와 각 지표 `p50`.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기·특정 호텔 추천 금지. 비밀값·환경변수·claude.yml 변경 금지. 새 유료 API·외부 계측 금지, 기존 feature_events 수정·삭제 금지, 이벤트 전송 횟수 증가 금지.
