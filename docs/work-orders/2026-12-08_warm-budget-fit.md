# 색인 코스 12개 매일 갱신이 워밍 몫(114/일)에 안 들어가는지 — 코스별 text-pro 사용량·필요량을 health 에

작성: 2026-12-08 · Cowork 자동 검증 · 이슈 #629

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-08_warm-budget-fit.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (실측, 2026-12-08 08시 KST)
- #627/#628 병합 후 타이베이·세부는 500 대신 200 "새로 고치는 중" 화면. 저장본은 여전히 없다(`versionProgress.missing 2`, `indexedUnavailableToday 2`).
- #628 PR 이 §1-1 숫자(색인 코스 1건당 text-pro, 12개 매일 갱신 필요량)를 산출하지 못했다.
- Cowork 추정: 어제 워밍 `todayBySource.warm 87` / 8건 → 1건당 약 11 → 12개 약 130/일. text-pro `todayLimit 152` × `WARM_SHARE_OF_DAILY 0.75` = 114/일 → 12개 매일 갱신이 몫에 안 들어간다(추정). 브리프 TTL 26시간이라 매일 다 갱신해야 한다.

## 1. 할 것
1. 워밍 실행 기록에 코스별 text-pro 사용량을 남긴다(새 유료 호출 없이).
2. `/api/health` `courseBuild` 에 `warmTextProPerCourse`(최근 7회 평균) · `warmDailyNeed`(평균 × 색인 코스 수) · `warmDailyShare`(오늘 text-pro 상한 × 워밍 몫) 추가.
3. `warmDailyNeed > warmDailyShare` 이면 `warnings` 에 `워밍 몫 부족: 필요 약 N / 몫 M`.
4. 1건당 사용량을 더 쓰지 않고 줄일 방법을 코드에서 찾아 PR 본문에 1~3개. 몫 비율·한도 변경은 하지 말고 동근님 결정 사항으로 보고만.

## 2. 확인할 것
- 단위 테스트(코스별 집계, health 새 필드·경고 문구), tsc · eslint · vitest · next build.
- PR 본문 "Cowork가 확인할 것": 다음 워밍(17시대 KST) 뒤 `/api/health` 의 세 숫자와 경고 유무.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천.
- `WARM_SHARE_OF_DAILY`·월/일 한도·브리프 TTL(26시간) 변경, 워밍 횟수·색인 코스 수 늘리기.
- 비밀값·환경변수, `.github/workflows/claude.yml`, Vercel 설정 변경.
