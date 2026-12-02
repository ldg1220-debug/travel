# 오늘 워밍에서 도쿄·다낭·홍콩 3개 코스 실패 — 워밍 몫(오늘 상한의 50%=72회) 소진을 "transient API failure"로 표시 (2026-12-02, Cowork 자동 검증)

## 근거 (2026-12-02 16시 KST /api/health)
- `courseBuild.lastWarmResult`: 처리 12건(성공 9) · 실패 도쿄3일·다낭4일·홍콩3일 (transient API failure … 0 spots).
- `maps.text-pro`: todayCount 86 / todayLimit 145 / todayBySource.warm 72 = floor(145×0.5) → 이후 Places 호출이 pacing 으로 거절 → 후보 0개.
- 다른 한도는 여유(textSearchAll 106/450, 12월 text-pro 86/4500). 다낭 재생성이 밀려 #566·#568·#570·#580 수정분 미반영.

## 할 것
1. 워밍 몫(`WARM_SHARE_OF_DAILY`)을 12개 워밍(약 96~100회)이 들어가는 값으로(예 0.75 → 108회). 사용자 몫·월 한도(4500)·콘솔 상한 계산은 그대로.
2. 워밍 순서: 지난 워밍에서 실패했거나 가장 오래된 코스 먼저(`pickStaleTasks`/그룹 정렬) — 몫이 모자라도 같은 코스가 매일 밀리지 않게.
3. health `lastWarmResult` 에서 한도(pacing)로 건너뛴 것은 "워밍 몫 소진(pacing)" 으로 구분.
4. 단위 테스트: 워밍 몫 계산(145 → 새 몫), 우선 정렬, 표시 문구.

## 확인할 것
- tsc · lint · test · next build 통과.
- 배포 후 다음 워밍(14시대 KST) 뒤 `/api/health` `courseBuild.lastWarmResult` 가 "성공 12" 또는 pacing 구분, `maps.text-pro.todayBySource.warm` ≤ 새 몫.
- 다낭 3박4일 코스 재생성 뒤 마블마운틴·독도·국제시장 제외, 출발일에 바나 힐 없음.

## 하지 말 것
- COURSE_ALGO_VERSION 올리기 · 월 한도(`mapsBudgetLimit`)·콘솔 상한·환경변수·비밀값·Google Cloud 설정 변경 · 특정 호텔 추천 · `.github/workflows/claude.yml` 수정.
