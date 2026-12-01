# 작업 지시서 — 항공권 최저가(참고) 1단계: 코스 페이지·AI 코스 결과 + 이번 주 항공 특가

작성: 2026-12-01 · Cowork (동근님 요청)

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-12-01_flight-lowest-price.md` 로 **그대로** 저장한다(맨 위 "초안" 안내 상자는 빼도 됨). 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(`docs/cowork-rules.md` 규칙 4). **브랜치만 남기지 말고 PR 까지 연다.**
- AGENTS.md 대로 서버 fetch 캐시(revalidate 등)는 `node_modules/next/dist/docs/` 의 현재 버전 문서를 먼저 읽고 쓴다.

## 0-1. 근거
- 동근님이 Vercel 환경변수 **`TP_API_TOKEN`**(Secret, Production·Preview)을 추가하고 재배포함(2026-12-01). 코드에서는 서버에서만 읽는다.
- Travelpayouts Aviasales Data API(무료, 토큰만 필요): `aviasales/v3/prices_for_dates`(최근 48시간 검색된 최저가), `aviasales/v3/grouped_prices`(`group_by=month`·날짜별 최저가), `aviasales/v3/get_special_offers`(평소보다 싼 운임). 결과는 캐시된 가격이며 `expires_at` 이 있다 — 만료 가격은 쓰지 말라고 문서에 있음. 기본 통화 RUB → `currency` 지정 필요. `market` 은 출발지 기준 기본값. 응답 `link` 는 상대경로(`https://www.aviasales.com/` 앞에 붙임). 출처: support.travelpayouts.com/hc/en-us/articles/203956163
- 수익 구조: Trip.com 제휴(Travelpayouts) 항공 1% · 숙소 5.5% · **쿠키 30일** — 항공 링크로 들어간 사람이 30일 안에 숙소를 예약해도 숙소 수수료. 항공권 칸은 사용자 유입(1순위)과 숙소 예약(2순위)의 입구.
- 기존 제휴 링크 형식: `src/lib/lodgingAffiliate.ts` `readTpEnv()`(marker 765548 · trs · campaign_id) → `https://tp.media/r?...&u=<도착 URL>&sub_id=...`. 클릭 집계: `src/lib/server/affiliateClickStats.ts` → health `affiliateClicks`.
- 한국(인천·김포 출발) 노선이 데이터에 얼마나 있는지는 미확인 — **데이터 없으면 칸을 숨기는 방식**으로 만들고 배포 후 Cowork 가 실측한다.

## 1. 할 것
1. **서버 모듈 `src/lib/server/flightPrices.ts`**
   - `process.env.TP_API_TOKEN` 을 서버에서만 읽는다(`NEXT_PUBLIC_` 금지, 로그·응답·에러 메시지에 토큰 출력 금지, 헤더 `X-Access-Token` 사용).
   - 함수: 도시 → 왕복 최저가 `{ price, currency: "KRW", departDate, returnDate, transfers, airline, foundAt, expiresAt, link }` 또는 `null`. `currency=krw`. 출발지 기본 인천(ICN, 서울 SEL 코드가 더 잘 잡히면 그쪽 — 실측해 보고). 만료(`expires_at` 지남)·0원·이상값은 `null`.
   - 도시 → 공항/도시 코드 표: 색인 코스 도시(도쿄 TYO · 오사카 OSA · 후쿠오카 FUK · 방콕 BKK · 다낭 DAD · 하노이 HAN · 타이베이 TPE · 홍콩 HKG · 세부 CEB · 제주 CJU · 부산 PUS). 경주처럼 공항 없는 곳은 표에 넣지 않는다(칸 숨김). 국내(제주·부산)는 김포(GMP) 출발.
   - 캐시: 같은 노선 6시간 재사용(서버 fetch 캐시 또는 기존 캐시 테이블 `place_candidate_cache` 재사용 — **DB 스키마 변경 금지**). 하루 API 호출 수가 노선 수 × 4 정도를 넘지 않게.
   - 실패·토큰 없음·응답 이상이면 조용히 `null`(페이지는 정상 표시).
2. **코스 페이지(`/course/[region]/[days]`) "항공권 최저가(참고)" 칸** — 숙소·eSIM 제휴 칸 근처(같은 영역)에 1줄 카드:
   - "인천 → 오사카 왕복 **○○○,○○○원~** · 1/14~1/16 · 직항/경유 1회 · ○일 전 검색 기준" + 버튼 "항공권 검색".
   - 문구에 반드시 "참고 가격 · 실제 가격은 예매 화면에서 확인" 포함. "최저가 보장"·"특가 확정" 같은 표현 금지.
   - 버튼 링크: **Trip.com 항공 검색 결과**(출발·도착·날짜 채운 검색 페이지)를 기존 `tp.media` 형식(`readTpEnv`, Trip.com campaign)으로 감싼다. Trip.com 캠페인이 없거나 항공 딥링크를 만들 수 없으면 Aviasales 응답 `link` 를 Travelpayouts 파트너 링크로 대체 — 어느 쪽을 썼는지 보고.
   - 가격 데이터 없으면 칸 전체 숨김(빈 칸·"0원" 금지). CLS 가 생기지 않게 자리 예약 없이 서버에서 렌더(데이터 있을 때만 출력).
   - 클릭 이벤트 `flight_click` { provider, region, days, surface: "course" } — `FEATURE_EVENT_NAMES` 에 추가, 관리자 라벨 "항공권 클릭", health `affiliateClicks` 집계에 포함.
3. **AI 코스 결과(계획 만들기 화면)** — 해외·공항 있는 도시면 결과 위쪽 제휴 영역에 같은 카드(`surface: "planner"`). 가격은 서버 API(새 라우트 `GET /api/flights/lowest?city=…`, 응답 캐시 6시간)로 받는다. 라우트는 토큰을 노출하지 않고 가격 요약만 돌려준다. 호출은 화면당 1회.
4. **이번 주 항공 특가** — `get_special_offers`(출발 인천, KRW)로 최대 6개, 색인 코스 도시만 남긴다. `/course` 목록 페이지(인기 여행 코스 "전체 보기" 화면) 아래에 "이번 주 항공 특가(참고)" 칸: 도시 · 가격 · 날짜 · 해당 코스 페이지 링크 + "항공권 검색" 링크. 데이터 없으면 칸 숨김. 홈 첫 화면에는 넣지 않는다.
5. **프로모 코드 칸(꺼진 상태로 틀만)**: `src/data/promoCodes.json`(빈 배열)에 `{ brand, code, description, url, startsAt, expiresAt, source }` 형식만 만들고, 항목이 있을 때만 `/course` 목록의 특가 칸 아래에 "제휴사 할인 코드" 로 보인다. `expiresAt` 이 지나면 자동으로 숨김. 코드는 동근님이 Travelpayouts 에서 공식으로 받은 것만 PR 로 넣는다(이번 PR 은 빈 배열).
6. **health**: `flights: { tokenSet: boolean, lastOkAt, lastError(토큰 없이 짧게), cachedRoutes }` 를 `/api/health` 에 추가(토큰 값 절대 출력 금지). 경고 조건에는 넣지 않는다.
7. 단위 테스트: 만료 가격 제외 · 통화 KRW · 도시 코드 표(경주 없음) · 데이터 없을 때 null/칸 숨김 · 링크에 marker 포함 · 토큰이 응답·에러 문자열에 안 들어감 · 프로모 코드 만료 숨김.

## 2. 확인할 것 (배포 후 Cowork 실측)
- `/api/health` `flights.tokenSet=true`, 오류 없음 · ok=true · `courseBuild.currentVersion` 52.
- 오사카·도쿄·방콕·다낭·제주 코스 페이지: 가격 칸 표시 또는 데이터 없음이면 숨김(어느 노선이 데이터 있는지 표로 보고). 가격·날짜가 실제 예매 화면 검색 결과와 크게 어긋나지 않는지 2개 노선 대조.
- "항공권 검색" 클릭 → Trip.com(또는 Aviasales) 검색 결과에 출발·도착·날짜가 채워짐, URL 에 marker 765548, `flight_click` 집계.
- `/course` 목록 특가 칸, 프로모 코드 칸은 안 보임(빈 배열).
- 코스 페이지 CLS < 0.05, 높이 증가 ≤ 80px(390×664), 페이지 소스·응답에 토큰 문자열 없음.

## 3. 하지 말 것
- **COURSE_ALGO_VERSION 올리기 금지** · 특정 호텔 추천 금지 · "최저가 보장" 등 과장 문구 금지.
- 토큰을 클라이언트에 노출(`NEXT_PUBLIC_`)·로그 출력 금지. 환경변수 추가·변경 금지(`TP_API_TOKEN` 은 이미 있음).
- 항공사·카드사·여행사 사이트 긁어오기(스크래핑) 금지, 비공식 프로모 코드 게시 금지.
- 새 유료 API·새 Google 호출 금지. DB 스키마 변경 금지.
- 홈 첫 화면·코스 장소 목록·지도 변경 금지.
- 비밀값·결제 설정, `.github/workflows/claude.yml` 변경 금지.
