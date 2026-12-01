# 작업 지시서 — Trip.com 직접 제휴 링크 (항공권 버튼 → Trip.com · 숙소 Trip.com 버튼 켜기)

작성: 2026-12-01 · Cowork (동근님 요청: "trip.com 은 따로 어필리에이트 가입되어 있잖아")

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-12-01_tripcom-direct-affiliate.md` 로 **그대로** 저장한다. 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(`docs/cowork-rules.md` 규칙 4). **브랜치만 남기지 말고 PR 까지 연다.**

## 0-1. 근거
- 동근님은 **Trip.com Affiliate Platform 에 직접 가입**돼 있다(Travelpayouts 의 Trip.com 은 심사 탈락). 동근님이 플랫폼에서 만든 링크(2026-12-01):
  `https://kr.trip.com/flights/?Allianceid=9116976&SID=323041300&trip_sub1=&trip_sub3=D21724929`
  → `Allianceid=9116976`, `SID=323041300`, `trip_sub3=D21724929`. URL 에 그대로 노출되는 공개 값이라 **코드 상수(기본값)로 넣는다**(환경변수 불필요, Klook 기본값과 같은 방식).
- 지금 `src/lib/flightLinks.ts` `buildFlightLink` 는 Travelpayouts Trip.com `campaign_id`(`NEXT_PUBLIC_TP_CAMPAIGN_TRIPCOM`)가 비어 있어 **항상 Aviasales 링크**로 간다(PR #538 배포 후 오사카 코스 페이지 실측: `aviasales.com/search/ICN2904OSA11051?...&marker=765548`).
- 숙소 `src/lib/lodgingAffiliate.ts` 의 Trip.com 버튼도 같은 이유로 **숨겨져 있다**(146행 `env.campaign.trip ? … : null`). 목표 2순위 = 숙소 제휴 수익.

## 1. 할 것
1. **Trip.com 직접 제휴 링크 함수** `tripComAffiliateUrl(target: string, sub1: string)` — 대상 kr.trip.com URL 에 `Allianceid=9116976`·`SID=323041300`·`trip_sub3=D21724929`·`trip_sub1=<위치>` 를 붙인다(기존 쿼리 보존, 같은 키는 덮어씀). tp.media 로 감싸지 않는다.
   - `trip_sub1` 값(영문 소문자·숫자·밑줄만, 64자 이하): 예 `flight_course_osaka` 처럼 **종류_위치_도시**. 도시는 한글 대신 기존 공항/도시 코드나 영문 키. Trip.com 실적 화면에서 출처를 나눠 보려는 용도.
2. **항공권 버튼**: `buildFlightLink` 를 Trip.com 직접 제휴 우선으로 — 대상 URL 은 PR #538 의 `kr.trip.com/flights/showfare?dcity…&acity…&ddate…&rdate…` 형식 그대로(+ Allianceid/SID). 특가처럼 날짜가 없으면 `https://kr.trip.com/flights/` 에 dcity·acity 만. Aviasales 링크는 코드에 남겨 두되 기본으로 쓰지 않는다(상수 하나로 되돌릴 수 있게).
3. **숙소 Trip.com 버튼 켜기**: Travelpayouts campaign 이 없어도, `resolveTripComCity` 로 cityId 가 확인된 도시면 Trip.com 버튼을 보인다. 링크는 기존 `kr.trip.com/hotels/list?city=…` 대상에 1번 함수로 제휴값을 붙인다(`trip_sub1` = `hotel_<surface>_<도시>`). 버튼 순서·문구·고지(`AffiliateDisclosureNote`)·`rel="sponsored nofollow noreferrer"`·`lodging_click`(provider `trip`) 는 기존 규칙 그대로. **특정 호텔 페이지로 보내지 않는다(목록·검색만).**
4. 클릭 집계(`flight_click`·`lodging_click`)의 provider 값이 `trip` 으로 남는지 테스트.
5. 테스트: 제휴값 3개 + trip_sub1 이 붙는다 / 기존 쿼리(날짜·도시) 유지 / trip_sub1 정규화 / cityId 없는 도시는 Trip.com 숙소 버튼 없음 / Agoda·Booking·Klook 등 다른 버튼 결과 불변.

## 2. 확인할 것 (배포 후 Cowork 실측)
- `/course/오사카/2박3일` 항공권 "항공권 검색" href 가 `kr.trip.com/flights/showfare?…Allianceid=9116976&SID=323041300…trip_sub1=flight_course_…` 이고, 열면 인천→오사카·날짜가 채워진 검색 결과(안 채워지면 보고에 적고 `kr.trip.com/flights/` + 도시만으로 대체).
- 오사카·도쿄·방콕 코스 페이지 숙소 칸에 "트립닷컴에서 … 숙소 보기" 버튼이 보이고 href 에 Allianceid·SID.
- `/api/flights/lowest?city=오사카` 의 url 도 Trip.com 제휴 링크. health ok=true.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지(목록·검색 페이지만).
- 비밀값/환경변수/claude.yml 변경 금지(제휴값은 코드 상수), DB 스키마 변경 금지, 새 Google/LLM 호출 금지.
- 다른 제휴(Agoda·Booking·Rakuten·Klook·eSIM·입장권) 링크 동작 변경 금지.
