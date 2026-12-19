# [Cowork 지시서] 제주 코스 식당 이름 영문 그대로(Koren bbq bar MYEONDAN) — 한글 표기 호출 '실패'도 하루 내내 막힘, 실패 사유 세분화 + 짧은 재시도

작성: 2026-12-19 · Cowork 자동 검증

## 0-1. 근거 (2026-12-19 20시 KST 실측)
- 제주/2박3일 재생성 후 식당 1곳 `Koren bbq bar MYEONDAN`(placeId `ChIJWy5MRVEVDTURz4zsqJCQrr0`)이 영문 그대로. 색인 코스 12개 중 한글 없는 이름은 이것 1개.
- `/api/health` → `displayNames.today`: reused 222 · saved 0 · rejected 0 · failed 2. `failed` 는 호출 실패(HTTP·8초 시간초과·해석 실패)인데 #721 차단이 거절과 똑같이 그날 하루 막는다. 실패 사유도 알 수 없다.

## 1. 할 것
1. `transliterate()` 실패를 `http:{status}` · `timeout` · `parse` 로 나눠 기록. `recentMisses` 에 `detail`, health 에 오늘 하위 사유별 건수(기존 카운터 방식, 새 테이블·컬럼 금지).
2. 차단 기간 분리: rejected 는 그날(KST) 하루, failed 는 1시간 + 하루 최대 3번. 기존 차단 행(`place_candidate_cache`)에 시각·횟수.
3. 위 이름이 다음 요청에서 한글로 저장되는지 확인. 재시도해도 영문이면(rejected) 지금 규칙대로 — 식당 이름 하드코딩 금지.
4. 테스트: 하위 사유 분류, failed 1시간 뒤 재호출·하루 3번 상한, rejected 그날 재호출 없음.

## 2. 확인할 것
- `/api/health` ok=true, `displayNames` 에 하위 사유 건수 칸.
- 1시간 후 `curl -s https://www.tradule.co.kr/course/%EC%A0%9C%EC%A3%BC/2%EB%B0%953%EC%9D%BC | grep -c '"name":"Koren bbq bar MYEONDAN"'` → 0. 아니면 `recentMisses` 에 하위 사유.
- 색인 코스 12개 TouristTrip 에 한글 없는 이름 0개, 제휴 링크 수 불변(해외 trip 4·airalo 3, 경주 trip 2, 국내 airalo 0).
- LLM 호출이 페이지 열람마다 늘지 않음.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 새 유료 API·Google 호출, 비밀값·환경변수·`claude.yml` 변경, 새 DB 테이블·컬럼, 모델·시간초과(8초)·묶음 크기 변경 금지.
