# 코스 페이지 커버 띠 사진 줄이기 (2026-12-01 · 이슈 #554)

120px 띠에 1200px·60~78KB 16:9 사진이 내려가던 것을 10:3(1600×480) 띠 전용 사진 + quality 60 으로 줄인다.
오사카 LCP 5.5s / 도쿄 3.5s (Pixel 5 모의 · 느린 4G · CPU 4배) — 커버가 지도(LCP)와 회선을 나눠 쓴다.

1. `public/course-covers/strips/*.webp` — photos 에서 중심 크롭 (`scripts/make-course-cover-strips.mjs`). photos 는 홈 카드용이라 그대로.
2. `CourseCover` — strips 경로 · 1600×480 · `quality={60}`, `next.config.ts` localPatterns 에 strips 추가.
3. 지도 fetchPriority/preload 유지, 커버 priority 없음, figcaption 그대로.
4. 단위 테스트: strips 경로 · q=60.

확인: 배포 후 390px 커버 요청이 strips/…webp · 전송 30KB 이하 · LCP 악화 없음 · 도시별 크롭 확인 · 홈 카드 불변.
금지: COURSE_ALGO_VERSION 변경, 호텔 추천, 비밀값/claude.yml 변경, 유료 API·워밍 증가, 띠 높이(120/180px) 변경.
