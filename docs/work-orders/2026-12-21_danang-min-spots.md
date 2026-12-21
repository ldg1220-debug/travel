# [Cowork 지시서] 다낭 3박4일 코스가 내용 없이 "새로 고치는 중"만 표시 — 장소 11곳(기준 12)이라 저장 안 됨, 이미 받은 후보로 모자란 1곳 채우기

작성: 2026-12-21 · Cowork 자동 검증 (GitHub 이슈 #769)

## 0-1. 근거 (2026-12-21 18시 KST 운영 실측)
- `/course/다낭/3박4일` 이 코스 내용 없이 "코스를 새로 고치는 중이에요" 만 표시(HTTP 200, 장소 0곳, 제휴 링크 0개). 나머지 색인 코스 12개는 정상.
- 12-21 17:36 워밍: 다낭4일 `ok:true, saved:false, unsavedReason:"spots(11<12)", textPro:0`. 후보 풀(명소 22 · 식당 32)은 충분.
- 마지막 단계에 전체 개수를 채우는 단계가 없고, `judgeCourseBrief` 탈락 경로는 `peekStaleBrief` 를 시도하지 않고 바로 `refreshing`.

## 1. 할 것
1. `buildBrief`: 색인 코스가 정리·라우팅 뒤 `minViable` 보다 적으면 모자란 만큼만 채운다. 후보는 이번 생성에서 이미 받은 것만(명소 풀 → 처음 생성한 `dayStops`), 새 Google 검색·LLM 호출 금지. 기존 규칙 유지(중복·단지, 카페 1·식당 2, 종일시설 날 제외, 거리 한도, 해외 한식당·숙소·투어업체 제외, 장소 적은 날부터). 바뀐 날만 재정렬·재라우팅, "경로 없음"이면 다음 후보 최대 2번. 그래도 모자라면 저장하지 않는다.
2. `page.tsx`: 색인 코스가 `judgeCourseBrief` 에서 떨어지면 `refreshing` 전에 `peekStaleBrief` 한 번(`stale: true`).
3. health: 저장 안 된 코스에 단계별 장소 수 · 빠진 이름과 사유 · 채운 이름(`lastAnchorReport.spotFlow`).
4. 테스트: 채워짐 / 후보 없음 / 종일시설 제외 / 중복·거리 밖 제외 / 이미 충분하면 불변 / 탈락 시 저장본 표시.

## 2. 확인할 것
- tsc · eslint · vitest · next build 통과
- 배포 후 `/course/다낭/3박4일`: 장소 12곳 이상, 하루 식사 ≥1(종일시설 날 제외), 대표 명소 유지, 제휴 링크 있음
- 다음 워밍 뒤 health: 다낭4일 `saved:true`, "색인 코스 저장본 없음" 경고 사라짐
- 다른 색인 코스 12개의 장소·순서 그대로

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기, 특정 호텔 추천
- `minViableSpots` 낮추기, 저장본 보관 기간(26시간·72시간) 변경
- 새 Google 장소 검색·LLM 호출, 워밍 횟수·하루 몫 변경
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경
