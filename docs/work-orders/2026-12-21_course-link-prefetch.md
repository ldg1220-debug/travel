# [Cowork 지시서] 홈을 스크롤만 해도 코스 13개가 '방문'으로 집계됨 — 코스 링크 미리 불러오기(prefetch) 끄기

@claude 아래 작업 지시서대로 작업하고 PR을 열어 주세요.
작성: 2026-12-21 · Cowork 자동 검증

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-21_course-link-prefetch.md` 로 저장한다(요약하지 말고 본문 그대로). 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-21 14시 KST 운영 실측 + main `38abba6`)

**홈을 열고 스크롤만 해도 코스 13개가 전부 "방문"으로 세어진다.** Next.js `<Link>` 가 화면에 들어온 코스 주소를 미리 불러오기(prefetch) 때문이다.

- 실험: 브라우저(Playwright, 봇 표시 UA)로 `/` 를 열고 끝까지 스크롤, 코스는 하나도 열지 않음
  → `/course/{지역}/{일수}` 13개에 `next-router-prefetch: 1` 요청이 각각 2번(`/_tree` 1번 + 본 요청 1번), 총 코스 요청 26건. 본 요청 응답에는 제목(메타데이터)이 들어 있다.
  → health `courseBuild.visitsBotToday` **259 → 272, 정확히 +13**. `visitsHumanToday` 는 183 그대로(UA 가 봇이라 사람 칸은 안 늘어남).
- 경로: 미리 불러오기 응답을 만들 때 `generateMetadata` → `loadCoursePage` → `recordCourseVisit` · `getCourseBrief`(방문 카운터)가 실행된다. 본문은 응답에 없다.
- 오늘 사람 집계와도 맞는다: `visitsHumanToday` **183** 인데 본문에서 세는 `humanByOutcomeToday` 는 ok **60** 뿐. 사람 UA 상위 중 Firefox 138 · Safari 26 · Edge 133 이 **각각 정확히 13회**(인기 코스 수와 같음).

**영향**
1. 1순위 지표(사람 방문)가 부풀려져 있다.
2. "사람 UA 중 코스 순회 수집기 의심" 경고의 상당수는 수집기가 아니라 홈을 스크롤한 사람(또는 홈만 읽은 브라우저)일 수 있다.
3. 저장본이 없는 코스는 **아무도 열지 않아도** 미리 불러오기가 사람 요청으로 `getCourseBrief` 를 불러 Google 검색으로 코스를 만들 수 있다(코드 경로상 확인. 오늘 `syncBuildsTodayBy` human: 세부/3박4일 실패 6 · 다낭 1 · 경주 1 · 경주/당일치기 1, 반복 차단 15 — 이 중 몇 건이 미리 불러오기 때문인지는 기록이 없어 모름).
4. 홈 한 번 볼 때마다 서버 실행이 코스 카드 수 × 2 만큼 더 든다(Vercel Hobby).

## 1. 할 것
1. 코스 페이지(`/course/{지역}/{일수}`)로 가는 `<Link>` 전부에 `prefetch={false}` 를 준다.
   - `src/components/PopularCourseCards.tsx` 36행 근처 카드, 118행 근처 큰 카드(`featured.href`)
   - `src/app/(app)/HomeClient.tsx` 107행 근처(`courseCanonicalPath`)
   - `src/app/(app)/course/[region]/[days]/page.tsx` 346 · 545 · 559 · 573행 근처(다른 코스 링크)
   - `src/app/(app)/course/[region]/page.tsx` 89 · 125행 근처, `src/app/(app)/course/all/page.tsx` 79행 근처
   - 그 밖에 코스 페이지로 가는 `<Link>`·`router.prefetch` 가 더 있으면 함께(찾은 것을 PR 에 적는다).
   - 빠뜨리지 않게 `<Link prefetch={false}>` 를 감싼 작은 공용 컴포넌트를 써도 된다. `href`·글자·디자인·클릭 이벤트는 그대로 둔다(검색 로봇이 읽는 `<a href>` 유지).
2. 코스 허브(`/course/all`, `/course/{지역}`)·피드·계획 등 다른 링크의 미리 불러오기는 그대로 둔다.
3. `src/lib/server/courseBuildStatus.ts` 의 `visitsHumanToday` 타입 설명에 한 줄: "2026-12-21 이전 값은 링크 미리 불러오기가 섞여 크게 잡힘 — 전후 비교 금지".
4. 테스트: 코스 카드(일반·큰 카드)와 코스 페이지·허브의 코스 링크에 `prefetch={false}` 가 있는지, `href` 가 그대로인지 확인하는 회귀 테스트. 새 코스 링크가 이 설정 없이 추가되면 실패하도록 한다. 기존 테스트를 지우거나 건너뛰지 않는다.

## 2. 확인할 것 (배포 뒤 Cowork 가 확인)
- 홈·`/discover`·`/course/all`·코스 페이지를 열고 끝까지 스크롤 → `/course/{지역}/{일수}` 로 가는 `next-router-prefetch` 요청 **0건**
- 같은 실험에서 health 방문 수 **+0**, 코스 카드를 눌러 열면 **+1**
- 코스 카드를 눌렀을 때 페이지가 정상으로 열리고, 로딩 화면(`loading.tsx`)이 뜬다
- 홈 원본 HTML 에 코스 링크 13개 그대로

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지, 특정 호텔 추천 금지.
- 방문 판정(`classifyVisit`)·경고 기준값·워밍 대상 선정·동기 빌드 몫 변경 금지. 새 Google·LLM 호출 추가 금지.
- 카드 디자인·문구 변경 금지(열린 디자인 PR #701 과 겹치지 않게 속성만 추가).
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
