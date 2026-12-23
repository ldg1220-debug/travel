# 작업 지시서 — 지난 저장본 안내에서 '오늘 안에 갱신' 약속 빼기 (이슈 #802)

작성: 2026-12-23 · Cowork 자동 검증

## 근거 (2026-12-23 20시 KST 실측)
- `/api/health` 경고 "색인 코스 저장본 없음: 도쿄/3, 삿포로/4". 워밍은 하루 1회(`0 8 * * *`), 오늘 몫은 소진.
- `/course/도쿄/2박3일` 등 저장본 페이지에 "오늘 안에 최신 정보로 갱신될 예정이에요." 가 보임 → 사실과 다른 약속.
- 위치: `src/app/(app)/course/[region]/[days]/page.tsx` `loaded.stale` 안내.

## 할 것
1. 안내 문구에서 시점 약속을 뺀다(문장은 재량, 갱신 시점 약속 금지).
2. 같은 류 문구가 다른 화면에 있으면 같이 고친다(`grep -rn "오늘 안에\|갱신될 예정" src`).
3. 다시 약속으로 돌아가지 않게 테스트 1개 추가.

## 확인
- 배포 뒤 `curl -s https://www.tradule.co.kr/course/%EB%8F%84%EC%BF%84/2%EB%B0%953%EC%9D%BC | grep -c "오늘 안에"` → 0
- tsc · eslint · vitest · next build 통과.

## 하지 말 것
- `COURSE_ALGO_VERSION` 올리기 금지. 워밍 몫·지역 상한·크론 일정 변경 금지(#702).
- 특정 호텔 추천 금지. 비밀값·환경변수·`.github/workflows/claude.yml` 건드리지 않기.
