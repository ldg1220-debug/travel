# [Cowork 지시서] 코스 페이지 → 담아가기 흐름 source 구분 · 코스 계획 화면 도착 이벤트 (Issue #501)

- 담아가기 이벤트(plan_copy_*·LoginModal copySource) source: 콘텐츠 계획이면 "course", 아니면 "itinerary" (`src/lib/planCopySource.ts`). 이어가기는 저장값 우선.
- 새 이벤트 `course_plan_view` { region, source: "course" } — 비소유자가 콘텐츠 계획을 열면 화면당 1번. SAVE_FUNNEL_EVENTS 에서 course_page_cta_click 다음.
- 하지 말 것: COURSE_ALGO_VERSION, 담아가기 문구·흐름, 기존 이벤트 이름 변경, DB·비밀값·claude.yml.
