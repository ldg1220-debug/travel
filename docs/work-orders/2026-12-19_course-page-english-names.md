# [Cowork 지시서] 색인 코스 4곳에 영문만 장소 이름(삿포로 Tanukikoji 등) — 한글 표기 실패 사유 기록 + 재호출 막기 + 4곳 고치기

작성: 2026-12-19 · Cowork 자동 검증

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-19_course-page-english-names.md` 로 저장하고, 완료 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-19 12시 KST 실측, 색인 코스 13개 페이지 TouristTrip 이름 전수)
- 한글이 한 글자도 없는 장소 이름 4개: 삿포로/3박4일 `Tanukikoji Shopping Street`(오늘 방문 1위 9회) · 방콕/3박4일 `WHITE DRAGON Cafe & Bistro (All Day Breakfast)` · 하노이/3박4일 `Dream Beans Coffee Roastery` · 타이베이/2박3일 `Bacha Coffee Taipei 101`. 나머지 9개 코스는 0개.
- `applyDisplayNames()`(page.tsx 242행) → `resolveKoreanNames()` 로 `place_display_names` 에 저장하게 돼 있는데 이 4곳은 저장되지 않았다. 사유 불명(live 아님 / 모델이 영문 그대로 반환 / 호출 실패·8초 시간초과).
- 저장이 안 되면 페이지가 열릴 때마다 같은 이름으로 LLM 을 다시 부를 수 있다(TTFB p75 3.5초와 겹칠 수 있음) — 확인 필요.

## 1. 할 것
1. 사유별 카운트(저장분 재사용 · 새로 저장 · 거절 · 호출 실패/시간초과 · live 아님)를 `/api/health` 에 오늘 건수 + 마지막으로 못 만든 이름 최대 10개(이름·사유)로 노출. 기존 health 카운터 저장 방식 사용.
2. 같은 placeId 가 거절·실패되면 그날(KST) 안에는 다시 LLM 을 부르지 않게 막는다(기존 카운터 저장소, 새 DB 테이블·컬럼 금지). 원문 이름 그대로 표시.
3. 4개 이름을 실제로 고친다 — 프롬프트에 "상호·브랜드도 한글 음차" 명확히, 통용 한글 이름이 있는 곳은 `knownKoreanName` 사전에. 표시는 기존 규칙대로.
4. 테스트: 사유별 카운트, 거절된 placeId 같은 날 재호출 안 함, 4개 이름의 표시 결과.

## 2. 확인할 것
- 배포 후 `/api/health` 에 표시 이름 카운터 칸이 생기고 ok=true.
- 색인 코스 13개 페이지 TouristTrip 이름에서 한글 없는 이름 0개. 예: `curl -s https://www.tradule.co.kr/course/%EC%82%BF%ED%8F%AC%EB%A1%9C/3%EB%B0%954%EC%9D%BC | grep -c 'Tanukikoji Shopping Street"'` 가 구조화 데이터에서 단독 이름으로 안 나와야 함.
- 다른 장소 이름·제휴 링크 수 불변.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지(화면 표시만). 특정 호텔 추천 금지. 새 유료 API·Google 호출 추가, 비밀값·환경변수·`.github/workflows/claude.yml` 변경, 새 DB 테이블·컬럼 추가 금지.
