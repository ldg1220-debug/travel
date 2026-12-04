# 작업 지시서 — 코스 모음(/course/all) "이번 주 항공 특가"의 코스 링크가 리다이렉트 주소로 걸림 → 정규 주소로

작성: 2026-12-05 · Cowork 자동 검증 (이슈 #598)

- 원인: `src/lib/server/flightPrices.ts` 가 `courseHref` 를 `/course/{지역}/{숫자}` 로 직접 만들어 308 리다이렉트를 거침.
- 할 것: `courseCanonicalPath(course.region, course.days)` 로 교체 · 같은 패턴이 더 있는지 확인 · 단위 테스트 1개 추가.
- 확인: `curl -s https://www.tradule.co.kr/course/all | grep -o 'href="/course/[^"/]*/[0-9]"'` → 결과 없음.
- 하지 말 것: COURSE_ALGO_VERSION 변경 · 특정 호텔 추천 · 항공 조회 방식/제휴 파라미터/호출 횟수 변경 · 비밀값·환경변수·claude.yml 변경.
