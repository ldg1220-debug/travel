# 트래쥴 디자인 P1 4건 — Golden Hour 통일·첫 화면·전환

작성: 2026-12-18 · 출처: `ldg1220-debug/travel` 이슈 #697·#698·#699·#700 (트래쥴 디자인 개선안 P1-1~P1-4)

## 1. 할 것
- **P1-1 (#697)** 코스 상세: `max-w-2xl`(672px) 1단 → `max-w-6xl` + `lg:grid-cols-12`(좌 7: 커버 16/9·16/7 + H1 + 소개 + 지도 + 일자별 / 우 5: `lg:sticky lg:top-20` GhCard 요약·Primary CTA·저장/공유·접이식 숙소 링크). `brand-700`·`slate-*`·`#c2410c` → Golden Hour `gh-*`·`--sunset-gradient-strong`(`ghButtonPrimary`). 커버 크레딧 우하단 오버레이. 모바일 `md:hidden` sticky CTA(`BottomTabBar` 바로 위).
- **P1-2 (#698)** 인기 코스 카드·칩: `border-gh-line`·`shadow-[var(--gh-shadow-card)]`·`text-gh-ink`/`ink-2`/`plum`. 선택 칩은 `FilterChip`과 동일. 사진 크레딧 썸네일 우하단 오버레이(10px). 필터 칩 합계와 `전체 N개 코스 보기` 숫자 일치(`limit` 을 확인 코스 수까지 + `pickPopularCourses` 상한 밖 라운드로빈 채움), `N개 도시` 명칭 통일.
- **P1-3 (#699)** 홈 히어로: Primary `AI 코스 추천받기` 단일화·`직접 계획 짜기` 텍스트 링크 격하, 검색 빈 입력 시 `bg-gh-cream-deep text-gh-muted`. 중복 불릿 3개·`4 단계면 일정 완성`·인용구 제거로 첫 화면에 인기 코스·첫 카드 노출. `AppBar` 56px·로고 축소(데스크톱 28 / 모바일 32)·비로그인 `로그인` 버튼(LoginModal).
- **P1-4 (#700)** 탐색 하단 중복 인기 코스 12장 → 3장 티저 레일 + `전체 코스 보기`. 사진 없는 장소 카드 브랜드 그라데이션 + 44px 아이콘 + 도시명 폴백. 추천 코스 청록/하늘색 헤더·`brand-700`·`#9a3a10` 제거, 검색 빈 입력 비활성 스타일.

## 2. 확인할 것
- `npx tsc --noEmit` · `npm run lint` · `npm run test` · `npx next build` 통과.
- 1440×900·1280×800·390×844 가로 넘침 0. 1440×900에서 인기 코스 H2·첫 카드 상단 노출.
- 홈·탐색 필터 칩 `전체 13` = 버튼 `전체 13개 코스 보기`. 코스 상세 `brand-700`/`slate-*`/`#c2410c` 0건.

## 3. 하지 말 것
- 비밀값·환경변수·결제 설정·`.github/workflows/claude.yml` 변경 금지 · 병합 금지(PR OPEN).
