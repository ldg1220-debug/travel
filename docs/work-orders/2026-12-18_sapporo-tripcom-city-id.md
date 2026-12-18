# [Cowork 지시서] 삿포로 코스 페이지에 트립닷컴 숙소 링크 0개 — cityId 641 추가

작성: 2026-12-18 · Cowork 자동 검증 (이슈 #696)

## 근거
- 12개 코스 페이지 중 삿포로 3박4일만 kr.trip.com 링크 0개. 원인: `TRIP_COM_CITY_IDS` 에 삿포로 없음(#686).
- cityId 641: us/sg/ph `sapporo-hotels-list-641`.

## 할 것
1. `TRIP_COM_CITY_IDS` 에 `삿포로: { id: 641, slug: "sapporo", label: "삿포로" }` + 출처 주석.
2. `tripComCityIds.test.ts` 에 삿포로 테스트 + 색인 코스 전 지역 매핑 검증 테스트.
3. 숙소 영역이 다른 해외 도시와 같은 형식인지 코드 확인. `KLOOK_CITY_IDS` 는 확인된 값 없으면 추가 금지.

## 확인
- `curl -s https://www.tradule.co.kr/course/삿포로/3박4일 | grep -o 'kr.trip.com[^"]*'` → `city=641` 링크 1개 이상.
- 다른 11개 코스 트립닷컴 링크 수 불변. tsc · eslint · vitest · next build 통과.

## 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 비밀값·환경변수·결제·`claude.yml` 변경, 미확인 cityId 추가, Google 호출·워밍·색인 코스 수 증가.
