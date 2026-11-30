# 작업 지시서 — 홈 "인기 여행 코스" 카드 사진을 작은 크기로 (페이지 속도·이미지 크기)

작성: 2026-12-01 06시 KST · Cowork

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-12-01_popular-cover-thumbs.md` 로 **그대로** 저장한다. 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(`docs/cowork-rules.md` 규칙 4). **브랜치만 남기지 말고 PR 까지 연다.**
- DIRECTION.md 현재 단계 과제 "색인 코스 페이지 품질 — 페이지 속도(LCP)·이미지 크기". #514(도시 표지 실사진) 후속.

## 0-1. 근거 (2026-12-01 06시 KST 운영, iPhone 13 에뮬레이션)
- 홈(`/`) 첫 로드(스크롤 없음)에 이미지 16개 · **합계 2,181KB**, 그중 도시 표지 사진 10장이 **1,122KB**(장당 106~123KB).
- `src/components/PopularCoursesSection.tsx` 37행이 원본 `<img src="/course-covers/photos/{slug}.webp">`(1600×900, srcset 없음)를 그대로 쓴다. 휴대폰에서 실제 표시 크기는 **172×97px** — 필요한 것보다 약 10배 큰 파일.
- `loading="lazy"` 이지만 카드가 첫 화면 바로 아래(top 633px)라 휴대폰에서 10장이 모두 바로 받아진다.
- 같은 사진을 코스 페이지는 `CourseCover.tsx`(next/image, sizes 지정)로 받아 w=1200 q=75 → 62~80KB.
- 같은 섹션이 /discover·/course 목록에도 쓰이므로 세 곳 모두 같은 효과.

## 1. 할 것
1. `PopularCoursesSection` 카드 사진을 **next/image** 로 바꾸고 표시 크기에 맞는 `sizes` 를 준다(예: 휴대폰 2열 ≈ 50vw, PC 카드 폭 기준). `quality` 는 60~70. `next.config` 의 `images.localPatterns`(`/course-covers/photos/*.webp`)는 이미 있으므로 그대로 쓴다.
   - next/image 를 쓰기 어렵다면 대안: `public/course-covers/photos/thumb/{slug}.webp`(가로 640px 이하, 장당 ≤ 35KB) 를 미리 만들어 카드에서만 쓴다. 어느 쪽을 택했는지 보고에 적는다.
2. 카드 비율(aspect-video)·`object-cover`·사진 출처 표기(작가 · 라이선스, title 속성)·alt 문구는 그대로.
3. 첫 화면에 보이는 첫 줄 카드(휴대폰 2장)는 lazy 를 유지해도 되지만 CLS 가 생기지 않게 width/height 또는 fill+비율 상자를 유지한다.
4. 단위 테스트: 카드 이미지가 원본 1600px 경로를 직접 쓰지 않는다(또는 sizes 가 지정된다)는 테스트 1개 이상.

## 2. 확인할 것 (배포 후 Cowork 실측, iPhone 13)
- 홈 첫 로드 도시 표지 사진 10장 합계 **≤ 350KB**(지금 1,122KB), 홈 이미지 전체 **≤ 1,400KB**(지금 2,181KB).
- 홈 "인기 여행 코스" 제목 top 600px 미만 유지(지금 585), CLS < 0.05, 카드 12개·대표 명소 한글 이름 그대로.
- /discover · /course 목록의 같은 카드도 작은 사진으로 받는지.
- 코스 페이지(`/course/도쿄/2박3일`) 표지·지도는 그대로(이번 범위 아님).
- `/api/health` ok=true · 경고 0 · `courseBuild.currentVersion` 52.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지.
- 사진 교체·출처/라이선스 표기 삭제 금지. 새 외부 이미지 호스팅·새 유료 API·새 Google 호출 금지.
- 카드 순서·문구·링크, 홈 레이아웃(히어로·첫 화면 구성) 변경 금지. 코스 페이지 `CourseCover` 는 건드리지 않는다.
- 비밀값·환경변수·결제 설정, `.github/workflows/claude.yml`, DB 스키마 변경 금지.
