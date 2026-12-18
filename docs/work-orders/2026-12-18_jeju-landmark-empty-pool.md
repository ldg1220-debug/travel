# [Cowork 지시서] 제주 2박3일 코스 대표 명소 0곳 — 명소 없는 결과로 저장본 덮어쓰지 않기 + 원인 기록

작성: 2026-12-18 · Cowork 자동 검증 · 이슈: #706

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-18_jeju-landmark-empty-pool.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지합니다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-18 20시 KST 운영 실측)
- `/api/health` `courseBuild.lastAnchorReport`: region 제주 · days 3 · `placed: []` · 사전 대표 명소 8곳 전부 `ensure-min-landmarks` / `not-in-landmark-pool` 로 빠짐. Autopilot 19:29 도 "2일차 식사 0 (poolSize 0)" (#354).
- 운영 `/course/제주/2박3일`: 9곳 · 61.3km, 성산일출봉·우도·섭지코지 등 대표 명소 0곳(시장·식당 위주).
- 이 결과가 `isCacheableBrief` 를 통과해 26시간 저장본이 됨 → 색인 13/13 fresh.
- 워밍 경고 `필요 약 143 / 몫 76` — 워밍 몫 부족으로 명소 후보 검색이 건너뛰어졌을 가능성(확정 안 됨).

## 1. 할 것
1. 원인 확인(코드): 명소 후보 풀(`ensureMinLandmarks` 의 `pool`)이 비는 경로를 찾아 PR 본문에 적는다(확정 못 하면 "후보").
2. 저장 가드: 사전 대표 명소 3곳 이상 지역에서 결과의 사전 명소가 0곳이면 저장 불가. 이전 저장본은 그대로 둔다. 읽기 쪽(`isFreshBriefPayload`)에 넣으면 지금 제주 저장본이 바로 빠지는지 확인해 PR 본문에 적는다.
3. 기록: health `courseBuild.landmarkGuardSkippedToday: [{ course, count }]`.
4. 테스트(vitest): (a) 명소 0곳 저장 불가 (b) 1곳 이상 기존대로 (c) 사전 없음/3곳 미만 영향 없음.

## 2. 확인할 것 (병합·배포 후)
- `/api/health` → `courseBuild` 에 새 칸이 보이고 ok=true.
- 다음 워밍 뒤 `lastAnchorReport` 가 제주이고 `placed` 가 비면 가드 건수 ≥ 1, `/course/제주/2박3일` 이 명소 0곳짜리로 새로 바뀌지 않음.
- 다른 색인 12개 코스는 계속 fresh(missing 0).

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 · 특정 호텔 추천 · 하루 상한/워밍 몫/동기 빌드 몫 숫자 변경 · 비밀값·환경변수·`.github/workflows/claude.yml` 변경 · 제주 사전 명소 목록을 손으로 고쳐 증상만 가리기.
