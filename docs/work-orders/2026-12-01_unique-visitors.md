# 관리자 대시보드 "사람 방문" — 중복 포함 방문 수 + 같은 사람은 1로 센 방문자 수, 둘 다 보이게

작성: 2026-12-01 · Cowork (동근님 요청: "사람방문지표에서 동일한사람이 여러번 들어오는건 1로 카운트하든지, 중복카운트 포함도 볼수있고 동일한사람 여러번 들어오는건 1로만 하는거 둘다 볼수있게")

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-01_unique-visitors.md` 로 **전문 그대로** 저장한다. 완료 지시서는 오래된 것부터 지워 10개 유지. 본 작업과 같은 PR.

## 0-1. 근거 (코드 확인)
- `src/components/SiteVisitPing.tsx`: `site_visit` 은 **탭(sessionStorage)마다 하루 1번**. 같은 사람이 새 탭·새 창으로 다시 오면 또 센다.
- `session_id`(`src/lib/trackFeatureEvent.ts`)는 30분 무활동이면 새로 발급돼 사람 구분용이 아니다.
- `src/lib/server/adminCoreMetrics.ts` 는 `count(*)` 만 센다. 그런데 `/admin` 카드 설명은 "같은 사람은 하루 1번"이라 실제와 다르다.

## 1. 할 것
1. **익명 방문자 ID**: 클라이언트 localStorage 에 만료 없는 무작위 ID(예 `travel-visitor-id-v1`, `crypto.randomUUID()`)를 만들어 `site_visit` props 에 `vid` 로 함께 보낸다. 개인정보(이름·이메일·IP·지문 정보) 넣지 않음. localStorage 불가면 vid 없이 보낸다.
2. 서버(`/api/track/feature-event`) site_visit props 화이트리스트에 `vid` 추가 — UUID 형식(정규식)만 저장, 아니면 버림. DB 스키마 변경 없음(props JSON).
3. 집계(`adminCoreMetrics.ts`): 날짜별·오늘·7일·30일에 대해
   - **방문(중복 포함)** = 지금처럼 `count(*)`
   - **방문자(같은 사람 1명)** = `count(distinct coalesce(user_id::text, props->>'vid'))` — 로그인한 사람은 기기가 달라도 1명. vid·user_id 둘 다 없는 옛 기록은 방문자 수에서 빼고, vid 첫 기록일 이전은 "기록 시작 전"으로 표시(0 아님, 기존 recordedDays 방식과 같게).
   - 7일·30일 방문자는 날짜별 합이 아니라 **기간 전체에서 distinct**(같은 사람이 3일 오면 1명).
4. `/admin` "사람 방문" 카드: 오늘/7일/30일 칸마다 두 숫자를 나란히("방문 12 · 방문자 7"), 날짜별 막대는 방문 막대 위에 방문자 표시(또는 토글). 맨 위 요약 칸 "사람 방문 (7일)" 도 방문자 수를 함께. 설명 문구를 실제와 맞게: "방문 = 탭을 열 때마다(하루 1번) · 방문자 = 같은 사람은 1명(같은 브라우저 기준, 로그인하면 기기 달라도 1명)".
5. 개인정보처리방침에 이미 "이용 기록·쿠키/로컬 저장소" 류 항목이 있는지 확인만 하고, 없거나 맞지 않으면 PR 본문 "Cowork가 확인할 것"에 적는다(방침 문구는 바꾸지 않는다).
6. 테스트: vid 형식 검사(정상 저장·이상값 버림), distinct 집계(같은 vid 여러 번 → 1, 로그인 user_id 우선), 기록 시작 전 처리.

## 2. 확인할 것
- 배포 후 사이트를 한 번 열고 새 탭으로 다시 열면 `/admin` 오늘 방문 +2, 방문자 +1.
- 기존 방문 숫자(중복 포함)는 이전과 같은 값.
- /api/health ok=true.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지. 특정 호텔 추천 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml`·DB 스키마 변경 금지. 기존 저장 기록 수정·삭제 금지.
- IP·UA 원문·지문(fingerprint) 저장 금지. 외부 분석 도구 추가 금지.
