# [Cowork 지시서] 해외 색인 코스 한식당 0곳 + 원어 괄호 이름 정리 (이슈 #566)

작성: 2026-12-02 00시 KST · Cowork 자동 검증

- 해외 색인 코스(도쿄·타이베이·세부·다낭 등)의 한식당을 1곳 → 0곳으로 (`capOverseasKoreanRestaurants`, 식사가 0이 된 날은 이미 코스에 있는 다른 날 현지 음식점으로 채움).
- 한글 이름 뒤 원어(라틴/한자/가나) 괄호 병기를 표시 이름에서 뗀다(`placeDisplayName.ts` `stripForeignParen`). 한글 괄호는 유지.
- 하지 말 것: COURSE_ALGO_VERSION 올리기, 국내 코스 한식 규칙, 호텔 추천, Google 호출 증가, 저장 데이터·비밀값·claude.yml 변경.
- 확인: `curl -s https://www.tradule.co.kr/course/하노이/3박4일 | grep -o '"name":"[^"]*([A-Za-z][^"]*"'` → 0건.
