# 작업 지시서 — 해외 색인 코스에 한식당 재등장(도쿄·홍콩·다낭·하노이·타이베이) — ensureDayMeals 가 한식당 거르기 뒤에 돌며 다시 넣음

작성: 2026-12-08 · Cowork 자동 검증 (이슈 #633)

## 근거 (2026-12-08 운영 실측)
- 해외 색인 코스 9개 중 5개에 한식당(한국요리 돈키호테·불고기얏짱·서라벌·독도·굽고·HanCook 한국식당·성수동석갈비)이 식사로 들어감.
- `capOverseasKoreanRestaurants(dayStops, 0)` 뒤에 도는 `ensureDayMeals` 의 `eligible` 에 `isKoreanRestaurant` 거르기가 없음.

## 할 것
1. `ensureDayMeals` 후보에서 해외일 때 `isKoreanRestaurant` 제외. 국내는 그대로.
2. cap 이후 장소를 들이는 다른 단계 점검 · 필요 시 같은 거르기(마지막 안전망).
3. health `mealsByRegion` 에 해외 코스 식사 장소별 category 기록 · 한식 메뉴 단어 판정 보강(현지 음역 오탐 없이).
4. 테스트: 해외 한식당 후보 제외 · 국내는 선택 · 현지 음역 통과.

## 확인할 것 (병합 후 다음 17시대 워밍 뒤)
- `/course/도쿄/2박3일`·`홍콩/2박3일`·`다낭/3박4일`·`하노이/3박4일`·`타이베이/2박3일` 식사에 위 한식당 없음.
- `/api/health` ok=true · 12개 코스 `zeroMealDays` 모두 [] · 식사 장소 유형 기록 보임.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 · 특정 호텔 추천 · 유료 사용 증가 · 비밀값/환경변수/`.github/workflows/claude.yml` 변경.
