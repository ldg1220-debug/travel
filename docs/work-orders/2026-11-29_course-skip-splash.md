# [Cowork 지시서] 검색·블로그로 처음 들어온 코스 페이지를 시작 화면(스플래시)이 1.3초+ 가림 — /course/** 에서는 스플래시 생략

(이슈 #475)

## 1. 할 것
1. `src/components/SplashScreen.tsx`: 경로가 `/course` 로 시작하면 스플래시를 서버 렌더부터 그리지 않는다(`usePathname`). 생략 시에도 세션 플래그(`tradule_splash_shown`)를 세운다. 그 외 경로는 그대로.
2. `layout.tsx` 로고 preload 는 그대로.
3. vitest: `/course/...` 에서 렌더 안 됨, `/` 에서 렌더됨.

## 2. 확인 (배포 뒤)
- `curl -s https://www.tradule.co.kr/course/도쿄/2박3일 | grep -c 'fixed inset-0 z-\[100\]'` → 0 (색인 코스 12개·`/course/all`·`/course/하노이` 포함)
- 홈 `grep -c` → 1
- 색인 코스 12개 200, `/api/health` ok=true · 경고 0 · `courseBuild.currentVersion` == 52

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 변경, 비밀값/환경변수/결제, `claude.yml`, 스플래시·로고 디자인 변경, 다른 경로 스플래시 제거, 동선 지도 방식 변경.
