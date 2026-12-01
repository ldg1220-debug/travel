# 작업 지시서 — 메뉴에 "관리자" 탭 추가 (관리자에게만 보임)

작성: 2026-12-01 · Cowork (동근님 직접 요청)

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-12-01_admin-nav-tab.md` 로 **그대로** 저장한다. 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(`docs/cowork-rules.md` 규칙 4). **브랜치만 남기지 말고 PR 까지 연다.**
- #524(홈 카드 사진)와 파일이 겹치지 않으므로 동시에 진행해도 된다.

## 0-1. 근거
- 동근님: "MY 탭 들어가서 내려서 보기 번거롭다. MY 탭 옆에 '관리자'로 나만 볼 수 있게."
- 지금 관리자 진입은 `src/app/(app)/my/MyClient.tsx` 238행 `session.user.isAdmin` 일 때 MY 페이지 맨 아래 "관리자" 묶음(관리자 대시보드 `/admin`, 신고 관리 `/admin/reports`)뿐.
- 메뉴는 `src/lib/navTabs.ts` 의 `NAV_TABS`(홈·탐색·계획·커뮤니티·MY) 하나를 PC 위 메뉴(`AppBar.tsx` 307행)와 휴대폰 아래 탭(`BottomTabBar.tsx` 80행)이 함께 쓴다. MY 탭 `isActive` 에 `/admin` 이 묶여 있다.

## 1. 할 것
1. **관리자 탭 추가**: `isAdmin` 인 로그인 사용자에게만 MY 다음에 "관리자" 탭(href `/admin`)을 보인다. PC 위 메뉴와 휴대폰 아래 탭 **둘 다**. 아이콘은 기존 CordixIcon 중 MY 페이지 관리자 줄과 같은 `lock` 계열(없으면 nav 세트에서 가장 가까운 것).
   - 구현 예: `navTabs.ts` 에 `ADMIN_NAV_TAB` 을 따로 두고, 두 컴포넌트에서 `useSession()` 의 `isAdmin` 일 때만 뒤에 붙인다(`NAV_TABS` 자체는 5개 유지 — 기존 테스트·스냅샷 보호).
2. **활성 표시**: `/admin`, `/admin/*`(신고 관리·관리자 지정 포함)에서는 "관리자" 탭이 활성, MY 는 비활성. MY 의 `isActive` 에서 `/admin` 을 뺀다.
3. **일반 사용자·비로그인에게는 탭이 보이지 않아야 한다**(세션 불러오는 중에도 깜빡 나타나지 않게: `status === "authenticated" && isAdmin` 일 때만).
4. 휴대폰 아래 탭이 6칸이 되어도 390px 폭에서 글자가 잘리거나 줄바꿈되지 않게(필요하면 관리자 탭 글자 "관리"로 줄임 — 보고에 적기).
5. 관리자 페이지 안에서 대시보드 ↔ 신고 관리 ↔ 관리자 지정을 오갈 수 있게, `/admin` 상단에 이 세 화면 링크(작은 탭/버튼 줄)가 없으면 추가. MY 페이지의 기존 관리자 묶음은 그대로 둔다.
6. 단위 테스트: 관리자일 때만 탭이 붙는다 · `/admin/reports` 에서 관리자 탭 활성·MY 비활성 · 일반 사용자 5탭 그대로.

## 2. 확인할 것
- 관리자 계정: PC 위 메뉴 "홈·탐색·계획·커뮤니티·MY·관리자", 휴대폰 아래 탭 6칸, 누르면 `/admin`.
- 비로그인·일반 계정: 탭 5개 그대로(관리자 탭 없음), `/admin` 직접 접근 시 지금처럼 막힘.
- 홈·코스 페이지 CLS 변화 없음(비로그인 기준 메뉴 동일).
- `/api/health` ok=true · `courseBuild.currentVersion` 52.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지.
- 관리자 판정 방식(`isAdmin`, `rootAdmin.ts`, auth 콜백)·관리자 API 권한 검사 변경 금지. 탭은 보이기만 바꾸고 보안은 기존 서버 검사에 맡긴다.
- 관리자 대시보드 지표 추가는 이번 범위 아님(별도 지시서).
- 비밀값·환경변수·결제 설정, `.github/workflows/claude.yml`, DB 스키마 변경 금지.
