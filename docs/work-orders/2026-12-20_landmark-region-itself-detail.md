# 작업 지시서 — 대표 명소 region-itself 탈락 원인 계측 (Autopilot 2026-12-20)

## 근거
- /api/health lastAnchorReport(경주 3일): 석굴암이 `dropped(not-in-landmark-pool)`, landmarksByRegion `namedFailed: 석굴암 filtered(region-itself)`.
- 석굴암은 지역 자체(경주)가 아닌데 isRegionItself 가 참이 된다. 이름 대조인지 Google primaryType(행정구역 타입)인지 health 만으로는 구분 불가.

## 할 일
- `src/lib/server/courseRecommend.ts` 앵커 사전 탈락 사유 `filtered(region-itself)` → `filtered(region-itself:{이름}/{primaryType})` (계측만, 동작·API 호출·비용 변화 없음, COURSE_ALGO_VERSION 불변).

## 후속
- 다음 워밍 뒤 health landmarksByRegion 의 사유로 원인(타입 오판 vs 이름 대조)을 확인해 필터를 고친다.
