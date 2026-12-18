# [Cowork 지시서] 같은 코스 반복 생성 막기 — 서버 간 빌드 잠금 · 하루 1번 · 직접 검색 최소 30회 보장

작성: 2026-12-18 · 동근님 직접 요청 ("쓸데없이 많이 사용하는 중이니 개선, 사람들이 사용할 수 있는 할당량이 늘어야 함") · 논의: #702 · 이슈: #704

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-18_sync-build-lock.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지합니다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-18 13:46 KST, /api/health 실측)
- text-pro 오늘 152/152. 워밍 77 · `user:course-sync` **66** · `user:search` 9. 사용자 몫 76 중 75 사용.
- `courseBuild.syncBuildsTodayBy`: **시드니/4박5일 human ok 6**, 요코하마/3박4일 ok 1. 만든 결과는 21곳(저장 가능)인데 같은 코스를 하루 6번 다시 만듦 → 약 55회 낭비.
- `syncBuildSkippedToday` 19 — 상한(0.4 × 152 = 60) 넘은 뒤 방문자는 "코스를 만드는 중이에요"만 봄.
- 추정 원인: `dedupeInFlight(inFlightBriefBuilds, …)`(`courseBrief.ts` 동기 빌드)는 **서버 인스턴스 하나 안에서만** 중복을 막음. 빌드 20~30초 동안 다른 인스턴스로 간 요청(새로고침·대기 화면 재요청·다른 방문자)이 처음부터 다시 만듦. 성공한 빌드엔 쿨다운이 없음(실패만 1시간).

## 1. 할 것
1-1. **동시 빌드 잠금(인스턴스 간)** — 동기 빌드 시작 전 `place_candidate_cache` 에 `course-build-lock:{cacheKey}` 행을 원자적으로 잡는다(`insert … on conflict do nothing` 또는 created_at 이 3분 지난 행만 덮어쓰기). 못 잡은 요청은 Google 을 부르지 않고 기존 "만드는 중"(preparing) 응답으로 돌린다. 빌드가 끝나면(성공·실패 모두) 잠금 해제. 잠금 유효 3분(그 뒤 자동 무효).
1-2. **같은 코스 하루 1번** — 동기 빌드가 **성공**해도 같은 cacheKey 는 Google 하루(PT 날짜, `ptDateString`) 안에 다시 동기 빌드하지 않는다. 그 사이 캐시를 못 읽으면(저장 실패 등) preparing. 실패 쿨다운(1시간)은 그대로.
1-3. **직접 검색 최소 보장** — 사용자 몫(오늘 상한 − 워밍 몫) 안에서 `user:course-sync` 가 쓸 수 있는 양을 "사용자 몫 − 30"으로 제한해, 사람의 직접 장소 검색(`user:search` 등)이 하루 최소 30회는 남게 한다. 지금 `SYNC_BUILD_SHARE_OF_DAILY = 0.4`(오늘 상한 기준 60) 대신 위 기준과 둘 중 작은 값. 상수는 `courseBuildStatus.ts` 에 이름 붙여 둔다(`SEARCH_MIN_RESERVE = 30`).
1-4. **대기 화면 재요청 점검** — 코스 페이지 `loading.tsx`·클라이언트가 "만드는 중"일 때 몇 초마다 다시 요청하는지 코드로 확인해 PR 본문에 적는다. 재요청이 빌드를 새로 일으키는 경로가 있으면 1-1 잠금을 거치게 한다.
1-5. **health 계측** — `courseBuild` 에 `syncBuildLockedToday`(잠금 때문에 건너뛴 수)·`syncBuildRepeatBlockedToday`(1-2 로 막은 수) 추가.
1-6. **테스트** — 잠금 획득·만료(3분)·해제, 같은 날 성공 뒤 재빌드 차단, 다음 PT 날짜엔 허용, 1-3 몫 계산(예: 상한 152 · 워밍 몫 76 → course-sync 최대 46).

## 2. 확인할 것
- `curl -s https://www.tradule.co.kr/api/health` → `courseBuild.syncBuildLockedToday`·`syncBuildRepeatBlockedToday` 표시.
- 다음 날부터 `syncBuildsTodayBy` 에서 같은 코스 `ok` 가 **2 이상 안 나옴**.
- `maps.text-pro.todayBySource["user:course-sync"]` 가 (사용자 몫 − 30) 이하, `user:search` 가 막히지 않음.
- 이미 만들어진 코스(색인 13개) 페이지 동작·응답 시간 그대로. tsc · eslint · vitest · next build 통과.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 코스 내용·알고리즘 변경.
- 하루 상한·월 한도·워밍 몫(`WARM_SHARE_OF_DAILY`) 변경, 새 유료 API, Google 호출 증가.
- 비밀값·환경변수·결제 설정·`.github/workflows/claude.yml` 변경, 새 DB 테이블(기존 `place_candidate_cache` 사용).
