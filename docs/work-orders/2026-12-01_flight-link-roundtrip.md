@claude 아래 작업 지시서대로 작업하고 PR을 열어 주세요.

# 작업 지시서 — 항공권 칸 보완: 날짜 칸 크게 · Trip.com 에서 출발지 비고 편도로 열림

작성: 2026-12-01 · Cowork (동근님 요청)

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-12-01_flight-link-roundtrip.md` 로 **그대로** 저장한다. 완료된 지시서는 날짜가 가장 오래된 파일부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(`docs/cowork-rules.md` 규칙 4). **브랜치만 남기지 말고 PR 까지 연다.**

## 0-1. 근거 (2026-12-01 동근님 실기 확인, PR #547 배포 후)
- 오사카 코스 페이지에서 왕복 12/25~12/28 을 고르고 "항공권 검색" → Trip.com 항공권 첫 화면이 열리는데 **도착지 오사카·날짜 12/25 는 채워졌지만 ① 출발지가 비어 있고 ② "편도"가 선택돼 오는 날이 없음**.
  - 보낸 링크: `kr.trip.com/flights/?dcity=icn&acity=osa&ddate=…&triptype=rt&…&rdate=…`
  - `acity=osa`(도시 코드)는 먹혔고 `dcity=icn`(공항 코드)은 안 먹음 → Trip.com 은 **도시 코드**(서울 `sel`)를 기대하는 것으로 보인다.
  - `triptype=rt` 는 첫 화면에서 무시됨.
- 날짜 입력 칸이 너무 작다(동근님: "날짜 칸이 너무 작아"). 지금 `FlightPriceCard.tsx` 의 `inputCls` 가 한 줄 얇은 칸.

## 1. 할 것
1. **출발지 도시 코드**: Trip.com 링크의 `dcity` 는 공항 코드가 아닌 도시 코드로 보낸다 — ICN·GMP → `sel`, 그 밖은 `flightCodes.ts` 의 도시 코드(이미 `acity` 에 쓰는 값과 같은 규칙). 가격 조회(Travelpayouts `origin`)는 지금처럼 ICN/GMP 유지.
2. **왕복 전달**: 왕복이면 `triptype=rt` 와 함께 `flighttype=rt` 도 붙인다(Trip.com 화면별로 쓰는 이름이 달라 둘 다). 편도면 둘 다 `ow`. 두 값과 경로를 `flightLinks.ts` 상단 상수 한 곳에 모아 둔다(Cowork 가 동근님 실기 결과에 따라 상수만 바꿀 수 있게). 경로 기본값은 그대로 `https://kr.trip.com/flights/`.
3. **날짜 칸 키우기**: 가는 날·오는 날 입력을 높이 44px 이상(`min-h-11`), 글자 15px 이상, 넓은 터치 영역으로. 390px 에서 두 칸이 한 줄에 안 들어가면 세로로 쌓고, "편도" 체크와 "항공권 검색" 버튼은 그 아래 한 줄(버튼은 가로 꽉 차게, 44px 이상). PC 에선 한 줄. 레이아웃 밀림(CLS) 없게.
4. 테스트: `dcity=sel`(인천·김포 출발) · 왕복 시 `triptype=rt`+`flighttype=rt`+`rdate` · 편도 시 `ow` 이고 `rdate` 없음 · 제휴값 4개 유지.

## 2. 확인할 것 (배포 후)
- 링크가 `kr.trip.com/flights/?dcity=sel&acity=osa&ddate=…&rdate=…&triptype=rt&flighttype=rt…Allianceid=9116976…`.
- 동근님 실기: Trip.com 화면에 출발 서울·도착 오사카·왕복·두 날짜가 채워지는지(안 되면 Cowork 가 상수만 바꾸는 후속 처리).
- 390px 에서 날짜 칸 높이 44px 이상, 글자 잘림 없음.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지.
- 비밀값/환경변수/claude.yml 변경 금지, DB 스키마 변경 금지, 새 Google/LLM 호출 금지.
- 숙소·eSIM·입장권 링크, 가격 조회 로직 변경 금지.
