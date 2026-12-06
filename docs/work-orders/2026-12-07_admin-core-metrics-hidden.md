# [Cowork 지시서] 관리자 '핵심 지표' 칸이 통째로 사라짐 — 실패해도 보이게 + 원인 조회 고치기

작성: 2026-12-07 · 동근님 요청 (Cowork 정리) · 이슈 #614

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-07_admin-core-metrics-hidden.md` 로 저장. 완료 지시서는 오래된 것부터 지워 10개 유지. 본 작업과 같은 PR.

## 0-1. 근거 (실측)
- 2026-12-07 동근님 화면: `/admin` 대시보드 맨 위 **"핵심 지표" 칸 전체가 사라짐**(사람 방문·유입 경로·제휴 클릭·저장 퍼널·Google 무료 사용량). 공지 발송·가입자 칸은 정상.
- 원인 구조: `src/app/api/admin/stats/route.ts` 가 `getAdminCoreMetrics()` 실패 시 `core: null` 로 삼키고, `src/app/(app)/admin/page.tsx` 는 `stats.core &&` 로 칸을 통째로 숨긴다 → 실패가 화면에 안 보인다.
- 같은 Google 사용량(`getMapsUsage`)은 `/api/health` 에서 정상 → 실패는 `adminCoreMetrics.ts` 의 `Promise.all` 안 DB 조회 중 하나일 가능성이 크다. 최근 관련 변경: #607, #559.

## 1. 할 것
1. `getAdminCoreMetrics` 의 조회들을 `Promise.allSettled` 등으로 조각별 독립 — 실패한 카드만 "불러오기 실패". `console.error("[admin/stats] core part failed: <이름>", err)`.
2. 응답에 `coreErrors: string[]` 를 넣고 화면 상단에 "일부 지표를 못 불러왔어요: …". `core` 전체가 null 이어도 칸 제목과 실패 안내는 보인다.
3. 각 SQL 을 `schema.sql` 기준으로 점검해 원인을 고친다. 재현 가능한 것은 vitest 로 막는다.
4. 운영 DB 컬럼·인덱스 문제면 코드로 우회하지 말고 PR 본문 "동근님 할 일" 에 SQL 을 적는다(마이그레이션 직접 실행 금지).

## 2. 확인할 것
- tsc · eslint · vitest · next build 통과.
- 배포 후 `/admin` 맨 위에 "핵심 지표" 칸이 보이고, Google 무료 사용량이 `/api/health` 의 maps count/freeLimit 와 같은 값. 실패 조각은 이름이 화면에 보인다.
- Vercel Logs 에서 `[admin/stats] core` 검색 결과를 PR 본문에 적기(못 보면 "못 한 것").

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지.
- Google·Vercel API 신규 호출 금지(카운터·DB 읽기만). 비밀값·환경변수·DB 마이그레이션 실행·`.github/workflows/claude.yml` 건드리지 않기.
