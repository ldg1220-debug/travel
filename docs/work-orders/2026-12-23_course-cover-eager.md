# [Cowork 지시서] 코스 페이지 첫 화면 커버 사진 lazy → eager (이슈 #798)

작성: 2026-12-23 · Cowork 자동 검증

## 근거
- `CourseCover.tsx` 주석은 "lazy 안 씀"인데 next/image 기본값이 lazy 라 운영 HTML 에 `loading="lazy"` 로 나감.
- iPhone 13(높이 664px)에서 커버 띠는 위에서 110px — 첫 화면 안. 다낭 3박4일 LCP 후보: 커버 628ms → 지도 2456ms. LCP p75 4524ms(16건).
- 지도(data-lcp="map")는 이미 `<link rel="preload" fetchPriority="high">` — 그대로 둔다.

## 할 것
1. `<Image>` 에 `loading="eager"` 명시. `fetchPriority="high"`·`priority`·`preload` 는 쓰지 않는다. 주석 수정.
2. vitest: `loading="eager"` 있고 `fetchpriority` 없음.
3. Next 문서의 Image `loading` 동작을 확인해 PR 본문에 한 줄.

## 확인할 것
- 배포 뒤 `curl -s https://www.tradule.co.kr/course/도쿄/2박3일` 의 `data-lcp="cover"` img → `loading="eager"`, fetchPriority 없음.
- 지도 `<link rel="preload" as="image" fetchPriority="high">` 그대로.
- tsc · eslint · vitest · next build 통과.

## 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 커버 사진 파일·sizes/width/quality·지도 이미지 변경, 비밀값·환경변수·`claude.yml` 변경.
