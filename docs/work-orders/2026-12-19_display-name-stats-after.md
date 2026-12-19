# [Cowork 지시서] 코스 페이지 열 때마다 표시 이름 집계 DB 쓰기가 응답을 붙잡음 — after() 로 응답 뒤 기록

작성: 2026-12-19 · Cowork 자동 검증 (이슈 #722)

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-19_display-name-stats-after.md` 로 저장하고, 완료 지시서는 작성 시각이 가장 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-19 14시 KST 실측, #721 배포 직후)
- 색인 코스 13개 페이지를 한 번씩 열었더니 `/api/health` `displayNames.today.reused` 가 8 → 25. 코스 페이지 한 번 열릴 때마다 DB 쓰기(카운터 upsert)가 화면 그리기 경로 안에서 await 된다(`resolveKoreanNames()` 끝의 `recordDisplayNameCounts` · `recordDisplayNameMisses`).
- 코스 페이지는 매 요청 새로 그린다(`no-store`). 7일 TTFB p75 3,489ms, p50 1,780ms.
- 로봇 방문도 매번 같은 쓰기를 한다.
- 참고: `courseBrief.ts` 는 이미 `after()`(next/server) 로 응답 뒤 작업을 돌린다.

## 1. 할 것
1. `resolveKoreanNames()` 의 집계 쓰기(`recordDisplayNameCounts`, `recordDisplayNameMisses` 의 최근 목록 갱신)를 응답 뒤로 미룬다. 요청 밖에서 `after` 를 못 쓰면 지금처럼 바로 실행.
2. 같은 날 재호출 차단 행(display-name-block)은 응답 전에 쓰거나, 응답 뒤로 미뤄도 재호출이 없는 이유를 테스트로 보인다(택1, PR 에 적기).
3. 화면 경로에 남는 DB 호출은 `loadSaved` 읽기 1번(+ 못 만든 게 있을 때 차단 읽기 1번)만. LLM 호출 동작·표시 결과 불변.
4. 테스트: 집계 쓰기가 Map 계산을 기다리지 않음(after 콜백), 기존 사유별 카운트·같은 날 재호출 차단 테스트 통과.

## 2. 확인할 것
- 배포 후 `/api/health` ok=true, `displayNames.today` 가 페이지를 열면 여전히 늘어난다(몇 초 늦을 수 있음).
- 색인 코스 13개 페이지 200, TouristTrip 한글 없는 이름 0개, 제휴 링크 수 불변.
- 도쿄 2박3일 3회 TTFB 가 배포 전(0.34·0.56·0.49초)보다 나빠지지 않음.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 새 유료 API·LLM 호출, 비밀값·환경변수·`.github/workflows/claude.yml` 변경, 새 DB 테이블·컬럼, `KNOWN_KOREAN_NAMES`·프롬프트 문구 수정 금지.
