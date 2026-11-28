# [Cowork 지시서] 1순위 지표 "사람 방문" 19 인데 코스 페이지별 사람 방문은 0 — human 카운터를 들어온 경로(page·course-open·course-map)별로 나눠 보이기

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-11-29_human-visits-by-entry.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지합니다. 본 작업과 같은 PR 에 넣습니다.

## 0-1. 근거 (2026-11-29 02시 KST 실측, health 의 "오늘" = 태평양 시간 날짜)
- `/api/health` → `courseBuild.visitsHumanToday = 19`, `visitsBySource = {human:19, bot:40, internal:0, api:12}`.
- 같은 응답의 `courseBuild.topCoursePagesToday = []` (코스 페이지별 사람 방문 합 0), `blogLandingToday = 0`, `affiliateClicks.saveFunnel` 의 `course_page_cta_click` 오늘 0.
- `topUserAgents`: curl 40 · `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36` 18 · Firefox 7 · Linux Chrome 6 (앞 60자만 저장돼 실제 브라우저인지 구분 불가).
- 코드상 `human` 카운터(`bumpCourseCounter("human")`)는 `getCourseBrief()` 안에서 requestSource=user 일 때 오르고, 이를 부르는 곳은 코스 페이지(`course/[region]/[days]/page.tsx`)·`/api/content/course-open`·`/api/content/course-map`(지도 입력이 없을 때) 세 곳. 반면 `topCoursePagesToday` 는 코스 페이지 본문에서만 `recordCoursePageVisit` 로 센다. → 지금은 "사람 19" 가 어디서 왔는지 알 수 없고, 3개월 1순위 목표(사용자 수)의 판단 근거가 흔들린다.

## 1. 할 것 (측정만)
1. `getCourseBrief()` 의 human 카운트에 **들어온 경로**를 함께 기록: `page` / `course-open` / `course-map` / `other`(옵션 없이 부른 경우). 호출하는 쪽에서 옵션으로 넘기고, 기존 `visitsBySource.human` 합계는 그대로 유지.
2. `/api/health` `courseBuild.humanByEntryToday: [{ entry, count }]` 추가 (합 = `visitsHumanToday`).
3. 코스 페이지에서 `generateMetadata` 와 본문이 `loadCoursePage` 를 두 번 불러 human 이 2번 오르는지 확인하고, 그렇다면 1회만 세도록 고친다(코스 생성·캐시 동작은 바꾸지 않음).
4. `topCoursePagesToday` 가 비는 원인을 확인해 PR 보고에 적는다(예: 사람 판정 후 `recordCoursePageVisit` 가 실행되지 않는 경로, 키 불일치 등). 버그면 고친다.
5. `topUserAgents` 저장 길이를 60자 → 120자로 늘려 HeadlessChrome 등 자동 브라우저를 구분할 수 있게 한다(기존 키와 섞여도 무방, 하루 단위 키).
6. 테스트: entry 별 카운트 합 = human 합계, 코스 페이지 1회 렌더 시 human +1·page 방문 +1.

## 2. 확인할 것 (병합·배포 후)
- `curl -s https://www.tradule.co.kr/api/health | jq '.courseBuild.humanByEntryToday'` → 배열, count 합 == `.courseBuild.visitsHumanToday`
- 브라우저로 `/course/오사카/2박3일` 1회 열기 → `humanByEntryToday` 의 `page` +1, `topCoursePagesToday` 에 `오사카/2박3일` 등장
- `.ok == true`, 경고 0, `courseBuild.currentVersion == 52`, maps 사용량 증가 없음

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지
- 사람/봇 판정 규칙(`classifyVisit`) 자체 변경, 워밍 대상 선정 변경 금지(측정만)
- 새 Google·LLM 호출, 저장된 사용자 데이터 변경, UI 변경 금지
- 비밀값·환경변수·`.github/workflows/claude.yml` 수정 금지
