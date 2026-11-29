# [Cowork 지시서] 코스 페이지 LCP 모바일 3.9~4.0초 — 동선 지도 fetchPriority high · 로고 preload 중복 제거 (#497)

- 코스 상세 지도 `<Image priority>` → `preload` + `fetchPriority="high"` (Next 16 에서 `priority` 폐기).
- `layout.tsx` 의 로고 preload 제거. 스플래시가 그려질 때만 BrandLogo `<img fetchPriority="high">` 를 React 가 preload 로 올린다 → 중복 해소, `/course/**` 에는 없음.
- 테스트: page.test.ts(지도 img fetchPriority high), SplashScreen.test.ts(레이아웃 preload 없음·코스 경로 로고 없음).
- 금지: COURSE_ALGO_VERSION, 지도 크기/품질 변경, 스플래시 동작 변경, 비밀값·claude.yml.
- 병합 후 확인: 도쿄 2박3일 HTML 의 지도 img·preload 에 fetchpriority="high", 로고 preload 코스 0개·홈 1개, LCP 3.9초 → 감소, CLS 0.
