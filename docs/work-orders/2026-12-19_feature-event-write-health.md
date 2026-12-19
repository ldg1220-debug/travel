# [Cowork 지시서] 클릭·속도 이벤트 18시간째 0건 — feature_events 저장 성공/실패·건너뛴 사유를 health 에 노출

작성: 2026-12-19 · Cowork 자동 검증 (GitHub 이슈 #716)

## 0-1. 근거 (2026-12-19 08시 KST 실측)
- `/api/health` `affiliateClicks`: 저장 흐름·제휴 이벤트 **오늘 전 종류 0**, 7일 `course_page_cta_click` 0 · `course_plan_view` 5 · 제휴 rows 빈 배열. 12-18 10시엔 7일 9 · 14 · 9 였는데 14시부터 지금까지(약 18시간) 그대로.
- 같은 시간 사람 방문 `visitsHumanToday` 54, 사람 코스 열람 `humanByOutcomeToday.ok` 8 (courseBuildStatus 카운터라 정상 증가).
- `webVitals.last7d` 표본도 04시·06시·08시 모두 TTFB 18 · LCP 13 그대로, 12-19 06시 배포한 `TTFBParts` 표본 0 → `feature_events` 에 새 행이 하나도 안 들어오는 것으로 보임. 코드(`/api/track/feature-event`, `trackSource.ts`, `featureEvents.ts`)는 12-07 이후 저장 경로 변경 없음.
- 문제: `logFeatureEvent` 가 insert 오류를 `console.error` 로만 삼켜서, health 로는 "저장 실패"인지 "진짜 0건"인지 구분이 안 된다.

## 1. 할 것
1. `logFeatureEvent` insert 성공/실패를 서버 카운터로 남긴다(기존 courseBuildStatus 저장 방식 재사용, 새 테이블 금지): 오늘(KST) `ok` 건수, `failed` 건수, 마지막 실패 시각, 마지막 실패의 Postgres 오류 코드·분류만(예: `42P01`, `23514`, `53100`, `timeout`) — 메시지 원문·값·세션 ID 저장 금지. 카운터 기록 실패가 응답을 막지 않게.
2. `/api/track/feature-event` 에서 저장을 건너뛴 사유도 오늘 건수로 센다: `bot` · `internal` · `rateLimited` · `webVitalNotCourse` · `invalid`(400) — 숫자만.
3. health `affiliateClicks` 옆에 `featureEventWrites` = { today: {ok, failed, skipped: {...}}, lastOkAt, lastFailAt, lastFailCode, lastRowAt } 노출. `lastRowAt` 는 `select max(created_at) from feature_events` 1회(인덱스 없으면 `created_at >= now() - interval '7 days'` 조건으로 제한).
4. health 경고: 오늘 `failed > 0` 이고 `ok == 0` 이면 `이벤트 저장 실패: 오늘 N건 (코드 XXXX)`, 또는 `visitsHumanToday >= 20` 인데 `lastRowAt` 이 24시간보다 오래면 `이벤트 기록 멈춤: 마지막 YYYY-MM-DD HH:mm KST`. ok 값은 바꾸지 않는다.
5. 테스트(vitest): (a) insert 성공·실패 시 카운터·오류 코드 분류(원문 미저장) (b) 건너뛴 사유별 카운트 (c) 두 경고 문구와 조건 경계 (d) 카운터 기록 실패해도 응답 `{ok:true}` 유지.
6. PR 본문에 배포 직후 health 로 원인을 가르는 방법을 적는다(failed>0 + 코드 → DB 쪽 문제 / skipped.bot·internal 급증 → 분류 문제 / ok>0 → 기록 재개).

## 2. 확인할 것 (병합·배포 후)
- `curl -s https://www.tradule.co.kr/api/health | jq '.affiliateClicks.featureEventWrites, .warnings'` → 칸이 보이고 ok=true.
- 사람 방문이 쌓인 뒤 `today.ok` 또는 `today.failed` 중 하나가 늘어나는지, `lastFailCode` 로 원인 분류가 보이는지.
- Google 사용량 변화 없음(이 작업은 Google 호출과 무관).

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 · 특정 호텔 추천 · 비밀값·환경변수·DB 스키마 변경(새 테이블·컬럼·제약 추가/삭제) · `feature_events` 행 삭제·수정 · `.github/workflows/claude.yml` 변경 · 오류 메시지 원문·세션 ID·props 를 health 에 싣기.
