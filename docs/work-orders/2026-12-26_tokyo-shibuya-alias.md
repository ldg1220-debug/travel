# [Cowork 지시서] 도쿄 코스에 시부야가 없음 — 별칭 추가 (2026-12-26, issue #818)

## 근거
- `/api/health` `landmarksByRegion["도쿄/2박3일"]`: 사전 6곳 중 namedFound 5. 빠진 곳 "시부야 스크램블 교차로" — `no-name-match(first=시부야 스크램블 스퀘어 | Shibuya Scramble Crossing | 스타벅스 시부야 츠타야점 ...)`.
- 검색 2번째가 해당 장소(영문 표기)인데 사전(한글)과 표기가 달라 버려짐. #741 과 같은 유형.

## 할 것
1. `src/lib/requiredLandmarkNames.ts` `LANDMARK_ALIASES` 에 `"시부야 스크램블 교차로": ["Shibuya Scramble Crossing", "시부야 교차로", "渋谷スクランブル交差点"]` 추가. 스퀘어(빌딩)·스타벅스 츠타야점은 매칭 금지.
2. 코스·홈·제목·meta 에 한글 이름으로 나오는지 확인(`landmarkKoreanName` 경로).
3. 품질 게이트에서 걸리면 사유를 PR 에 적고 최소 수정.
4. vitest: 영문 별칭 true / 스퀘어·스타벅스 false / 기존 별칭 테스트 통과.

## 병합 후 확인 (다음 워밍 뒤)
- `/api/health` 도쿄/2박3일 namedFound 6, namedFailed 에 시부야 없음.
- `/course/도쿄/2박3일` 에 한글 "시부야 스크램블 교차로", 영문만인 이름 없음.
- Google 호출 수 변화 없음.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기, 특정 호텔 추천, 비밀값·환경변수·`claude.yml` 변경, 검색어·워밍·사전 명소 수 증가, 다른 지역 사전 변경.
