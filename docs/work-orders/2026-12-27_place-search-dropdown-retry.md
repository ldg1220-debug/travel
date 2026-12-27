# #839 후속 — 휴대폰에서 가려지는 장소 제안 목록 · Google 오류 뒤 같은 검색어 재검색 막힘

(이슈 #840 지시서 요약 — 작성 2026-12-27, 트레쥴 총괄 Claude Code)

1. 계획 화면 지도 검색창의 제안·결과·안내 목록이 "인기 스팟"·지도 버튼보다 위에 보이고, 지도 영역 안에서 끝나며, 넘치면 목록 안에서 스크롤한다. 목록을 닫으면 "인기 스팟" 버튼은 그대로. `RangeSelectPlaceModal`·`CourseClient` 도 코드로 확인.
2. `/api/places/search` 응답 `source` 가 `"mock"` 이면 `PlacesSearchInput`·`TripPostComposer` 모두 "retry" — 같은 검색어 재제출 가능. 예비 목록은 보이지 않고 "잠시 후 다시 검색해 주세요." 안내. 네트워크 실패도 같은 안내. 자동 재시도 없음. google·kakao 정상 0건은 "done".
3. 테스트: mock 뒤 재제출은 나감 · 정상 0건 뒤 재제출은 안 나감 · 한도 안내 유지.

하지 말 것: 치는 도중 자동 검색, `native=1`·캐시·상한·워밍 변경, 새 Google API·필드·환경변수, `COURSE_ALGO_VERSION`, 특정 호텔 추천, 비밀값·claude.yml.
