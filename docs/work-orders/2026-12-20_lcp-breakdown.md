# [Cowork 지시서] 코스 페이지 LCP 요소 종류·구간(로드 지연/로드/그리기 지연) 계측 — 2026-12-20

이슈 #734 본문 요약(원문은 이슈 참조).

- 근거: 2026-12-20 04시 KST `/api/health` `courseBuild.webVitals.last7d` — LCP 표본 19 · p50 4,524ms · p75 15,904ms / FCP p50 1,750ms / TTFB p50 930ms. TTFB 로 설명 안 되는 구간이 어디인지 계측부터.
- 할 것
  1. `CourseWebVitals` 가 LCP 전송 시 `lcpKind`(map/cover/img/text/other) + `ttfbMs`·`loadDelayMs`·`loadMs`·`renderDelayMs` extra 를 붙인다. 계산은 `src/lib/webVitals.ts` 순수 함수(`computeLcpParts`). URL 원문은 보내지 않는다.
  2. `/api/track/feature-event` 가 extra 를 저장(0 ≤ ms ≤ 120000 검사).
  3. `/api/health` `courseBuild.webVitals.today·last7d` 의 `LCP` 아래 `byKind`·`parts` 추가(표본 5 미만이면 표본 수만). 기존 칸 유지.
  4. 테스트: 구간 계산·종류 판정·health 요약.
- 확인: `curl -s https://www.tradule.co.kr/api/health | jq '.courseBuild.webVitals.last7d.LCP'`, 코스 페이지 200·화면 변화 없음, tsc·eslint·vitest·next build.
- 금지: `COURSE_ALGO_VERSION` 변경, 특정 호텔 추천, 이미지·지도 크기·배치 변경, 새 유료 API·DB 테이블, 비밀값·`claude.yml` 변경.
