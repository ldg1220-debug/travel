# 작업 지시서 — 해외 색인 코스 식사 장소 3곳이 영문 이름만으로 표시(타이베이·홍콩·방콕) — 한글 이름 후보 우선·health 진단

작성: 2026-12-08 · Cowork 자동 검증 (이슈 #635)

- 근거: 색인 코스 12개 JSON-LD 장소 이름 중 한글 없는 3개(모두 식사) — 타이베이 `Taihodien Restaurant`, 홍콩 `Bakehouse (Wan Chai)`, 방콕 `J's Restaurant Thatien`.
- 할 것: ① 원인 확인(PR 본문) ② 식사 후보는 같은 조건이면 한글 이름 우선(없으면 영문 허용, 하루 식사 ≥1·#634 한식당 제외 유지) ③ health `courseBuild.mealsByRegion.*.nonHangulMealNames` 추가 ④ 추가 Google 호출 없이, 테스트 추가.
- 확인: `/api/health` → `mealsByRegion["타이베이:3"|"홍콩:3"|"방콕:4"].nonHangulMealNames` 존재, 12-09 17시 워밍 뒤 합계 3 → 0~1, `zeroMealDays` 모두 [], text-pro 사용량 증가 없음.
- 금지: COURSE_ALGO_VERSION 변경, 특정 호텔 추천, 비밀값·환경변수·claude.yml 변경, 워밍·색인 코스 수·Google 호출 증가.
