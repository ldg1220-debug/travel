# [Cowork 지시서] 방콕 3박4일 4일차 식당 0곳 — 식사 보강 검색이 하루 몫(503)에 막히면 이미 받은 후보로 채우고 실패 사유 기록

작성: 2026-12-21 · Cowork 자동 검증 · 이슈 #755

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-21_meal-pool-seed-on-paced.md` 로 저장. 완료 지시서는 오래된 것부터 지워 10개 유지(진행 중인 `2026-12-17_meta-instagram-webhook.md` 는 지우지 말 것). 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-21 02시 KST 실측)
- 운영 `/course/방콕/3박4일` 4일차: 아룬 사원 · 퍼블릭 뷰포인트 · 딸랏 너이 골목 — **식당 0곳** (하루 식사 ≥1 규칙 위반).
- `/api/health` `courseBuild.mealsByRegion["방콕:4"]`: `mealsPerDay [1,1,1,0]`, `zeroMealDays [4]`, `mealGapReasons [{day:4, poolSize:0, eligible:0, donorDays:0, nearestRestaurantKm:null}]`.
- 같은 시각 `maps` text-pro 오늘 160/156 (하루 몫 넘음), text-enterprise 47/47 — 식사 보강 검색(`fetchAreaCandidates`)이 하루 몫(503)으로 실패해 `mealPool` 이 **완전히 비어** 있었던 것으로 보인다(`fetchArea(...).catch(() => [])` 라 실패가 기록되지 않음).
- 같은 빌드 1~3일차에는 식당이 들어가 있다 → 처음 코스 만들 때 받은 후보(식당 포함)는 있었는데 `mealPool`(src/lib/server/courseBrief.ts 5249행 부근)에 넣지 않아 보강 단계가 쓰지 못했다.

## 1. 할 것
1. `mealPool` 을 처음 코스 생성 단계에서 이미 받은 후보 중 식당(`isFoodPlace` 기준과 같은 판정)으로 미리 채운다. **새 Places 호출 추가 금지** — 이미 메모리에 있는 후보만.
2. `ensureDayMeals` 의 `fetchArea` 실패(503 등)를 삼키지 말고 진단에 남긴다: `mealGapReasons[]` 에 `fetchFailed: true` 와 `failStatus`("paced"·"status-500"·"exception" — `classifyLandmarkFailure` 와 같은 분류 문자열만, 응답 본문·키 금지).
3. 해외 코스 기존 규칙은 그대로: 한식당 제외, 카페 제외, 한글 이름 후보 우선, `MEAL_SPREAD_MAX_KM` 한도.
4. 테스트: (a) fetchArea 가 503 으로 실패해도 미리 채운 풀에 반경 안 식당이 있으면 그 날 식사 1곳 (b) 실패 시 `mealGapReasons` 에 `fetchFailed/failStatus` 기록 (c) 미리 채운 풀의 한식당은 해외에서 여전히 제외.

## 2. 확인할 것
- vitest 신규 테스트 통과, 기존 식사 테스트 회귀 없음.
- 배포 후 다음 방콕/4 빌드에서 `mealsByRegion["방콕:4"].zeroMealDays` 가 `[]` 이거나, 남으면 `mealGapReasons` 에 `fetchFailed`·`failStatus` 가 보일 것.
- 코스 페이지 방콕/3박4일 4일차에 식당 1곳 이상.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지.
- 특정 호텔 추천 금지.
- 새 유료 API 호출·워밍 횟수·하루 몫 늘리기 금지(무료 한도 유지).
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
