# [Cowork 지시서] 워밍 '성공 11 · 저장대상 10' — 성공했는데 저장 안 된 코스 이름·이유 기록 (이슈 #749)

측정만: 워밍에서 코스를 만든 뒤 현재 버전 캐시 키의 `place_candidate_cache.created_at` 으로 `saved` 를 남기고,
미저장 이유(`spots(n<min)` · `beach` · `landmark` · `format` · `unknown`)를 `lastWarmResult`·`warmRuns[].courses[]` 에 기록한다.
지역 상한에 밀린 색인 코스 이름도 ` · 상한 밀림 …` 으로 남긴다. 저장 기준·WARM_* 상수·COURSE_ALGO_VERSION 은 변경 금지.

원문: https://github.com/ldg1220-debug/travel/issues/749
