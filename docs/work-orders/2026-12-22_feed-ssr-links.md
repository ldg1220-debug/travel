# [Cowork 지시서] 후기 피드(/feed)가 검색 로봇에게 빈 화면 — 공개 후기 3개 링크 0개, 서버에서 목록 그리기 + 진짜 링크 + 사이트맵 정리(/scrapbook 제외)

@claude 아래 작업 지시서대로 작업하고 PR을 열어 주세요.

작성: 2026-12-22 · Cowork 자동 검증

## 0. 먼저
- 이 본문 **전문**을 `docs/work-orders/2026-12-22_feed-ssr-links.md` 로 저장(요약 금지). 완료 지시서는 오래된 것부터 지워 10개 유지. 본 작업과 같은 PR.
- DIRECTION "현재 단계 과제" 2(내부 링크)·검색 유입 항목.

## 0-1. 근거 (2026-12-22 06:20 KST 운영 실측)
사이트맵 39개 주소의 원본 HTML 을 모두 받아 `<a href>` 를 셌다.

| 화면 | 실측 |
|---|---|
| `/feed` (후기 피드) | 39개 페이지 **전부**에서 링크를 받음. 그런데 원본 HTML 은 "불러오는 중…" 뿐, `/trip/` 링크 **0개**, canonical 없음, 사이트맵에도 없음 |
| `/trip/7` | 받는 내부 링크 **0개**(고아) |
| `/trip/5`, `/trip/2` | 받는 내부 링크 1개씩(같은 지역 코스 페이지에서) |
| `/scrapbook` (여행 보관함) | 로그인한 본인 자료 화면이라 원본 글자가 51자뿐·h1 없음. 그런데 사이트맵 priority 0.5 로 제출 중 |

- 원인 ①: `src/app/(app)/feed/page.tsx` 가 클라이언트 `FeedPage` 만 그려 서버 HTML 에 글이 없다.
- 원인 ②: `FeedClient.tsx` 의 `FeedCard` 가 `div role="button"` + `router.push` 라, 화면이 다 그려진 뒤에도 실제 링크가 없다(새 탭 열기·길게 눌러 링크 복사도 안 됨).
- `/api/feed` 비로그인 응답은 공개 후기 3개(7·5·2) 로 정상이다. 데이터 문제가 아니다.

## 1. 할 것
1. **`/feed` 첫 화면을 서버에서 그리기**
   - 서버 함수 하나를 새로 만들어 `visibility = 'public'` 후기만 `updated_at desc` 최대 10개를 읽는다. 로그인 여부와 무관하게 공개 글만(친구공개·특정인공개·비공개는 쿼리에서 제외). 필요한 칸만 고른다(`coursesSnapshot` 은 싣지 않는다).
   - 본문은 미리보기 길이(예: 120자)로 잘라 넘긴다. `cleanDescription` 재사용. 전문을 HTML 에 싣지 않는다.
   - `page.tsx` 는 `force-dynamic`(비공개로 바꾼 글이 캐시에 남지 않게). DB 오류면 지금처럼 "불러오는 중…" 으로 시작하고 페이지는 200.
   - `FeedPage` 는 서버가 준 목록을 첫 상태로 쓰고 "불러오는 중…" 없이 바로 카드를 보인다. 그 뒤 기존 조회로 갱신하되(로그인 사용자의 친구공개 글 포함), **필터·검색을 건드리지 않은 첫 갱신 동안에는 카드를 지우고 "불러오는 중…" 으로 되돌리지 않는다**. 첫 갱신이 네트워크 오류로 빈 목록을 돌려줘도 서버가 준 카드를 지우지 않는다(`fetchFeed` 는 실패 시 빈 목록을 돌려주므로 실패와 진짜 0건을 구분할 것).
2. **후기 카드를 진짜 링크로**
   - 제목을 `<Link href="/trip/{id}" prefetch={false}>` 로 만들고 카드 전체가 눌리는 지금 동작은 유지한다(제목 링크를 카드 전체로 늘리는 방식 권장). 링크 안에 버튼을 넣지 않는다: 작성자 버튼은 링크 밖에서 지금처럼 프로필 창을 연다.
   - 키보드로 카드에 한 번만 초점이 가고 Enter 로 열리는 것 유지. 겉모습 변경 없음.
3. **`/feed` 메타데이터**: canonical `/feed` 추가, `openGraph` 는 `/discover` 와 같은 형식(그림 포함).
4. **사이트맵**: `/feed` 추가(daily, 0.7), `/scrapbook` 제거. `/scrapbook` 은 `robots: { index: false, follow: true }`. **robots.txt 로 막지 않는다**(막으면 noindex 를 못 읽는다). `/community` 는 그대로 둔다.
5. **테스트**: 서버 조회가 public 만 고르는지 · 서버 렌더 HTML 에 `/trip/{id}` 링크가 있는지 · 링크 안에 버튼이 없는지 · 첫 갱신 실패 시 카드 유지 · 사이트맵에 `/feed` 있고 `/scrapbook` 없음 · 두 화면 메타데이터.

tsc · eslint · vitest · next build 통과 확인.

## 2. 확인할 것 (배포 후)
- `/feed` 원본 HTML 에 `/trip/7`·`/trip/5`·`/trip/2` 링크와 제목이 있고, 비공개 후기 `/trip/3`·`/trip/4`·`/trip/6` 은 없음.
- `/feed` canonical = `https://www.tradule.co.kr/feed`, 사이트맵에 `/feed` 있음 · `/scrapbook` 없음, `/scrapbook` 은 200 + noindex.
- 카드 클릭·작성자 프로필 창·국내/해외 필터·검색·더 보기 그대로 동작.
- Google 사용량(health `maps`) 변화 없음.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지, 특정 호텔 추천 금지.
- 새 Google 호출·새 유료 API·워밍 변경 금지. 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
- `/api/feed` 의 공개 범위 규칙과 사용자 데이터(DB) 변경 금지.
- 후기 사진의 `robots.txt` `/api/` 차단 해제 금지(동근님 결정 대기).
- 좋아요·조회 숫자, 없는 후기·예시 후기 넣기 금지.
