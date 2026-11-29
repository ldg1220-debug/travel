# [Cowork 지시서] 해외 코스 한식당 상한(1곳) 새는 것 — 2026-11-29

(이슈 #481 본문 요약 저장)

## 근거
- 세부 3박4일에 한식당 2곳: "서울 코리안 그릴 + 퀴진", "용궁리 김치마을(세부.막탄)" (category 가 구체 유형이라 판정 누락 추정).
- 다낭 "굽고 GUPGO Korea BBQ Restaurant" 은 `/korean/` 에 안 걸림.
- 다낭 설명문 "콘마켓 (Con Market)를" — 괄호로 끝나는 이름의 조사 오류(을이 맞음).

## 할 것
1-1. `isKoreanRestaurant` 이름 패턴 보강(korea\b·코리안·김치·韓国·한인·k-?bbq) + 한글 이름 & 식당 계열 구체 유형 판단(seafood_restaurant 등 예외 유지, 기준은 주석). 실측 5개 이름 단위 테스트.
1-2. `hasFinalConsonant` 가 끝의 괄호 부분과 공백을 떼고 판단. 단위 테스트.
1-3. 알고리즘 버전은 올리지 않는다. 반영 시점(다음 정기 워밍)을 PR 보고에 적는다.

## 확인할 것
- tsc · eslint · vitest · next build 통과.
- 워밍 후 `/course/세부/3박4일` 한식당 ≤ 1곳, `/course/다낭/3박4일` description 에 "콘마켓 (Con Market)를" 없음.
- `/api/health` ok · 경고 0 · `courseBuild.currentVersion` == 52 · 색인 12/12 fresh.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 · 특정 호텔 추천 · 제휴/이벤트 변경 · 초과분 대체용 새 검색 · 비밀값/환경변수/claude.yml 변경.
