# [Cowork 지시서] 코스 페이지 새 도시 커버가 가장 큰 그림(LCP)이 됨 — 느린 4G 모바일 LCP 3.0~3.4초 (지도 2.2~2.4초였음) · 커버를 작게·반응형으로

아래 작업 지시서대로 작업하고 PR을 열어 주세요.

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-11-30_course-cover-lcp.md` 로 **그대로** 저장한다(요약 말고 본문 전체). 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(`docs/cowork-rules.md` 규칙 4).

## 0-1. 근거 (2026-11-30 16시대 KST 운영 실측, PR #511 배포 후)
- 측정: Playwright Pixel 5 · 느린 4G(150ms·1.6Mbps) · CPU 4배 감속, 각 2회. 레이아웃 밀림(CLS)은 모두 0 ✅.
- `/course/도쿄/2박3일`: LCP 후보 순서 = 설명 문단 1.18s → 동선 지도(`_next/image?url=/api/content/course-map…`) **2.16~2.38s** → 도시 커버 `/course-covers/tokyo.webp` **3.20~3.39s** ← 최종 LCP.
- `/course/제주/2박3일`: 지도 1.40s → 커버 `jeju.webp` **2.85~3.06s** ← 최종 LCP.
- 원인: #511 에서 커버를 제목 위 16:9 전체 폭(`aspect-video w-full`)으로 넣어 지도보다 커졌고, `fetchPriority="low"` 라 늦게 받는다. 파일은 1600×900 원본(도쿄 65KB, 제주 57KB)을 390px 화면에도 그대로 보낸다(`<img src="/course-covers/tokyo.webp">`, next/image 아님).
- 지시서 #510 §2 기준 "지도 LCP 악화 없음(느린 4G 약 2.5초 이하)" 을 못 지킴.
- 참고: 홈은 정상 — 모바일 느린 4G LCP `hero-mobile.webp` 1.37~1.62s, CLS 0, 갈색 없음, PC 히어로 높이 320px, 중복 칩 없음.

## 1. 할 것
1. 코스 페이지 커버가 **지도보다 작은 그림**이 되게 한다. 예: 높이를 낮춘 띠 모양(모바일 약 120px·PC 약 180px, `object-cover`) 또는 제목 옆 작은 썸네일. 그림체가 잘려도 도시가 알아보이는 위치(`object-position`)를 고른다. 지도의 `fetchPriority="high"` 는 그대로.
2. 커버를 화면 폭에 맞는 크기로 보낸다: `next/image`(정적 파일, `sizes` 지정 — 예: `(max-width: 640px) 100vw, 720px`) 또는 `srcset`. 원본 파일은 다시 만들지 않는다.
3. 커버의 `fetchPriority="low"` 는 커버가 지도보다 작아지면 빼도 되고, 남기려면 이유를 보고에 적는다. `loading="lazy"` 는 첫 화면이면 쓰지 않는다.
4. 커버 크기·LCP 순서를 지키는 간단한 테스트(커버 컴포넌트가 `sizes`/높이 클래스를 갖는지 등) 1개 이상.

## 2. 확인할 것 (배포 후 Cowork 실측)
- `/course/도쿄/2박3일` · `/course/제주/2박3일` 느린 4G 모바일: 최종 LCP 요소가 커버가 아님(지도 또는 문단), LCP **2.5초 이하**, CLS 0.05 미만.
- 커버 요청 바이트가 지금(57~65KB)보다 작음(모바일).
- 커버·대체 텍스트 "{도시} 여행 일러스트" 유지, og:image·구조화 데이터·입장권 링크 개수(도쿄 1) 불변.
- `/api/health` ok=true · 경고 0 · `courseBuild.currentVersion` 52.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지.
- 코스 구성·명소 선정 로직, 지도 생성/Google 호출 변경 금지. 새 유료 API 금지.
- 홈 히어로·인기 코스 카드·탐색 대체 그림은 이번 범위 아님(그대로 둔다).
- 이미지 원본 파일 다시 만들기·교체 금지.
- 비밀값·환경변수·결제 설정, `.github/workflows/claude.yml`, DB 스키마 변경 금지.
