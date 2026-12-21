import { describe, expect, it } from "vitest";
import { hasTicketLink, plannerTicketLinkUrl, ticketLinkUrl } from "./ticketAffiliate";
import type { TpEnv } from "./lodgingAffiliate";

const env: TpEnv = {
  marker: "765548",
  trs: "563085",
  campaign: { agoda: "", trip: "", booking: "", rakuten: "", klook: "137" },
  program: { agoda: "", trip: "", booking: "", rakuten: "", klook: "4110" },
};

describe("ticketAffiliate", () => {
  it("입장권이 있는 종류만 링크 대상", () => {
    expect(hasTicketLink({ category: "전망대", name: "후쿠오카 타워" })).toBe(true);
    expect(hasTicketLink({ category: "테마파크", name: "x" })).toBe(true);
    expect(hasTicketLink({ category: "수족관", name: "x" })).toBe(true);
    expect(hasTicketLink({ category: "관광지", name: "국립중앙박물관" })).toBe(true);
    expect(hasTicketLink({ category: "음식점", name: "이치란" })).toBe(false);
    expect(hasTicketLink({ category: "공원", name: "오호리 공원" })).toBe(false);
  });
  it("부분 지점(조망·골목·입구)은 본 사원 이름이 들어 있어도 링크 제외, 본 사원은 유지 (2026-12-05)", () => {
    const t = (name: string) => hasTicketLink({ category: "관광지", name }, "방콕");
    expect(t("왓아룬 조망 골목(골목뷰)")).toBe(false);
    expect(t("왓 포 동쪽 입구")).toBe(false);
    expect(t("아룬 사원(왓 아룬)")).toBe(true);
    expect(t("왓 포")).toBe(true);
    expect(plannerTicketLinkUrl({ category: "관광지", name: "왓아룬 조망 골목(골목뷰)" }, "방콕", env)).toBeNull();
  });
  it("해외 코스는 대표 유료 명소·박물원·호핑/크루즈도 대상", () => {
    const t = (name: string, region: string, category = "관광지") => hasTicketLink({ category, name }, region);
    expect(t("방콕 왕궁", "방콕")).toBe(true);
    expect(t("왓 포", "방콕")).toBe(true);
    expect(t("아룬 사원(왓 아룬)", "방콕")).toBe(true);
    expect(t("바나 힐", "다낭")).toBe(true);
    expect(t("국립고궁박물원", "타이베이")).toBe(true);
    expect(t("빅토리아 피크", "홍콩")).toBe(true);
    expect(t("오사카 성", "오사카")).toBe(true);
    expect(t("탕롱 수상인형극장", "하노이")).toBe(true);
    expect(t("세부호핑 더마크크루즈", "세부")).toBe(true);
    expect(t("오설록 티 뮤지엄", "도쿄")).toBe(true);
  });
  it("분류 기타의 호핑·크루즈 업체는 입장권 링크 제외(2026-11-30)", () => {
    expect(hasTicketLink({ category: "기타", name: "세부호핑 더마크크루즈" }, "세부")).toBe(false);
    expect(hasTicketLink({ category: "기타", name: "Cebu Island Hopping Cruise" }, "세부")).toBe(false);
    expect(hasTicketLink({ category: "관광지", name: "세부호핑 더마크크루즈" }, "세부")).toBe(true);
  });
  it("해외 일반 명소는 false 유지", () => {
    expect(hasTicketLink({ category: "관광지", name: "왓 사켓 사원" }, "방콕")).toBe(false);
    expect(hasTicketLink({ category: "시장", name: "짜뚜짝 시장" }, "방콕")).toBe(false);
    expect(hasTicketLink({ category: "해변", name: "미케 비치" }, "다낭")).toBe(false);
  });
  it("국내 코스는 기존 결과 유지", () => {
    expect(hasTicketLink({ category: "관광지", name: "오설록 티 뮤지엄" }, "제주")).toBe(false);
    expect(hasTicketLink({ category: "관광지", name: "국립고궁박물원" }, "서울")).toBe(false);
    expect(hasTicketLink({ category: "관광지", name: "감천문화마을" }, "부산")).toBe(false);
    expect(hasTicketLink({ category: "테마파크", name: "경주월드" }, "경주")).toBe(true);
    expect(hasTicketLink({ category: "관광지", name: "오사카 성" })).toBe(false);
  });
  it("무료 전망대는 카테고리가 전망대여도 제외", () => {
    expect(hasTicketLink({ category: "전망대", name: "도쿄도청 북쪽 전망대" }, "도쿄")).toBe(false);
    expect(hasTicketLink({ category: "전망대", name: "도쿄 도청 남쪽 전망대" }, "도쿄")).toBe(false);
    expect(hasTicketLink({ category: "전망대", name: "하카타 포트 타워" }, "후쿠오카")).toBe(false);
    expect(hasTicketLink({ category: "전망대", name: "도쿄 스카이트리" }, "도쿄")).toBe(true);
    expect(hasTicketLink({ category: "전망대", name: "후쿠오카 타워" }, "후쿠오카")).toBe(true);
    expect(hasTicketLink({ category: "관광지", name: "오사카 성" }, "오사카")).toBe(true);
    expect(hasTicketLink({ category: "관광지", name: "빅토리아 피크" }, "홍콩")).toBe(true);
  });
  it("이름 없는 일반 뷰포인트는 전망대여도 제외, 대표 유료 전망대는 유지", () => {
    expect(hasTicketLink({ category: "전망대", name: "퍼블릭 뷰포인트" }, "방콕")).toBe(false);
    expect(hasTicketLink({ category: "전망대", name: "Public Viewpoint" }, "방콕")).toBe(false);
    expect(hasTicketLink({ category: "전망대", name: "도쿄 스카이트리 전망대" }, "도쿄")).toBe(true);
    expect(hasTicketLink({ category: "전망대", name: "타이베이101 전망대" }, "타이베이")).toBe(true);
    expect(hasTicketLink({ category: "전망대", name: "우메다 스카이 빌딩 공중정원 전망대" }, "오사카")).toBe(true);
    expect(hasTicketLink({ category: "전망대", name: "쓰텐카쿠 전망대" }, "오사카")).toBe(true);
    expect(hasTicketLink({ category: "전망대", name: "삿포로 TV 타워" }, "삿포로")).toBe(true);
    expect(plannerTicketLinkUrl({ category: "전망대", name: "퍼블릭 뷰포인트" }, "방콕", env)).toBeNull();
  });
  it("Klook 검색 결과로 가는 tp.media 추적 링크", () => {
    const u = new URL(ticketLinkUrl({ name: "후쿠오카 타워" }, "후쿠오카", env) as string);
    expect(u.searchParams.get("campaign_id")).toBe("137");
    expect(u.searchParams.get("p")).toBe("4110");
    expect(u.searchParams.get("sub_id")).toBe("tradule_후쿠오카_ticket");
    expect(u.searchParams.get("u")).toBe(`https://www.klook.com/ko/search/result/?query=${encodeURIComponent("후쿠오카 타워")}`);
  });
  it("campaign 이 없으면 null", () => {
    expect(ticketLinkUrl({ name: "x" }, "r", { ...env, campaign: { ...env.campaign, klook: "" } })).toBeNull();
  });
});

describe("plannerTicketLinkUrl (계획 화면)", () => {
  it("스카이트리 표시 · 도쿄도청·일반 식당·region 없음 미표시", () => {
    expect(plannerTicketLinkUrl({ category: "전망대", name: "도쿄 스카이트리" }, "도쿄", env)).toContain("klook.com");
    expect(plannerTicketLinkUrl({ category: "전망대", name: "도쿄도청 북쪽 전망대" }, "도쿄", env)).toBeNull();
    expect(plannerTicketLinkUrl({ category: "음식점", name: "이치란" }, "도쿄", env)).toBeNull();
    expect(plannerTicketLinkUrl({ category: "전망대", name: "도쿄 스카이트리" }, undefined, env)).toBeNull();
    expect(plannerTicketLinkUrl({ category: "전망대", name: "도쿄 스카이트리" }, "", env)).toBeNull();
  });
  it("sub_id 는 코스 페이지와 구분되고 코스 페이지 URL 은 그대로", () => {
    const spot = { category: "전망대", name: "도쿄 스카이트리" };
    const course = new URL(ticketLinkUrl(spot, "도쿄", env) as string);
    const planner = new URL(plannerTicketLinkUrl(spot, "도쿄", env) as string);
    expect(course.searchParams.get("sub_id")).toBe("tradule_도쿄_ticket");
    expect(planner.searchParams.get("sub_id")).toBe("tradule_도쿄_ticket_planner");
    expect(planner.searchParams.get("u")).toBe(course.searchParams.get("u"));
  });
});
