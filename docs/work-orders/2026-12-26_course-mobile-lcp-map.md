# 코스 페이지 휴대폰 LCP — 지도가 LCP 인데 낮은 우선순위로 받는 문제

작성: 2026-12-26 · Cowork 자동 검증 (이슈 #816)

- #814 이후 휴대폰(768px 미만)에서 LCP 요소가 표지가 아니라 동선 지도(`data-lcp="map"`). Pixel 5·느린 4G·CPU 4배 실측 LCP 3.9~4.8초, 방문자 LCP p75 4524ms.
- 원인: `page.tsx` 의 지도 preload·`<img>` 가 모두 `fetchPriority="low"`.
- 할 것: 768px 미만 지도 high, 이상 low 유지 · 표지 그대로 · 주석 수정 · vitest · 전/후 LCP 측정.
- 하지 말 것: COURSE_ALGO_VERSION, 특정 호텔 추천, Google 호출 증가(지도 주소·크기·q=30·srcSet 유지), 표지 비율·디자인, 비밀값·claude.yml.
