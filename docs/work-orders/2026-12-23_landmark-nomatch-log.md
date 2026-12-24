# 작업 지시서 — 대표 명소 이름 불일치 시 상위 검색 결과 이름을 로그에 남기기

작성: 2026-12-23 · Autopilot 점검

## 근거 (2026-12-23 health)
- `lastAnchorReport.dropped`: 도쿄 "시부야 스크램블 교차로" 탈락(not-in-landmark-pool). `landmarksByRegion` namedFailed 사유 `no-name-match(first=시부야 스크램블 스퀘어)`.
- 첫 결과만 기록돼 Google 이 이 장소를 어떤 이름으로 돌려주는지 알 수 없다. 별칭을 추측으로 넣지 않고 측정부터 한다.

## 할 것
1. `fetchLandmarkCandidates` 의 `no-name-match` 사유에 상위 최대 5개 결과 이름을 남긴다(`first=A | B | C`). 새 API 호출 없음(이미 받은 결과만 사용).
2. 형식을 만드는 순수 함수로 빼고 테스트 추가.

## 하지 말 것
- 별칭 추가(근거 확인 뒤 후속), `COURSE_ALGO_VERSION` 변경, 워밍 설정 변경.
