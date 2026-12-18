# [Cowork 지시서] 코스 페이지 실제 TTFB p75 3.5초 — 리다이렉트·연결·서버 대기 구간으로 쪼개 재기

작성: 2026-12-19 · Cowork 자동 검증

## 근거
- `/api/health` `courseBuild.webVitals.last7d.TTFB`: 표본 18 · p50 2,017ms · p75 3,533ms.
- 클라우드 curl 첫 바이트: 코스 0.79~1.1초, `/` 1.1~1.4초, `/discover` 0.9~1.1초 (함수 지역 sin1, force-dynamic).
- 실제 TTFB 원인(서버 대기 vs 리다이렉트 vs 연결)을 구분할 수 없어 캐시 전략 전에 계측부터.

## 할 것
1. `CourseWebVitals` TTFB 이벤트에 `redirectMs`(redirectEnd−redirectStart)·`connectMs`(connectEnd−domainLookupStart)·`serverMs`(responseStart−requestStart) 추가(정수 반올림, navigation 없음·음수·NaN 이면 칸 제외, 전송 횟수 불변).
2. `sanitizeWebVitalProps`: TTFB 일 때만 3칸 통과(0~60,000 정수), 그 외 버림.
3. health `courseBuild.webVitals.{today,last7d}.TTFBParts: { redirect, connect, server }` 각 `{ samples, p50, p75 }`(표본 5 미만이면 samples 만, 칸 없는 옛 행 제외). 기존 필드 유지.
4. vitest: 구간 계산·서버 정제·health 집계.

## 확인
- `curl -s https://www.tradule.co.kr/api/health | jq '.courseBuild.webVitals.last7d.TTFBParts'` — 배포 직후 표본 0, 이후 쌓임. 기존 `TTFB` 표본 수 계산 불변.

## 하지 말 것
- COURSE_ALGO_VERSION 변경, 특정 호텔 추천, `force-dynamic` 제거·ISR·캐시 헤더 변경, URL·referrer·식별정보 저장, 비밀값·환경변수·`claude.yml` 변경.
