@claude 아래 작업 지시서대로 작업하고 PR을 열어 주세요.
작성: 2026-12-20 · Cowork 자동 검증

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-20_landmark-alias-korean-display.md` 로 저장한다. 완료된 지시서는 오래된 것부터 지워 10개를 유지한다(진행 중인 지시서 파일은 지우지 않는다). 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-20 22시 KST 운영 실측)
- `/course/다낭/3박4일` (200) 장소 목록·구조화 데이터에 **"Dragon Bridge"** 가 영문 그대로 보인다(관광지).
- 같은 장소는 `src/lib/requiredLandmarkNames.ts` 사전에 이미 있다: 다낭 대표 명소 `"드래곤 브리지"`, 별칭 `LANDMARK_ALIASES["드래곤 브리지"] = ["Dragon Bridge", "용다리"]` (#741/#746 에서 추가).
- 그런데 `landmarkKoreanName(region, name)` 은 `REQUIRED_LANDMARK_NAMES[region]` 이름과만 비교하고 **별칭은 보지 않는다** → "Dragon Bridge" 는 "드래곤 브리지" 와 안 맞아 한글로 안 바뀜. 홈 카드는 별도 경로로 "용다리 등 대표 명소" 로 나와 홈·코스 페이지 표기가 다르다.
- LLM 크레딧 소진(health warnings "LLM 크레딧 부족") 중이라 한글 표기 LLM 경로는 막혀 있다 → 사전으로 해결 가능한 곳은 LLM 없이 처리해야 한다.
- 같은 실측의 다른 영문 이름(세부 "Lighthouse Shell Island"·"House of Lechon", 제주 "Koren bbq bar MYEONDAN")은 사전에 없는 식당·업체라 이번 범위 아님.

## 1. 할 것
1. `landmarkKoreanName(region, name)` 이 한글 없는 이름일 때, 그 지역 사전 대표 명소의 **별칭**(`LANDMARK_ALIASES[대표이름]`)과도 `matchesLandmarkName` 으로 비교해 맞으면 사전 대표 이름을 돌려주게 한다. (그 지역 `REQUIRED_LANDMARK_NAMES` 에 있는 대표 이름의 별칭만 — 다른 지역에 번지지 않게)
2. 결과: 다낭 코스의 "Dragon Bridge" → "드래곤 브리지", "My Khe Beach" → "미케 해변", "Da Nang Cathedral" → "다낭 대성당", 방콕 "Khaosan Road" → "카오산로드", 하노이 "Hoan Kiem Lake" → "호안끼엠 호수", 홍콩 "Man Mo Temple" → "만모 사원" (원문은 기존처럼 `originalName` 에 남는다. placeId·좌표 그대로).
3. 단위 테스트: 위 별칭 영문 이름이 해당 지역에서 한글 대표 이름으로 바뀌는 것, **다른 지역**(예: 도쿄)에서는 바뀌지 않는 것, 이미 한글인 이름은 그대로인 것.

## 2. 확인할 것
- `npx vitest run src/lib` 통과, tsc · eslint · next build 통과.
- 배포 후 `curl -s https://www.tradule.co.kr/course/다낭/3박4일 | grep -c 'Dragon Bridge'` 가 화면 이름 기준 0 (originalName 등 원문 보관 필드는 예외 — PR 본문에 어디에 남는지 적기), "드래곤 브리지" 가 보이는지.
- 다른 12개 색인 코스 페이지 200 유지.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지(이름 표시만 바꾸는 작업).
- 특정 호텔 추천 금지.
- LLM·Google 호출 추가 금지, 별칭 사전에 없는 식당·업체 이름을 임의로 번역해 넣지 않기.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.


## 처리 메모 (2026-12-21 Cowork 검토)
- §1-1·§1-2 는 main 에 이미 구현돼 있었다(`landmarkKoreanName` → `matchesLandmarkName` 이 별칭 포함).
- 운영에 "Dragon Bridge" 가 남은 실제 원인: 코스 페이지가 TTL 지난 저장본(stale)으로 응답하는 두 경로가 `applyDisplayNames` 를 거치지 않았다(다낭/4 는 health "색인 코스 저장본 없음" 상태).
- 수정: stale 경로에 `applyDisplayNamesStale`(읽기 전용, LLM·Google 호출 없음) 적용.
