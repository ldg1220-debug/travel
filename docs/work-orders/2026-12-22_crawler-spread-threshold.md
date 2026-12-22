# 코스 순회 수집기 경고 기준 1.5→2회 + 보정 사람 방문 수 health 노출 (이슈 #788)

작성: 2026-12-22 · Cowork 자동 검증

## 1. 할 것
1. `courseBuildStatus.ts` `CRAWLER_SPREAD_MAX_VISITS_PER_COURSE` 1.5 → 2. 테스트 경계: 16회/8코스 → 1, 17회/8코스 → 0, 26회/13코스 → 1.
2. health `courseBuild.visitsHumanAdjustedToday`(= visitsHumanToday − 의심 UA visits 합, 0 미만이면 0, 읽기 실패 null) 와 `crawlerSpreadSuspectsToday`(`[{userAgent, visits, distinctCourses}]` 최대 5개) 추가. 순수 함수 + 단위 테스트.
3. `humanJsConfirmedWarning` 은 변경 없음.

## 2. 하지 말 것
COURSE_ALGO_VERSION 올리기·bot 판정 변경·UA 차단·비밀값/workflow 변경 금지.
