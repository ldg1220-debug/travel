# [Cowork 지시서] 홈 "최신 여행 후기" 64px 썸네일이 원본 사진(4장 약 1.0MB)을 그대로 받음 — 첫 화면 이미지 무게 줄이기

작성: 2026-12-07 · Cowork 자동 검증 · 이슈 #619

## 0-1. 근거 (2026-12-07 12시 KST 실측, Playwright Pixel 5 · 비로그인)
- 홈(`/`) 이미지 전송 합계 약 1,199KB, 그중 `LatestFeedSection`(`src/app/(app)/HomeClient.tsx`)의 `/api/blob/reviews/...` 원본 4장이 약 1,046KB (160·174·362·332KB).
- 화면에는 `h-16 w-16`(64px) 로만 보이는데 원본을 그대로 받고 `loading="lazy"` 도 없다.

## 1. 할 것
1. 64px 썸네일이 작은 크기를 받게 한다: (가) next/image + `images.localPatterns` 에 `/api/blob/reviews/**` 만 추가, `sizes="64px"`, 품질 60/75 중 기존 값. Hobby 이미지 최적화 한도 근거를 PR 본문에. (나) 이미 썸네일이 있으면 그것을 쓴다.
2. 원본을 계속 받는 경우라도 `loading="lazy"` · `decoding="async"`.
3. `/feed` 목록 카드에 같은 패턴이 있으면 같은 방식으로. 상세·라이트박스는 건드리지 않는다.
4. 테스트: 썸네일 src/props 가 원본 URL 그대로가 아님(또는 lazy)을 확인하는 단위 테스트 1개 이상.

## 2. 확인할 것
- 운영 홈 비로그인 모바일에서 "최신 여행 후기" 사진 4장 전송 합계 200KB 이하(지금 약 1,046KB).
- 홈 레이아웃·썸네일 모양(64px 둥근 사각) 변화 없음, 깨진 이미지 없음.
- tsc · eslint · vitest · next build 통과.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지. 특정 호텔 추천 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지. 유료 사용을 늘리는 변경 금지 — `localPatterns` 는 후기 사진 경로만.
- 사용자 데이터(올린 사진 원본) 변경·삭제 금지.
