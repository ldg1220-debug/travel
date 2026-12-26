# [Cowork 지시서] 제주 식당 "코렌 비비큐 바 명단" 그대로 — #829 바로잡기가 저장된 한글 표기에는 안 걸림

작성: 2026-12-27 · Cowork 자동 검증

## 근거
- PR #829 배포 뒤에도 `/course/제주/2박3일` 1일차 3번째 식당이 "코렌 비비큐 바 명단". 원래 이름이 영문(`Koren bbq bar MYEONDAN`)이라 `stripNameTail` 바로잡기에 안 걸리고, 화면 이름은 저장된 한글 표기(place_display_names)에서 온다.

## 할 것
1. `src/lib/placeDisplayName.ts`: `fixKoreanName(name)` export.
2. `src/lib/server/placeDisplayNames.ts` `displaySpot`: `formatted` 에 `fixKoreanName` 적용(표시 전용, DB 불변).
3. vitest: `displaySpot({ name: "Koren bbq bar MYEONDAN" }, "코렌 비비큐 바 명단")` → "명단 바베큐바", originalName 원문.

## 확인
- tsc · eslint · vitest · next build.
- 배포 뒤 `curl -s "https://www.tradule.co.kr/course/%EC%A0%9C%EC%A3%BC/2%EB%B0%953%EC%9D%BC" | grep -c "코렌 비비큐"` → 0, `grep -c "명단 바베큐바"` ≥ 1.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기, 특정 호텔·식당 추천 문구, DB 직접 수정, LLM·Google 호출 증가, 비밀값·claude.yml 수정.
