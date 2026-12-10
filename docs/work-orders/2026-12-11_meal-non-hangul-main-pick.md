# [Cowork 지시서] 해외 코스 식사 장소 영문·한자 이름 6개로 늘어남(#635 기대 0~1) — 처음 고르기 단계에도 한글 우선, 한자만 이름 포함

작성: 2026-12-11 · Cowork 자동 검증 (이슈 #659)

## 0-1. 근거 (2026-12-11 04시 KST 운영 실측, 12-10 17:36 워밍 12/12 성공 뒤)
- #635(PR #636)의 기대값은 "12개 코스 합계 영문 식사 이름 3 → 0~1" 이었는데, health `courseBuild.mealsByRegion[*].nonHangulMealNames` 합계가 6개(4개 코스)로 늘었다 (방콕 `Olive Kitchen - Khaosan` · 세부 `House of Lechon` · 하노이 2곳 · 타이베이 `Moon Moon Food Da’an Park Shop`, `吟鮮熱炒食堂`).
- #636 의 한글 우선 정렬은 `ensureDayMeals` 안에만 있어 처음 식사 고르기 단계에는 없다.

## 1. 할 것
1. 원인 추적(어느 단계에서 들어갔는지, 한글 후보가 밀렸는지/없었는지) — PR 본문에 기재.
2. 해외 식사 장소를 고르는 모든 단계에서 같은 조건 후보끼리 한글 표시 이름(`displaySpot` 기준) 있는 쪽 먼저. 판정은 `!hasHangul`(한자만 포함).
3. 한글 후보가 없으면 영문·한자 후보 사용 — 하루 식사 ≥1 · 한식당 제외(#634) · 대표 명소 포함 규칙 유지.
4. health `mealsByRegion` 각 코스에 `nonHangulMealNoAlt` 추가.
5. 추가 Google 호출 없이. 테스트 추가.

## 2. 확인할 것
- 다음 워밍(12-11 17시대) 후 `curl -s https://www.tradule.co.kr/api/health` → `nonHangulMealNames` 12개 합계 6 → 2 이하, 남은 것은 `nonHangulMealNoAlt` 로 설명됨. `zeroMealDays` 모두 [] · `indexed.fresh` 12 · text-pro 사용량이 평소(~115)보다 늘지 않을 것.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 워밍 횟수·색인 코스 수·한도·TTL 변경, 새 유료 API 호출, Google 콘텐츠 별도 보관, 한글 이름 번역·음역, 비밀값·환경변수, `.github/workflows/claude.yml`, Vercel 설정.
