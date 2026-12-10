# [Cowork 지시서] 휴대폰에서 코스 페이지 '이 코스로 내 일정 만들기'·장소 버튼이 일부 위치에서 안 눌림 — 하단 탭바 투명 칸이 터치를 가로챔

아래 작업 지시서대로 작업하고 PR을 열어 주세요.

작성: 2026-12-11 · Cowork 자동 검증

## 0. 먼저
- 이 본문 전체를 `docs/work-orders/2026-12-11_tabbar-spacer-blocks-taps.md` 로 저장한다(요약 말고 본문 그대로). 완료 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-11 09시 KST 운영 실측, 휴대폰 화면 iPhone 13 / 360px 에뮬레이션)
- `/course/도쿄/2박3일`·`/course/부산/1박2일`·`/course/오사카/2박3일` 에서 페이지를 내리며 `document.elementFromPoint` 로 버튼 가운데를 찍어 보면, 특정 스크롤 위치에서 **"이 코스로 내 일정 만들기"**(가입·일정 만들기로 가는 핵심 버튼)와 새 장소 상세 버튼(PR #662)이 아래 요소에 가려 눌리지 않는다:
  `<div aria-hidden="true" class="shrink-0 overflow-hidden transition-[height] duration-200 ease-out md:hidden" style="height:calc(3.5rem + env(safe-area-inset-bottom, 0px))">` (rect: top 319, height 56 — 360×740 화면에서 문서를 365px 내렸을 때)
- 원인: `src/components/BottomTabBar.tsx` 의 레이아웃용 투명 스페이서. `src/app/(app)/layout.tsx` 의 `<main>` 에 `overflow` 가 없어서 내용이 넘치면 문서가 스크롤되고, 스페이서는 문서 기준 "화면 높이 − 56px" 위치에 그대로 남아, 그 위치를 지나가는 넘친 내용보다 뒤 순서라서 터치를 가로챈다. 스페이서에 `pointer-events-none` 이 없다.
- 데스크톱(1280px)에서는 같은 버튼을 누르면 상세 시트가 정상으로 열린다(주소·평점·리뷰·지도 링크 확인). 휴대폰에서도 스페이서 띠 밖에 있는 장소는 시트가 정상으로 열린다.
- /discover·/community·/planner 는 이번 스캔에서 막힌 버튼은 없었지만 같은 레이아웃이라 같은 위험이 있다.
- DIRECTION.md 1순위 "사용자 수" — 코스 페이지 → 일정 만들기 전환 경로.

## 1. 할 것
1. `BottomTabBar.tsx` 스페이서 `<div aria-hidden>` 에 `pointer-events-none` 을 추가한다(최소 변경). 레이아웃 높이·탭바 동작·planner 접힘(collapsed)은 그대로.
2. 같은 패턴(보이지 않는 레이아웃용 칸이 내용 위에 놓일 수 있는 곳)이 AppBar 등 다른 곳에 있는지 한 번 확인하고, 있으면 같은 방식으로만 고친다. 없으면 PR 본문에 "없음".
3. 테스트 1개: 스페이서에 `pointer-events-none` 이 있는지(렌더 결과 class 확인) — 다시 빠지지 않게.

## 2. 확인할 것
- 배포 뒤 휴대폰 너비(360~390px)에서 `/course/도쿄/2박3일` 을 천천히 내리며 "이 코스로 내 일정 만들기" 를 어느 위치에서 눌러도 이동하고, 장소 이름을 누르면 상세 시트가 열린다.
- Playwright 로 스크롤 40px 간격마다 `elementFromPoint` 를 찍었을 때 스페이서에 가려지는 버튼 0개.
- 하단 탭바가 계속 화면 아래에 붙어 있고, 마지막 내용이 탭바에 가리지 않는다(스페이서 높이 유지).
- tsc · eslint · vitest · next build 통과.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천.
- `<main>` 에 `overflow-y-auto` 넣기 등 스크롤 구조 변경(주소창 자동 숨김·planner 이중 스크롤 문제 — BottomTabBar.tsx 주석 참고).
- 비밀값·환경변수, `.github/workflows/claude.yml`, Vercel 설정.
