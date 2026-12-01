# [Cowork 지시서] 유명 식당이 명소로 표시 — 방콕 팁사마이(기타)·하노이 퍼 삭 하노이(관광지), JSON-LD TouristAttraction → 음식점으로

아래 작업 지시서대로 작업하고 PR을 열어 주세요.

작성: 2026-12-02 08시 KST · Cowork 자동 검증

## 0. 먼저
- 이 본문을 **전문 그대로**(요약 금지) `docs/work-orders/2026-12-02_famous-restaurant-category.md` 로 저장. 완료 지시서는 오래된 것부터 지워 10개 유지. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-02 08시 운영 실측)
- `/course/방콕/3박4일` 3일차 `팁사마이`(팟타이 전문 식당) → 화면 종류 **"기타"**, JSON-LD `@type` **TouristAttraction**. 그날 식사는 `케이 커피`(카페)뿐 → 실제로는 식당이 있는데 "식사 0곳 하루"처럼 판정될 수 있음.
- `/course/하노이/3박4일` 1일차 `퍼 삭 하노이`(쌀국수 식당) → 화면 종류 **"관광지"**, JSON-LD TouristAttraction. 같은 날 `홍 호아이스 레스토랑`·`호앙스 레스토랑`·`히든젬 카페` 까지 5곳 중 4곳이 식음료인데 명소처럼 세어짐.
- 원인 추정: 유명 식당은 Google primaryType 이 `tourist_attraction` 으로 와서 `src/lib/server/courseSpotCategory.ts` `courseSpotCategory` 가 "관광지"/"기타" 로 떨어지고, 이름 사전 `NAME_FOOD` 에 `퍼`·`pho`·`팟타이`·`pad thai` 같은 음식 단어가 없음. 결과로 `src/lib/coursePages.ts` `placeJsonLdType` 이 TouristAttraction 을 낸다.
- 나머지 색인 코스 10개에서는 식당이 관광지/기타로 나온 곳 없음(시장·거리는 관광지로 맞음).

## 1. 할 것
1. 원본 Google 후보에 보조 types(예: `restaurant`, `food`, `meal_takeaway`, `*_restaurant`)가 남아 있으면, primaryType 이 `tourist_attraction`/`point_of_interest` 여도 **음식점**으로 본다(남아 있는지 먼저 확인 — 없으면 이 항목은 건너뛰고 보고에 적기. 새 Google 호출 추가 금지).
2. `NAME_FOOD`(또는 같은 역할의 이름 사전)에 음식 단어 보강: `퍼`(단어 단위, "퍼시픽" 같은 오탐 금지)·`pho`·`팟타이`·`pad thai`·`분짜`·`bun cha`·`반미`·`banh mi`·`딤섬`·`dim sum`. 그리고 이름 자체로 식당인 고유명 소수(`팁사마이`/`Thipsamai`)는 기존 이름 사전 방식대로 추가.
3. 식당으로 바뀐 장소는 기존 규칙(하루 식사 ≥1, 대표 명소 포함, 같은 체인 1곳)을 그대로 따른다. 하루 식음료가 과밀해지면 기존 채우기·교체 로직으로 처리(새 로직 크게 추가하지 말 것).
4. 테스트: `팁사마이`(primaryType tourist_attraction) → 음식점, `퍼 삭 하노이` → 음식점, `Pho Thin` → 음식점, 기존 `퍼시픽 플레이스`·`시장`·`야시장`(관광지)·`36거리(구시가지)`(관광지) 동작 유지.

## 2. 확인할 것 (배포 후 다음 워밍(14시대 KST) 뒤)
- `/course/방콕/3박4일` `팁사마이` 종류 "음식점", JSON-LD `Restaurant`.
- `/course/하노이/3박4일` `퍼 삭 하노이` 종류 "음식점", JSON-LD `Restaurant`.
- 색인 코스 12개 모두 200, 장소 수가 코스당 2곳 넘게 줄지 않음. `/api/health` ok=true, 색인 12/12.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지(워밍으로만 반영).
- 특정 호텔 추천·링크 금지.
- 워밍 횟수·색인 코스 수 늘리기, 새 LLM·Google 호출 추가 금지.
- 저장된 사용자 계획 변경 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
