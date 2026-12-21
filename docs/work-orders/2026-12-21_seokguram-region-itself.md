# [Cowork 지시서] 경주 코스에 석굴암이 빠짐 — 이름 끝 "(경주)" 때문에 지역 자체로 오인, 소재지 괄호 표기는 거르지 않기

이슈 #773 · 작성: 2026-12-21 · Cowork 자동 검증

## 근거
`/course/경주/2박3일` 에 석굴암 없음. health `namedFailed` = `filtered(region-itself:대한불교조계종 석굴암(경주)/buddhist_temple)`.
원인: `areaNameVariants` 가 괄호 안 "경주" 를 따로 떼어 지역명과 비교 → `isRegionItself` 가 장소 전체를 버림.

## 할 것
1. `isRegionItself`: 괄호 안이 지역명과 정확히 같고 괄호 밖이 지역명이 아닌 구체적 이름이면 지역 자체 아님. `(Cebu Island)` 처럼 접미사 붙은 것·행정구역 타입·괄호 밖이 지역명이면 지금처럼 거름. `nativeName` 도 동일.
2. 표시 단계에서 "대한불교조계종 석굴암(경주)" → "석굴암" (`cleanDisplayName`).
3. 테스트: 석굴암(경주) 통과, 세부 섬 (Cebu Island)·세부·경주시·경주(Gyeongju)·locality 거름, 표시 이름 "석굴암".

## 하지 말 것
COURSE_ALGO_VERSION 올리기, 저장본 삭제·재생성, 새 Google·LLM 호출, 행정구역 타입 규칙 완화, 비밀값·`.github/workflows/claude.yml` 변경.
