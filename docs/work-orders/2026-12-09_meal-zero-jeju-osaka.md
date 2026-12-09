# 색인 코스 식사 0끼 — 제주 2박3일 3일 모두 식당 0곳, 오사카 2박3일 3일차 0곳

작성: 2026-12-09 · Cowork 자동 검증 (이슈 #655)

## 근거
- 제주:3 `mealsPerDay [0,0,0]` · `zeroMealDays [1,2,3]` · `mealGapReasons` 없음. 오사카:3 3일차 `candidatesWithin3km 0 · nearestRestaurantKm null`, `신사이바시`·`쓰텐카쿠` 가 `ensure-min-landmarks / not-in-landmark-pool`.

## 할 것
1. 제주(국내)에서 식당을 못 넣는 원인 수정 + 국내도 `mealGapReasons`(후보 수·걸러낸 이유) 기록.
2. 오사카 3일차 후보 0 원인 수정(새 유료 호출 없이 이미 받은 후보 재사용).
3. `신사이바시`·`쓰텐카쿠` 이름·별칭 문제 수정.
4. 색인 12개 코스 모두 종일시설 날 외 `zeroMealDays` 비도록, 단위 테스트로 방지.

## 하지 말 것
COURSE_ALGO_VERSION · 워밍 횟수/색인 코스 수 · 한도·TTL·WARM_SHARE_OF_DAILY · 새 유료 API · 비밀값·workflow·Vercel · 한식당 해외 식사(#633) · 영문 이름 우선(#635) 되돌리기.
