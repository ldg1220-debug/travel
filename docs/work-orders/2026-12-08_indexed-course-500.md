# 긴급: 색인 코스 타이베이·세부 500 — 워밍 실패 하루면 페이지가 사라짐(missing 먼저 워밍·503 응답·health 경고)

작성: 2026-12-08 · 동근님 요청 (Cowork 정리) · 긴급 · 이슈 #627

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-08_indexed-course-500.md` 로 저장하고, 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (실측)
- 2026-12-07 23:5x ~ 12-08 08:09 KST: `/course/타이베이/2박3일`, `/course/세부/3박4일` 이 **500**. 나머지 색인 코스 10개는 200이다.
- `/api/health` (12-08 08:09 KST): `ok: true`, 경고는 `maps pacing: text-pro 153/152` 하나뿐. `versionProgress.missing: 2` (세부/4, 타이베이/3) — missing 이 경고로 올라오지 않는다.
- 마지막 워밍(12-07 17:36 KST): 처리 8건, 성공 6. 실패: `세부4일(transient API failure while building course for 세부 (8 spots))`, `타이베이3일(워밍 몫 소진(pacing):text-pro)`
- 원인 구조: 브리프 캐시 TTL 26시간(`PLACES_CONTENT_TTL_MS`, 구글 약관상 보관 불가) → 워밍이 하루만 실패해도 저장본이 사라진다. 이후 요청은 `getCourseBrief` 동기 빌드로 가고, 그날 Google 몫이 다 쓰였으면 `SyncBuildSkippedError` 가 아닌 예외로 실패해 `missing(permanent:false)` → `CoursePageUnavailableError` → **500**.
- Search Console(12/7): "서버 오류(5xx)" 4페이지 — 5xx 가 이어지면 Google 이 색인에서 뺀다.

## 1. 할 것

### 1-1. 워밍이 빠진 색인 코스부터 (`api/cron/warm-course-brief/route.ts`)
- 처리 순서: ① 저장본이 없는(missing) 색인 코스 → ② 저장본이 오래된 색인 코스 → ③ 나머지.
- 워밍 몫이 다 쓰여도 **missing 인 색인 코스는 오늘 상한 100%까지**. 월 상한(무료 한도의 90%) 가드는 그대로.
- 한 코스가 "transient" 로 실패하면 같은 실행 안에서 1회만 다시 시도(시간 예산 안에서).
- 숫자로 확인해 PR에 적는다: 최근 7일 워밍의 색인 코스 1건당 평균 `text-pro` 사용량 · 12개 전부 매일 새로 만들 때 하루·월 사용량 · 월 무료 한도 5,000(상한 4,500) 안인지 · 안 들면 하루 걸러 갱신할 코스 같은 대안(결정은 동근님 몫, 보고만).

### 1-2. 색인 코스 페이지가 500 대신 일시적 응답으로
- 색인 코스(`isIndexedCourse`)의 저장본이 없고 동기 빌드도 실패하면 500을 내지 않는다.
- 1순위: HTTP 503 + `Retry-After: 3600` (이 Next.js 버전에서 가능한 방법을 `node_modules/next/dist/docs/` 에서 확인). 화면: "코스를 새로 고치는 중이에요 — 잠시 후 다시 열어 주세요" + 같은 지역 허브·다른 코스 링크.
- 503이 불가능하면: 200 + 같은 안내 화면, `noindex` 는 넣지 않는다.
- 어느 쪽을 택했는지 이유와 함께 PR에 적는다. 색인 대상이 아닌 코스는 지금 동작(preparing 200 noindex) 그대로.

### 1-3. health 에 바로 보이게 (`/api/health`)
- `versionProgress.missing > 0` 이면 `warnings` 에 `색인 코스 저장본 없음: 세부/4, 타이베이/3` 형식으로.
- 오늘 색인 코스 페이지가 5xx(또는 1-2의 일시 응답)로 나간 횟수를 `courseBuild.indexedUnavailableToday` 로 센다.

## 2. 확인할 것
- 단위 테스트: 워밍 정렬(missing 먼저) · missing 색인 코스의 몫 예외 · transient 1회 재시도 · health 경고 문구.
- 페이지 테스트: 색인 코스인데 저장본 없고 빌드 실패 → 500 아닌 1-2 응답, 비색인 코스는 기존 동작.
- tsc · eslint · vitest · next build 통과.
- PR 본문 "Cowork가 확인할 것": 배포 후 다음 워밍(17시대 KST) 뒤 `/course/타이베이/2박3일`, `/course/세부/3박4일` 200 · health `versionProgress.missing 0`.

## 3. 하지 말 것
- 브리프 캐시 TTL(26시간) 늘리기 등 구글 콘텐츠를 더 오래 보관하는 변경.
- 월 무료 한도 가드 완화, 색인 코스 추가, 워밍 횟수 늘리기(크론 추가는 Hobby 한도 확인 후 보고만).
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천, 비밀값·환경변수, `.github/workflows/claude.yml`, Vercel 설정 변경.
