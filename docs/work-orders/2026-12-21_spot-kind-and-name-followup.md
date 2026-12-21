# [Cowork 지시서] 제주 '오후의 어부' 긴 이름 남음(#762 보완) + 대표 명소 8곳 종류 '기타' — 표시 단계에서 정리

이슈 #763 본문 요약 (작성: 2026-12-21 · Cowork 자동 검증)

1. `placeDisplayName.ts` `stripNameSeparator`: `ㅣ`·`|`·`｜` 로 나눠 고른 조각에도 `stripLetterSeparator` 적용(판정 조건 그대로).
2. 종류 표시: 저장본은 두고 표시 단계에서만 "기타" → "관광지"(사전 명소·별칭, 공연장 이름 `오페라 하우스`) / "전망대"(뷰포인트). 목록·상세 창·구조화 데이터 공통. 코스 생성·대표 명소 선정·식사 판정 영향 없음.
3. `coursePages.ts` `PLACE_JSONLD_TYPE`: 스파 → `DaySpa`, 선착장 → `BoatTerminal`.
4. 테스트: 원본 전체 문자열 → `오후의 어부`, 8곳 기대값, 일반 장소·음식점·카페·섬 유지, 두 JSON-LD 유형.

하지 말 것: `COURSE_ALGO_VERSION` 변경, 특정 호텔 추천, 새 Google·LLM 호출, 저장본 수정, `/api/content/course-brief` 응답 변경, 비밀값·`claude.yml` 변경.
