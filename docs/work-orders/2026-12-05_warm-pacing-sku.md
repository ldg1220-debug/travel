# 작업 지시서 — 워밍 pacing 실패 SKU 진단 (Autopilot, 2026-12-05)

근거: health lastWarmResult 가 "워밍 몫 소진(pacing)" 으로 8건 실패(색인 missing 8/12). 어느 SKU 몫이 소진됐는지 알 수 없어 원인(Enterprise 일일 몫 vs Pro) 판단 불가.

## 할 것
1. `throttledSkus()` 추가(읽기 전용, 호출·비용 증가 없음).
2. 워밍 실패 라벨에 `:sku+sku` 덧붙임(`워밍 몫 소진(pacing):text-enterprise`).
3. 테스트 추가. 워밍 횟수·상한·COURSE_ALGO_VERSION 불변.
