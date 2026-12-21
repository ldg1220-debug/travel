# [Cowork 지시서] 코스 장소 이름 3곳 — '퍼 삭 하노이'(실제는 하노이 책거리)·앞 한자·'l 제주도 서귀포' 꼬리를 LLM 없이 규칙으로 정리

작성: 2026-12-21 · Cowork 자동 검증 · 이슈 #761

## 근거
LLM 크레딧이 없어 한글 표기 생성이 멈춰 있다. 아래 3건은 LLM 없이 규칙·사전만으로 고친다.

| 코스 | 지금 화면 | 원인 |
|---|---|---|
| 하노이 3박4일 3일차 14번 | `퍼 삭 하노이` (관광지) | Phố Sách = 책 거리(쌀국수 아님). 한글이 이미 있어 `KNOWN_KOREAN_NAMES` 를 안 탄다 |
| 타이베이 2박3일 7번 | `忠誠號蚵仔煎 충성호 굴전` | `stripCjkTail` 은 한글 뒤 한자만 뗀다 |
| 제주 2박3일 11번 | `오후의 어부(The Afternoon Fisherman) l 제주도 서귀포` | 구분자 소문자 `l` 을 `stripNameSeparator` 가 모른다 |

추가: `courseSpotCategory` 가 "퍼 삭 하노이"·"Pho Sach Ha Noi" 를 "음식점"으로 돌려준다(2026-12-02 오류).

## 할 것
1. `src/lib/placeDisplayName.ts`: 잘못된 음역 사전("퍼 삭 하노이"→"하노이 책거리", displaySpot·applyDisplayNamesToStops 모두 적용, 원문은 originalName), `Phố Sách Hà Nội`·`Pho Sach Ha Noi` 를 KNOWN_KOREAN_NAMES 에 추가, 한글 앞 한자·가나 떼기(공백 뒤 한글, 남는 한글 2글자 이상일 때만), 구분자 `l`·`I`(양옆 공백 + 뒤 조각이 전부 GENERIC_TERMS·DOMESTIC_PLACES 일 때만).
2. `src/lib/server/courseSpotCategory.ts`: `NAME_FOOD` 에서 "퍼 삭"·"Pho Sach" 제외.
3. 테스트: 기대값 `하노이 책거리`·`충성호 굴전`·`오후의 어부`; 그대로여야 하는 이름 `HanCook 한국식당`·`SKY100 홍콩 전망대`·`카페 Onion`·`鄰聖苑`·`豚キホーテ (Donki)`·`아룬 사원(왓 아룬)`; `courseSpotCategory.test.ts` "퍼 삭 하노이" → 관광지; `courseBrief.test.ts` ensureDayMeals 예시를 `퍼 틴` 으로.

## 배포 뒤 확인
- `/course/하노이/3박4일` 에 "하노이 책거리"(관광지), "퍼 삭" 0회
- `/course/타이베이/2박3일` 에 "충성호 굴전", "忠誠號" 0회
- `/course/제주/2박3일` 에 "오후의 어부", "Afternoon Fisherman" 0회
- 다른 색인 코스 10개의 장소 이름은 그대로

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기, 특정 호텔 추천, 새 Google·LLM 호출, 저장본 수정(표시 단계에서만 정리), `Koren bbq bar MYEONDAN` 추측 표기, 비밀값·환경변수·`.github/workflows/claude.yml` 변경.
