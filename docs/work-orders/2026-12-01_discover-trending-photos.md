@claude 아래 작업 지시서대로 작업하고 PR을 열어 주세요.

작성: 2026-12-01 20시 KST · Cowork 자동 검증

# /discover "지금 뜨는 장소" 카드 절반 이상이 사진 없음 — 위키미디어 사진 채우기 + 사진 없는 카드도 같은 높이

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-01_discover-trending-photos.md` 로 **전문 그대로** 저장한다. 완료 지시서는 오래된 것부터 지워 10개 유지. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-01 20시 실측, PC 1280px, 새로고침 각 4회)
- "지금 뜨는 장소" 4장 중 사진 없는 카드: **국내 1·3·4·3장(16장 중 11장)**, **해외 3·1·1·3장(16장 중 8장)**. 사진 있는 카드(h-28 사진 칸)와 없는 글자 카드가 한 줄에 섞여 높이가 크게 달라지고 빈 공간이 생김(이번 실행 스크린샷: 여수 낭만포차·애월 카페거리·경주월드 3장 글자 카드, 광안리만 사진).
- "꾸준히 사랑받는 명소": 국내 `d-f7 국립경주박물관` 이 4회 모두 사진 없음.
- 원인: `public/discover/spots/` 에 파일이 없는 큐레이션 스팟.
  - 국내 trending: d-t1 애월 감성 카페거리, d-t2 성수동 팝업 스트리트, d-t3 해운대 블루라인 파크, d-t4 익선동 한옥골목, d-t5 황리단길 포장마차거리, d-t6 경주월드, d-t7 강릉 안목해변 카페거리, d-t9 여수 낭만포차거리, d-t10 속초 아바이마을, d-t14 김광석다시그리기길, d-t15 홍대 걷고싶은거리, d-t16 중문 색달해변 (있는 것: t8·t11·t12·t13)
  - 해외 trending: o-t2 유후인 플로랄 빌리지, o-t3 하노이 구시가지 나이트, o-t4 캐널시티 하카타, o-t10 나카스 야타이, o-t11 삿포로 오도리공원
  - 국내 favorites: d-f7 국립경주박물관
- health: ok=true · 경고 0 · photos 0/1000 (이번 작업은 Google 사진을 쓰지 않으므로 사용량 영향 없음).

## 1. 할 것
1. `scripts/fetch-discover-spot-images.mjs` 로 위 스팟의 사진을 찾는다. 기존 규칙 그대로: 위키미디어 공용 CC BY / CC BY-SA / CC0 / 퍼블릭 도메인(또는 한국관광공사 공공누리 1유형)만, NC·ND 금지. 검색어는 장소 영문명·한글명·대표 풍경으로 넓힌다(예: "Gwangalli"는 이미 있음 → "Haeundae Blue Line Park", "Ikseon-dong", "Abai Village Sokcho", "Kim Kwang-seok Street Daegu", "Jungmun Saekdal Beach", "Gyeongju National Museum", "Yufuin Floral Village", "Canal City Hakata", "Odori Park Sapporo", "Nakasu yatai", "Hanoi Old Quarter night", "Anmok Beach Gangneung" 등).
2. 그 장소인 줄 알아볼 수 있는 사진만 쓴다(흐림·얼굴 클로즈업·워터마크·글자 많은 사진·다른 장소 사진 제외). 카페거리·포장마차처럼 특정 가게 간판이 주인공인 사진은 피하고 거리 풍경으로.
3. 기존 파일과 같은 형식(webp, 가로 480 근처, 기존 파일 용량 수준)으로 `public/discover/spots/{id}.webp` 저장, `src/lib/discoverSpotImages.ts` 에 출처(credit·license·sourceUrl) 추가.
4. **그래도 못 구한 스팟**은 사진 칸을 없애지 말고 **사진 카드와 같은 h-28 높이의 대체 칸**(연한 단색 배경 + 종류 배지·순위 표시, 이미지 요청 없음)을 그려 한 줄의 카드 높이를 맞춘다. 다른 장소 사진·AI 그림으로 대체 금지. 사진 있는 카드는 지금 그대로.
5. 테스트: (a) 새로 추가한 항목 라이선스가 허용 목록 안인지 (b) 사진 없는 스팟 카드도 대체 칸이 그려지는지. 기존 `discoverSpotImages.test.ts` 통과.

## 2. 확인할 것
- 배포 후 /discover 국내·해외 각 5회 새로고침: "지금 뜨는 장소"·"꾸준히 사랑받는 명소" 한 줄 4장의 카드 높이가 모두 같음. 사진 없는 카드 수 보고(목표: 국내·해외 합쳐 지금 19/32 → 크게 감소).
- 사진마다 출처 표기(작은 글씨) 보임, 이미지 깨짐 없음.
- /api/health 의 photos·photosByScreenToday.discover 가 늘지 않음(고정 파일만 사용).

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지. 특정 호텔 추천 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지. Google Places 사진 등 유료 API 로 사진 가져오기 금지.
- 저작권이 불분명한 사진 사용 금지. 스팟 목록(추가·삭제·순서)·카드 디자인 큰 변경 금지.
