# [Cowork 지시서] 경주 2박3일도 사전 대표 명소 0곳 — 지역별 명소 풀 크기·실패 사유 기록

작성: 2026-12-19 · Cowork 자동 검증 · 이슈: #714

## 1. 할 것 (계측 먼저 — 동작 변경 최소)
1. 지역별 명소 풀 기록: 색인 코스 재생성마다 `landmarksByRegion["경주/2박3일"] = { at, poolSize, namedFound, namedFailed: [{name, reason}], placedDict: [이름], fetchFailed: boolean, failStatus? }` 를 남기고 health `courseBuild.landmarksByRegion` 에 노출 (`mealsByRegion` 과 같은 저장 방식, 지역별 최신 1건).
2. 조용한 실패 표시: `courseBrief.ts` `.catch(() => [])` 에서 예외를 삼킬 때 `fetchFailed: true` 와 사유(분류 문자열만)를 기록하고 `console.warn` 한 줄. 결과 동작(빈 풀로 계속)은 바꾸지 않는다.
3. health 경고: 색인 코스 중 최신 기록의 `placedDict` 가 0개인 코스가 있으면 `warnings` 에 `대표 명소 0곳 코스: 경주/2박3일, 제주/2박3일`.
4. 테스트(vitest): (a) 기록 형태·지역별 덮어쓰기 (b) 예외 시 fetchFailed·사유, 동작 불변 (c) 0곳 코스 경고 문구 (d) 사전 없는 지역은 경고 대상 아님.
5. PR 본문에 "다음 워밍(17:36 KST) 뒤 무엇을 보면 원인이 확정되는지" 기재.

## 2. 확인할 것 (병합·배포 후)
- `curl -s https://www.tradule.co.kr/api/health | jq '.courseBuild.landmarksByRegion, .warnings'` → 칸이 보이고 ok=true (배포 직후엔 `{}`/null 일 수 있음).
- 다음 워밍 뒤 경주·제주 항목의 `poolSize`·`namedFailed` 로 빈 풀 원인 확인. 0곳 코스가 있으면 경고 1줄.
- 다른 색인 코스 fresh 유지(missing 0), Google 사용량 증가 없음(검색 호출 추가 금지).

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 · 특정 호텔 추천 · 하루 상한/워밍 몫/동기 빌드 몫 숫자 변경 · 새 Google 호출 추가 · Google 장소 데이터 보관 기간 변경 · 비밀값·환경변수·`.github/workflows/claude.yml` 변경 · 사전 명소 목록을 손으로 고쳐 증상만 가리기.
