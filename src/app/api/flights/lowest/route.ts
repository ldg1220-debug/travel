import { NextResponse } from "next/server";
import { getFlightCard } from "@/lib/server/flightPrices";
import { flightCityFor } from "@/lib/flightCodes";
import { parseFlightDates } from "@/lib/flightDates";
import { todayISODate } from "@/lib/timeline";

/** 항공권 최저가(참고) 요약 — 토큰은 서버에서만 쓰고 가격 요약만 돌려준다. 응답 6시간 캐시. 데이터 없으면 card: null.
 *  선택 파라미터 depart·return(YYYY-MM-DD, 오늘~1년 안)이 있으면 그 날짜의 최저가. 잘못된 날짜는 card: null. */
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const CACHE = "public, s-maxage=21600, stale-while-revalidate=3600";

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const city = sp.get("city")?.trim() ?? "";
  if (!flightCityFor(city)) return NextResponse.json({ card: null }, { headers: { "cache-control": CACHE } });
  const dates = parseFlightDates(sp.get("depart"), sp.get("return"), todayISODate());
  if (!dates.ok) return NextResponse.json({ card: null }, { status: 400, headers: { "cache-control": "no-store" } });
  const card = await getFlightCard(city, "planner", dates.depart ? { depart: dates.depart, ret: dates.ret } : null).catch(() => null);
  return NextResponse.json({ card }, { headers: { "cache-control": card ? CACHE : "public, s-maxage=300" } });
}
