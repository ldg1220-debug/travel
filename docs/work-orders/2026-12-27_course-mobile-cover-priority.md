# 코스 페이지 휴대폰 LCP — 표지 사진 우선순위를 지도보다 낮추기

작성: 2026-12-27 · Cowork 자동 검증 (이슈 #834)


## 0. 먼저
- 이 본문을 `docs/work-orders/2026-12-27_course-mobile-cover-priority.md` 로 저장한다. 완료 지시서는 오래된 것부터 지워 10개 유지. 본 작업과 같은 PR.

## 0-1. 근거 (2026-12-27 08시 KST 실측)
- `/api/health` courseBuild.webVitals 오늘: LCP p75 **3800ms**(8건), 그중 지도(`data-lcp="map"`) p75 **3972ms**(7건). 쪼개 보면 loadDelay p75 1294ms · **load p75 1881ms** · TTFB p75 723ms. 7일 지도 LCP p75 5472ms(11건). (#816/#817 지도 high 적용 뒤에도 "좋음" 2500ms 넘음)
- 휴대폰(768px 미만)에서 HTML 에 **high 우선순위 이미지가 2개**: ① 지도 preload `fetchPriority="high" media="(max-width: 767px)"` ② 표지 사진 preload + `<img data-lcp="cover" fetchPriority="high">` (media 없음, sizes `(max-width: 1023px) 100vw, 720px`).
- 390px·3배 화면이면 표지는 `w=1200&q=60` = **104,043 바이트**, 지도(LCP)는 `w=828&q=30` = **18,718 바이트**. 지도 파일이 작은데 load p75 1.9초 → 느린 휴대폰 망에서 표지 다운로드와 대역을 나눠 쓰는 것으로 보인다. (표지 CDN HIT, 지도 HIT 0.65초 확인)
- 휴대폰에서 표지는 18:7 의 낮은 띠라 LCP 후보가 아니다(health byKind: 오늘 cover 1건뿐).

## 1. 할 것
1. 휴대폰(768px 미만)에서만 표지 사진 다운로드 우선순위를 지도보다 낮춘다. 예: 표지 `<img>` 는 `fetchPriority="auto"`(또는 low) + 데스크톱용 표지 preload 만 `media="(min-width: 768px)"` 로 high 유지. 방법은 Next 이 버전 문서(`node_modules/next/dist/docs/`) 확인 후 가장 단순한 것으로. 표지 lazy 로 바꾸지 않는다(첫 화면 안).
2. 768px 이상(데스크톱·태블릿)은 지금과 같게 유지(표지 high, 지도 low).
3. `CourseCover.tsx`·`page.tsx` 주석의 우선순위 설명을 새 규칙에 맞게 고친다.
4. vitest: 휴대폰용 표지가 high 가 아님 / 데스크톱 표지 preload 는 high + min-width media / 지도 휴대폰 preload high 그대로 — 를 검사.
5. 가능하면 Playwright 로 Pixel 5·느린 4G·CPU 4배 흉내 전/후 LCP 를 제주 2박3일·도쿄 2박3일에서 재고 PR 본문에 적는다.

## 2. 확인할 것
- 운영 `https://www.tradule.co.kr/course/제주/2박3일` HTML(휴대폰 UA): `fetchPriority="high"` 인 이미지 preload 는 지도(max-width:767px) 1개 + 표지는 `media="(min-width: 768px)"` 붙은 것만. 표지 `<img>` 에 `fetchPriority="high"` 없음.
- 데스크톱 화면 표지 사진 즉시 보임(빈칸·깜빡임 없음), CLS 그대로(p75 ≤ 0.01).
- 배포 다음 날 health webVitals 지도 LCP p75 가 오늘(3972ms)보다 낮아지는지(표본 적으면 참고만).

## 3. 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지. 특정 호텔 추천 금지.
- 지도 주소·크기·품질(q=30)·srcSet 변경 금지(Static Maps 재생성 = Google 호출 증가). 새 이미지 변형·크기 추가 금지.
- 표지 사진 비율·디자인·사진 교체 금지. 비밀값·환경변수·`.github/workflows/claude.yml` 수정 금지.
- 참고: 열린 PR #701(12-18 이후 멈춤)도 같은 파일을 건드린다 — #701 에 커밋하지 말고 main 기준으로 작업.


