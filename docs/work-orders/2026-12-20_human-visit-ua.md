# [Cowork 지시서] 사람 방문 77건인데 브라우저 페이지 로드 0건 — Kestrel·AppEngine 수집기 bot 처리 + 사람 UA 상위·JS 확인 비율 health 노출

작성: 2026-12-20 · Cowork 자동 검증 (GitHub 이슈 #736)

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-20_human-visit-ua.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-20 06시 KST `/api/health` 실측)
- `courseBuild.visitsHumanToday` 77 · `humanByEntryToday.page` 76 — 같은 시간 `webVitals.today.pageLoads` direct 0 · soft 0. 최근 7일 pageLoads 34회뿐인데 "사람 방문" 은 하루 70건대 → 대부분 JS 를 실행하지 않는 수집기로 보임.
- `topUserAgents` 상위에 `Kestrel/2.0` 25 · `Kestrel/1.0` 12 · `AppEngine-Google` 4 — .NET 서버·Google App Engine 서버 호출이며 `BOT_TOKENS`·`GENERIC_BOT_PATTERN` 에 안 걸려 human 으로 세어짐.

## 1. 할 것
1. `botUserAgent.ts` `BOT_TOKENS` 에 `kestrel`, `appengine-google` 추가 + 테스트(위 UA 3종 → bot, Chrome/Edge/Samsung → human).
2. `courseBuild.topHumanUserAgentsToday`(오늘 human 요청만 상위 10, UA 120자) 추가. 기존 `topUserAgents` 유지, 새 테이블 없음.
3. `courseBuild.humanJsConfirmedToday` = `{ humanVisits, pageLoads(direct+soft), ratio }` (humanVisits 0 이면 ratio null, 소수 둘째 자리).
4. `/api/health` `warnings`: humanVisits ≥ 30 이고 ratio < 0.1 이면 "사람 방문 중 브라우저 확인 비율 낮음(수집기 의심)" — 순수 함수 + 경계값 테스트(29/30, 0.1).

## 2. 확인할 것
- `curl -s https://www.tradule.co.kr/api/health | jq '.courseBuild | {topHumanUserAgentsToday, humanJsConfirmedToday}'` → 두 칸이 보임. 배포 다음 날 `topHumanUserAgentsToday` 에 Kestrel·AppEngine 없음.
- `/course/제주/2박3일` 200, 화면 변화 없음. tsc · eslint · vitest · next build 통과.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기, 특정 호텔 추천, `GENERIC_BOT_PATTERN` 확장·일반 브라우저를 bot 으로 바꾸기, 워밍 횟수·색인 코스 수 변경, 새 유료 API·새 DB 테이블, 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
