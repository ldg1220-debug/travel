# [Cowork 지시서] 색인 코스 페이지 실제 방문자 속도(LCP·INP·CLS) 계측 → health

작성: 2026-12-09 · Cowork 자동 검증 (이슈 #637)

## 0-1. 근거
- 도쿄 2박3일 `/course/도쿄/2박3일`: 제한 없는 회선 LCP 0.55~0.62초, 느린 모바일 회선 흉내(1.6Mbps·150ms) LCP 7.4초·load 10.6초.
- 같은 페이지: 스크립트 25개 443KB, CSS link 7개 150KB, CSS 2개(br 약 15KB·19KB), 이미지 1장 27KB.
- 실험실 숫자만으로는 실제 방문자 속도를 모른다 → 계측부터.

## 1. 할 것
1. 색인 코스 페이지에서 LCP·CLS·INP 를 브라우저가 잰 값으로 한 번씩 서버에 보낸다(`useReportWebVitals`, 기존 `/api/track/feature-event` 재사용, 봇·내부 방문 제외).
2. `/api/health` `courseBuild.webVitals`: 오늘·7일 표본 수, LCP·INP p75(ms), CLS p75. 표본 5 미만이면 표본 수만.
3. CSS가 불러오는 150KB(link 7개)가 무엇인지 PR 본문에 표로. 줄이는 변경은 하지 않는다(PR #631 충돌 방지).
4. 테스트: p75 계산, 표본 5 미만, 봇 제외.

## 2. 확인할 것
- `curl -s https://www.tradule.co.kr/api/health` → `webVitals` 키 존재, ok=true·경고 0 유지.
- 배포 후 하루 지나 사람 방문이 있으면 LCP p75 숫자(없으면 표본 수 0).
- 코스 페이지 12개 200, 화면 변화 없음, Google 호출 증가 없음.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기·특정 호텔 추천 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
- 새 유료 서비스·외부 분석 도구·글꼴·디자인 변경·워밍·색인 코스 수·Google 호출 증가 금지.
