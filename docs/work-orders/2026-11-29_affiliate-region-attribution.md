# [Cowork 지시서] 제휴 클릭을 코스(지역)별로 볼 수 없음 — 코스 페이지 eSIM sub_id 지역 추가 · health 제휴 클릭 지역별 합계 (Issue #489)

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-11-29_affiliate-region-attribution.md` 로 저장. 완료 지시서는 오래된 것부터 지워 10개 유지. 본 작업과 같은 PR.

## 0-1. 근거 (2026-11-29 20시 KST 운영 실측, PR #488 배포 후)
- 색인 코스 12개 페이지의 제휴 링크 `sub_id`:
  - 숙소: `tradule_{지역}_0` (12/12) · 입장권: `tradule_{지역}_ticket`
  - **eSIM: 해외 9개 코스 모두 `sub_id=course_page_esim`** — 어느 코스에서 눌렀는지 Travelpayouts 정산 화면에서 구분 불가.
- `/api/health` `affiliateClicks` 는 event·provider·surface 별 합계만 있음. 클릭 이벤트 props 에는 `region` 이 있으나 지역별 합계가 없음 → 수익 판단 지표 부족.

## 1. 할 것
1. `src/app/(app)/course/[region]/[days]/page.tsx` — `esimAffiliateLinks("course_page_esim")` 를 `tradule_{지역}_esim` 으로. 계획 화면(`planner_esim`)은 그대로.
2. `src/lib/server/affiliateClickStats.ts` — `affiliateClicks.byRegion`: `props.region`(없으면 "unknown") 별 오늘(KST)·최근 7일 클릭 합, 7일 많은 순 상위 12개. 쿼리 1개 추가, 실패 시 null(health ok 에 영향 없음).
3. 테스트: (a) 코스 페이지 eSIM 링크 sub_id `tradule_도쿄_esim` 형식(인코딩 포함) (b) byRegion 집계 — region null → "unknown", 정렬, 상위 12 자르기.

## 2. 확인할 것 (병합 후 운영)
- `curl -s https://www.tradule.co.kr/course/도쿄/2박3일 | grep -o 'sub_id=[^&]*esim'` → `sub_id=tradule_%EB%8F%84%EC%BF%84_esim` 2건, `course_page_esim` 0건.
- 국내 코스(제주·부산·경주)에는 eSIM 링크 없음 유지.
- `/api/health` → ok=true, `affiliateClicks.byRegion` 배열 존재.
- 링크 이동 대상 URL(yesim.tech/ko/, airalo.com)·marker 765548·campaign_id 변경 없음.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 제휴 대상·marker·campaign_id 변경, 새 유료 API·LLM 호출, 워밍 횟수 변경, DB 스키마·사용자 데이터 변경, 비밀값·환경변수·claude.yml 수정, 디자인 변경.
