# 코스 도시 표지 사진

`photos/{city}.webp` — 위키미디어 공용(Commons) **실사진**, 1600×900(16:9) WebP, 각 120KB 이하.
출처·저작자·라이선스는 `src/lib/courseCoverPhotos.ts` 에 있고, 홈·탐색 카드와 코스 페이지에 표기한다.
허용 라이선스: CC0 · Public domain · CC BY · CC BY-SA 만. 세부·홍콩은 기준에 맞는 사진이 없어 표지 없음.

다시 받기: `node scripts/fetch-course-cover-photos.mjs candidates` → 비교 시트를 눈으로 확인 → `... pick 도쿄=1 ...`
(sharp 가 필요하다. 없으면 `SHARP_DIR=<sharp 가 설치된 폴더>` 지정.)

홈 히어로(`public/brand/hero-*.webp`)·`public/discover/category/*.webp` 는 AI 일러스트로 남아 있다(후속 지시서에서 정리).
