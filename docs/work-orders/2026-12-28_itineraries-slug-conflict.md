# [Cowork 지시서] api/itineraries [id]·[shareToken] 폴더 이름 충돌 정리 (이슈 #843)

작성: 2026-12-28 · Cowork 자동 검증

- `src/app/api/itineraries/[shareToken]/copy/` 를 `[id]/copy/` 로 `git mv` (URL 은 그대로).
- route.ts: `params` 를 `{ id: string }` 으로 받고 `const { id: shareToken } = await params;`.
- 테스트도 같이 이동·`params: { id: "tok" }`.
- 확인: tsc · eslint · vitest · next build, `next dev` 에서 `/planner` 200.
- 하지 말 것: COURSE_ALGO_VERSION, URL·응답·DB 쿼리 변경, PR #842 파일, 비밀값, claude.yml.
