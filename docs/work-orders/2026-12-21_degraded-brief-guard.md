# [Cowork 지시서] 제주 코스가 부실한 내용으로 덮어써짐 — 검색 몫 소진 때 만든 코스는 저장하지 않고 지난 저장본 유지

작성: 2026-12-21 · Cowork 자동 검증 · 이슈 #771

## 근거 (2026-12-21 20시 KST 운영 실측)
검색 하루 몫 소진(text-pro 161/155) 상태에서 사람 UA 가 제주 코스를 열어, 그 자리에서 만든 부실한 코스(대표 명소 6곳→1곳, 1일차 2곳)가 멀쩡한 지난 저장본을 덮어썼다.
`buildSyncBrief` 는 검색 실패여도 `isCacheableBrief`(사전 명소 1곳 이상)만 넘으면 저장했다. 내일 워밍은 12개까지인데 대상이 13개라 제주(가장 최근 저장)는 맨 뒤로 밀린다.

## 할 것
1. 색인 코스 빌드에서 검색이 실패했고 사전 대표 명소 수 < min(days, 사전 수)이면 저장하지 않는다(구조·최종 저장, `recordConfirmedCoursePage` 포함). 사전 < `LANDMARK_GUARD_MIN_DICT`(3) 지역·검색 실패 없는 빌드는 그대로.
2. 걸리고 쓸 수 있는 지난 저장본(`peekStaleBrief`)이 있으면 그것을 보여 준다(`stale: true`). 없으면 새로 만든 것을 보여 준다. 동기 빌드 기록은 ok 로 세지 않고 `degraded(landmarks 1<3)` 사유를 남긴다.
3. 색인 코스 + 쓸 수 있는 지난 저장본 + 오늘 text-pro 몫 소진(`isMapsThrottled`)이면 동기 빌드를 시작하지 않고 저장본을 바로 보여 준다.
4. #770 채우기(`pickShortfallStop`) 뒤에도 1번 기준을 똑같이 적용(검색 실패가 없으면 지금처럼 채워 저장).
5. 워밍 순서: 저장본의 사전 대표 명소 수가 min(days, 사전 수) 미만인 색인 코스를 missing 바로 다음으로. 횟수(12)·하루 몫 그대로.
6. health: 부실해서 저장을 거른 건을 코스·사유와 함께 남긴다(`landmarkGuardSkippedToday`).
7. 테스트.

## 확인할 것
- tsc · eslint · vitest · next build 통과
- 배포 후 색인 코스 13개 200, 제주를 뺀 12개 장소·순서 그대로
- 다음 워밍(12-22 17:36 KST) 뒤: 제주 2박3일에 성산일출봉·우도 등 대표 명소 3곳 이상, `lastWarmResult` 에 제주가 "상한 밀림" 이 아님

## 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천
- `minViableSpots`, 저장본 보관 기간(26h·72h), 워밍 횟수·하루 몫 변경
- 새 Google 장소 검색·LLM 호출 추가
- 지금 저장된 제주 코스 삭제·읽기 단계 차단
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경
