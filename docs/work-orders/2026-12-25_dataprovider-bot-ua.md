# [Cowork 지시서] 수집기 Dataprovider.com 이 사람 방문으로 집계됨 (2026-12-25)

작성: 2026-12-25 · Cowork 자동 검증

## 근거
- 운영 /api/health 실측: `visitsHumanToday` 13 이 전부 `Mozilla/5.0 (compatible; Dataprovider.com)` 하나(색인 코스 13개 순회). `visitsHumanAdjustedToday` = 0.
- 이름에 bot/crawler/spider 가 없어 `BOT_TOKENS`·`GENERIC_BOT_PATTERN` 에 안 걸림.

## 할 것
1. `src/lib/botUserAgent.ts` `BOT_TOKENS` 에 `"dataprovider"` 추가 (주석: 작업지시서 2026-12-25 "dataprovider-bot-ua").
2. `src/lib/botUserAgent.test.ts` 에 `isBotUserAgent` true, `classifyVisit(…, "ko", "page")` 가 `"bot"` 인 테스트 추가.

## 확인
- tsc · eslint · vitest · next build 통과.
- 배포 뒤 다음 날 `/api/health` 의 `topHumanUserAgentsToday` 에 Dataprovider 가 없고 `visitsBotToday` 로 센다.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기, 특정 호텔 추천, `GENERIC_BOT_PATTERN` 확대, 비밀값·환경변수·`claude.yml` 변경.
