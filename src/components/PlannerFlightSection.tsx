"use client";

import { useEffect, useState } from "react";
import { FlightPriceCard } from "@/components/FlightPriceCard";
import { isOverseasPlanCity } from "@/components/PlannerEsimSection";
import { flightCityFor } from "@/lib/flightCodes";
import type { FlightCard } from "@/lib/server/flightPrices";

/** 계획 화면 — 해외·공항 있는 도시만 가격 요약을 1회 받아 같은 카드를 보인다. 데이터 없으면 아무것도 안 그린다. */
export function PlannerFlightSection({ city }: { city: string | null | undefined }) {
  const eligible = !!city && isOverseasPlanCity(city) && !!flightCityFor(city);
  const [state, setState] = useState<{ city: string; card: FlightCard | null } | null>(null);
  useEffect(() => {
    if (!eligible || !city) return;
    let alive = true;
    fetch(`/api/flights/lowest?city=${encodeURIComponent(city)}`)
      .then((r) => (r.ok ? r.json() : { card: null }))
      .then((j: { card: FlightCard | null }) => alive && setState({ city, card: j.card ?? null }))
      .catch(() => alive && setState({ city, card: null }));
    return () => {
      alive = false;
    };
  }, [eligible, city]);
  if (!eligible || !city || state?.city !== city || !state.card) return null;
  return (
    <div className="px-4 pb-1 pt-1">
      <FlightPriceCard card={state.card} region={city} surface="planner" className="rounded-2xl border border-slate-100 px-4 py-3 dark:border-slate-800" />
    </div>
  );
}
