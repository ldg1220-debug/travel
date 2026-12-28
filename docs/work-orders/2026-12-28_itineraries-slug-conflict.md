# [Cowork 지시서] api/itineraries [id]·[shareToken] 폴더 이름 충돌 정리 — 로컬 개발 서버가 안 뜸

작성: 2026-12-28 · Cowork 자동 검증 (이슈 #843)

## 근거
- `src/app/api/itineraries/` 아래 같은 자리 동적 폴더가 둘: `[id]/revisions/...` 와 `[shareToken]/copy/route.ts`. 이름이 달라 `next dev` 가 뜨지 않음.
- 운영은 정상(`/api/itineraries/abc/copy` POST 401, `/api/itineraries/abc/revisions` GET 401).

## 할 것
- `[shareToken]/copy/` → `[id]/copy/` (`git mv`). URL 은 그대로.
- route.ts: `params` 를 `{ id: string }` 로, `const { id: shareToken } = await params;`. 주석 한 줄.
- 테스트도 이동, `params: Promise.resolve({ id: "tok" })`.
- `grep -rn "\[shareToken\]/copy"` 로 남은 참조 정리.
- `npx next dev` 로 `/`, `/planner` 200 확인.

## 확인
- tsc · eslint · vitest · next build 통과, `next dev` 기동.
- 배포 뒤: POST `/api/itineraries/abc/copy` → 401, GET `/api/itineraries/abc/revisions` → 401.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기, 특정 호텔 추천, URL·응답·DB 쿼리 변경.
- PR #842 파일(PlacesSearchInput·PlannerBoard·TripPostComposer·placeSearchSubmit) 수정.
- 비밀값·환경변수, `.github/workflows/claude.yml`.
