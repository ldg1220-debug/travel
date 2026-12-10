@claude 아래 작업 지시서대로 작업하고 PR을 열어 주세요.

작성: 2026-12-11 · Cowork 자동 검증

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-11_meal-non-hangul-main-pick.md` 로 저장한다. 완료 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-11 04시 KST 운영 실측, 12-10 17:36 워밍 12/12 성공 뒤)
- #635(PR #636)의 기대값은 "12개 코스 합계 영문 식사 이름 3 → 0~1" 이었는데, health `courseBuild.mealsByRegion[*].nonHangulMealNames` 합계가 **6개(4개 코스)** 로 오히려 늘었다:
  - 방콕:4 `Olive Kitchen - Khaosan` (4일차, 그날 식사 2곳 중 하나)
  - 세부:4 `House of Lechon`
  - 하노이:4 `Hong Hoai's Restaurant`, `Hoang's Restaurant - Vietnamese Restaura`
  - 타이베이:3 `Moon Moon Food Da’an Park Shop`, `吟鮮熱炒食堂`(한자만)
- 코드 확인: #636 의 한글 우선 정렬(`latinRank`)은 `src/lib/server/courseBrief.ts` `ensureDayMeals`(식사 채우기 단계) 안에만 들어가 있다. 처음 식사 장소를 고르는 단계에는 없어서 그쪽에서 뽑힌 영문 이름은 그대로 남는 것으로 보인다. 또 `isLatinOnlyName` 은 한자만인 이름(`吟鮮熱炒食堂`)을 잡지 못한다.
- 나머지는 정상: 12개 코스 `zeroMealDays` 모두 [] · 색인 12/12 fresh · 홈 대표 명소 모두 한글.
- DIRECTION.md 현재 단계 과제 "첫 화면에 보이는 장소 이름(한글 표기)" · "색인 코스 페이지 품질".

## 1. 할 것
1. 원인 확인: 위 6개 이름이 어느 단계(처음 식사 고르기 / `ensureDayMeals` / 식사 분산 옮기기 등)에서 들어갔는지 코드로 추적해 PR 본문에 적는다. 같은 조건(거리·유형) 안에 한글 이름 후보가 있었는데 밀렸는지, 애초에 한글 후보가 없었는지 구분한다.
2. 해외 식사 장소를 고르는 **모든 단계**에서 같은 조건의 후보끼리 한글 이름(표시 이름 `displaySpot` 기준) 있는 쪽을 먼저 고르게 한다. 판정은 "영문만"이 아니라 **"한글이 하나도 없음"(`!hasHangul`)** 으로 바꿔 한자만인 이름도 뒤로 보낸다.
3. 한글 후보가 없으면 지금처럼 영문·한자 후보를 써도 된다 — "하루 식사 ≥1"·한식당 제외(#634)·대표 명소 포함 규칙은 그대로.
4. health `mealsByRegion` 각 코스에 `nonHangulMealNoAlt`(한글 후보가 없어서 어쩔 수 없이 쓴 이름 수)를 추가해, 다음 워밍 뒤 "고칠 수 있었던 것"과 "후보가 없던 것"을 나눠 볼 수 있게 한다.
5. 추가 Google 호출 없이(이미 받은 후보만 사용). 테스트 추가(처음 고르기 단계 한글 우선, 한자만 이름 뒤로, 한글 후보 없을 때 식사 0끼 안 됨).

## 2. 확인할 것
- 병합·배포 뒤 다음 워밍(12-11 17시대) 후 `curl -s https://www.tradule.co.kr/api/health` →
  - `courseBuild.mealsByRegion` 의 `nonHangulMealNames` 12개 코스 합계 6 → **2 이하**, 남은 것은 `nonHangulMealNoAlt` 로 설명됨.
  - 12개 코스 `zeroMealDays` 모두 [] 유지, `indexed.fresh` 12.
  - 오늘 text-pro 사용량이 평소 워밍(~115)보다 늘지 않을 것.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천.
- 워밍 횟수·색인 코스 수·한도·TTL 변경, 새 유료 API 호출, Google 콘텐츠를 저장본 밖에 따로 보관.
- 한글 이름을 우리가 지어서(번역·음역) 붙이기 — Google 이 준 이름만 쓴다.
- 비밀값·환경변수, `.github/workflows/claude.yml`, Vercel 설정.


