# [Cowork 지시서] 제주 코스 식당 이름 "코렌 비비큐 바 명단" 어색한 Google 음역 — 표시 이름 바로잡기 추가

작성: 2026-12-27 · Cowork 자동 검증

## 0-1. 근거
- 제주 2박3일 코스 1일차 3번째 장소(음식점) 이름이 "코렌 비비큐 바 명단" 으로 나온다(화면·구조화 데이터 동일). Google 한국어 이름의 글자대로 음역이며 실제 상호는 "명단 바베큐바".
- 같은 종류의 장치: `src/lib/placeDisplayName.ts` 의 `KOREAN_NAME_FIXES`.

## 1. 할 것
1. `KOREAN_NAME_FIXES` 에 `"코렌 비비큐 바 명단": "명단 바베큐바"` 추가 + 근거 주석.
2. 국내(제주) 장소에도 적용되는지 코드 경로 확인(`displaySpot` → `stripNameTail`).
3. vitest: `stripNameTail("코렌 비비큐 바 명단") === "명단 바베큐바"`, 기존 "퍼 삭 하노이" 유지.

## 2. 확인할 것
- tsc · eslint · vitest · next build 통과.
- 배포 뒤 `curl -s "https://www.tradule.co.kr/course/%EC%A0%9C%EC%A3%BC/2%EB%B0%953%EC%9D%BC" | grep -c "코렌 비비큐"` → 0, `grep -c "명단 바베큐바"` → 1 이상.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기, 특정 호텔·이 식당 추천/강조 문구, Google 호출 증가, 비밀값·환경변수·`.github/workflows/claude.yml` 수정.
