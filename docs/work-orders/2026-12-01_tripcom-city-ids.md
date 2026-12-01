# [Cowork 지시서] 홍콩·타이베이·세부·하노이·경주 Trip.com 숙소 링크 — 도시 ID 5개 추가 (이슈 #564)

작성: 2026-12-01 22시 KST · Cowork 자동 검증

- 원인: `src/lib/tripComCityIds.ts` 에 홍콩·타이베이·세부·하노이·경주 cityId 없음 → 색인 코스 12개 중 5개에서 Trip.com 숙소 링크 누락.
- 할 것: 홍콩 58 · 타이베이 617 · 하노이 286 · 경주 3675 추가(출처 URL·확인일 주석), 세부 1239 는 kr.trip.com 페이지 직접 확인 후 추가, 이름 매칭 충돌 점검, 테스트.
- 하지 말 것: COURSE_ALGO_VERSION 변경 · 특정 호텔 링크 · 위 5개 외 cityId 추측 · 비밀값/환경변수/claude.yml 변경.
- 배포 후 확인: `curl -s https://www.tradule.co.kr/course/홍콩/2박3일 | grep -o 'trip.com/hotels/list?city=58'` (타이베이 617, 하노이 286, 경주 3675, 세부 1239 동일), 기존 7개 코스 링크 수 불변, 클릭 이벤트 provider=trip 유지.
