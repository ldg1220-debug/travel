# [Cowork 지시서] 코스 페이지 LCP — 동선 지도 원본 라우트 WebP 직접 응답

작성: 2026-12-03 · 이슈 #590

- 코스 페이지 지도는 `/_next/image` 대신 `/api/content/course-map?…&fmt=webp&w=640|1080` (srcSet, preload·fetchPriority=high 유지, 1200×630 비율).
- 라우트: 허용 형식·크기(webp · 640/1080)만 sharp 변환, 그 밖은 기존 PNG. s-maxage 30일 + 변형별 ETag.
- 파라미터 없는 PNG 응답(블로그·OG·course-brief)은 그대로.
- 하지 말 것: COURSE_ALGO_VERSION 변경, 특정 호텔 추천, 워밍·색인 코스 수 증가, 새 유료 API, Blob 재도입, 비밀값·claude.yml 변경.
- 확인: 코스 HTML 의 지도 URL 이 직접 주소 · 두 번째 요청 x-vercel-cache HIT · ≤60KB(1080w) · LCP 오사카 ≤3.5초, 제주·다낭 ≤3.0초.
