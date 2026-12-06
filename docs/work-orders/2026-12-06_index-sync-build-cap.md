# 작업 지시서 — 색인 코스 동기 빌드 실패 쿨다운·몫 상한·진단 (2026-12-06, 이슈 #611)

근거(2026-12-06 16:18 KST /api/health): `maps pacing: text-pro 148/147`. text-pro todayBySource `user:course-sync` 101 · warm 47, syncBuildsToday 6. 저장본이 없던 도쿄 2박3일·다낭 3박4일을 사람 요청이 동기 빌드(cache-miss)로 6번 시도해 대부분 실패 → 하루 몫만 소진 → 14:43 워밍 홍콩3일 실패(워밍 몫 소진 pacing:text-pro).

## 할 것
1. 같은 조합 동기 빌드(`course-sync`) 실패 시 60분 쿨다운 — 그 동안 Google 호출 없이 "preparing"(200, noindex).
2. `user:course-sync` 가 text-pro 오늘 상한의 40% 를 넘으면 그날은 색인 코스도 동기 빌드 대신 "preparing". 비율은 상수 + 테스트로 고정.
3. health `courseBuild.syncBuildsTodayBy: [{course, ok, failed}]`(최대 10) · `syncBuildSkippedToday`.
4. 단위 테스트: 쿨다운 / 몫 상한 / 정상 시 기존 동작.

## 하지 말 것
`COURSE_ALGO_VERSION` 올리기 · 특정 호텔 추천 · 워밍 횟수·몫(50%)·WARM_MIN_AGE 변경 · 유료 호출 증가 · 비밀값·환경변수·`.github/workflows/claude.yml` 변경.
