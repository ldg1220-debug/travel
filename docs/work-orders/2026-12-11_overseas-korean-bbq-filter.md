# 해외 코스 한식 고기구이집 재등장 — korean_barbecue_restaurant 를 한식당으로 판정 (2026-12-11)

- `isKoreanRestaurant()` 가 category `korean_barbecue_restaurant` 를 분류만으로 한식당 판정
- `KOREAN_NAME_PATTERN` 에 `韓式`·`韓國`·`韩式`·`韩国` 추가
- `KOREAN_LIKE_TYPES` 에 `korean_barbecue_restaurant` 추가
- 단위 테스트 추가, 국내 코스·일본 야키니쿠 판정 불변, `COURSE_ALGO_VERSION` 불변
- 확인: 다음 워밍 뒤 `/api/health` courseBuild.mealsByRegion 홍콩·타이베이에 korean_barbecue_restaurant 0건
