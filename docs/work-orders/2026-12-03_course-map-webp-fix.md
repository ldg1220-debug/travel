# [Cowork 지시서] 코스 지도 WebP 변환이 운영에서 매번 실패 — no-store PNG 163KB·조회마다 Static Maps 호출 (#591 후속)

아래 작업 지시서대로 작업하고 PR을 열어 주세요.

작성: 2026-12-03 · Cowork 자동 검증

## 0. 먼저
- 이 본문 전체를 `docs/work-orders/2026-12-03_course-map-webp-fix.md` 로 저장한다(요약 말고 본문 그대로). 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR 에 넣는다.

## 0-1. 근거 (2026-12-03 04시대 KST, #591 `84bea41` 배포 직후 실측)
- 코스 페이지 HTML 은 지시서대로 `/api/content/course-map?…&fmt=webp&w=640|1080` 직접 주소 ✅ (`/_next/image` 0건).
- 그러나 운영에서 **WebP 변환이 매번 실패**해 대체 경로로 떨어진다:
  - `…오사카&days=3&v=ef2d5eb4f9&fmt=webp&w=1080` 4번 연속(1080·640 각 2회) 모두 `content-type: image/png` · `cache-control: no-store` · `x-vercel-cache: MISS` · 163,531바이트 · 응답 시작 0.5~1.8초.
  - 즉 `await import("sharp")` 또는 변환이 Vercel 함수에서 실패(catch 경로). 로컬 테스트는 sharp 를 목(mock)으로 통과했을 가능성.
- 결과: (1) 지도 LCP 이미지가 **캐시 0 + 163KB PNG** 로 #590 이전보다 나빠짐, (2) 코스 페이지 조회마다 **Static Maps 호출 1회** — 위 4번 요청만으로 health `maps.static.count` 37 → 42.
- 파라미터 없는 PNG 주소는 두 번째부터 `x-vercel-cache: HIT` 정상.

## 1. 할 것
1. **먼저 안전장치**: WebP 변환 실패 시 PNG 를 no-store 로 직접 내리지 말고, 파라미터 없는 기존 PNG 주소(같은 region·days·v·day)로 `307` 리다이렉트(짧은 캐시, 예: `s-maxage=300`)한다. 실패가 계속돼도 Static Maps 를 조회마다 부르지 않게.
2. **원인 수정**: Vercel 함수 번들에 sharp 리눅스 바이너리(`@img/sharp-linux-x64`, `@img/sharp-libvips-linux-x64`)가 들어가는지 확인하고, 빠졌으면 `next.config.ts` 의 `outputFileTracingIncludes`(해당 라우트) 또는 `serverExternalPackages` 등 이 Next 버전 문서(`node_modules/next/dist/docs/`) 기준 방법으로 포함시킨다. catch 로그에 에러 메시지(`err.message`)가 남는지 확인.
3. 단위 테스트: sharp import/변환이 throw 하면 307 + 원본 PNG 주소 Location, Static Maps 렌더가 그 요청에서 다시 일어나지 않는 쪽으로(가능한 범위).
4. PR 본문에 원인(무엇이 실패했는지)을 한 줄로 적는다. 원인을 확정 못 하면 "추정" 으로 표시.

## 2. 확인할 것
- 배포 뒤 `https://www.tradule.co.kr/api/content/course-map?region=%EC%98%A4%EC%82%AC%EC%B9%B4&days=3&v=ef2d5eb4f9&fmt=webp&w=1080` → `content-type: image/webp`, 두 번째 요청 `x-vercel-cache: HIT`, ≤ 60KB.
- 같은 주소 w=640 도 동일.
- 연속 요청 시 health `maps.static.count` 가 늘지 않음.
- 파라미터 없는 PNG·health ok=true·코스 페이지 12개 200 유지.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지
- 특정 호텔 추천 금지
- 워밍 횟수·색인 코스 수 늘리기, 새 유료 API, Blob 저장 재도입 금지
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지
- `/_next/image` 로 되돌리기는 1·2 가 모두 불가능할 때만, 이유를 PR 에 적고
