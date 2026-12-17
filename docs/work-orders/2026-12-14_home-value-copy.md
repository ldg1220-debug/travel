# 홈 소개·랜딩 카피 — '12개 도시' 숫자 대신 트레쥴만의 증거로 (이슈 #682)

작성: 2026-12-14 · 동근님 직접 요청. ⛔ 병합 보류 — 동근님이 홈 화면(모바일·PC)을 본 뒤 병합.

- 히어로 카피 2안(주안 main · 대안 alt, `HERO_COPY`) — 첫 문장에 서비스·방식·결과(일자별 동선·이동 시간).
- 통계 띠: "12 개 도시 큐레이션 코스" 제거 → 트레쥴 방식 3개(`HERO_METHOD_POINTS`). 인기 코스 리드는 가치 문장, 개수는 "전체 {n}개 코스 보기" 버튼만.
- 홈 후기: 작성자별 1건(`pickLatestFeedPosts`), 작성자 1명이면 제목 "여행 후기".
- 홈 metadata title/description 재작성(canonical·og:image·metadataBase 그대로). `/about` 첫 문단 보강.
- `home_hero_cta` 계측 유지, 새 이벤트 없음. CLS 최소 높이 클래스 그대로.
- 하지 말 것: 색인 코스·후기 데이터 변경, 디자인 토큰·레이아웃 개편, canonical·og:image·metadataBase·sitemap, 비밀값·vercel.json·claude.yml.
- 동근님 할 일: `/about` 운영자 칸 4개 입력 · 홈 후기 3건이 테스트 글이면 실제 후기 업로드 또는 "최신" 기준 결정.
