# [Cowork 지시서] 사람 방문 18건이 어느 코스 페이지에도 안 잡힘 — health visitsHumanToday 18 · topCoursePagesToday 0건 · "준비 중/못 찾음"으로 끝난 사람 방문을 결과·주소별로 세기

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-11-30_human-visit-outcome.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-11-30 00시 KST 운영 실측, `/api/health`)
- `courseBuild.visitsHumanToday` = **18**, `humanByEntryToday` = `page` 18 (모두 코스 페이지 `loadCoursePage` → `getCourseBrief(humanEntry:"page")` 경로)
- 같은 시점 `courseBuild.topCoursePagesToday` = **[]** (0건). Cowork 가 브라우저 UA 로 도쿄 2박3일을 1번 열자 human 19 · topCoursePages `도쿄/2박3일` 1 로 둘 다 올라감 → 정상 페이지는 두 숫자가 같이 오른다.
- `src/app/(app)/course/[region]/[days]/page.tsx` 230행: `recordCoursePageVisit` 는 `loaded.kind === "ok" | "preparing"` 일 때만 센다. `getCourseBrief` 는 불렸지만 `judgeCourseBrief` 탈락·예외로 `kind: "missing"`(“코스를 준비하고 있어요”)이 된 사람 방문은 human 에만 잡히고 어느 주소였는지 남지 않는다.
- 즉 오늘(PT 기준 날짜) 사람 18명이 **코스를 못 보고 나갔을 가능성**이 있는데, 어느 지역·일수인지 확인할 방법이 없다. 1순위 목표(사용자 수)에 바로 걸리는 지표 공백. (prefetch 요청은 페이지를 렌더하지 않음을 확인 — 원인 아님)

## 1. 할 것 (측정만 — 화면·코스 결과는 바꾸지 않는다)
1. 코스 페이지에서 사람 방문(`classifyVisit(...)==="human"`)이면 결과 종류와 함께 센다: `ok` · `preparing` · `missing`(사유 앞부분: `brief-threw` / judgeCourseBrief 사유 / gate reject) . 기존 `recordCoursePageVisit` 키·의미(ok/preparing 페이지별 수)는 그대로 두고, `missing` 용 키를 따로 추가한다.
2. `/api/health` `courseBuild` 에 추가:
   - `humanByOutcomeToday`: `[{ outcome: "ok"|"preparing"|"missing", count }]`
   - `missingCoursePagesToday`: 사람 방문이 `missing` 으로 끝난 주소 상위 10개 `[{ path: "지역/일수", reason, count }]` (reason 은 짧은 사유 코드만, 비밀값·UA 없음)
   - 읽기 실패 시 `null`, health `ok` 판정에는 영향 없음. 날짜 기준은 기존 카운터와 같은 `ptDateString`.
3. 테스트: (a) missing 키 형식·사유 자르기 (b) health 집계 — 정렬·상위 10·읽기 실패 null.

## 2. 확인할 것 (병합 후 운영)
- `curl -s https://www.tradule.co.kr/api/health | jq '.ok, .courseBuild.humanByOutcomeToday, .courseBuild.missingCoursePagesToday'` → `true`, 배열 2개 존재
- `humanByOutcomeToday` 합 ≈ 배포 이후 `visitsHumanToday` 증가분 (배포 전 방문은 빠짐)
- 색인 코스 12개 페이지 200 · 화면 변화 없음
- tsc · eslint · vitest · next build 통과

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지
- 특정 호텔 추천 금지
- 코스 생성·판정(`judgeCourseBrief`)·워밍 로직 변경 금지, 새 Google/LLM 호출 금지 (측정만)
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지, DB 스키마 변경 금지(기존 `place_candidate_cache` 카운터 방식 사용)
