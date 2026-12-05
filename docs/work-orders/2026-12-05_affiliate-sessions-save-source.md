# 작업 지시서 — 제휴 클릭 고유 세션 수 · plan_save 출처 (Issue #606, 2026-12-05)

- `affiliateClickStats` rows·byRegion·합계에 고유 세션 수(`sessionsToday`, `sessions7d`) 추가, `saveFunnel`(·bySource) 각 이벤트에도 추가. 기존 필드 유지.
- `plan_save` 에 `source`(`course`/`shared`/`trip-post`/`scratch`) 기록. 담아가기 성공 시 sessionStorage 표시 → 저장 시 소비. DB·저장 계획 구조 변경 없음.
- 단위 테스트: 세션 집계 변환, plan_save source 판정.
- 하지 말 것: COURSE_ALGO_VERSION, 제휴 링크/marker 변경, 새 유료 API, 비밀값·workflow 변경, 세션 ID 노출(숫자만).
