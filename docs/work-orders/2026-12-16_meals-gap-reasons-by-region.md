# 지시서 — mealsByRegion 에 mealGapReasons 기록 (2026-12-16, Autopilot)

근거: health mealsByRegion 에서 다낭:4(2·4일차)·제주:3(2일차)이 식사 0 인데, 원인(mealGapReasons)은 lastAnchorReport(마지막 1건)에만 실려 지역별로는 볼 수 없다. DIRECTION "하루 식사 ≥1 유지" 의 측정 보강.

## §1
- `src/lib/server/courseBuildStatus.ts`: MealsSummary 에 mealGapReasons(선택) 추가, recordAnchorReport 가 지역 요약에 저장.
- 코스 생성 로직·Places 호출 불변 (COURSE_ALGO_VERSION 변경 없음, 재생성 비용 증가 없음).

## 하지 않는 것
식사 보강 알고리즘 변경(원인 확인 후 다음 실행에서).
