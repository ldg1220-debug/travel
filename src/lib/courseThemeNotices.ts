// AI 코스 새 테마(테마파크·호캉스)의 고정 칸·안내 문구 — 서버(courseRecommend.ts)와 클라이언트(CourseClient.tsx)가 같이 쓴다. 특정 가게·호텔 이름을 넣지 않는다.

/** 테마파크 — 점심은 검색하지 않고 파크 안에서 먹는 고정 칸. */
export const THEMEPARK_LUNCH_NOTE = "파크 안에서 점심을 드세요";
/** 호캉스 — 15시 체크인·휴식 고정 칸. */
export const HOCANCE_REST_NOTE = "체크인 · 숙소에서 휴식";
/** 반경 안에 하루 코스로 갈 테마파크가 없을 때. */
export const THEMEPARK_NONE_NOTICE = "이 지역 근처엔 하루 코스로 갈 테마파크가 없어요. 다른 테마를 골라 보세요.";
/** 호캉스 — 숙소 기준점이 없을 때. */
export const HOCANCE_NO_ANCHOR_NOTICE = "숙소를 고르면 그 근처로 다시 짜드려요";
