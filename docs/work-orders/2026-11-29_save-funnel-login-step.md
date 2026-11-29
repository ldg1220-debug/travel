# [Cowork 지시서] 저장 흐름 마지막 칸 — 로그인 창 닫힘 · 로그인 후 복귀 이벤트 (2026-11-29, 이슈 #479)

## 근거 (2026-11-29 10시 KST 실측)
- health saveFunnel 7일: 코스 CTA 5 → 담아가기 클릭 8 → 날짜 선택 1 → 로그인 창 1 → 제공자 클릭 0 → 담기 완료 0.
- 로그인 창에서 닫았는지 / 왕복 중 잃었는지 / 복귀 후 이어지지 않았는지 구분 불가.

## 할 일 (측정만 — 화면·흐름 변경 없음)
1. `plan_copy_login_dismiss { source }`: 담아가기 로그인 창(reason=plan_copy)을 제공자 버튼 없이 닫으면 1건 (source: itinerary / trip_post).
2. `plan_copy_resume { source, ok }`: 로그인 후 `PENDING_SHARED_COPY_KEY` 등으로 담기를 이어갈 때 1건. 담기 실패 시 ok:false.
3. `featureEvents.ts` 허용 목록 + `affiliateClickStats.ts` 퍼널 순서(login_shown → login_dismiss → login_provider_click → resume → completed). bot/internal 제외 규칙은 기존과 동일.
4. 테스트: 허용 목록·집계 순서, 제공자 클릭 후 닫힘은 dismiss 로 세지 않음.

## 확인
- `curl -s https://www.tradule.co.kr/api/health | jq '.affiliateClicks.saveFunnel[].event'` 에 두 이벤트 표시(0 이어도 됨).
- ok=true · 경고 0 · courseBuild.currentVersion == 52.
- 로그아웃 저장 흐름이 지금처럼 로그인 창까지 열림(문구·버튼 변화 없음).

## 하지 말 것
COURSE_ALGO_VERSION 올리기 · 호텔 추천 · 로그인 없이 저장 등 흐름 변경 · 비밀값/환경변수/next-auth 설정/claude.yml · 사용자 데이터 변경.
