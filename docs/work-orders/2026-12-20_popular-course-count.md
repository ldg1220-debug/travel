# [Cowork 지시서] 인기 여행 코스 카드 12장 고정 → 13개 코스 전부 표시 (#747)

작성: 2026-12-20 · Cowork 자동 검증

## 근거
- 홈·/discover·/course 버튼 "전체 13개 코스 보기" vs 칩 "전체 12 / 해외 9 / 국내 3". 후쿠오카 카드 누락.
- 버튼은 `publicCourseCounts(confirmed).courses`, 칩은 `PopularCourseCards` 의 `items.length` — 분모가 다름.

## 할 것
1. `PopularCoursesSection` 기본 `limit` 을 확인된 공개 코스 전부가 보이게(상한 24 안전장치).
2. 칩 "전체 N" 과 버튼 N 이 같은 값(상한으로 잘릴 때만 예외).
3. 테스트: 확인된 코스 13개 → 카드 13장, 칩 전체 13.

## 확인
- `/`, `/discover`, `/course`: 칩 "전체 13 / 해외 10 / 국내 3", 버튼 "전체 13개 코스 보기", 후쿠오카 카드 보임.
- tsc · eslint · vitest · next build 통과.

## 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 카드 디자인·색·크레딧 변경, 새 코스·지역 추가, 워밍 횟수 변경, 비밀값·환경변수·`.github/workflows/claude.yml`.
