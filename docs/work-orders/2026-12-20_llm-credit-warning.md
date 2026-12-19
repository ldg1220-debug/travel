# [Cowork 지시서] LLM 크레딧 소진을 health 경고로 바로 보이게 + 크레딧 없을 때 휴리스틱으로 만든 코스 기록

작성: 2026-12-20 · Cowork 자동 검증 (GitHub 이슈 #732)

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-20_llm-credit-warning.md` 로 저장하고, 완료 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-20 00시 KST 실측, #731 배포 직후)
- `/api/health` → `llm.lastError`: `{status: 400, type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API. ..."}` · `llm.errors` `{"400:invalid_request_error": 1}` · `displayNames.today` saved 0 · failed 1.
- 원인은 **Anthropic 크레딧 소진**(계정 문제). 충전은 동근님 할 일로 따로 보고함.
- 그런데 지금 `warnings` 에는 아무 경고가 없다: `llmRejectWarnings` 는 같은 400 이 2회 이상일 때만, 그리고 type 이 `invalid_request_error`(요청 형식 오류와 같은 type)라 "크레딧 부족" 인지 알 수 없다.
- 크레딧이 없는 동안 만들어진 코스는 `courseLlm`/`courseRecommendV2` 가 실패해 규칙 기반(휴리스틱)으로 만들어졌을 수 있는데, 어느 코스가 그렇게 만들어졌는지 health 에 남지 않는다 → 충전 후 다시 만들 대상을 모른다.

## 1. 할 것
1. `llmStats` 에서 오류 message 에 `credit balance` (대소문자 무시)가 있으면 `reason: "credit"` 로 분류해 기록한다(type 은 그대로). health `warnings` 에 **1회만 있어도** "LLM 크레딧 부족 — 장소 한글 표기·AI 코스 선별이 멈춤" 1줄. 다른 400 은 기존 규칙(2회 이상) 유지.
2. 코스 생성에서 LLM 호출이 실패해 휴리스틱으로 폴백한 경우를 오늘(KST) 코스 키별로 센다(예: `courseBuild.llmFallbackToday: {"제주/2박3일": 1}`). 기존 `place_candidate_cache` 카운터 행 방식, 새 테이블·컬럼 금지.
3. 테스트: credit 메시지 1회 → 경고, 일반 invalid_request_error 1회 → 경고 없음 · 2회 → 기존 경고, 폴백 카운트 키 형식.

## 2. 확인할 것
- 배포 후 `/api/health` ok=true, 크레딧이 여전히 없으면 `warnings` 에 "LLM 크레딧 부족" 1줄.
- `courseBuild.llmFallbackToday` 칸이 생김(크레딧 충전 전이면 코스 재생성 시 값이 쌓임).
- 색인 코스 13개 페이지 200, 제휴 링크 수 불변.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지.
- 특정 호텔 추천 금지.
- 모델 이름·시간초과·max_tokens·호출 개수 변경 금지, 코스 자동 재생성 추가 금지(충전 후 재생성은 동근님 판단).
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지, 새 DB 테이블·컬럼 금지, 새 유료 API·Google 호출 추가 금지.
