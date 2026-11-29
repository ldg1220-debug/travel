# [Cowork 지시서] 색인 코스 장소 이름 — 괄호 없는 영문 꼬리 제거

이슈 #483 · 2026-11-29

## 근거
- `/course/세부/3박4일`: "세부호핑 더마크크루즈 THE MARK CRUISE", "세부 스파인 spa in massage", "용궁리 김치마을( 세부.막탄)YONGGUNGRI CHICKEN MAUEL"
- `/course/다낭/3박4일`: "굽고 GUPGO Korea BBQ Restaurant"
- 표시 이름은 렌더 때 `stripNameTail()` 로 정리 → 워밍·재생성 불필요.

## 할 것
1. `src/lib/placeDisplayName.ts` 에 `stripLatinTail()` 추가, `stripNameTail()` 체인(`stripCjkTail` 다음)에 연결. 한글 있는 이름에서 괄호 없는 라틴 꼬리(단어 2개 이상)를 떼고, 남은 끝 괄호가 지역명·구분점뿐이면 같이 뗀다. 결과에 한글 없거나 2글자 미만이면 원래 이름.
2. 유지(테스트 고정): 괄호 병기, 앞 영문("HanCook 한국식당"·"SKY100 홍콩 전망대"), 라틴 1단어("카페 Onion"), "타이베이101 전망대", "36거리(구시가지)".
3. `isKoreanRestaurant` 는 원래 이름 기준 그대로.
4. 단위 테스트: 실측 4건 + 유지 7건.

## 확인
- tsc · eslint · vitest · next build.
- 배포 후 세부·다낭 3박4일에 해당 영문 꼬리 없음, 나머지 10개 코스 변화 없음.
- `/api/health` ok=true · 경고 0 · courseBuild.currentVersion 52 · 색인 12/12 fresh.

## 하지 말 것
COURSE_ALGO_VERSION 변경 · 특정 호텔 추천 · 새 LLM/Places 호출·DB 이름 변경 · 코스 구성/디자인 변경 · 비밀값/claude.yml 수정.
