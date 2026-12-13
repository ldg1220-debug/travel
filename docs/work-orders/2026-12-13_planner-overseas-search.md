# 계획 화면 장소 검색 — 국내 모드 해외 도시 0건 · 해외 검색 하루 횟수 늘리기(무료 한도 안) · 한도 소진 안내

작성: 2026-12-13 · 동근님 요청 (계획 화면 사용성 확인 · 해외 검색 횟수 늘리기) · 이슈 #672

## 0-1. 근거 (2026-12-13 20~21시 KST 운영 실측)
- /planner(카카오맵 = region `domestic`) 지도 위 검색창에 "삿포로" → "검색 결과가 없어요." `region=domestic&q=삿포로` 0건 source=kakao, `오사카` 0건, `해운대` 45건. 같은 `삿포로` 를 `region=international` 로 부르면 60건.
- 삿포로 계획(해외 모드)에서 "신치토세 공항" → 결과 없음. `text-enterprise 49/40`, `text-pro 155/155`(전부 warm) → `chooseGuardedMask` null → 빈 결과(source=mock)가 "결과 없음"과 구분되지 않음.
- 검색 1회 = `rawGoogleSearch` 2번(ko + 현지어), 둘 다 Enterprise. 결과 4개 미만이면 `augLabels` 5개로 넓혀 찾기 → text-enterprise 2~14회/검색.

## 1. 할 것
1. 국내 모드에서 카카오 0건 + 질의가 해외 도시·국가 이름이면 해외(Google)로 다시 찾기. "해외 장소로 찾았어요" 한 줄, 결과를 고르면 계획 region → international. 해외 이름이 아닌 질의는 Google 을 부르지 않는다.
2. 반대 방향(international 모드 국내 지명)은 확인만.
3. 하루 몫 소진 시 응답 `limited: true` + 안내 "오늘 해외 장소 검색이 많아 잠시 쉬고 있어요. 내일 오후 5시 이후 다시 시도해 주세요." (`PlacesSearchInput`·`PlaceSearchPanel`·/discover·후기 작성 검색). 리셋 시각은 `nextQuotaResetAt`.
4. 무료 한도 안에서 해외 검색 횟수 늘리기: ① 현지어 호출 Pro 마스크 ② augLabels 2개 ③ 같은 검색어 DB 하루 보관(새 테이블 없이) ④ full warm share 에서도 이용자 최소 몫 보존. 한도 숫자는 불변.
5. 테스트(국내 삿포로 재검색 · 해운대 카카오만 · limited · 현지어 Pro · augLabels 2개 · 이용자 최소 몫).

## 3. 하지 말 것
COURSE_ALGO_VERSION 올리기 · 특정 호텔 추천 · 하루 몫·월 한도 숫자 올리기 · 비밀값·환경변수·결제·Google Cloud 설정·`.github/workflows/claude.yml` 변경 · DB 새 테이블·마이그레이션.
