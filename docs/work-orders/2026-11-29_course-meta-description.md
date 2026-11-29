# [Cowork 지시서] 색인 코스 검색 설명문(meta description) — 일자별 대표 장소·식사 수로 페이지마다 다르게

이슈 #485 · 2026-11-29

## 근거
- 색인 코스 12개 설명문이 48~78자, 끝문장("일자별 동선 지도 · 이동 시간 정리.")이 12개 모두 같음. 세부 설명문에 원문 괄호 "바뇨 비치 (Vaño Beach)".

## 할 것
1. `buildCourseDescription()` (`src/lib/coursePages.ts`) 변경 — brief 에 있는 값만 사용(새 API·LLM 호출 없음).
   - "{지역} {일수} 코스: {대표 3곳} 등 N곳. 1일차 ○○·○○ → 2일차 ○○ → … 식당·카페 M곳 포함, 일자별 동선 지도·이동 시간."
   - 일자별: 대표 명소 1~2곳(`pickRepresentativeSpotObjects`), 종일 시설 날은 그 시설 1곳. 이름은 `stripNameTail` + 한글 뒤 원문 괄호 제거.
   - 120자 초과 시 뒤 날부터 2곳→1곳→생략, 그래도 넘으면 끝 문장 제거. 식당·카페 0곳이면 해당 문구 없음.
2. openGraph·twitter description 은 같은 변수(`description`) 그대로.
3. 단위 테스트: 오사카 갱신 + 하노이형 줄임 · 괄호 이름 · 식당 0곳 · 종일 시설 날.

## 확인
- tsc · eslint · vitest · next build.
- 배포 후 12개 `<meta name="description">` 길이·끝문장·"(Vaño Beach)" 없음·숫자 일치.
- `<title>`·TouristTrip·ItemList 변화 없음. `/api/health` ok=true · 경고 0 · courseBuild.currentVersion 52.

## 하지 말 것
- COURSE_ALGO_VERSION 변경, 호텔 추천, 평점·리뷰 수, 과장 문구, 코스 구성·제목·디자인 변경, 새 LLM·Places 호출, 비밀값·claude.yml 수정.
