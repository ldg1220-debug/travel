# [Cowork 지시서] 공개 후기 3개의 공유 카드·검색 정보 오류 (이슈 #779)

작성: 2026-12-22 · Cowork 자동 검증

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-22_trip-share-meta.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지합니다(본 작업과 같은 PR).

## 0-1. 근거 (2026-12-22 02:25 KST 운영 실측)
sitemap 에 올라간 공개 후기 3개(`/trip/2`·`/trip/5`·`/trip/7`)의 원본 HTML 을 확인했습니다. sitemap 의 다른 36개는 이 문제가 없습니다.

| 항목 | 지금 | 있어야 할 값 |
|---|---|---|
| 구조화 데이터 `Article.image` | `/api/blob/reviews/1/….jpg` — **상대 주소**(3/3) | `https://www.tradule.co.kr/api/blob/…` 절대 주소 |
| `twitter:image` | 사이트 기본 그림 `/opengraph-image`(3/3) | `og:image` 와 같은 후기 사진 |
| 설명(description·og·twitter) | 본문 줄바꿈(`\n\n`)과 `#태그` 의 `#` 가 그대로(3/3). 예: `1일 차\n\n공항 도착하자마자 … #캐널시티하카타 로 돌진!` | 한 줄로 정리된 문장 |
| `og:url`·`og:type`·`og:site_name` | 없음(3/3) | 코스 페이지처럼 채움 |

- 원인: `src/app/(app)/trip/[id]/page.tsx` 가 `openGraph` 만 정하고 `twitter` 는 정하지 않아 `layout.tsx` 기본 그림이 남습니다(같은 문제를 `planner/[shareToken]/page.tsx` 는 이미 해결해 둠). `buildTripPostJsonLd` 는 DB 의 상대 주소를 그대로 씁니다. `postMetadata.ts` 의 `truncate` 는 앞뒤 공백만 지웁니다.
- `/community/[id]` 도 같은 함수와 같은 모양의 메타 코드를 씁니다(코드로 확인, 공개 글 실측은 못 함).
- DIRECTION.md 현재 단계 과제: "제목·설명(meta)·구조화 데이터".

## 1. 할 것
1. **설명 정리** — `src/lib/server/postMetadata.ts`: 줄바꿈·연속 공백을 공백 하나로 합치고, 낱말 앞에 붙은 태그 기호 `#` 만 지운 뒤(태그 글자는 남김) 100자로 자릅니다. 자를 때 이모지가 반으로 깨지지 않게 글자(코드포인트) 단위로 자릅니다. 정리한 결과가 비면 지금의 대체 문구(`…님의 여행 이야기 - 트레쥴`)를 씁니다. 원문에 없는 말은 덧붙이지 않습니다. 화면에 보이는 후기 본문은 바꾸지 않습니다.
2. **공유 그림** — `trip/[id]`·`community/[id]` 의 `generateMetadata`: `twitter`(card `summary_large_image`·title·description·images)를 명시해 `og:image` 와 같은 사진을 씁니다. 사진이 없는 글은 og·twitter 모두 사이트 기본 그림(`/opengraph-image`)이 나와야 합니다.
3. **`openGraph` 빈 칸** — 두 페이지에 `url`(각 글의 www 절대 주소)·`type: "article"`·`siteName`·`locale` 을 채웁니다. 값은 `layout.tsx` 와 같은 것을 씁니다.
4. **구조화 데이터 그림** — `src/lib/tripPostSeo.ts` `buildTripPostJsonLd`: `image` 를 `SITE_ORIGIN` 기준 절대 주소로 바꿉니다. 이미 `https://` 인 값은 그대로 두고, 주소로 해석되지 않으면 `image` 를 생략합니다(예외로 페이지가 5xx 가 되면 안 됨). 이미 `%20` 처럼 인코딩된 주소를 두 번 인코딩하지 않습니다.
5. **테스트** — 줄바꿈·`#` 정리, 이모지 경계 자르기, 빈 본문 대체 문구, 상대→절대 주소, 절대 주소 유지, 인코딩된 한글·공백 파일명 유지, 사진 있음/없음일 때 og·twitter 그림 일치, 비공개 글은 지금처럼 `noindex` 기본값만 나오고 제목·본문·사진이 새지 않음.

## 2. 확인할 것 (배포 후)
- `/trip/2`·`/trip/5`·`/trip/7` 200. `twitter:image` 와 `og:image` 가 같은 후기 사진.
- 세 페이지 `description` 에 줄바꿈과 `#` 가 없다.
- `Article.image[0]` 이 `https://www.tradule.co.kr/` 로 시작하고, 그 주소가 200 + 이미지로 열린다(`/trip/5` 는 한글 파일명).
- 제목·canonical·화면 본문은 그대로다.
- 비공개 후기(`/trip/3`·`/trip/4`·`/trip/6`)는 지금처럼 `noindex` + 기본 제목이다.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지, 코스 생성 로직 변경 금지.
- 특정 호텔 추천 금지.
- `robots.txt` 변경 금지. 지금 `/api/` 가 막혀 있어 후기 사진은 검색 로봇이 읽지 못하는데, 회원 사진을 검색에 노출할지는 동근님이 정할 일입니다.
- 공개 범위 판정(`visibility`) 로직 변경, 후기 데이터(DB) 수정 금지. 새 Google·LLM 호출 금지.
- 비밀값·환경변수, `.github/workflows/claude.yml` 변경 금지.

