# Golden Hour Editorial 리디자인 (2026-12-08~)

동근님이 전달한 시안(tradule-claude-handoff, Vite 프로토타입)의 디자인 방향을 실제 사이트에 **한 화면씩** 옮긴다.
시안의 기능(로컬 저장·가짜 지도)은 옮기지 않는다 — 실제 사이트의 로그인·DB·Google 지도·코스 데이터는 그대로.

## 공통 토큰 (src/app/globals.css)
- 바탕 `gh-cream #FFF9F2` · `gh-cream-deep #FBF0E4` · 선 `gh-line #ECDFD0`
- 글자 `gh-ink #201730`(크림 위 16:1) · `gh-ink-2 #4B4059` · 보조 `gh-muted #6E6380`(5.3:1)
- 포인트 `gh-orange #FF7A3D` · `gh-coral #F0506E` · `gh-plum #7B3BB0`(작은 글자색은 plum 만)
- `--sunset-gradient`(장식·큰 제목 강조 `text-sunset`) · `--sunset-gradient-strong`(흰 글자 버튼, 끝점 모두 4.7:1+)
- 글꼴: 본문 Pretendard Variable(동적 서브셋) · 강조 `font-editorial`(Instrument Serif 이탤릭, 영문·숫자 전용)

## 단계
1. **홈** — 비대칭 히어로(글 55 / 사진 콜라주 45, 사진은 PC 전용), 노을 버튼, 검색, 빠른 코스 칩, 숫자 띠, 인기 코스 머리말. (이 PR)
2. 상단바·하단 탭 · 인기 코스 카드 · 4단계 안내/내 여행/후기 섹션
3. (2026-12-11 이슈 #669) 헤더·하단 탭·탐색·계획·커뮤니티·MY 의 껍데기(제목·검색·칩·카드·버튼)에 같은 토큰 적용 — 지도·시간표·데이터 로직은 불변. 원본: `docs/design/2026-12-menu-ui/README.md`
4. 탐색(/discover) → 코스(/course) → 계획(/planner) → 커뮤니티 → MY

다크 모드는 기존 slate 계열을 유지한다(각 단계에서 dark: 클래스 확인).
