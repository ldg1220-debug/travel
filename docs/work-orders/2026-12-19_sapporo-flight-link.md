# [Cowork 지시서] 삿포로 코스 페이지에 항공권 제휴 링크 0개 — 항공 도시표에 삿포로(SPK) 추가 + 색인 코스 누락 방지 테스트

작성: 2026-12-19 · Cowork 자동 검증 (이슈 #718)

## 근거 (2026-12-19 10시 KST 실측)
- 색인 코스 13개 중 `/course/삿포로/3박4일` 만 숙소 링크(city=641) 1개뿐, 항공권 링크 없음. (경주는 공항이 없어 일부러 숨김 — 정상)
- 원인: `src/lib/flightCodes.ts` 의 `FLIGHT_CITIES` 에 삿포로 없음 → `flightCityFor("삿포로")` = null → `FlightPriceCard` 숨김.

## 할 것
1. `FLIGHT_CITIES` 에 `삿포로: { code: "SPK", aliases: ["SPK", "CTS"], domestic: false }` 추가. `acity=spk` 확인.
2. 테스트: `INDEXED_COURSES` 모든 지역이 `FLIGHT_CITIES` 에 있거나 "공항 없음" 목록(경주)에 명시.
3. 삿포로 항공 링크가 `trip_sub1=flight_course_…` 규칙으로 나오는지 테스트로 고정.

## 확인할 것
- `curl -s https://www.tradule.co.kr/course/%EC%82%BF%ED%8F%AC%EB%A1%9C/3%EB%B0%954%EC%9D%BC | grep -o 'kr.trip.com/flights/[^"]*' | head -1` → `dcity=sel&acity=spk` 포함.
- `/api/health` ok=true 유지, Google 호출 수 변화 없음.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 · 특정 호텔 추천 · 비밀값/환경변수/결제/`claude.yml` 변경 · 항공 조회 횟수·캐시 주기 늘리기.
