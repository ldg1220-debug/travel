작성: 2026-12-01 · Cowork (동근님 요청: "메인화면에 이 사진없는것 좀 어떻게 처리를 해봐" — 홍콩·세부 카드)

# 홈 "인기 여행 코스" 홍콩·세부 카드 사진 없음 — 위키미디어 실사진 추가 (못 구하면 빈칸 대신 같은 높이 대체 칸)

## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-01_hk-cebu-cover.md` 로 **전문 그대로** 저장한다. 완료 지시서는 오래된 것부터 지워 10개 유지. 본 작업과 같은 PR.

## 0-1. 근거
- 홈 PC 화면(동근님 스크린샷): 12개 카드 중 **홍콩 2박3일·세부 3박4일** 만 사진이 없어 카드 높이가 1/3 로 줄고 격자에 큰 빈 공간이 생김.
- 원인: `src/lib/courseCoverPhotos.ts` 에 세부·홍콩 항목 없음("사진을 못 구한 도시"). `scripts/fetch-course-cover-photos.mjs` 의 조건(JPEG · 가로 ≥1600 · 가로/세로 ≥1.4 · CC0/PD/CC BY/CC BY-SA)에서 후보가 안 나왔던 것으로 보임.
- 코스 페이지 커버는 이제 `public/course-covers/strips/*.webp`(1600×480, PR #555)를 쓰므로 두 도시는 strips 도 필요.

## 1. 할 것
1. `scripts/fetch-course-cover-photos.mjs` 로 세부·홍콩 후보를 다시 찾는다. 검색어를 넓힌다(예 홍콩: "Hong Kong skyline", "Victoria Harbour", "Hong Kong Island night", "Tsim Sha Tsui"; 세부: "Cebu City", "Magellan's Cross", "Basilica Minore del Santo Niño", "Cebu skyline", "Kawasan Falls", "Moalboal", "Oslob"). 필요하면 조건을 **가로 ≥1200 · 비율 ≥1.3** 까지만 완화(라이선스 조건은 그대로, NC/ND 금지).
2. 사람이 봐도 그 도시인 줄 알 사진으로 고른다(흐린 사진·사람 얼굴 클로즈업·워터마크·글자 많은 사진 제외). 비교 시트를 열어 직접 확인한다.
3. `public/course-covers/photos/{hongkong,cebu}.webp`(1600×900, 120KB 이하) 와 `scripts/make-course-cover-strips.mjs` 로 `strips/` 도 만든다. `courseCoverPhotos.ts` 에 출처(credit·license·sourceUrl·spot) 추가, 파일 상단 "세부·홍콩 없음" 주석 갱신.
4. **그래도 한 도시라도 못 구하면**: 홈 카드에서 사진 자리를 비우지 말고 **같은 aspect-video 높이의 대체 칸**(연한 단색/그라데이션 배경 + 도시 이름 큰 글씨, 이미지 요청 없음)을 보여 카드 높이를 맞춘다. AI 일러스트·다른 도시 사진으로 대체 금지. 이 대체 칸은 사진이 있는 도시엔 나오지 않게.
5. 테스트: 12개 색인 도시 모두 `courseCoverPhoto()` 결과가 있거나(사진) 대체 칸을 그리는지, 라이선스가 ALLOWED_COVER_LICENSES 에 맞는지.

## 2. 확인할 것
- 배포 후 홈(PC 1200px·휴대폰 390px) "인기 여행 코스" 12개 카드 높이가 모두 같고 홍콩·세부에 사진(또는 대체 칸)이 보임. 사진 출처 표기 보임.
- `/course/홍콩/2박3일`·`/course/세부/3박4일` 위쪽 커버 띠가 보이고 찌그러지지 않음.
- 다른 10개 도시 사진은 그대로.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지. 특정 호텔 추천 금지.
- 비밀값·환경변수·`.github/workflows/claude.yml` 변경 금지. Google Places 사진 등 유료 API 로 사진 가져오기 금지.
- 저작권이 불분명한 사진(출처·라이선스 확인 안 되는 것) 사용 금지.
