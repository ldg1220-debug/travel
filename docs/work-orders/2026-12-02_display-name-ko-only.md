# [Cowork 지시서] 원어 괄호 이름 12곳 — 한글 표기만 표시 (#568)

작성: 2026-12-02 02시 KST · Cowork 자동 검증 (이슈 #568 본문 요약 저장)

- 원인: `displaySpot` → `formatKoreanDisplay` 가 `"{한글} ({원문})"` 으로 합침.
- 할 것: 한글 표기가 있으면 한글만 `name`, 원문은 `originalName`. 2글자 미만·빈 값이면 원문.
- 하지 말 것: COURSE_ALGO_VERSION, 호텔 추천, 저장 데이터 변경, 새 LLM·Google 호출, 비밀값·claude.yml.
- 확인: 색인 코스 6개 `"name":"…(한글 포함)…"` 괄호 0건, `/api/health` ok=true.
