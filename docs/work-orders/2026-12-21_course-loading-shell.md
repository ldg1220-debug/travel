# [Cowork 지시서] 코스 페이지 13개 원본 HTML 첫 제목이 "코스를 만드는 중이에요" — 저장본 있으면 대기 화면 없이 본문 바로 + 이동(308)·없는 주소(404) 상태 코드 복구

작성: 2026-12-21 · Cowork 자동 검증 (이슈 #767)

## 0-1. 근거 (2026-12-21 16시 KST 운영 실측)
`src/app/(app)/course/[region]/[days]/loading.tsx` (2026-12-13, #679)가 저장본이 있는 코스를 포함한 모든 코스 페이지를 감싼다.

- 색인 코스 13개 원본 HTML 의 첫 `<h1>` 이 모두 "코스를 만드는 중이에요". 진짜 본문은 `<div hidden id="S:1">` 안.
- `/course/도쿄/3` 은 308 이 아니라 200 + meta refresh, `/course/없는도시/2박3일` 은 404 가 아니라 200 + noindex.
- 홈 카드 클릭 시 이미 만들어진 코스인데 "최대 약 20초" 안내가 잠깐 뜸.
- 껍데기를 먼저 보내면 상태(200)가 굳어 뒤의 `permanentRedirect`·`notFound` 가 상태 코드를 못 바꾼다.

## 1. 할 것
1. 코스 페이지 전체를 감싸는 `loading.tsx` 를 없앤다.
2. 상태 코드 판정(주소 거절 → `notFound`, 정본 주소 → `permanentRedirect`)은 어떤 Suspense 경계보다 먼저, 무거운 작업 없이 끝낸다. `generateMetadata` 쪽도 같은 결과인지 확인.
3. 저장본이 있으면 대기 화면 없이 본문을 그대로 HTML 에.
4. 그 자리에서 새로 만들어야 하는 경우에만 `<Suspense>` 로 기존 대기 안내(#679 목적 유지). 제목은 `<h1>` 이 아니라 `<p>`, `role="status"` 유지. 저장본 확인은 읽기 전용(`peekBrief`·`peekStaleBrief`), 방문 집계·만들기가 두 번 돌지 않게 `cache()` 유지. 만드는 도중 notFound/오류는 200 이어도 됨(PR 본문에 적기).
5. `CourseLink`(#766)에 `useLinkStatus` 로 작은 진행 표시(CLS 없음, 카드 겉모습 그대로). 안 맞으면 이유를 적고 생략.
6. 테스트: 저장본 있음 → 대기 화면 없음·h1 1개 / 없음 → 대기 안내 / 주소 거절 → notFound / 숫자 일수 → permanentRedirect / `loading.tsx` 재생성 시 실패. 가능하면 `next build && next start` 로 404·308 을 curl 확인.

#701(디자인)이 같은 page.tsx 를 고치므로 화면 마크업은 옮기지 말고 변경을 작게.

## 2. 확인할 것 (배포 후)
- 색인 코스 13개: 원본 HTML `<h1>` 1개, "코스를 만드는 중이에요" 0회, 본문이 `<div hidden>` 밖
- `/course/도쿄/3?utm_source=maeilg` → 308 + Location 에 utm 유지, `/course/없는도시/2박3일` → 404
- 홈 카드 클릭 → 대기 문구 없이 본문, 방문 집계 +1 (두 번 세지 않음)
- 코스 페이지 TTFB 가 크게 늘지 않는지(지금 curl 전체 시간 0.4~1.3초)

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천 금지
- 새 Google·LLM 호출, 워밍 횟수·보관 기간·하루 몫 변경 금지
- 코스 링크 prefetch 다시 켜기(#766 되돌리기) 금지
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지
