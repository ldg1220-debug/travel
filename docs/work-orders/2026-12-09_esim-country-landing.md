# [Cowork 지시서] 해외 코스 eSIM 링크 — 코스 나라 eSIM 페이지로 바로 연결 (2026-12-09)

이슈 #647 본문 요약. 해외 코스 eSIM 링크(Airalo·Yesim)의 `u=` 가 나라와 무관하게 각 회사 첫 화면이던 것을,
코스 나라(일본·베트남·태국·홍콩·대만·필리핀 6개국 고정 표)의 eSIM 상품 페이지로 바꾼다.

## 할 것
1. `u=` 목적지를 나라 eSIM 페이지로. 같은 도메인만(Airalo `www.airalo.com`, Yesim `yesim.tech`, yesim.app 금지). 실제 200 확인된 주소만 표에 넣고, 미확인·표에 없는 나라는 첫 화면 폴백.
2. `marker=765548`·`trs`·`campaign_id`·`p`·`sub_id`(`tradule_{지역}_esim`)·`esim_click` 이벤트 유지.
3. 같은 함수를 쓰는 블로그·계획 화면도 나라를 알면 같은 표, 모르면 폴백.
4. 단위 테스트 `src/lib/travelpayoutsEsim.test.ts`.

## 확인할 것
- 운영 `/course/도쿄/2박3일`·`/course/방콕/3박4일`·`/course/세부/3박4일` 의 `u=` 와 추적 파라미터. 국내 코스엔 eSIM 링크 없음. tsc·eslint·vitest·next build.

## 하지 말 것
COURSE_ALGO_VERSION, 특정 호텔 추천, 비밀값·환경변수·claude.yml, 새 제휴사·외부 서비스, campaign_id/marker 변경, 미등록 도메인, eSIM 영역 위치·디자인 변경, 가격·할인 문구.
