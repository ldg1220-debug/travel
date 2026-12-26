# [Cowork 지시서] 삿포로만 대표 명소 사전이 없음 — 오도리 공원 빠짐. 사전 추가 + 기본 풀에 있는 명소는 이름 검색 생략(호출 절감)

작성: 2026-12-26 · Cowork 자동 검증 · 이슈 #826

## 0-1. 근거 (2026-12-26 20시 KST 실측)
- `REQUIRED_LANDMARK_NAMES` 에 색인 코스 13개 지역 중 삿포로만 없다. `/api/health` → `landmarksByRegion["삿포로/3박4일"]` = dictSize 0, namedFound 0.
- 운영 `/course/삿포로/3박4일` 에 오도리 공원·스스키노가 없고 시내에서 차로 42분인 시라이토 폭포가 들어가 있다.
- text-pro 이번 달 3608/5000(72%), 워밍 몫 부족 → 사전을 늘리면서 Google 호출은 늘지 않게 ②를 같이 한다.

## 1. 할 것
① 삿포로 사전: 오도리 공원, 삿포로 TV 타워, 삿포로 시계탑, 스스키노, 니조 시장, 삿포로 맥주 박물관 (6개 이하, 1번 오도리 공원). 별칭은 `LANDMARK_ALIASES`. 부분 지점은 `isNamePartOnly` 규칙으로 제외 확인.
② `fetchLandmarkCandidates`: 기본 풀에 `matchesLandmarkName` 으로 맞는 장소가 있으면 `searchRank: i` 로 쓰고 이름 검색 생략. 로그·`namedFound`/`namedFailed` 유지(reason `ok(base)`). PR 본문에 지역별 생략 수 근거.
③ vitest: 삿포로 별칭 매칭, 기본 풀 생략/비생략, `landmarkKoreanName("삿포로","Odori Park")`.

## 2. 확인할 것 (병합·다음 워밍 후)
- `landmarksByRegion["삿포로/3박4일"].dictSize` ≥ 5, `namedFound` ≥ 3.
- 운영 `/course/삿포로/3박4일` 에 오도리 공원, 홈·/discover 삿포로 카드 대표 표기가 한글.
- 다른 12개 지역 `namedFound` 가 줄지 않음. `maps.text-pro.todayBySource.warm` 이 늘지 않음.
- tsc · eslint · vitest · next build 통과.

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기, 특정 호텔 추천, 워밍 횟수·몫·색인 코스 수·지역 상한 변경, 새 검색어 종류·더 비싼 SKU, 비밀값·환경변수, `.github/workflows/claude.yml` 수정.
