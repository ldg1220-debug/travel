# [Cowork 지시서] 경주·부산 워밍 명소 검색 503 — 국내 코스가 5일째 워밍 목록 끝에서 몫 소진, 실패·누락 코스를 다음 워밍 앞으로

작성: 2026-12-19 · Cowork 자동 검증 (이슈 #726)

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-19_warm-landmark-failed-first.md` 로 저장하고, 완료 지시서는 작성 시각이 가장 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-19 18시 KST, /api/health 실측)
- 경고 `대표 명소 0곳 코스: 경주/2박3일`. `landmarksByRegion["경주/2박3일"]` = poolSize 0 · failStatus `paced` · 사전 명소 6개 전부 `search-failed(status=503)`. `landmarkGuardSkippedToday` 경주/2박3일 1 → 저장본은 안 덮어씀(가드 정상), 대신 갱신도 안 됨.
- 같은 워밍에서 `부산/1박2일` 도 poolSize 0 · `paced` · 503. 제주/2박3일은 이번 워밍 목록에 아예 없음(처리 12건 · 대상 13). 경고 `다음 워밍 전 만료 예정 2개: 제주/3, 경주/3`.
- warmRuns 7일: 12-15 ~ 12-19 다섯 번 연속 국내 3개(경주·제주·부산)가 목록 끝에서 text-pro 0회. 해외 코스가 먼저 워밍 몫(오늘 76, 필요 약 144)을 다 쓴 뒤라 국내는 503 으로 막힘. 12-13 에는 정상.
- `lastWarmResult`: "전체 몫 사용 12건(만료 임박 12)" — 13개가 전부 같은 순위라 정렬이 `created_at` 오래된 순 + 날짜 회전뿐. 국내는 매일 0회로 "성공" 처리돼 created_at 이 새로워져 계속 뒤로 밀리는 것으로 보임(확인 필요).
- text-pro 12월 누적 2582/5000(51.6%).

## 1. 할 것
1. 원인 확인: 국내 3개가 매일 끝에 오는 이유(`pickStaleTasks` age 정렬 · `WARM_CONCURRENCY=3` 병렬 시작 순서 · 0회 재사용 빌드가 created_at 을 새로 쓰는지)를 코드로 확인해 PR 에 적는다.
2. 워밍 순서 보강(워밍 몫·횟수·대상 수는 그대로): 같은 순위 안에서 ① 지난 워밍에서 명소 풀 조회 실패(`fetchFailed`)·대표 명소 0곳 가드로 저장을 건너뛴 코스, ② 지난 워밍 목록에서 빠진 코스를 맨 앞에 둔다. 기존 순서(missing → 만료 임박 → 계절 → 나머지)는 유지하고 그 안에서만 앞당긴다.
3. 계측: health `courseBuild` 에 코스별 "마지막으로 Google 호출을 실제로 써서 갱신한 시각"(또는 연속 0회 일수)을 노출. 새 DB 테이블 없이 기존 카운터/캐시 행 사용.
4. 테스트: ①·② 코스가 같은 순위 다른 코스보다 앞에 오는지, missing 이 여전히 맨 앞인지, `selectWarmTargets` 는 그대로인지.

## 2. 확인할 것
- 다음 워밍(내일 17:36 KST 전후) 뒤 health `warmRuns` 마지막 실행에서 경주·부산·제주가 앞쪽에 있고 text-pro > 0, `landmarksByRegion["경주/2박3일"].poolSize > 0`, 경고 `대표 명소 0곳 코스` 없어짐.
- `lastWarmResult` 처리 건수·text-pro 사용량이 워밍 몫(약 76) 안.
- health ok=true, 색인 코스 13개 페이지 200.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지. 특정 호텔 추천 금지.
- 워밍 몫(WARM_SHARE_OF_DAILY·warmCap·fullWarmCap)·워밍 횟수·색인 코스 수·`WARM_DAILY_MAX` 늘리기 금지(#702 논의 중).
- 새 유료 API, 비밀값·환경변수·`.github/workflows/claude.yml` 변경, 새 DB 테이블 추가 금지.
- 명소 0곳 가드(#706) 약화 금지.
