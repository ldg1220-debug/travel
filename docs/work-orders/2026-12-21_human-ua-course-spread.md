# [Cowork 지시서] '사람 방문' 144건인데 브라우저 페이지 로드 0건 — 사람 UA 별로 본 코스 수(순회 수집기 의심) health 계측

작성: 2026-12-21 · Cowork 자동 검증 · 이슈 #759

## 0-1. 근거
- `courseBuild.humanJsConfirmedToday` = `{humanVisits:144, pageLoads:0, ratio:0}` → "수집기 의심" 경고 지속. 상위 사람 UA 가 서로 다른데 횟수가 거의 같다(색인 코스 13개를 UA 돌려 가며 한 번씩 훑는 수집기 의심).

## 1. 할 것 (계측만 — 판정 기준은 바꾸지 않는다)
1. 사람(user) 코스 방문 때 오늘(PT) UA × 코스 경로 조합을 `place_candidate_cache` 카운터로 기록(UA 120자·경로 80자, 새 테이블 없음).
2. `/api/health` `courseBuild.humanUaCourseSpreadToday`: 사람 UA 상위 10개 `{ userAgent, visits, distinctCourses }`.
3. 순수 함수 `crawlerSpreadSuspects(spread, indexedCount)`: `distinctCourses ≥ max(8, indexedCount × 0.6)` 이고 `visits ≤ distinctCourses × 1.5` 인 UA 수. 1개 이상이면 warnings 에 "사람 UA 중 코스 순회 수집기 의심 N개". 경계값 테스트.
4. 기존 `humanJsConfirmedToday`·`topHumanUserAgentsToday`·경고는 그대로.

## 2. 확인할 것
- `curl -s https://www.tradule.co.kr/api/health | jq '.courseBuild.humanUaCourseSpreadToday'` (배포 다음 PT 하루 뒤) — Firefox/138·Edge 계열 distinctCourses 10 이상인지.
- `/course/경주/2박3일` 200, 화면 변화 없음, maps 사용량 변화 없음.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 변경, bot 판정(`BOT_TOKENS`·`GENERIC_BOT_PATTERN`)·동기 빌드 조건 변경, IP 저장, 새 테이블·유료 API, 워밍/색인 수 변경, 비밀값·`claude.yml` 변경 금지.
