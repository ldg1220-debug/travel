# [Cowork 지시서] 저장 안 된 빌드가 대표 명소 기록을 덮어써 생기는 거짓 '대표 명소 0곳' 경고(홍콩 3일)

작성: 2026-12-24 · Cowork 자동 검증 · 이슈 #807

## 근거
- 2026-12-24 18시 KST `/api/health` warnings 에 "대표 명소 0곳 코스: 홍콩/2박3일" — 운영 페이지는 저장본 12곳으로 정상(거짓 경고).
- 17시 워밍 홍콩 3일은 풀 조회 성공 뒤 후보 검색이 페이싱에 막혀 장소 0곳 → 저장 안 됨. 그런데 `recordLandmarkRegion` 이 `placedDict: []` 로 직전 기록을 덮어씀.

## 할 것
1. `courseBrief.ts` — 검색 실패(`searchFailed`) + `isCacheableBrief` false 인 빌드는 직전 기록을 덮어쓰지 않고 `lastPacedAt` 만 덧붙인다(`fetchFailed: true, failStatus: "paced"`). 정상 저장 빌드의 기록 방식은 그대로.
2. 판단 로직은 순수 함수(`landmarkRecordForBuild`)로 빼고 vitest: ① 저장 빌드 그대로 ② 검색 실패+저장 안 됨 → lastPacedAt 만 ③ 검색 실패 없는 0곳 저장 빌드 → 그대로(진짜 경고 유지).

## 확인할 것
- tsc · lint · test · next build 통과.
- 다음 17시 워밍 뒤 `/api/health` warnings 에 홍콩/2박3일 "대표 명소 0곳" 이 새로 생기지 않을 것(현재 덮인 기록은 다음 정상 빌드 때 고쳐진다 — DB 직접 수정 금지).

## 하지 말 것
`COURSE_ALGO_VERSION` 올리기 · 특정 호텔 추천 · 워밍 횟수/몫/색인 수 변경 · 비밀값/환경변수/`claude.yml` 수정 · DB 직접 수정.
