# [Cowork 지시서] 홈 인기 코스 카드 3곳이 "○○ 등 대표 명소" 폴백 — 코스 페이지와 같은 저장본(72시간)으로 대표 명소 채우기

작성: 2026-12-21 · Cowork 자동 검증 · 이슈 #757

## 0-1. 근거 (2026-12-21 04시 KST 운영 실측)
- `/api/health` 경고 "색인 코스 저장본 없음: 다낭/4, 세부/4, 경주/3" (워밍 몫 부족 139/78 로 26시간 안 새 저장본이 없음).
- 이 세 코스의 **코스 페이지**는 `peekStaleBrief`(72시간, `STALE_BRIEF_MAX_AGE_MS`)로 정상: 다낭/3박4일 "린응사·마블마운틴", 세부/3박4일 "산토니뇨 성당·산 페드로 요새", 경주/2박3일 "불국사·첨성대".
- **홈 카드**는 `fetchConfirmedCoursePages` 가 26시간(`PLACES_CONTENT_TTL_MS`) 안 브리프만 보아 `info` 가 없고 `PopularCoursesSection.toItem` 이 표지 사진 spot 폴백: 다낭 "용다리 등 대표 명소" / 세부 "산토니뇨 바실리카 등 대표 명소" / 경주 "불국사 등 대표 명소".
- 나머지 10개 카드는 2곳 정상 표시.

## 1. 할 것
1. `fetchConfirmedCoursePages`(src/lib/server/coursePageIndex.ts)에서 26시간 안 브리프가 없어 `info` 가 빠진 **색인 코스**만, 코스 페이지와 같은 기준 저장본(현재 알고리즘 버전 · `isFreshBriefPayload` 통과 · `STALE_BRIEF_MAX_AGE_MS` 이내)으로 `info.reps`(와 가능하면 spotCount)를 채운다.
   - 새 Google·LLM 호출 없음. 이름은 코스 페이지 stale 경로와 같은 읽기 전용 표시 이름 정리(`applyDisplayNamesStale` 계열).
   - 한 번의 SQL 로 묶어 읽거나 빠진 조합만 읽는다. 10분 메모(`MEMO_TTL_MS`)는 그대로.
   - 저장 기간 정책 불변(72시간 상수 늘리지 않음). 사이트맵 lastModified 불변(카드 요약만).
2. 표지 사진 spot 폴백 이름을 코스 페이지 사전 이름과 맞춘다: 세부 "산토니뇨 바실리카" → "산토니뇨 성당". 다른 지역 spot 도 사전 표기와 다른 것이 있으면 같이 맞춘다(사진·출처 그대로).
3. 테스트: (a) 26시간 브리프 없음 + 72시간 저장본 있음 → 카드 reps 가 저장본의 한글 대표 명소 2곳, (b) 72시간도 없으면 지금처럼 폴백, (c) 버전이 다른 저장본은 쓰지 않음.

## 2. 확인할 것
- 배포 후 홈 "인기 여행 코스" 카드 13개 중 "등 대표 명소" 0개(저장본이 72시간 안에 있는 한). 다낭 카드 대표 명소가 코스 페이지 제목의 명소와 같다.
- 세부 카드·페이지 이름 표기 일치.
- `/api/health` maps text-pro·photos 오늘 사용량이 늘지 않음.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지. 특정 호텔 추천 금지.
- `STALE_BRIEF_MAX_AGE_MS`·`PLACES_CONTENT_TTL_MS` 등 보관 기간 상수 변경 금지.
- 새 유료 API 호출·워밍 횟수 증가 금지. 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지.
