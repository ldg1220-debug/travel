# [Cowork 지시서] 담아가기 10번 눌렀는데 완료 0 — 시트 이탈·로그인 복귀 기록 추가 + 이어가기 경로 점검

작성: 2026-12-02 · Cowork 자동 검증 · 이슈 #578

## 근거 (2026-12-02 12시 KST `/api/health` → `affiliateClicks.saveFunnel`, 최근 7일)
- `course_plan_view` 23 → `plan_copy_click` 10 → `plan_copy_choice` 2 · `plan_copy_sheet_dismiss` 0 → `plan_copy_login_shown` 2 → `login_provider_click` 3 → `plan_copy_resume` 0 → `plan_copy_completed` 0 · `plan_save` 0.
- 10번 중 8번은 시트에서 날짜도 안 고르고 닫기도 안 눌렀다. 로그인 후 이어 담기(`plan_copy_resume`)가 0 — 로그인 미완료인지 이어가기 실패인지 구분할 기록이 없다.

## 할 것
1. 시트 이탈 기록: `dateSheet === "copy"` 로 열린 채 pagehide/visibilitychange→hidden 이면 `plan_copy_sheet_abandon` (시트 열 때마다 최대 1번).
2. 로그인 복귀 기록: 담아가기 로그인 버튼 클릭 시 sessionStorage 표시 → 로그인 후 처음 돌아온 화면(세션 있음)에서 `plan_copy_login_return` 1건 `{pendingFound, tokenMatch, path}` 후 표시 삭제.
3. 이어가기 경로 점검(비로그인 → 날짜 → 로그인 → 같은 `/planner/{shareToken}` → `runCopyShared(resumed=true)`) + 테스트 1개 이상. 끊긴 곳이 있으면 수리, PR 본문에 원인 한 줄.
4. `affiliateClickStats.ts` saveFunnel 목록·`featureEventLabels.ts` 에 새 이벤트 2개.

## 확인할 것
- `/api/health` → `affiliateClicks.saveFunnel` 에 두 이벤트가 0 으로라도 나온다. `ok=true`.
- 코스 페이지 → "이 코스로 내 일정 만들기" → 담아가기 → 시트가 기존과 똑같이 열린다.
- tsc · eslint · vitest · next build 통과.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 · 특정 호텔 추천/링크 · 담아가기/로그인 디자인 변경 · 새 로그인 방식 · 저장된 계획/DB 변경 · 이벤트에 개인정보 · 새 Google/LLM 호출 · 워밍/색인 확대 · 비밀값/환경변수/next-auth 설정/`.github/workflows/claude.yml` 변경 금지.
