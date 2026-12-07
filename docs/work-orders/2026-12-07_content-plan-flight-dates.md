# [Cowork 지시서] 코스→계획 화면 항공권 칸 — 날짜 미정 계획은 날짜 없이 조회

작성: 2026-12-07 · Cowork 자동 검증 (이슈 #621)

## 요약
- 시스템 코스 계획(`isContentPlan === true && !isOwner`)의 placesData 날짜는 빌드 시점 자리표시일. `planFlightDates` 가 이를 실제 날짜로 써서 오늘 출발·내일 귀국으로 조회 → `{"card":null}` → "참고 가격 없음".
- 날짜 미정 계획에서는 `PlannerFlightSection` 에 날짜를 넘기지 않는다(날짜 없는 조회 1회 = 최근 검색 최저가 + 날짜 없는 검색 링크).

## 할 것
1. 날짜 미정 계획(시스템 코스 계획 비소유자 · "날짜 미정으로 담기" 계획)은 `defaultDepart/defaultReturn` 없음.
2. 판정은 순수 함수 `flightDatesForPlan(...)` 로 빼고 단위 테스트: 코스 계획·비소유자 → null / 일반 계획 → `planFlightDates` 그대로 / 날짜 미정 → null.
3. 같은 자리표시 날짜를 쓰는 다른 제휴 칸(숙소 링크 체크인·체크아웃) 확인 후 필요 시 같은 함수로 정리, 아니면 "해당 없음".

## 확인할 것
- 모바일 비로그인 `/course/도쿄/2박3일` → "이 코스로 내 일정 만들기" → 항공권 칸 "최근 검색된 최저가 …원", 요청 `/api/flights/lowest?city=도쿄` (depart/return 없음).
- 로그인 사용자가 날짜를 골라 담은 내 계획은 기존처럼 그 날짜로 조회(회귀 없음).
- tsc · eslint · vitest · next build 통과.

## 하지 말 것
- COURSE_ALGO_VERSION 올리기 · 특정 호텔 추천 · DB 저장 날짜/사용자 계획 데이터 변경 · 항공 API 호출 횟수 증가 · 비밀값/환경변수/`.github/workflows/claude.yml` 변경 금지.
