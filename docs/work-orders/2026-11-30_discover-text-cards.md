@claude 아래 작업 지시서대로 작업하고 PR을 열어 주세요.

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-11-30_discover-text-cards.md` 로 **그대로** 저장한다(요약 말고 본문 전체). 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(`docs/cowork-rules.md` 규칙 4).
- 디자인 정리 ①의 나머지(#514 §1-2). #514 는 지난번 턴 한도에 걸렸으므로 **범위를 작게** 유지한다: 이번엔 "그림 대체 없애기"만. 명소 실사진 추가 수집은 하지 않는다.

## 0-1. 근거 (2026-11-30 20시대 KST 운영 `/discover`, PC 1280px)
- 화면의 이미지 19개 중 **5개가 카테고리 그림**(`public/discover/category/*.webp`) — 이번 실측 sight 1 · bar 1 · cafe 2 · food 1, 직전 실측 food 3 · sight 1 · shopping 1. 같은 그림이 여러 카드에 반복된다. 실사진(위키미디어) 카드는 3개.
- PR #515 로 도시 표지는 실사진이 됐다. 탐색 화면만 AI 그림과 실사진이 섞여 있다.
- 사용처: `src/app/(app)/discover/DiscoverClient.tsx`, `src/lib/illustrations.ts`(카테고리 대응), `src/lib/illustrations.test.ts`.

## 1. 할 것
1. `/discover` 카드에서 실사진이 없으면 **그림 영역 없이 글자 카드**로 보여준다(이름 · 지역 · 카테고리 칩). 카드 높이는 줄여도 된다. 그림·그라데이션·이모지로 사진 자리를 흉내 내지 않는다. 명소·업소 구분 없이 같은 규칙.
2. 실사진 카드의 출처 표기는 그대로 둔다.
3. 더 이상 안 쓰는 `public/discover/category/*.webp`(6장)와 `illustrations.ts` 의 카테고리 대응·테스트를 지운다(다른 곳에서 쓰면 남기고 보고). `courseCoverSrc()` 는 쓰는 곳이 있으면 남긴다.
4. 단위 테스트: 사진 없는 카드가 `<img>` 없이 글자 카드로 렌더, 사진 있는 카드는 사진 + 출처.

## 2. 확인할 것 (배포 후 Cowork 실측)
- `/discover`(PC·모바일): `discover/category` 이미지 0개, 같은 이미지 나란히 반복 0, 실사진 카드 출처 표기 유지.
- 레이아웃 밀림(CLS) 0.05 미만, 홈·`/discover` 200.
- `/api/health` ok=true · 경고 0 · `courseBuild.currentVersion` 52.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔 추천 금지.
- Google 장소 사진(Places Photos) 사용·추가 호출 금지, 새 유료 API 금지, AI 이미지 생성 금지.
- "트레쥴 큐레이션" 문구·추천 코스 카드 색·검색 버튼·탐색 하단 인기 코스 등은 ④ 지시서 범위 — 이번엔 손대지 않는다. 홈 히어로·레이아웃(②)도 금지.
- 코스 구성·명소 선정 로직, 지도 생성 변경 금지.
- 비밀값·환경변수·결제 설정, `.github/workflows/claude.yml`, DB 스키마 변경 금지.
