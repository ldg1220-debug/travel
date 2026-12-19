/**
 * 항공권 최저가(참고) — 도시 → 공항/도시 코드 표(작업지시서 2026-12-01). 공항 없는 곳(경주 등)은 넣지 않는다 → 칸 숨김.
 * 국내(제주·부산)는 김포(GMP) 출발, 해외는 인천(ICN) 출발.
 */
export interface FlightCity {
  /** Aviasales 조회에 쓰는 도착 코드(도시 코드). */
  code: string;
  /** 특가 응답의 도착 코드가 이 도시인지 판정할 때 쓰는 코드들(도시 코드 + 공항 코드). */
  aliases: string[];
  domestic: boolean;
}

export const FLIGHT_CITIES: Readonly<Record<string, FlightCity>> = {
  도쿄: { code: "TYO", aliases: ["TYO", "NRT", "HND"], domestic: false },
  오사카: { code: "OSA", aliases: ["OSA", "KIX", "ITM"], domestic: false },
  후쿠오카: { code: "FUK", aliases: ["FUK"], domestic: false },
  방콕: { code: "BKK", aliases: ["BKK", "DMK"], domestic: false },
  다낭: { code: "DAD", aliases: ["DAD"], domestic: false },
  하노이: { code: "HAN", aliases: ["HAN"], domestic: false },
  타이베이: { code: "TPE", aliases: ["TPE", "TSA"], domestic: false },
  홍콩: { code: "HKG", aliases: ["HKG"], domestic: false },
  삿포로: { code: "SPK", aliases: ["SPK", "CTS"], domestic: false },
  세부: { code: "CEB", aliases: ["CEB"], domestic: false },
  제주: { code: "CJU", aliases: ["CJU"], domestic: true },
  부산: { code: "PUS", aliases: ["PUS"], domestic: true },
};

export const ORIGIN_INTERNATIONAL = { code: "ICN", label: "인천" } as const;
export const ORIGIN_DOMESTIC = { code: "GMP", label: "김포" } as const;

export function flightCityFor(city: string | null | undefined): FlightCity | null {
  return city ? FLIGHT_CITIES[city.trim()] ?? null : null;
}

export function flightOriginFor(c: FlightCity): { code: string; label: string } {
  return c.domestic ? ORIGIN_DOMESTIC : ORIGIN_INTERNATIONAL;
}

/** 응답의 도착 코드 → 도시 이름(없으면 null). */
export function cityByFlightCode(code: string | null | undefined): string | null {
  const up = (code ?? "").toUpperCase();
  if (!up) return null;
  for (const [name, c] of Object.entries(FLIGHT_CITIES)) if (c.aliases.includes(up)) return name;
  return null;
}
