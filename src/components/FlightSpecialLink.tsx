"use client";

import { isTripComAffiliateUrl } from "@/lib/tripComAffiliate";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";

export function FlightSpecialLink({ url, city }: { url: string; city: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="sponsored nofollow noopener noreferrer"
      onClick={() => trackFeatureEvent("flight_click", "course", { provider: url.includes("tp.media") || isTripComAffiliateUrl(url) ? "trip" : "aviasales", region: city, list: true })}
      className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-brand-700/40 px-3 text-[12px] font-semibold text-brand-700 hover:bg-slate-50 dark:text-brand-400"
    >
      항공권 검색
    </a>
  );
}
