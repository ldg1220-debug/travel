작성: 2026-12-22 · Cowork 자동 검증

# 삿포로 3박4일 코스 장소 18곳 중 5곳이 영문·일본어 이름 — 이름 없는 "Beautiful scenery Point" 빼기 + 식당 이름 꼬리 정리 (LLM·Google 추가 호출 없이)

## 0. 먼저
- 이 본문 전체를 `docs/work-orders/2026-12-22_sapporo-place-names.md` 로 저장한다(요약 말고 전문).
- 완료 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-22 18시 KST 운영 실측)
- 색인 코스 13개 원본 HTML 구조화 데이터(TouristTrip) 장소 이름을 전부 훑었다. 한글이 하나도 없는 이름은 **삿포로 3박4일에만 5개**, 나머지 12개 코스는 0개.
  - 명소: **"Beautiful scenery Point for Sapporo"**(7번, TouristAttraction) — 고유 명소가 아니라 "삿포로 경치 좋은 지점" 이라는 일반 이름. #786 의 "퍼블릭 뷰포인트" 와 같은 종류.
  - 식당·카페: "GYUMON Sapporo", "WAGYU SUKIYAKI 龍 RYU 札幌店 Sapporo", "めしや鼓動", "MARUMI COFFEE STAND Sitatte Sapporo".
- health `courseBuild.mealsByRegion["삿포로:4"]`: `nonHangulMealNames` 3개, `nonHangulMealNoAlt` 3 — 후보 묶음에 한글 이름 대안이 없다. LLM 크레딧 부족(#783)으로 한글 표기 호출이 오늘 `http:400` 16건 실패 중이라 LLM 으로는 못 고친다.
- 4일차는 "라멘 하루카"(한글)가 이미 있는데 "めしや鼓動" 가 두 번째 식사로 더 붙어 있다(mealsPerDay `[1,1,1,2]`).
- 참고: 삿포로는 13개 색인 코스 중 유일하게 `REQUIRED_LANDMARK_NAMES` 사전이 없다(health `landmarksByRegion["삿포로/3박4일"].dictSize = 0`). 홈 카드 표지 사진은 "오도리 공원" 인데 코스에는 오도리 공원이 없다.
- 오늘 워밍(17:36)은 13개 전부 저장 성공(fresh 13 / missing 0) — 다음 워밍(내일 17:36)부터 반영된다.

## 1. 할 것
1. **이름 없는 일반 경치 지점 빼기 (코스 고르기 단계)**
   - 이름에 한글이 없고, 일반 경치 지점 표현(`scenery point`, `scenic point`, `scenic spot`, `view point`, `viewpoint`, `photo spot` 등 — 대소문자 무관)만 있는 장소는 명소 후보에서 뺀다. 빈 자리는 **이미 받은 후보 묶음**으로 기존 채우기 단계가 메운다(새 Google 조회 없음).
   - `spotDisplayCategory.ts` 의 `NAME_VIEWPOINT` 를 넓히거나 옆에 작은 규칙 하나로. 사전 대표 명소 이름과 맞는 장소(예: "JR타워 전망대", "삿포로 TV 타워", "도쿄 스카이트리 전망대")는 빼지 않는다.
   - 하루가 비게 되는 제거는 하지 않는다(기존 `dedupeFinalDayGroupsByDictionary` 원칙과 같음).
2. **식당·카페 이름 꼬리 정리 (표시 단계, 한글 없는 이름만)**
   - 끝에 붙은 지역 영문 이름(" Sapporo" 등 해당 코스 지역의 영문 표기)과 일본어 지점 표기("札幌店" 같은 `○○店`)는 표시할 때 뗀다. 예: "GYUMON Sapporo" → "GYUMON", "WAGYU SUKIYAKI 龍 RYU 札幌店 Sapporo" → "WAGYU SUKIYAKI 龍 RYU". 떼고 나서 남는 이름이 너무 짧으면(2자 미만) 원래 이름 그대로.
   - 저장 데이터·placeId 는 바꾸지 않는다. 표시용 이름만.
3. **한 날 식사 2곳 중 한글 대안 없는 쪽 빼기**
   - 같은 날 식사가 2곳 이상이고 그중 한글 이름이 1곳 이상이면, 한글이 없고 `noAlt` 인 식사는 뺀다(하루 식사 ≥1 규칙 유지). 4일차 "めしや鼓動" 가 해당.
4. **삿포로 대표 명소 사전 — 조건부**
   - 사전을 추가해도 Google 호출(text-pro)이 늘지 않는 경우에만 `REQUIRED_LANDMARK_NAMES` 에 삿포로를 넣는다(예: 오도리 공원, 삿포로시 시계탑, 삿포로 TV 타워, 타누키코지 상점가, 삿포로 맥주 박물관, 니조 시장).
   - 사전이 있으면 이름별 검색이 추가되는 구조라면 **추가하지 말고** PR 의 "Cowork가 확인할 것" 에 "삿포로 사전 추가 시 하루 text-pro 약 N건 증가" 를 적는다(워밍 몫이 이미 부족: 필요 143 / 몫 77).
5. 테스트: ① "Beautiful scenery Point for Sapporo"·"Scenic Point" → 후보 제외, "JR타워 전망대"·"삿포로 TV 타워" → 유지 ② 꼬리 정리 예시 3개 + 2자 미만 남는 경우 원래 이름 ③ 한 날 [한글 식당, noAlt 비한글 식당] → 비한글 제거, [noAlt 비한글 식당 1곳뿐] → 유지.

## 2. 확인할 것 (배포 후, 내일 17:36 워밍 뒤)
- `/course/삿포로/3박4일` 구조화 데이터에 "Beautiful scenery Point for Sapporo" 0개, "Sapporo"·"札幌店" 꼬리 0개, 4일차 식사 1곳 이상.
- 다른 12개 코스의 장소 이름 변화 0(오늘 기준 한글 없는 이름 0개 유지), 하루 식사 0끼인 날 0.
- health: `indexed.missing` 0 유지, Google 하루 사용량(text-pro warm) 늘지 않음, `mealsByRegion["삿포로:4"].nonHangulMealNoAlt` 3 → 2 이하.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지(다음 정기 워밍으로만 반영).
- 특정 호텔·특정 상품 추천 금지.
- 새 Google 호출·LLM 호출 추가 금지, 워밍 횟수·색인 코스 수 변경 금지.
- 사용자 저장 계획·DB 데이터 변경 금지. 비밀값·환경변수·`.github/workflows/claude.yml` 건드리지 않기.
