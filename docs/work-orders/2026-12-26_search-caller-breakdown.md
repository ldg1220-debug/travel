# [Cowork 지시서] 장소 검색 하루 몫이 2시간 만에 소진 — 누가 썼는지(우리 화면 vs 외부 직접 호출) 구분 계측 추가

작성: 2026-12-26 · Cowork 자동 검증

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-26_search-caller-breakdown.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-26 12시 KST 실측, `/api/health`)
- 새 경고 2건: `maps pacing: text-enterprise 61/61`, `maps pacing: text-pro 176/171` — 오늘(PT 기준, 17시 KST 리셋) 장소 검색 하루 몫이 **다 찼다**. 이후 플래너 검색은 `limited` 빈 결과.
- 10시 KST 확인 때 text-enterprise 월 470 → 12시 531. 오늘 61건이 **10시~12시 두 시간 안에** 전부 `user:search`(사람 UA)로 쓰였다. text-pro 도 같은 시간 3407→3476(+69, `user:search` 69).
- 같은 시각 `courseBuild.visitsHumanAdjustedToday` = 1, `humanJsConfirmedToday.pageLoads` = 0, `visitsBySource.api` = 19.
- 즉 하루 몫을 쓴 게 실제 플래너 사용자인지, 브라우저 UA 를 단 외부 직접 호출(`/api/places/search` 는 봇 UA 만 막음)인지 **지금은 구분할 방법이 없다**. 구분 근거부터 만든다.

## 1. 할 것 (계측만 — 차단·한도 변경은 하지 않음)
1. `/api/places/search` 에서 Google 을 실제로 부른 요청(캐시 적중 제외)마다 호출자 종류를 하나로 분류해 오늘 건수를 센다:
   - `same-origin`: `Sec-Fetch-Site: same-origin` 이거나 Referer 가 우리 도메인(tradule.co.kr / www / vercel 미리보기)
   - `cross-site`: Sec-Fetch-Site 가 `cross-site`/`same-site` 이거나 Referer 가 다른 도메인
   - `none`: Sec-Fetch-Site·Referer 둘 다 없음(직접 호출 의심)
   - 분류 함수는 순수 함수로 분리하고 vitest 로 세 경우 + 대소문자·포트·미리보기 도메인을 테스트한다.
2. `/api/health` `maps["text-enterprise"]`·`maps["text-pro"]` 옆(또는 `courseBuild`)에 `searchCallersToday: { "same-origin": n, "cross-site": n, "none": n }` 와 오늘 **서로 다른 검색어 수**(검색어 원문은 저장·노출하지 말고 건수만)를 노출한다. 저장은 기존 하루 카운터와 같은 방식(같은 날짜 키·만료)으로, 새 저장소·새 유료 서비스 없이.
3. `none`+`cross-site` 가 오늘 Google 호출의 절반을 넘으면 health warnings 에 `검색 하루 몫을 외부 직접 호출이 사용 중(N/M)` 경고 1줄 추가(ok 값은 바꾸지 않음).

## 2. 확인할 것 (병합 후)
- `curl -s https://www.tradule.co.kr/api/health | jq '.. | .searchCallersToday? // empty'` → 세 칸이 숫자로 나온다.
- 플래너(`/planner`)에서 새 검색어 1회 → `same-origin` 1 이상 증가(하루 몫이 남아 있을 때).
- `curl -A "Mozilla/5.0" "https://www.tradule.co.kr/api/places/search?q=..."` 같은 직접 호출 → `none` 로 셈.
- Google 호출 수 변화 없음(분류만 추가).

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지. 특정 호텔 추천 금지.
- 이번 PR 에서 차단(403)·하루 몫·검색 fan-out 바꾸기 금지 — 수치를 보고 동근님이 결정(#702 와 연결).
- 검색어 원문·IP 를 저장하거나 health 에 노출하지 말 것. 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
- 워밍 횟수·색인 코스 수·더 비싼 SKU 등 Google 사용량을 늘리는 변경 금지.
