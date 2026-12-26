# [Cowork 지시서] 국내 식당 이름 "느린마을양조장 부산광안리점" 지점 꼬리 남음 — 지명 2개 붙은 지점 어절도 떼기

작성: 2026-12-27 · Cowork 자동 검증

- 원인: `src/lib/placeDisplayName.ts` 의 `SPACED_BRANCH` 가 `{지명 1개}(본점|지점|점)` 만 받아 "부산광안리점" 을 못 뗌.
- 할 것: `SPACED_BRANCH` 를 `^(?:{PLACE_ALT})+(?:본점|지점|점)$` 로. 테스트 추가("느린마을양조장 부산광안리점", "더애월 제주애월점", 지명만·점 없는 지명은 그대로).
- 확인: tsc · eslint · vitest · next build. 배포 뒤 `/course/부산/1박2일` 에서 "부산광안리점" 0건.
- 하지 말 것: `COURSE_ALGO_VERSION` 올리기, 특정 호텔 추천, 같은 체인 판정·placeId 변경, Google 호출 증가, 비밀값·claude.yml 수정.
