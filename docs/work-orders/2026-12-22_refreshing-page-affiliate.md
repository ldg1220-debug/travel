# [Cowork 지시서] 다낭 3박4일 '새로 고치는 중' 화면 — 제휴 링크 0개, 저장본 없을 때도 숙소·eSIM 링크 보이기 (2026-12-22)

- `/course/다낭/3박4일` 이 9회 연속 refreshing 화면 · 제휴 링크 0개. 숙소·eSIM 링크는 지역 이름만으로 만들어져 Google 호출이 없다.
- 할 것: `src/app/(app)/course/[region]/[days]/page.tsx` 의 refreshing 화면에 `LodgingAffiliateLinks` + (해외만) `EsimAffiliateLinks` — "코스 모아 보기" 아래, "다른 코스 둘러보기" 위. 클릭 이벤트는 기존 이름, "refreshing" 으로 구분. `page.test.ts` 테스트 추가.
- 확인: 배포 후 다낭 curl 에 kr.trip.com·eSIM 링크 1개 이상(정상 복귀 시 테스트로 대체) · 정상 코스 제휴 링크 수 변화 0 · health maps 사용량 변화 0.
- 하지 말 것: COURSE_ALGO_VERSION · 특정 호텔 추천 · noindex/상태 코드 변경 · Google 호출 기능 추가 · 몫 숫자 · 비밀값/환경변수/claude.yml.
