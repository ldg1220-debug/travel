작성: 2026-12-23 · Cowork 자동 검증

# 삿포로 코스만 Klook 숙소 링크가 도시 페이지 대신 공통 랜딩(/ko/hotels/)으로 감 — KLOOK_CITY_IDS 에 삿포로 추가 + 색인 13개 지역 누락 방지 테스트

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-23_klook-sapporo-hotel.md` 로 저장한다. 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-23 10시 KST 운영 실측)
- 색인 코스 13개 중 **삿포로 3박4일만** "Klook에서 숙소 보기" 링크가 도시 숙소 페이지가 아니라 공통 랜딩으로 간다.
  - 삿포로: `u=https://www.klook.com/ko/hotels/` (sub_id `tradule_삿포로_0`)
  - 도쿄(비교): `u=https://www.klook.com/ko/destination/c28-tokyo/3-hotel/`
- 원인: `src/lib/lodgingAffiliate.ts` 의 `KLOOK_CITY_IDS` 에 삿포로가 없다(나중에 추가된 색인 지역). 공통 랜딩은 도시를 다시 골라야 해서 클릭 → 예약 전환이 떨어진다(DIRECTION "제휴 동선", 2순위 수익).
- Klook 사이트 검색 결과에서 삿포로 도시 페이지 `https://www.klook.com/en-US/destination/c133938-sapporo/` 가 확인됨 → cityId 후보 `c133938-sapporo`.

## 1. 할 것
1. `KLOOK_CITY_IDS` 에 `삿포로: "c133938-sapporo"` 추가 (주석에 확인 출처 URL 한 줄).
   - 가능하면 `https://www.klook.com/ko/destination/c133938-sapporo/3-hotel/` 를 열어 삿포로 숙소 목록 페이지인지 확인한다. 열어 볼 수 없으면 "확인 못 함"으로 PR 보고에 적고 그대로 진행(검색 결과로 도시 id 는 확인됨).
2. 테스트 추가: 삿포로 요청 시 Klook 숙소 링크의 `u` 가 `/ko/destination/c133938-sapporo/3-hotel/` 이고 marker=765548·campaign_id=137·p=4110·sub_id 가 그대로인지. 그리고 **색인 코스 13개 지역 전부가 `KLOOK_CITY_IDS` 에 있는지** 확인하는 테스트(색인 지역 목록 상수가 있으면 그것과 대조) — 다음에 지역이 추가될 때 빠지지 않게.

## 2. 확인할 것
- 배포 뒤 `/course/삿포로/3박4일` HTML 에서 "Klook에서 숙소 보기" 링크의 `u=` 가 `https%3A%2F%2Fwww.klook.com%2Fko%2Fdestination%2Fc133938-sapporo%2F3-hotel%2F`.
- 다른 12개 코스의 Klook 숙소 링크는 변화 없음.
- tsc · eslint · vitest · next build 통과.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지.
- 특정 호텔 추천·특정 호텔 페이지 링크 금지(도시 숙소 목록 페이지만).
- 환경변수·비밀값·`.github/workflows/claude.yml` 변경 금지. Google 호출 추가 금지.
