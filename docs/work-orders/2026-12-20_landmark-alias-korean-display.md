# 지시서 2026-12-20 — 대표 명소 별칭(영문)도 사전 한글 이름으로 표시 (LLM 없이)

이슈 #751. 다낭 코스의 "Dragon Bridge" 를 사전 한글 이름 "드래곤 브리지" 로 표시한다.

- `landmarkKoreanName(region, name)`: 한글 없는 이름이 그 지역 `REQUIRED_LANDMARK_NAMES` 대표 이름의 별칭(`LANDMARK_ALIASES`)과 `matchesLandmarkName` 으로 맞으면 대표 이름을 돌려준다. 다른 지역에는 번지지 않는다.
- 원문은 `originalName` 에 남는다. placeId·좌표 그대로.
- 단위 테스트: 별칭 → 한글 대표 이름, 다른 지역 불변, 한글 이름 불변.
- 금지: COURSE_ALGO_VERSION 변경, LLM·Google 호출 추가, 사전에 없는 업체 이름 번역, 비밀값·claude.yml 변경.
