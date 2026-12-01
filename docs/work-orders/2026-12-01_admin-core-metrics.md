# 작업 지시서 — 관리자 대시보드 핵심 지표 보강 (사람 방문·유입 경로·제휴 클릭·저장 퍼널·Google 사용량)

작성: 2026-12-01 · Cowork (동근님 직접 요청: "바로 실행")

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-12-01_admin-core-metrics.md` 로 **그대로** 저장한다. 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(`docs/cowork-rules.md` 규칙 4). **브랜치만 남기지 말고 PR 까지 연다.**
- **#526(관리자 탭)과 같은 `src/app/(app)/admin/page.tsx` 를 고친다.** 작업 시작 시 main 최신을 받고, #526 이 먼저 병합돼 있으면 그 위에서 작업한다. 새 지표는 **기존 섹션 위에 "핵심 지표" 묶음으로 추가**하고 기존 섹션은 지우지 않는다(충돌 최소화).

## 0-1. 근거 (2026-12-01 코드·운영 확인)
- `/api/admin/stats` 의 "비로그인 방문"은 `visitor_counts` 하루 합계 하나(`/api/track/visit`, `VisitorPing`) — **사람과 자동 브라우저(HeadlessChrome·점검 봇)를 구분하지 않음**. 같은 날 health 기준 코스 페이지 방문은 사람 20 · 로봇 151.
- **유입 경로(검색·블로그·직접)** 를 볼 곳이 없다. health 에 블로그 랜딩 수(코스 페이지만, 7일)만 있다.
- **날짜별 추이**는 가입자 14일뿐. health 의 사람/로봇 카운터는 `place_candidate_cache` 에 2일만 남아 추이에 못 쓴다.
- 제휴 클릭(`lodging_click`·`esim_click`·`ticket_click`)은 "기능 사용" 20여 줄 속에 섞여 있다. health `affiliateClicks` 에는 provider·surface 별 오늘/7일 합계가 이미 있다(`getAffiliateClickStats`).
- 저장 퍼널 이벤트는 다 있지만(`course_page_cta_click` → `course_plan_view` → `plan_copy_click` → `plan_copy_completed`) 따로따로 보여서 단계별 비율이 안 보인다.
- Google 사용량(무료 한도 대비)은 health JSON 에만 있다(`getMapsUsage`).
- 목표(DIRECTION.md): 1순위 사람 방문 수, 2순위 제휴 수익.

## 1. 할 것 — `/admin` 맨 위 "핵심 지표" 묶음
1. **사람 방문(로봇 제외) 일별 14일 추이 + 오늘/7일/30일 합계**
   - DB 스키마는 바꾸지 않는다. 기존 `feature_events` 테이블에 새 이벤트 `site_visit` 을 남긴다(`FEATURE_EVENT_NAMES` 에 추가, 라벨 "사이트 방문"). 로그인 여부 무관, 세션당 하루 1회(sessionStorage 등으로 중복 방지).
   - 로봇 제외: 서버에서 User-Agent 에 `HeadlessChrome|bot|crawler|spider|Lighthouse|Playwright|PageSpeed` 등이 있거나 클라이언트 `navigator.webdriver === true` 면 기록하지 않는다. 판정 함수는 하나로 두고 테스트한다.
   - 기존 `visitor_counts`·"비로그인 방문" 섹션은 그대로 둔다(비교용). 새 카드 제목에 "로봇 제외" 를 명시.
2. **유입 경로별 사람 방문(7일·30일)**: `site_visit` props 에 `source` 를 남긴다 — `blog`(utm_source=maeilg 또는 referrer maeilg.com) · `search`(referrer 가 google/naver/daum/bing 등) · `social`(instagram/facebook/x/kakao 등) · `direct`(referrer 없음) · `other`. 들어온 첫 페이지 종류 `landing`(home·course·discover·planner·other)도 남긴다. 개인 식별 정보(IP·전체 URL·referrer 원문) 저장 금지 — 분류 결과만.
3. **제휴 클릭 묶음(오늘·7일·30일)**: 숙소 / eSIM / 입장권 3줄 + provider 별 펼침. 기존 `getAffiliateClickStats` 를 재사용하거나 같은 쿼리로 30일까지 확장. "실제 수익은 Klook·Travelpayouts 관리 화면에서 확인" 안내 한 줄.
4. **코스 → 내 일정 저장 퍼널(7일·30일, 세션 기준)**: 코스 페이지 사람 방문(`site_visit` landing=course 또는 기존 코스 이벤트 중 적절한 것) → `course_page_cta_click` → `course_plan_view` → `plan_copy_click` → `plan_copy_completed`. 각 단계 세션 수와 앞 단계 대비 %를 한 줄씩.
5. **Google 무료 사용량**: `getMapsUsage()` 결과를 항목별 "이번 달 count / freeLimit (%)" 로 표시, 50% 이상은 주황·80% 이상은 빨강 글자. 다음 리셋 시각(KST) 한 줄.
6. 모든 새 숫자는 `/api/admin/stats` 응답(또는 관리자 전용 새 API)에서 **관리자만** 받는다(기존 `isAdmin` 403 검사 그대로).
7. 단위 테스트: 로봇 판정 · 유입 경로 분류(utm·referrer 조합) · 퍼널 비율 계산(0 나누기 포함) · 사용량 색 기준.

## 2. 확인할 것
- 관리자 계정 `/admin` 맨 위에 5개 묶음이 보이고, 휴대폰 390px 에서 가로 스크롤 없이 읽힌다.
- 배포 후 Cowork 의 자동 브라우저(HeadlessChrome) 점검이 "사람 방문(로봇 제외)" 숫자를 올리지 않는다.
- 일반 계정으로 `/api/admin/stats` 호출 시 403.
- 홈·코스 페이지 CLS 변화 없음, 추가 요청은 방문당 1회 이하.
- `/api/health` ok=true · `courseBuild.currentVersion` 52.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지.
- DB 스키마 변경·새 테이블 금지(기존 `feature_events` 만 사용). 새 유료 서비스·외부 분석 도구(GA 등) 추가 금지. 새 Google 호출 금지.
- IP·쿠키 식별자·referrer 원문·전체 URL 저장 금지.
- 기존 이벤트 이름·기존 섹션 삭제 금지. 관리자 판정·권한 검사 변경 금지.
- 비밀값·환경변수·결제 설정, `.github/workflows/claude.yml` 변경 금지.
