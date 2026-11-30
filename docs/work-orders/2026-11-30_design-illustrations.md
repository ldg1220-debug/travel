# [Cowork 지시서] 홈·코스·탐색 디자인 정리 — 새 일러스트 연결, 히어로 색 교체, 인기 코스 카드화

(이슈 #510 본문)

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-11-30_design-illustrations.md` 로 저장한다. 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(docs/cowork-rules.md 규칙 4). PR에 **모바일(390px)·PC(1440px) 홈/코스/탐색 스크린샷**을 첨부한다.

## 0-1. 근거 (2026-11-30 실측 · 동근님 요청)
- 홈 히어로 배경이 `from-brand-700 via-brand-800 to-brand-900`(진한 갈색). 그 위에 세피아 스카이라인(`hero-skyline.png`)과 저해상도 인물 사진(`person-ko-600-q85.webp`)이 얹혀 있다. 로고·탐색 배너의 밝은 오렌지→핑크와 맞지 않는다. 흰 버튼 글자도 브랜드에 없는 `text-blue-900`.
- PC 히어로 높이 약 460px(첫 화면 절반). 모바일은 그림 높이 약 60px.
- 검색창 아래 "AI 코스 추천" 칩이 히어로 버튼과 같은 일을 한다.
- `PopularCoursesSection`이 맨 아래에 있고 폭(약 630px)·배경이 본문과 다르다. 글자만 있는 카드.
- `/course/{도시}/{일수}` 페이지에는 이미지가 없다.
- `/discover` 카드 중 사진 없는 곳은 단색 그라데이션+아이콘.
- 새 일러스트가 PR #509로 main에 들어와 있다.
  - `public/brand/hero-desktop.webp` 2000×858(왼쪽 40% 빔) · `hero-mobile.webp` 1200×799
  - `public/course-covers/{tokyo,osaka,fukuoka,bangkok,danang,hanoi,cebu,hongkong,taipei,busan,jeju,gyeongju}.webp` 1600×900
  - `public/discover/category/{food,cafe,bar,shopping,nature,sight}.webp` 800×600

## 1. 할 것
1. **히어로 색**: 밝은 브랜드 계열(예: brand-400→brand-pink-400). `text-blue-900`/`hover:bg-blue-50` 를 브랜드 색으로. 대비 부족하면 제목 영역에만 은은한 어두운 그라데이션 또는 글자색 진하게(WCAG AA 4.5:1).
2. **히어로 그림 교체**: 두 장 구조를 `<picture>` 한 장으로. 640px 이상 hero-desktop, 미만 hero-mobile.
   - PC는 왼쪽 빈 하늘에 제목·버튼. 히어로 전체 높이 약 320px 이하.
   - 모바일은 제목·버튼 아래에 그림.
   - width/height 유지, CLS 0.05 미만. `fetchPriority="high"`.
   - 예전 파일 두 개는 다른 곳에서 안 쓰면 삭제.
3. **중복 칩 제거**: 검색창 아래 "AI 코스 추천" 칩 삭제.
4. **인기 여행 코스**: 본문과 같은 폭·배경. 카드 위에 도시 커버(16:9, 둥근 모서리, `loading="lazy"`). 처음 온 방문자(계획 없음)는 4단계 안내 바로 아래, 기존 사용자는 현재 순서 유지. 링크·대표 명소 문구·구조화 데이터 불변. 커버 없는 도시는 글자만.
5. **코스 페이지 커버**: `/course/[region]/[days]` 제목 위(또는 아래)에 16:9 커버. lazy 아님, 지도 `fetchPriority="high"` 유지. alt "{도시} 여행 일러스트". og:image 불변.
6. **탐색 카드 대체 그림**: 사진 없는 카드의 그라데이션+아이콘 대신 카테고리 그림. 음식점→food, 카페→cafe, 술집/바→bar, 쇼핑→shopping, 자연/공원/해변→nature, 그 외→sight. 사진 카드는 그대로. "사진 아님" 문구 금지, 출처(CC 등) 표기 금지.
7. **단위 테스트**: 도시명→커버(12개 + 없는 도시 null), 카테고리→대체 그림.

## 2. 확인할 것
- 홈 모바일/PC: 새 히어로, 갈색 없음, 버튼 2개 동작, 중복 칩 없음, CLS 0.05 미만.
- 홈 인기 코스: 12개 카드에 도시 그림, 링크 그대로.
- `/course/도쿄/2박3일` · `/course/제주/2박3일`: 커버 보임, 지도 LCP 악화 없음(모바일 느린 4G 약 2.5초 이하).
- `/discover`: 사진 없는 카드가 카테고리 그림, 사진 카드 그대로.
- `/api/health` ok=true · 경고 0 · courseBuild.currentVersion 52 · 색인 12/12 fresh.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지.
- 새 유료 API·Places 사진 호출 추가 금지.
- 코스 구성·명소 선정 로직 변경 금지(#507과 겹치지 않게).
- 비밀값·환경변수·결제 설정, `.github/workflows/claude.yml`, DB 스키마 변경 금지.
- 이미지 파일 자체를 다시 만들거나 크게 바꾸지 않는다.
