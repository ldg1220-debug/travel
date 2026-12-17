# [Cowork 지시서] 전체 메뉴 UI 일관성 (이슈 #669)

원본 지시서·시안: `docs/design/2026-12-menu-ui/README.md` + 시안 4장.
홈의 Golden Hour 토큰(`gh-*`, `--sunset-gradient-strong`)을 탐색·계획·커뮤니티·MY·하단 탭바에 맞춘다.

## 단계(= 커밋 단위)
1. 공통 토큰(간격·모서리·그림자·포커스 링·컨트롤 높이) + 공통 컴포넌트(PageHeading·SearchField·FilterChip·Tabs·Card·EmptyState·Button 스타일)
2. 상단 헤더·하단 탭바 활성 메뉴 표시 통일(#663 pointer-events 수정 유지)
3. 탐색 `/discover` ("트레쥴이 골라둔 추천 장소"·번호 없음 유지)
4. 커뮤니티 `/feed`·`/community`
5. MY `/my` (로그인 전/후 구분, 가짜 값 금지)
6. 계획 `/planner` (껍데기만)
7. `docs/design/2026-12-golden-hour.md` 적용 범위 한 줄

## 하지 말 것
COURSE_ALGO_VERSION 변경, 특정 호텔 추천, 비밀값/환경변수/claude.yml, API·DB·로그인·저장·공유·좋아요·후기 게시·정렬/필터·이동 계산·trackFeatureEvent 변경, 시안 샘플 데이터 사용, 새 일러스트·글꼴·라이브러리, /course 변경.
