# 작업 지시서 — 사진·장소검색 하루 상한이 밤 12시에 이미 넘었는데 health 경고 0 · 사진 소비 "other" 24건 출처 불명

작성: 2026-12-05 · Cowork 자동 검증 (이슈 #596)

## 근거 (/api/health, 2026-12-05 00:18 KST)
- `maps.photos` todayCount 29 ≥ todayLimit 28, `maps.text-enterprise` 35 ≥ 29 — 그런데 `ok: true`, `warnings: []`.
- `photosByScreenToday.other` 24 (83%) — `/planner` 와 Referer 없음(봇·직접 호출)이 섞여 출처 불명.
- 사람 방문 28 · 봇 37, HeadlessChrome 14 — 검색·사진 호출이 사람 몫인지 자동화 몫인지 구분 불가.

## 할 것 (계측·경고만, 비용 증가 없음)
① `/api/health` 경고: `PACED_SKUS` 중 `todayCount >= todayLimit` 이면 `warnings` 에 `maps pacing: photos 29/28`. `ok` 는 DB 기준 유지.
② `PhotoScreen` 에 `planner`(`/planner`…)·`no-referer` 추가. 기존 키 유지.
③ 페이싱 SKU 마다 `todayByAudience: { human, bot }` 노출(기존 `isBotUserAgent` 재사용).
④ 봇이 `/api/places/photo`·`/api/places/search` 에서 Google 유료 호출을 일으키는지 확인 → 일으키면 유료 호출 없이 응답.

## 확인할 것
- health 에 페이싱 경고 · `photosByScreenToday.planner / no-referer` · `todayByAudience`.
- 봇 UA 로 `/api/places/photo` 호출 시 photos todayCount 불변(테스트).
- tsc · eslint · vitest · next build 통과. PR 본문에 ④ 결과(예/아니오·근거).

## 하지 말 것
- COURSE_ALGO_VERSION 올리기 · 특정 호텔 추천 · 하루/월 한도 숫자(limit·freeLimit·페이싱 공식) 변경 · 비밀값·환경변수·`.github/workflows/claude.yml` 변경
