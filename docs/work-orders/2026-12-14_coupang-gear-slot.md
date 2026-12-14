# 여행 준비물 제휴 블록(쿠팡 파트너스) — env 로만 켜지는 슬롯 + 클릭 집계

작성: 2026-12-14 · 이슈 #684 (동근님 요청)

## 요약

- `src/lib/coupangPartners.ts` — env `NEXT_PUBLIC_COUPANG_GEAR_LINKS`(JSON 배열 `{label,url,kind}`). 비었거나 깨지면 빈 배열(깨진 JSON 은 console.warn 1회).
- `src/components/TravelGearLinks.tsx` — 제목 "여행 준비물", 가로 스크롤 칩, 제휴 고지 1줄, `rel="sponsored nofollow noopener"`. env 가 비면 렌더 0.
- 배치 두 곳: 코스 상세(숙소 블록 아래·일자별 카드 위) · `/planner` 해외 계획(`PlannerEsimSection` 안, eSIM 아래).
- 클릭 집계: `gear_click`(surface course|planner, props `{provider:"coupang",kind,region}`) — `AFFILIATE_CLICK_EVENTS`·`featureEvents.ts`·`featureEventLabels.ts`("준비물 링크 클릭")·`/admin` `AFFILIATE_LABELS`. 새 테이블·라우트 없음.
- 하지 말 것: 상품·가격·순위 하드코딩, 비밀키 NEXT_PUBLIC, 애드센스 슬롯과 겹침, 고지 축소, 비밀값·vercel.json·claude.yml 변경.
- 동근님 할 일: 쿠팡 파트너스 승인 후 링크 3~6개를 Vercel env `NEXT_PUBLIC_COUPANG_GEAR_LINKS` 에 JSON 으로 입력(코드 수정 없음).
