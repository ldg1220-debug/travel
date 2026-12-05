@claude 아래 작업 지시서대로 작업하고 PR을 열어 주세요.

작성: 2026-12-05 12시 KST · Cowork 자동 검증

## 0. 먼저
- 이 본문 전체를 `docs/work-orders/2026-12-05_facility-day-meal.md` 로 저장한다(요약본 말고 원문 그대로).
- `docs/work-orders/` 의 완료 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-05 12시 KST 운영 실측)
- `/api/health` → `courseBuild.lastAnchorReport`(홍콩 2박3일): `mealsPerDay: [1, 0, 1]`, `facilityDays: [false, true, false]` — **종일시설 날(2일차, 홍콩해양공원) 식사 0끼**. DIRECTION.md 현재 단계 과제 "하루 식사 ≥1 유지" 위반.
- `/course/홍콩/2박3일` JSON-LD 순서: …원 딤섬(1일차 식당) → **홍콩해양공원(22.2467,114.1757) → 빅토리아 피크(22.2759,114.1455) → 하프웨이 커피(카페)** → 그레이엄 스트리트 월 뮤럴 → 팀호완(3일차 식당) … 해양공원 날에 식당이 없다.
- 원인 추정: `ensureDayMeals` 의 종일시설 날 분기 — 후보를 `day.every((o) => haversineKm(o, p) <= FACILITY_COMPANION_MAX_KM(3km))` 로 거르는데, 같은 날에 해양공원과 약 4.5km 떨어진 빅토리아 피크가 같이 있으면 **두 곳 모두 3km 안인 식당이 없을 수 있다**. 그리고 `!facility` 조건 때문에 완화 단계(가장 가까운 스팟 기준·MEAL_SPREAD_MAX_KM)와 다른 날 식당 옮기기도 모두 건너뛴다.

## 1. 할 것
1. `ensureDayMeals` 종일시설 날: 1차(모든 스팟 3km 안)로 못 찾으면 **시설 또는 같은 날 다른 스팟 중 가장 가까운 곳에서 3km 안**인 후보로 한 번 완화한다(이미 받은 후보 목록 안에서만). 넣는 위치는 가장 가까운 스팟 옆.
2. 그래도 없으면 비시설 날과 같은 방식으로 **식당 2곳 이상인 다른 날의 식당 1곳을 옮기는 단계**를 종일시설 날에도 허용한다(MEAL_SPREAD_MAX_KM 이내일 때만).
3. 종일시설 날 "시설 + 저녁 1곳" 원칙(경주월드 사례, 2026-10-30 §3)은 유지 — 시설 날에 명소를 더 넣지는 않는다.
4. 테스트: ① 해양공원 + 4.5km 떨어진 피크 날, 피크 1km 안 식당만 후보 → 그 식당이 들어가 식사 1 ② 시설 3km 안 후보가 있으면 기존처럼 그 후보 ③ 후보 0, 다른 날 식당 2곳 → 1곳 옮겨옴 ④ 기존 경주월드·다낭 바나힐·하루 식사 ≥1 테스트 통과.

## 2. 확인할 것
- tsc · eslint · vitest · next build 통과.
- 병합 후 다음 워밍 반영되면 `/api/health` 홍콩 `lastAnchorReport.mealsPerDay` 에 0 없음(홍콩이 마지막 리포트일 때), 또는 `curl -s https://www.tradule.co.kr/course/%ED%99%8D%EC%BD%A9/2%EB%B0%953%EC%9D%BC` JSON-LD 에서 해양공원 날에 Restaurant 1곳 이상.
- 색인 코스 12개 장소 수가 코스당 2곳 넘게 줄지 않음, 대표 명소 유지.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지(재빌드 비용) — 다음 워밍 때 반영되면 된다.
- 특정 호텔 추천 금지.
- 새 Places 검색·사진 호출 추가 금지(기존 fetchArea 호출 횟수 그대로), 워밍 횟수·색인 코스 수 늘리기 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
