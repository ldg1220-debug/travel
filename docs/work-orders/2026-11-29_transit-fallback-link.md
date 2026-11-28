# 색인 코스 차량 폴백 구간 — 대중교통 경로 링크 (2026-11-29, 이슈 #473)

- 차량 폴백(`toNextFallback === "driving"`) 구간에만 기존 문구 뒤에 "대중교통 경로 보기" 링크(Google Maps dir, travelmode=transit, origin/destination=좌표) 추가. 새 API 호출·저장 데이터 없음.
- `target="_blank" rel="noopener nofollow"`, 클릭 시 `transit_link_click {region, days}` (featureEvents 허용 목록 추가).
- 서버 렌더 본문에 포함, JSON-LD 불변. 기존 "(대중교통 정보가 없어 차량 기준 참고값)" 유지, 대중교통 시간 숫자 금지.
- 하지 말 것: COURSE_ALGO_VERSION 변경, 경로·이동수단 판정 변경, 새 Google·LLM 호출, 비밀값/claude.yml 수정.
- 배포 후 확인: `/course/도쿄/2박3일` 의 `travelmode=transit` 7개, `/course/하노이/3박4일` 0개, `/api/health` ok.
