# [Cowork 지시서] 경주 2박3일 '대표 명소 0곳' 거짓 경고 — 하루 몫(페이싱) 실패가 명소 기록을 덮어쓰지 않게

작성: 2026-12-21 · Cowork 자동 검증 (이슈 #753)

## 근거
- `/api/health` 경고 "대표 명소 0곳 코스: 경주/2박3일" 인데 `/course/경주/2박3일` 은 200 이고 명소 정상 → 거짓 경고.
- 원인: 하루 몫 페이싱(503)에 막힌 빌드가 저장은 가드로 건너뛰었지만 `landmarksByRegion` 기록은 덮어써 직전 정상 기록이 사라짐.
- 위치: `courseBrief.ts` `recordLandmarkRegion(...)`, `courseBuildStatus.ts` `zeroLandmarkWarning`.

## 할 것
1. `fetchFailed && failStatus === "paced"` 이면 직전 기록을 덮어쓰지 않고 `lastPacedAt` 만 덧붙인다.
2. `zeroLandmarkWarning` 은 저장된 빌드 기록(placedDict 0, 사전 있음)만 경고. 페이싱 실패 기록은 제외.
3. 단위 테스트: (a) 정상 뒤 paced → 유지·경고 없음, (b) 저장 빌드 placedDict 0 → 경고 유지, (c) status-500·exception 은 지금처럼 기록.

## 확인할 것
- tsc · eslint · vitest · next build 통과.
- 배포 후 `/api/health` `courseBuild.landmarksByRegion` 형식 유지, 페이싱 실패 뒤에도 명소 있는 코스에 경고 없음.
- 색인 코스 13개 페이지 200.

## 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, Google·LLM 호출 추가, 워밍 횟수·하루 몫 증가(#702), 비밀값·환경변수·`.github/workflows/claude.yml` 변경.
