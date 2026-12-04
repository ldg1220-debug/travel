# [Cowork 지시서] 홍콩 코스에 대표 명소 만모 사원 빠짐(not-in-landmark-pool) — 이름 별칭(문무묘·Man Mo Temple) + 풀 근접 후보 진단 기록

작성: 2026-12-05 · Cowork 자동 검증

## 0. 먼저
- 이 본문 전체를 `docs/work-orders/2026-12-05_hk-manmo-landmark-pool.md` 로 저장한다(요약본 말고 원문 그대로).
- `docs/work-orders/` 의 완료 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-05 08시 KST 실측)
- `/api/health` → `courseBuild.lastAnchorReport` (홍콩 3일): accepted 6곳 중 placed 5곳. **만모 사원** 이 `stage=ensure-min-landmarks`, `reason=not-in-landmark-pool` 로 빠짐.
- 운영 `/course/홍콩/2박3일` HTML 에 "만모" 0회. 대표 명소 사전(`REQUIRED_LANDMARK_NAMES.홍콩`)의 6곳 중 1곳이 코스에 없음.
- 같은 사전의 다른 5곳(빅토리아 피크·스타의 거리·스타페리·템플스트리트 야시장·빅토리아 하버)은 모두 배치됨 → 홍콩만의 이름 표기 차이 가능성이 높다. Google 한국어 표기는 "문무묘(文武廟)"·"Man Mo Temple"·"만모 템플" 등으로 나올 수 있는데, `landmarkNameMatches`(courseBrief.ts)·`matchesLandmarkName`(requiredLandmarkNames.ts)는 포함 비교만 해서 "만모 사원" ↔ "문무묘" 를 못 잇는다.
- 직전 Autopilot 일지(12-05 06시)도 같은 drop 을 기록했으나 "Maps 키 없이 확인 불가" 로 보류함.

## 1. 할 것
1. **진단 기록(추가 API 호출 없이)**: `ensureMinLandmarks` 가 `not-in-landmark-pool` 로 건너뛸 때, 이미 받아 둔 `pool` 안에서 이름이 비슷하거나(사전 이름 일부 포함) 사전 좌표가 있으면 그 반경 300m 안에 있는 후보 이름을 최대 3개 `dropped[].nearPool`(또는 비슷한 필드)로 남긴다. health `lastAnchorReport` 에 그대로 보이게 한다. 좌표 사전이 없으면 이름 유사 후보만.
2. **별칭 추가**: `LANDMARK_ALIASES` 에 `만모 사원: ["문무묘", "만모묘", "만모 템플", "Man Mo Temple", "文武廟"]` 를 넣고, 대표 명소 판정(`landmarkNameMatches` 쪽 포함 — 앵커 추적·ensureMinLandmarks·표기)이 별칭도 같은 장소로 보게 한다. 기존 오행산 별칭 동작은 그대로.
   - "문무묘" 가 홍콩 밖(예: 다른 지역 사당)에 잘못 걸리지 않도록 홍콩 사전 안에서만 쓰이는지 확인.
3. 화면 표시 이름은 사전 이름("만모 사원")으로 맞춘다(기존 대표 이름 규칙과 같게). 
4. 테스트: ① 풀에 "문무묘"(또는 "Man Mo Temple")만 있을 때 홍콩 ensureMinLandmarks 가 그 곳을 넣는다 ② 풀에 없을 때 dropped 에 nearPool 기록 ③ 기존 오행산·방콕 왕궁 단지 테스트 통과.

## 2. 확인할 것
- tsc · eslint · vitest · next build 통과.
- 병합 후 다음 워밍(또는 2시간 지난 뒤 조회) 때 `/api/health` → `courseBuild.lastAnchorReport` 가 홍콩이면 dropped 에 만모 사원이 없거나, 있으면 `nearPool` 후보 이름이 보인다.
- `curl -s https://www.tradule.co.kr/course/%ED%99%8D%EC%BD%A9/2%EB%B0%953%EC%9D%BC | grep -c 만모` → 1 이상 (워밍 반영 후).
- 홍콩 2일차(해양공원 종일시설 날)에 만모 사원이 들어가지 않는다.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지(재빌드 비용).
- 특정 호텔 추천 금지.
- 새 Places 검색·사진 호출 추가 금지(진단은 이미 받은 풀로만). 워밍 횟수·색인 코스 수 늘리기 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
