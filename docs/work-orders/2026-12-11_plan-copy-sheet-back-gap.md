# [Cowork 지시서] 담아가기 시트 연 3세션이 기록 0 — 뒤로 가기로 시트를 떠나면 이탈 기록이 안 남음 + 코스 도시가 'international' 로만 남음

작성: 2026-12-11 · Cowork 자동 검증

## 0-1. 근거 (2026-12-11 12시 KST 실측)
- `/api/health` `affiliateClicks.saveFunnel` 7일: `plan_copy_click` 5세션 → `plan_copy_choice` 2 · `plan_copy_sheet_dismiss` 0 · `plan_copy_sheet_abandon` 0. 3세션이 시트를 연 뒤 아무 기록도 없다.
- iPhone 13 재현: 도쿄 2박3일 코스 → '이 코스로 내 일정 만들기' → '내 계획으로 담아가기' → 날짜 시트 → 브라우저 뒤로 가기 → abandon·dismiss 둘 다 안 나감(`PlannerBoard.tsx` 는 `pagehide`/`visibilitychange` 만 들음).
- `course_plan_view`·`plan_copy_click` 의 `region` 이 `"international"` 로 남아 도시 집계 불가.

## 1. 할 것
1. 시트가 열린 채 화면이 사라지면(언마운트) `plan_copy_sheet_abandon` 1번. pagehide 와 합쳐 시트 한 번에 최대 1건, 선택·닫기로 끝난 경우 제외. props 에 `via: "pagehide" | "unmount"`.
2. `source: "course"` 의 `course_plan_view`·`plan_copy_*` props 에 `courseRegion`·`courseDays` 추가. 기존 `region` 불변. 못 얻으면 생략.
3. 테스트: 열림→언마운트 1건 / 선택 후 언마운트 0건 / pagehide+언마운트 1건 / courseRegion·courseDays 포함.

## 2. 확인할 것
- 배포 뒤 휴대폰으로 재현 → `/api/track/feature-event` 로 `plan_copy_sheet_abandon`(via=unmount) 1건.
- 같은 흐름 `plan_copy_click` props 에 `courseRegion:"도쿄", courseDays:3`.
- `curl -s https://www.tradule.co.kr/api/health` → ok=true, 새 경고 없음. 코스 페이지 12개 200, 화면 변화 없음, Google 호출 증가 없음.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 비밀값·환경변수·`.github/workflows/claude.yml` 변경, 담아가기 저장 로직·로그인·사용자 데이터 변경, 시트 디자인·문구 변경(측정만), 새 분석 도구·유료 서비스, 워밍·색인 코스 수·Google 호출 증가.
