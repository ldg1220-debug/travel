# [Cowork 지시서] 코스 페이지 → 홈 이동 때 스플래시 흰 덮개 번쩍임 (#476 회귀) — 덮개 컴포넌트가 다시 마운트되지 않게

- 근거(2026-11-29 운영 실측): `/course/도쿄/2박3일` → 하단 "홈" 클릭 시 덮개(`fixed inset-0 z-[100]`) 추가 → 22ms 뒤 제거. `SplashScreen` 이 경로에 따라 `SplashSkipped` ↔ `SplashOverlay` 로 다른 컴포넌트를 돌려줘 `/` 이동 때 `SplashOverlay` 가 새로 마운트됨.
- 할 것: (1) `SplashScreen.tsx` 를 하나의 컴포넌트로, `visible` 상태 유지. `/course/**` 로 처음 마운트되면 세션 플래그 세우고 `visible=false` 로 null 렌더. 서버 렌더는 #476 과 동일(코스 덮개 없음, 그 외 있음, 850/1300ms 유지), 하이드레이션 불일치 없음. (2) vitest: 기존 #476 테스트 유지 + 같은 인스턴스로 코스→`/` 이동 시 덮개 없음.
- 확인(배포 후): 코스→홈 클릭 시 MutationObserver `z-[100]` 추가 0건; 코스 12개·`/course/all`·허브 서버 HTML 덮개 0, 홈 1; 새 세션 홈 직접 접속 시 스플래시 정상; `/api/health` ok · 경고 0 · `courseBuild.currentVersion` 52.
- 하지 말 것: `COURSE_ALGO_VERSION` 변경, 비밀값/결제/`claude.yml`, 스플래시 디자인·시간 변경, 다른 경로 스플래시 제거, 지도 생성/Google 호출 변경.
