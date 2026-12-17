# 이용자 검색 몫을 워밍 사용량과 분리 — 워밍이 오늘 몫을 다 써도 이용자 몫(50%)은 남게

작성: 2026-12-13 · 동근님 직접 요청 (이슈 #676)

- `reserveMapsOp` ②: 사용자 요청은 `today < todayLimit` 이거나 (오늘 사용자 사용분 = today − 백그라운드) < todayLimit − warmCap(todayLimit) 이면 허용.
- `hasMapsHeadroom`·`isMapsThrottled` 도 같은 기준. 월 한도·콘솔 하루 상한·429 는 그대로.
- 하지 말 것: COURSE_ALGO_VERSION · MAPS_FREE_LIMITS · MAPS_BUDGET_RATIO · DAILY_PACING_MIN · TTL 변경, DB 카운터 수정, 비밀값·결제·vercel.json·claude.yml.
- 확인: /planner 해외 "삿포로 공항" 검색 결과 · /api/health `todayBySource.user:search` 증가.
