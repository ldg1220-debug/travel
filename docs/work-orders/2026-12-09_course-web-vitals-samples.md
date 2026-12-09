# [Cowork 지시서] 코스 페이지 실제 방문자 속도 표본이 거의 안 쌓임 — 오늘 코스 방문 9건 중 web_vital 1건(7일 합계 1건)

작성: 2026-12-09 · Cowork 자동 검증 (이슈 #651)

## 0-1. 근거 (2026-12-09 16시 KST, `/api/health` 실측)
- `courseBuild.topCoursePagesToday`: 도쿄/2박3일 6 · 후쿠오카/2박3일 2 · 부산/1박2일 1 = 사람 코스 방문 9건, `humanByOutcomeToday` ok 9.
- `courseBuild.webVitals`: today LCP·INP·CLS 각 samples 1, last7d 도 1.
- #637(PR #638)의 `CourseWebVitals` 표본이 방문의 약 10% 이하라 LCP 판단 근거로 못 쓴다.
- 짐작 원인: ① 앱 안 이동 진입 시 LCP·CLS 없음 ② CLS·INP 는 페이지 숨김 때만 보고 ③ 서버 사람 판정·rate limit ④ `isRobotVisit` 과잉.

## 1. 할 것
1. 원인을 코드·테스트로 확인하고 PR 본문에 안 보내지는 경우를 표로 적는다(직접 접속 / 앱 안 이동 진입 / 앱 안 이동 이탈 / 탭 닫기).
2. 표본이 사람 코스 방문 대부분에서 남도록 보강(직접 접속 LCP·CLS 를 첫 입력·앱 안 이동 직전에도 확정, 앱 안 이동 진입은 direct/soft 만 기록, TTFB·FCP 추가 — 허용 목록만, 자유 입력 저장 금지).
3. health `courseBuild.webVitals` 에 오늘·7일 `pageLoads`(direct/soft)와 지표별 samples 표시.
4. 봇·자동화(webdriver) 제외 규칙 유지.

## 2. 확인할 것
- 배포 후 `/api/health` → `courseBuild.webVitals` 에 pageLoads(direct/soft)·지표별 samples, 사람 코스 방문 대비 pageLoads 가 비슷한 수준.
- 휴대폰으로 `/course/도쿄/2박3일` 직접 열고 → 홈 탭으로 앱 안 이동 → LCP·CLS samples 1씩 증가.
- 봇 UA 로는 표본이 늘지 않음. health ok=true·경고 증가 없음.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 · 특정 호텔 추천 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
- 외부 분석 서비스·Google 호출 증가·워밍·색인 코스 수 증가 금지.
- 개인정보(IP·자유 입력 문자열) 저장 금지 — 지표 이름·숫자·진입 방식만.
