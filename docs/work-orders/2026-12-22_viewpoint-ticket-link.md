# 이름 없는 "뷰포인트" 에 붙은 입장권 링크 빼기

작성: 2026-12-22 · Cowork 자동 검증

## 0. 먼저
- 이 본문 전체를 `docs/work-orders/2026-12-22_viewpoint-ticket-link.md` 로 저장한다(요약 말고 전문).
- 완료 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-22 08시 KST 운영 실측)
- 색인 코스 12개 페이지의 "입장권 확인"(Klook 검색, `p=4110`) 링크 33개 중 1개가 이름 없는 일반 전망 지점에 붙어 있다.
  - `/course/방콕/3박4일` 8번 **"퍼블릭 뷰포인트"**(분류 표시 `전망대`, placeId `ChIJp3mcSQaZ4jARaI29SG46vZM`) → `klook.com/ko/search/result/?query=퍼블릭 뷰포인트` 로 보내는 입장권 링크.
  - 이 이름은 고유 명소가 아니라 "공개 전망 지점" 이라 Klook 에 해당 상품이 없다. 무료 장소에 "입장권 확인" 이 붙으면 제휴 링크 신뢰를 깎는다(`ticketAffiliate.ts` 2026-11-30 주석의 무료 전망대 제외 취지와 같음).
- 원인: #763 에서 `spotDisplayCategory.ts` 가 "기타" + `NAME_VIEWPOINT`(뷰포인트) 이름을 표시 분류 `전망대` 로 바꾸고, `hasTicketLink` 는 `TICKET_CATEGORIES` 에 `전망대` 가 있어 그대로 true.
- 같은 코스 9번 "왓 포 동쪽 입구" 는 `isPartOnlyName` 으로 이미 제외되어 있음(정상, 비교 기준).

## 1. 할 것
1. `src/lib/ticketAffiliate.ts` `hasTicketLink`: 이름이 일반 전망 지점(`NAME_VIEWPOINT` — "뷰포인트"/"viewpoint")뿐인 장소는 분류가 `전망대` 여도 false. 대표 명소 이름이 함께 있는 유료 전망대(예: "도쿄 스카이트리 전망대", "타이베이101 전망대", "우메다 스카이 빌딩 공중정원 전망대", "쓰텐카쿠 전망대", "삿포로 TV 타워")는 계속 true.
   - 판정은 이름 규칙 하나로 작게. `NAME_VIEWPOINT` 를 `spotDisplayCategory.ts` 에서 가져다 쓰면 된다(새 목록을 추측으로 늘리지 않는다).
2. 계획 화면(`plannerTicketLinkUrl`)도 같은 판정을 쓰므로 함께 바뀌는지 테스트로 확인.
3. 테스트(`ticketAffiliate` 테스트 파일): "퍼블릭 뷰포인트"/`전망대` → false, "Public Viewpoint"/`전망대` → false, 위 유료 전망대 5개 → true, 기존 케이스 유지.

## 2. 확인할 것 (배포 후)
- `/course/방콕/3박4일` 원본 HTML 에서 "퍼블릭 뷰포인트" 옆 `tp.media … p=4110` 링크 0개. 장소 자체·순서·분류 표시(`전망대`)는 그대로.
- 12개 색인 코스의 입장권 링크 수: 33 → 32 (다른 코스 변화 0). 숙소·eSIM·항공 링크 수 변화 0.
- health 의 Google 사용량 변화 0(이 작업은 API 호출을 늘리지 않음).

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지(코스 다시 만들기 없음).
- 특정 호텔·특정 상품 추천 금지. 링크는 검색 결과 페이지로만.
- 코스에서 장소를 빼거나 이름·분류 표시를 바꾸지 않는다(이번 범위는 입장권 링크만).
- 비밀값·환경변수, `.github/workflows/claude.yml` 변경 금지.
