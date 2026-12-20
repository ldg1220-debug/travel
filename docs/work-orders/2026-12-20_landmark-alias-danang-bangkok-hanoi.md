# [Cowork 지시서] 다낭 대표 명소 6곳 중 3곳만 들어감 — 표기 차이 별칭 추가

작성: 2026-12-20 · Cowork 자동 검증

## 근거
`/api/health` → `courseBuild.landmarksByRegion` 에서 사전 이름 검색은 성공했으나 첫 결과가 같은 장소의 다른 표기라 `no-name-match` 로 버려짐: 미케 해변(My Khe Beach)·다낭 대성당(핑크성당)·드래곤 브리지(Dragon Bridge)·카오산로드(Khaosan Road)·호안끼엠 호수(호안끼엠 호). 시부야 스크램블 스퀘어는 다른 장소(빌딩)라 별칭 금지.

## 할 것
1. `LANDMARK_ALIASES` 에 5곳 별칭 추가(PART_ONLY_SUFFIX 규칙 유지).
2. 별칭(영문)으로 잡힌 명소는 한글 사전 이름으로 표시(기존 `landmarkKoreanName` 경로 사용, 테스트로 고정). LLM 호출 늘리지 않음.
3. 테스트: 별칭 매칭, 시부야 스크램블 스퀘어 불일치, 입구·주차장 부분 지점 불일치, 표시 이름.

## 확인할 것
- 다음 워밍 후 다낭·방콕·하노이 `namedFailed` 의 `no-name-match` 해소, 다낭 `placedDict` 4곳 이상.
- tsc · eslint · vitest · next build 통과.

## 하지 말 것
`COURSE_ALGO_VERSION` 올리기, 호텔 추천, 워밍·Google·LLM 호출 증가, 신규 유료 API, `REQUIRED_LANDMARK_NAMES` 변경, 시부야 스크램블 스퀘어 별칭화, 비밀값·환경변수·claude.yml 변경.
