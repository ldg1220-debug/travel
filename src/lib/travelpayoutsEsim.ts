/**
 * 트래블페이아웃(Travelpayouts) eSIM 제휴 링크 — 작업지시서(2026-08-26,
 * "검색 카테고리 분류 개선 + 트래블페이아웃 제휴 링크 형식") A장. 대시보드
 * 링크 생성기로 직접 만들어 확보한 값만 쓴다(추측 금지 — 트립닷컴 keyword
 * 파라미터 때의 실수를 반복하지 않는다).
 *
 * 링크 템플릿: https://tp.media/r?campaign_id={C}&marker=765548&p={P}&
 * sub_id={PLACEMENT}&trs=563085&u={ENCODED_URL}
 *   - marker(계정)·trs(프로젝트 트래픽 소스)는 전 프로그램 공통.
 *   - campaign_id/p는 프로그램별 고유값.
 *   - sub_id는 자유 지정 — 이 앱에서는 배치 식별자로 쓴다(호출부에서 전달).
 *   - u는 실제로 임의 목적지 URL을 받는다(실측 확인, 오사카 Klook 도시
 *     페이지로 직접 생성해 검증됨). 여기서는 각 서비스의 공식 홈페이지, 또는
 *     6개국 고정 표(countryPages)의 "실제 200 확인된" 나라 페이지만 쓴다.
 *     확인 안 된 슬러그는 지어 붙이지 않고 홈페이지로 폴백한다.
 */
import { regionHierarchy } from "@/lib/discoverData";

const TP_MARKER = "765548";
const TP_TRS = "563085";

interface EsimProviderDef {
  key: "airalo" | "yesim";
  label: string;
  brand: string;
  /** 참고용 요율 표기 — 링크 자체에는 안 들어간다. */
  rateLabel: string;
  campaignId: string;
  p: string;
  /** 목적지 홈페이지 — 나라 페이지가 없거나 미확인일 때의 폴백. */
  homepage: string;
  /** 나라 → eSIM 상품 페이지(같은 도메인). 실제 200·나라 페이지로 확인된 것만 넣는다. */
  countryPages: Record<string, string>;
}

/** eSIM 상품 페이지를 지원하는 나라 6개(고정) — 코스 지역 → 나라 변환의 결과값. */
export const ESIM_COUNTRIES = ["일본", "베트남", "태국", "홍콩", "대만", "필리핀"] as const;
export type EsimCountry = (typeof ESIM_COUNTRIES)[number];

// 홍콩은 지역 트리에서 "중국" 아래 도시라 도시명으로 먼저 잡는다.
const CITY_OVERRIDE: Record<string, EsimCountry> = { 홍콩: "홍콩" };

let cityCountryCache: Map<string, string> | null = null;
function cityCountryMap(): Map<string, string> {
  if (cityCountryCache) return cityCountryCache;
  const m = new Map<string, string>();
  for (const cont of regionHierarchy("overseas")) {
    for (const country of cont.children) {
      m.set(country.label, country.label);
      for (const city of country.children) m.set(city.label, country.label);
    }
  }
  return (cityCountryCache = m);
}

/** 코스 지역(도시 또는 나라 이름) → eSIM 6개국 중 하나. 표에 없거나 모르면 null(폴백). */
export function esimCountryOf(region: string | null | undefined): EsimCountry | null {
  if (!region) return null;
  const c = CITY_OVERRIDE[region] ?? cityCountryMap().get(region);
  return c && (ESIM_COUNTRIES as readonly string[]).includes(c) ? (c as EsimCountry) : null;
}

const ESIM_PROVIDERS: EsimProviderDef[] = [
  // airalo.com 그대로 두면 됨 — 작업지시서(2026-08-26, "지역 페이지 본체
  // 설계") 1항이 end-to-end로 확인: 방문 시 /ko로 자동 전환됨.
  { key: "airalo", label: "Airalo", brand: "#182233", rateLabel: "eSIM 12%", campaignId: "541", p: "8310", homepage: "https://www.airalo.com/",
    // 2026-12-09 실측: japan-esim 만 200(나라 상품 페이지). 나머지 5개국은 확인 시점에 Cloudflare 429 로 막혀 미확인 → 넣지 않음(첫 화면 폴백).
    countryPages: { 일본: "https://www.airalo.com/japan-esim" } },
  // ⚠️ yesim.app이 아니라 yesim.tech/ko/ — 이전 버전은 WebSearch로 찾은
  // yesim.app을 썼는데, 작업지시서가 실제로 클릭까지 해서(end-to-end)
  // yesim.app은 영어/USD로 열리고, 트래블페이아웃에 제휴 등록된 도메인은
  // yesim.tech라는 걸 확인했다 — 등록 도메인이 아닌 곳으로 보내면
  // 어트리뷰션이 깨질 수 있다는 지적. yesim.tech의 hreflang="ko"가
  // yesim.app을 가리키는 것도 확인했지만(다른 도메인이라 그것도 안 씀)
  // 그 이유로 yesim.tech/ko/(같은 도메인의 한국어 경로, 한국어·추적
  // 파라미터 정상 부착 확인됨)를 쓴다.
  { key: "yesim", label: "Yesim", brand: "#00795f", rateLabel: "eSIM 최대 18%", campaignId: "224", p: "5998", homepage: "https://yesim.tech/ko/",
    countryPages: {
      일본: "https://yesim.tech/ko/country/japan/",
      베트남: "https://yesim.tech/ko/country/vietnam/",
      태국: "https://yesim.tech/ko/country/thailand/",
      홍콩: "https://yesim.tech/ko/country/hong-kong/",
      대만: "https://yesim.tech/ko/country/taiwan/",
      필리핀: "https://yesim.tech/ko/country/philippines/",
    } },
];

export interface EsimLink {
  key: "airalo" | "yesim";
  label: string;
  brand: string;
  rateLabel: string;
  url: string;
}

/** `subId`는 클릭 배치 식별자(예: "course_esim") — 트래블페이아웃 리포트와 자체 계측(logLodgingCtaEvent)을 대조할 때 쓴다. */
export function esimAffiliateLinks(subId: string, region?: string | null): EsimLink[] {
  const country = esimCountryOf(region);
  return ESIM_PROVIDERS.map(({ campaignId, p, homepage, countryPages, ...rest }) => ({
    ...rest,
    url: `https://tp.media/r?campaign_id=${campaignId}&marker=${TP_MARKER}&p=${p}&sub_id=${encodeURIComponent(subId)}&trs=${TP_TRS}&u=${encodeURIComponent((country && countryPages[country]) || homepage)}`,
  }));
}

/** 코스 페이지 eSIM 링크의 sub_id — 숙소(`tradule_{지역}_0`)·입장권(`tradule_{지역}_ticket`)과 같은 형식으로 지역을 남긴다. */
export function courseEsimSubId(region: string): string {
  return `tradule_${region}_esim`;
}
