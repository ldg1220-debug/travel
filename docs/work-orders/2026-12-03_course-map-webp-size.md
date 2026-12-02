# [Cowork 지시서] 코스 지도 1080폭 WebP 크기 줄이기 (#592 후속, 이슈 #594)

작성: 2026-12-03 · Cowork 자동 검증

## 근거
- 1080폭 WebP 가 12개 색인 코스 중 7곳에서 60KB 초과(도쿄 107.7KB). 640폭은 모두 51KB 이하.
- 코스 페이지 srcSet 640w·1080w → 화면배율 2·3 휴대폰이 1080w 를 LCP 로 받는다.

## 할 것
1. 1080폭 WebP 를 12개 코스 모두 ≤ 60KB (글자·번호 판독 유지). 품질·effort 조정 또는 828w 추가.
2. 기존 `fmt=webp&w=1080` 주소는 CDN 30일 캐시 — 출력이 바뀌면 새 주소(`q=`)로. `COURSE_ALGO_VERSION`·코스 `v` 불변.
3. 테스트: 허용 폭·품질 파싱, 허용 밖은 PNG.
4. PR 본문에 변환 전후 크기 표.

## 확인할 것
- 12개 코스 페이지 srcSet 최대 폭 주소 → image/webp, ≤ 60KB, 두 번째 요청 x-vercel-cache: HIT.
- health `maps.static.count` 반복 요청 시 불변 · health ok · 코스 페이지 12개 200 · 파라미터 없는 PNG 주소 정상.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기, 특정 호텔 추천, 워밍·색인 코스 수·Static Maps 요청 크기/scale 증가, 비밀값·환경변수·`.github/workflows/claude.yml` 변경.
