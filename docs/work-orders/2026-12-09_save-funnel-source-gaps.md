# [Cowork 지시서] 저장 흐름 출처 빈칸 — '내 일정 만들기' 클릭·로그인 버튼 클릭이 source=unknown 으로 쌓여 코스→저장 흐름 추적 불가

작성: 2026-12-09 · Cowork 자동 검증 (이슈 #641)

## 0-1. 근거 (2026-12-09 04시대 실측, `/api/health` `affiliateClicks.saveFunnelBySource`)
- `course_page_cta_click` 7일 3건 → source=unknown (`CourseCtaLink.tsx` 가 `source` 를 안 붙임). 다음 칸 `course_plan_view` 는 source=course 9건.
- `login_provider_click` 7일 5건 → source=unknown. 담아가기 로그인 창 때문인지 일반 로그인인지 구분 불가(`LoginModal.tsx` 는 `reason` 만 남김).
- `plan_copy_login_return`·`plan_copy_completed` 7일 0건 → 로그인 버튼까지 눌렀는데 못 돌아온 건지, 안 누른 건지 모름.
- PR #640 배포됨 → 효과를 보려면 이 빈칸부터 채워야 한다.

## 1. 할 것
1. `course_page_cta_click` props 에 `source: "course"` 추가(기존 region·days·placement·fromBlog 유지).
2. `login_provider_click` 에 담아가기 때문에 연 로그인 창이면 `source`(담아가기 대기값의 source, 예: "course") 를 함께 남긴다. 일반 로그인은 지금 그대로.
3. `/api/health` `affiliateClicks` 에 `loginByReason`(reason 별 오늘·7일 건수·세션 수) 추가.
4. 테스트: CTA props 에 source=course, 담아가기 로그인 클릭에 source 포함/일반 로그인은 미포함, loginByReason 집계 행 정리.

## 2. 확인할 것
- 배포 후 코스 페이지 "이 코스로 내 일정 만들기" 클릭 → health `saveFunnelBySource` 의 `course_page_cta_click` 이 source=course.
- `curl -s https://www.tradule.co.kr/api/health` → `affiliateClicks.loginByReason` 키 존재, ok=true·경고 0.
- 코스 페이지 12개 200, 화면 변화 없음, Google 호출 증가 없음.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
- 로그인 방식·담아가기 저장 로직·사용자 데이터 변경, 색·글꼴·레이아웃 변경 금지(PR #631 진행 중).
- 새 외부 분석 도구·유료 서비스 추가, 워밍·색인 코스 수·Google 호출 증가 금지.
