# 작업 지시서 — 대표 명소 사전 명소의 카테고리("기타"·"섬") 누락 수정

작성: 2026-11-29 · Cowork · 이슈 #487

## 근거 (2026-11-29 18시 KST 운영 실측, PR #486 배포 후)
- 제주 사전 명소(성산일출봉·우도·섭지코지·천지연폭포)가 카테고리 `기타`·`섬` 이라 `pickRepresentativeSpotObjects()` 의 `LANDMARK_CATEGORIES` 필터에서 빠짐 → 홈 카드·meta description 에서 제주 1일차 누락.
- 홍콩 `빅토리아 피크[기타]` 도 같은 이유로 빠짐.

## 할 것
1. `src/lib/coursePages.ts` `pickRepresentativeSpotObjects()` — `REQUIRED_LANDMARK_NAMES[region]` 사전과 `matchesLandmarkName` 으로 맞는 스팟은 카테고리와 무관하게 후보. 숙소·`NON_LANDMARK_NAME`·`requireHangul` 은 그대로. 저장 데이터·카테고리 값 변경 없음.
2. 홈 카드·제목·meta description·일자별 이름이 같은 함수를 쓰므로 자동 반영되는지 확인.
3. 단위 테스트: (a) 제주 "성산 일출봉"[기타]·"우도"[섬] 이 대표 1·2순위 (b) 사전에 없는 "기타" 는 제외 (c) 사전 이름이어도 숙소면 제외.

## 확인 (병합 후)
- 홈 제주 카드에 `성산 일출봉`, 홍콩 카드에 `빅토리아 피크`.
- `/course/제주/2박3일` meta description 에 `1일차` 포함, ≤120자.
- 나머지 코스 변화 없음(또는 사전 명소만 변경). `/api/health` ok · courseBuild.currentVersion 52.

## 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 카테고리·저장 데이터·DB 변경, 새 Google API·LLM 호출, 워밍 횟수 변경, 비밀값·환경변수·claude.yml 수정, 디자인 변경.
