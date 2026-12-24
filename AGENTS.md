<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# 여러 AI 협업 규칙 (Claude · Codex · Antigravity · 피클)

이 저장소는 여러 AI 가 같이 고친다. Claude(`CLAUDE.md` → 이 파일), ChatGPT Codex, Google Antigravity(Gemini) 모두 **이 파일을 공통 규칙으로** 읽는다. 규칙을 바꿀 때는 이 파일만 고친다.

## 프로젝트 한눈에
- 트레쥴(www.tradule.co.kr): 여행 코스 추천 Next.js 앱. main 에 병합되면 Vercel 이 바로 운영 배포한다.
- 방향·우선순위: `docs/autopilot/DIRECTION.md` (1순위 사용자 수, 2순위 숙소·eSIM 제휴 수익).
- Google API 를 추가·변경하면 `docs/GOOGLE_APIS.md` 도 고친다.

## 누가 무엇을
| 누가 | 주로 하는 일 | 브랜치 접두어 |
|---|---|---|
| Claude Autopilot · Cowork 지시서 | 정기 점검, `[Cowork 지시서]` 이슈 처리, 병합 | `autopilot/`, `claude/` |
| ChatGPT Codex | PR 코드 검토(`@codex review`), `agent:codex` 이슈 작업 | `codex/` |
| Google Antigravity | 화면·디자인 작업, 브라우저로 화면 확인, `agent:antigravity` 이슈 작업 | `agy/` |
| 피클 · 동근님 | 직접 수정 | `draft/`, `fix/`, `feat/` |

## 겹치지 않게 일하는 법
1. **한 이슈 = 한 AI.** 이슈에 `agent:claude` / `agent:codex` / `agent:antigravity` 라벨이 붙어 있으면 그 AI 만 작업한다. `[Cowork 지시서]` 이슈와 `@claude` 로 시작하는 이슈는 라벨이 없어도 Claude 담당이다. 그 밖에 라벨이 없는 이슈는 시작 전에 자기 라벨을 붙이고 "작업 시작" 댓글을 남긴다.
2. 자기 접두어 브랜치만 만든다. **다른 AI 의 열린 브랜치·PR 에는 커밋하지 않는다.** 고칠 게 보이면 그 PR 에 댓글로 남긴다.
3. PR 하나에 한 가지 일만 담고 작게 만든다. PR 본문 "작성 AI" 칸에 누가 만들었는지 적는다.
4. 같은 파일을 고치는 열린 PR 이 있으면 그 PR 이 병합된 뒤 main 에서 다시 시작한다.

## PR 열기 전에 꼭 통과
```
npm ci
npx tsc --noEmit
npm run lint
npm run test
npx next build
```
CI(`.github/workflows/ci.yml` 의 verify)가 같은 검사를 한다. 실패한 PR 은 병합하지 않는다.

## 모든 AI 가 하지 말 것
- `COURSE_ALGO_VERSION`(src/lib/server/courseBrief.ts) 올리기 — 모든 코스가 다시 만들어져 Google 무료 한도를 넘긴다.
- 특정 호텔 추천. 제휴 링크는 검색 결과·목록 페이지로만.
- 비밀값·환경변수·결제 설정, `.env*` 커밋.
- `.github/workflows/claude.yml` 수정.
- Google 사용량을 늘리는 변경(워밍 횟수·색인 코스 수 증가, 더 비싼 SKU, 새 유료 API). Vercel Hobby 를 넘기는 변경.
- Vercel·Google Cloud·Play Console·DB 운영 작업. 필요하면 PR/이슈에 "동근님 할 일" 로 남긴다.
- 사용자 화면에 개발용 문구·임시값·근거 없는 수치 노출.

## 병합
- 병합은 Claude(Autopilot·Cowork 검증) 또는 동근님만 한다. Codex·Antigravity 는 PR 을 열고 멈춘다.
- 병합 조건: 위 검사 통과 · 충돌 없음 · "하지 말 것" 위반 없음 · Codex 검토의 P0/P1 지적이 해결됨.

## Code Review Rules
(Codex 가 PR 을 검토할 때 이 절을 따른다. 다른 AI 도 검토할 때 같은 기준을 쓴다.)
- 위 "모든 AI 가 하지 말 것" 위반은 P0 으로 지적한다.
- Google Places/Routes/Static Maps 호출이 늘어나는 변경은 호출 수 근거(캐시·하루 몫)를 확인하고, 없으면 P1.
- 사용자에게 보이는 한국어 문구에 지키지 못할 약속(예: "오늘 안에 갱신")이나 사실과 다른 내용이 있으면 P1.
- 새 로직에 vitest 테스트가 없으면 P1.
- 영어/일본어/한자만으로 된 장소 이름이 사용자 화면에 나오게 하는 변경은 P1.
