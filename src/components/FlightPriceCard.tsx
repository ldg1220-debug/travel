"use client";

import { useEffect, useMemo, useState } from "react";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import type { FlightCard } from "@/lib/server/flightPrices";
import { flightCityFor, flightOriginFor } from "@/lib/flightCodes";
import { buildFlightLink } from "@/lib/flightLinks";
import { isFlightDateInRange, isRealIsoDate, planFlightDates } from "@/lib/flightDates";
import { todayISODate } from "@/lib/timeline";
import { useItineraryStore } from "@/store/itineraryStore";

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const won = (n: number) => `${n.toLocaleString("ko-KR")}원~`;
const routeLabel = (t: number) => (t === 0 ? "직항" : `경유 ${t}회`);

type Picked = { key: string; card: FlightCard | null } | null;

/** 이 기기에서 가장 최근에 만든/연 계획의 날짜(기존 스토어 값만 읽는다, 새 저장 없음). */
function useRecentPlanDates(enabled: boolean): { depart: string; ret: string } | null {
  const items = useItineraryStore((s) => s.items);
  const savedPlans = useItineraryStore((s) => s.savedPlans);
  const draft = useItineraryStore((s) => s.draft);
  return useMemo(() => {
    if (!enabled) return null;
    const today = todayISODate();
    const live = planFlightDates(items, today);
    if (live) return live;
    const others = [...savedPlans, ...(draft ? [draft] : [])].sort((a, b) => b.savedAt - a.savedAt);
    for (const p of others) {
      const d = planFlightDates(p.items, today);
      if (d) return d;
    }
    return null;
  }, [enabled, items, savedPlans, draft]);
}

/**
 * 항공권 칸 — 가는 날·오는 날을 골라 Trip.com 검색으로 넘어간다. 코스 페이지·계획 화면 공용.
 * 가격 줄: 날짜 안 고름 = "최근 검색된 최저가(그 날짜는 예시)", 고름 = 그 날짜 최저가(참고) 또는 "참고 가격 없음".
 * `defaultDepart`/`defaultReturn` 은 계획 화면이 넘기는 계획 날짜, 코스 페이지는 최근 계획 날짜를 스토어에서 읽는다.
 */
export function FlightPriceCard({
  card,
  region,
  days,
  surface,
  defaultDepart,
  defaultReturn,
  className = "mt-6 border-t border-slate-100 pt-4 dark:border-slate-800",
}: {
  card: FlightCard | null;
  region: string;
  days?: number;
  surface: "course" | "planner";
  defaultDepart?: string | null;
  defaultReturn?: string | null;
  className?: string;
}) {
  const city = flightCityFor(region);
  const recent = useRecentPlanDates(surface === "course");
  const initDepart = surface === "planner" ? defaultDepart ?? "" : recent?.depart ?? "";
  const initReturn = surface === "planner" ? defaultReturn ?? "" : recent?.ret ?? "";
  // 사용자가 직접 고르기 전(null)에는 계획 날짜(바뀌면 따라감)를 그대로 보인다.
  const [editedDepart, setDepart] = useState<string | null>(null);
  const [editedRet, setRet] = useState<string | null>(null);
  const [oneWay, setOneWay] = useState(false);
  const [picked, setPicked] = useState<Picked>(null);
  const depart = editedDepart ?? initDepart;
  const ret = editedRet ?? initReturn;

  const today = todayISODate();
  const departOk = isRealIsoDate(depart) && isFlightDateInRange(depart, today);
  const retOk = !oneWay && isRealIsoDate(ret) && isFlightDateInRange(ret, today) && ret >= depart;
  const hasDates = departOk;
  const returnDate = hasDates && retOk ? ret : null;
  const queryKey = hasDates ? `${depart}|${returnDate ?? ""}` : "";

  useEffect(() => {
    if (!queryKey || !city) return;
    let alive = true;
    const [d, r] = queryKey.split("|");
    const qs = new URLSearchParams({ city: region, depart: d });
    if (r) qs.set("return", r);
    fetch(`/api/flights/lowest?${qs.toString()}`)
      .then((res) => (res.ok ? res.json() : { card: null }))
      .then((j: { card: FlightCard | null }) => alive && setPicked({ key: queryKey, card: j.card ?? null }))
      .catch(() => alive && setPicked({ key: queryKey, card: null }));
    return () => {
      alive = false;
    };
  }, [queryKey, region, city]);

  const link = useMemo(() => {
    if (!city) return null;
    const origin = flightOriginFor(city);
    return buildFlightLink({
      originCode: origin.code,
      destCode: city.code,
      departDate: hasDates ? depart : "",
      returnDate,
      subId: `tradule_flight_${surface}_${region}`,
    });
  }, [city, hasDates, depart, returnDate, surface, region]);

  if (!city || !link) return null;
  const fromLabel = flightOriginFor(city).label;

  let priceLine: React.ReactNode;
  if (!hasDates) {
    priceLine = card ? (
      <>
        최근 검색된 최저가 <strong className="text-slate-900 dark:text-slate-100">{won(card.price)}</strong> ({md(card.departDate)} 출발 기준 · {routeLabel(card.transfers)}) · {fromLabel} → {region} {card.returnDate ? "왕복" : "편도"}
      </>
    ) : (
      <>날짜를 고르면 그 날짜로 검색해요</>
    );
  } else if (picked?.key !== queryKey) {
    priceLine = <>고른 날짜 가격 확인 중…</>;
  } else if (picked.card) {
    priceLine = (
      <>
        고른 날짜 최저가(참고) <strong className="text-slate-900 dark:text-slate-100">{won(picked.card.price)}</strong> · {md(picked.card.departDate)}
        {picked.card.returnDate ? `~${md(picked.card.returnDate)}` : ""} · {routeLabel(picked.card.transfers)}
      </>
    );
  } else {
    priceLine = <>이 날짜 참고 가격 없음 — 검색에서 확인</>;
  }

  const inputCls = "min-h-11 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[15px] text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100";
  return (
    <section aria-label="항공권 검색" className={className}>
      <p className="mb-1 text-[13px] font-semibold text-slate-700 dark:text-slate-200">항공권</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-[13px] text-slate-500">
          가는 날
          <input
            type="date"
            className={inputCls}
            value={depart}
            min={today}
            onChange={(e) => {
              setDepart(e.target.value);
              if (ret && e.target.value && ret < e.target.value) setRet(e.target.value);
            }}
          />
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-[13px] text-slate-500">
          오는 날
          <input
            type="date"
            className={`${inputCls} disabled:opacity-40`}
            value={oneWay ? "" : ret}
            min={depart && depart > today ? depart : today}
            disabled={oneWay}
            onChange={(e) => {
              setRet(e.target.value);
            }}
          />
        </label>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <label className="flex min-h-11 shrink-0 items-center gap-2 text-[14px] text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={oneWay}
            onChange={(e) => {
              setOneWay(e.target.checked);
            }}
          />
          편도
        </label>
        <a
          href={link.url}
          target="_blank"
          rel="sponsored nofollow noreferrer"
          onClick={() => trackFeatureEvent("flight_click", surface, { provider: link.provider, region, days: days ?? null, hasDates })}
          className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-full border border-brand-700/40 bg-white px-4 text-[14px] font-semibold text-brand-700 hover:bg-slate-50 dark:bg-slate-900"
        >
          항공권 검색
        </a>
      </div>
      <p className="mt-1 min-h-[34px] text-[12.5px] leading-snug text-slate-600 dark:text-slate-300">{priceLine}</p>
      <p className="min-h-[30px] text-[12px] leading-snug text-slate-500">참고 가격 · 실제 가격은 예매 화면에서 확인 · 제휴 링크로 수수료가 지급될 수 있어요.</p>
    </section>
  );
}
