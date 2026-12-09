# 오늘 워밍에서 색인 코스 2개(후쿠오카3일·홍콩3일)가 워밍 몫 소진으로 갱신 실패 — 다음 워밍 전에 만료될 코스는 저장본 없는 코스처럼 오늘 상한까지

작성: 2026-12-09 · Cowork 자동 검증 · 이슈 #653

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-09_warm-share-expiring-courses.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (실측, 2026-12-09 18시 KST `/api/health`)
- `warnings`: `워밍 몫 부족: 필요 약 124 / 몫 115`.
- `lastWarmResult`: 처리 12건(성공 10) · 실패 후쿠오카3일·홍콩3일(워밍 몫 소진(pacing):text-pro).
- `warmTextProPerCourse 10.3` × 12 = 124 > `warmDailyShare 115`(text-pro 상한 154 × 0.75). 오늘 text-pro 사용 121 전부 warm, 사용자 0 → 상한 154 까지 33 남음.
- 브리프 TTL 26시간·워밍 하루 1회라 실패한 2개는 다음 워밍 전에 만료돼 저장본 없음 → "새로 고치는 중" 화면. 오래된 순 정렬이라 내일은 다른 2개가 같은 일을 겪는 순환.
- 저장본 없는 코스만 `runWithFullWarmShare`(상한 100%)를 쓴다(2026-12-08 §1-1). 만료 직전 코스는 75% 몫에 막힌다.
- 월 사용량은 여유: text-pro 1070/5000, routes 1250/10000.

## 1. 할 것
1. 이번에 갱신하지 않으면 다음 워밍 전에 TTL(26시간)이 끝나는 색인 코스를 missing 과 같이 `usesFullDailyShare` 대상에 넣는다. 순서는 missing → 만료 임박 → 나머지. 오늘 상한·월 한도 가드·사용자 요청 규칙은 그대로.
2. `lastWarmResult` / health 에 이 경로로 갱신된 코스 수(`전체 몫 사용 N건(missing a · 만료 임박 b)`)를 남긴다.
3. health `courseBuild.indexedExpiringBeforeNextWarm`(다음 워밍 예정 시각 전에 만료되는 색인 코스 수·이름) 추가, 1 이상이면 warnings 에 `다음 워밍 전 만료 예정 N개`.
4. #630 PR 본문의 "사용량 줄이는 방법" 중 새 유료 호출 없이 1건당 text-pro 를 줄일 수 있는 것이 있으면 1개만 적용, 없으면 PR 본문에 이유만(품질 저하·TTL 변경 없이).

## 2. 확인할 것
- 단위 테스트(만료 임박 경계값, 대상 순서, full share 대상, health 새 필드·경고 문구), tsc · eslint · vitest · next build.
- PR 본문: 다음 워밍(17시대 KST) 뒤 `lastWarmResult` 실패 0건, `indexedExpiringBeforeNextWarm` 0, `indexed.fresh 12`, text-pro `todayCount ≤ todayLimit`.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천.
- `WARM_SHARE_OF_DAILY`·월/일 한도·브리프 TTL(26시간) 변경, 워밍 횟수·색인 코스 수 늘리기, 크론 시각 변경.
- 비밀값·환경변수, `.github/workflows/claude.yml`, Vercel 설정 변경.
