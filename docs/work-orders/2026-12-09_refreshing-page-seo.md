# [Cowork 지시서] 저장본 만료된 색인 코스 페이지의 제목·설명·빵부스러기 유지 (후쿠오카·홍콩)

작성: 2026-12-09 · Cowork 자동 검증 · 이슈 #657

## 요약
- 색인 코스가 저장본 만료로 "새로 고치는 중" 화면(200)을 내는 동안 `<title>`·description 이 일반 문구로 바뀌고 JSON-LD 가 없다.
- `generateMetadata` 의 `refreshing` 분기: 제목 `{지역} {N박M일} 코스 — … | 트레쥴`(`title.absolute`), 설명은 지역·일수 + `REQUIRED_LANDMARK_NAMES` 로 한 문장. canonical 유지, noindex 금지.
- 본문 `<h1>` 유지 + BreadcrumbList JSON-LD 를 정상 페이지와 같게 추가.
- 테스트: `page.test.ts` refreshing 테스트를 새 제목·설명·BreadcrumbList 기대값으로.

## 확인
- refreshing 인 코스 페이지의 title·description·BreadcrumbList, robots noindex 없음.
- 정상 코스 페이지(제주 2박3일) 변화 없음. health text-pro `todayCount ≤ todayLimit`.

## 하지 말 것
- COURSE_ALGO_VERSION, 호텔 추천, noindex·상태 코드 변경, 워밍·한도·TTL 변경, 새 유료 호출, Google 콘텐츠 별도 보관, 비밀값·claude.yml·Vercel 설정.
