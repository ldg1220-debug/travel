# [Cowork 지시서] 지역 코스 모음 페이지 13개가 본문 200자 남짓·eSIM 링크 0개 — 저장된 코스로 일자별 요약 + 표지·eSIM 넣기

작성: 2026-12-22 · Cowork 자동 검증 (이슈 #776)

## 요약
- `/course/{지역}` 13개(sitemap 0.8)가 본문 203~236자·사진 0장·eSIM 0개.
- 할 것(`src/app/(app)/course/[region]/page.tsx`): ① 대표 일수 저장본(26h → 72h)으로 일자별 장소 이름 요약 ② 저장본 없으면 사전 대표 명소 한 줄 ③ 해외만 eSIM(`EsimAffiliateLinks`) ④ 도시 표지(`CourseCover`) ⑤ 테스트.
- 새 Google·LLM 호출 0, 코스 생성 0, 방문 집계 0. 읽기 실패해도 5xx 금지.
- 하지 말 것: `COURSE_ALGO_VERSION` 변경, 생성 로직 변경, 특정 호텔 추천, 평점·리뷰·Google 사진·설명 문구, 워밍·하루 몫·저장 기간, 비밀값, `claude.yml`, PR #701 파일의 불필요한 수정.
- 배포 후 확인: `/course/도쿄` 에 1·2·3일차, `/course/다낭` 200 + 대표 명소 줄, 해외 10곳 eSIM·국내 3곳 없음, health 카운터 불변, 제목·canonical·og:image·구조화 데이터 불변.
