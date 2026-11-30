# [Cowork 지시서] 코스 → 계획 화면에서 "입장권 확인" 링크가 사라짐 — 계획 화면 장소 상세에도 같은 규칙으로 표시

이슈: #503

## 0. 먼저
- 이 이슈 본문 전체를 `docs/work-orders/2026-11-30_planner-ticket-link.md` 로 저장한다. 완료된 지시서는 오래된 것부터 지워 10개를 유지한다. 본 작업과 같은 PR.
- tsc · eslint · vitest · next build 통과 후 PR. PR 본문은 작업 보고 형식(docs/cowork-rules.md 규칙 4).

## 0-1. 근거 (2026-11-30 10시 KST 실측)
- `/course/도쿄/2박3일` 에는 "도쿄 스카이트리" 옆 **입장권 확인** 링크 1개(tp.media · campaign 137 · sub_id `tradule_도쿄_ticket`)가 있다.
- 같은 페이지 "이 코스로 내 일정 만들기"(`/api/content/course-open?region=도쿄&days=3`) → `/planner/{token}` 계획 화면에는 같은 "도쿄 스카이트리"가 1일차에 있지만 **입장권 링크 0개** (eSIM Airalo·Yesim, 숙소 보기만 있음).
- health 7일: 코스 CTA(`course_page_cta_click`) 6회 → 사람들이 실제로 머무는 곳은 계획 화면. `ticket_click` 7일 2회는 전부 surface `course`, planner 0.
- DIRECTION.md 현재 단계 과제 "제휴 동선 — 코스 페이지·**계획 화면**에서 숙소/입장권/eSIM 링크가 자연스러운 위치에 보이는지, 클릭 이벤트가 빠짐없이 남는지".

## 1. 할 것
1. 계획 화면(PlannerBoard 의 장소 카드 또는 장소 상세 `PlaceDetailOverlay` 중 자리가 자연스러운 한 곳)에 코스 페이지와 **같은 판정·같은 URL** 로 "입장권 확인" 링크를 붙인다.
   - 판정은 `src/lib/ticketAffiliate.ts` 의 `hasTicketLink(spot, region)` / `ticketLinkUrl` 를 그대로 재사용(규칙 복제 금지). 무료 전망대 제외(도쿄도청·하카타 포트 타워)도 그대로 적용된다.
   - region 은 계획의 도시명(코스 페이지와 같은 값, 예 "도쿄")을 쓴다. 도시를 모르면 링크를 붙이지 않는다.
   - sub_id 는 계획 화면 구분이 되도록 `tradule_{region}_ticket_planner` 처럼 접미사를 붙이거나, `ticketLinkUrl` 에 선택 인자 하나만 추가해 구분한다(기존 코스 페이지 URL 은 바뀌지 않게).
   - 제휴 고지 1줄("일부 링크는 제휴 링크…")이 이미 화면에 있으면 중복해서 넣지 않는다.
2. 클릭 시 `ticket_click` 이벤트를 surface `"planner"` 로 남긴다 { provider: "klook", region, spot }. health `affiliateClicks.bySurface` 에 planner 로 합산되는지 확인.
3. 뷰어(공유·콘텐츠 계획)와 내 계획 둘 다 보이게. 편집 UI·드래그 동작은 건드리지 않는다.
4. 단위 테스트: 계획 장소 → 링크 표시 여부(스카이트리 표시 · 도쿄도청 북쪽 전망대 미표시 · 일반 식당 미표시 · region 없음 미표시), sub_id 가 코스 페이지와 구분되는지.

## 2. 확인할 것
- `/course/도쿄/2박3일` → "이 코스로 내 일정 만들기" → 계획 화면에서 "도쿄 스카이트리"에 입장권 확인 링크 1개, "도쿄도청 북쪽 전망대"에는 없음.
- `/course/오사카/2박3일` 계획 화면: 오사카 성 등 코스 페이지에 링크가 있던 명소에 같은 링크.
- 국내(`/course/제주/2박3일`) 계획 화면: 코스 페이지와 같은 판정(박물관 등 해당 종류만).
- 코스 페이지 기존 입장권 링크 URL·개수 그대로(도쿄 1 · 후쿠오카 1 · 오사카 5 · 방콕 3 · 홍콩 3).
- `/api/health` ok=true · 경고 0 · courseBuild.currentVersion 52 · 색인 12/12 fresh.

## 3. 하지 말 것
- COURSE_ALGO_VERSION 올리기 금지 · 특정 호텔/상품 추천 금지(Klook **검색 결과** 페이지로만).
- 새 유료 API·Places 호출 추가 금지, 코스 구성 변경 금지, 큰 디자인 변경 금지.
- 비밀값·환경변수·결제 설정, `.github/workflows/claude.yml`, DB 스키마 변경 금지. 사용자 저장 계획 데이터 변경 금지.
