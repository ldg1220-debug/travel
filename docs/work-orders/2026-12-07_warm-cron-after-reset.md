# [Cowork 지시서] 워밍 크론을 구글 하루 몫 리셋 직후(17시 KST)로 — 색인 코스 500 반복 막기

작성: 2026-12-07 · 동근님 요청 (Cowork 정리) · 이슈 #613

## 근거
- 워밍 크론 `0 5 * * *` = 14:00 KST, 구글 하루 몫(mapsBudget)은 태평양 자정 = 17:00 KST(겨울)/16:00 KST(서머타임) 리셋 → 워밍이 몫 소진 직전 3시간에 돌아 pacing 실패·코스 500 반복(12-02·04·05·06).

## 할 것
1. `vercel.json` warm-course-brief schedule `0 5 * * *` → `0 8 * * *` (08:00 UTC = 17:00 KST).
2. `courseBuildStatus.ts` 175·268행 주석 08:00 UTC 로, GitHub Actions 워밍은 "과거/폐지" 표시. `warm-course-brief/route.ts` WARM_MIN_AGE 주석에 "리셋 직후 실행이라 워밍이 그날 몫을 먼저 쓴다".
3. 일정에 의존하는 문서 맞춤.

## 확인
- tsc · eslint · vitest · next build 통과.
- 병합 후 Vercel Cron Jobs 에서 "At 08:00 AM UTC".
- 다음 날 17~18시 KST 이후 `/api/health`: `lastWarmAt` 08시대 UTC, `lastWarmResult` 실패 없음, `versionProgress.missing` 0, 색인 12개 코스 200.

## 하지 말 것
- COURSE_ALGO_VERSION 변경·특정 호텔 추천 금지 / WARM_SHARE_OF_DAILY·SYNC_BUILD_SHARE_OF_DAILY·한도 숫자 변경 금지 / 크론 추가 금지 / 비밀값·환경변수·claude.yml 금지.
