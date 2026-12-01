import { NextResponse } from "next/server";
import { getFlightCard } from "@/lib/server/flightPrices";
import { flightCityFor } from "@/lib/flightCodes";

/** 항공권 최저가(참고) 요약 — 토큰은 서버에서만 쓰고 가격 요약만 돌려준다. 응답 6시간 캐시. 데이터 없으면 card: null. */
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const CACHE = "public, s-maxage=21600, stale-while-revalidate=3600";

export async function GET(req: Request) {
  const city = new URL(req.url).searchParams.get("city")?.trim() ?? "";
  if (!flightCityFor(city)) return NextResponse.json({ card: null }, { headers: { "cache-control": CACHE } });
  const card = await getFlightCard(city, "planner").catch(() => null);
  return NextResponse.json({ card }, { headers: { "cache-control": card ? CACHE : "public, s-maxage=300" } });
}
