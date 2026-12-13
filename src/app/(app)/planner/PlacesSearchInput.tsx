"use client";

import { useEffect, useRef, useState } from "react";
import { Search, Loader2 } from "lucide-react";
import { trackFeatureEvent, type FeatureEventSurface } from "@/lib/trackFeatureEvent";
import { liveCategoryBucket } from "@/lib/liveCategoryBucket";
import { limitedSearchMessage, OVERSEAS_FOUND_NOTICE } from "@/lib/placeSearchNotice";
import type { Place, Region } from "@/lib/types";

const DEBOUNCE_MS = 400;

interface PlacesSearchInputProps {
  region: Region;
  onSelect: (place: Place) => void;
  /** 지정하면 국내 모드에서 해외 도시 이름(예: 삿포로)을 해외로 다시 찾아 주고, 그 결과를 고르면 계획 region 을 바꾼다(작업지시서 2026-12-13). */
  onRegionChange?: (region: Region) => void;
  /** Which page embeds this box — defaults to "planner" since that's where it originated; CourseClient passes "course". */
  surface?: FeatureEventSurface;
}

/**
 * The map's quick "장소 검색" box — routes through the same `/api/places/search`
 * endpoint (Google Places / Kakao Local + landmark-radius "X 근처 Y" parsing)
 * that 여행 계획짜기(discover)'s search uses, instead of Google's raw
 * Autocomplete Suggestion API. Autocomplete only ever prefix-matches a real
 * place's own name, so "카이유칸 근처 맛집" returned nothing — this box now
 * behaves identically to discover's search for that kind of query.
 */
export function PlacesSearchInput({ region, onSelect, onRegionChange, surface = "planner" }: PlacesSearchInputProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [overseasFound, setOverseasFound] = useState(false);
  const [limitedMessage, setLimitedMessage] = useState<string | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);

  const trimmedQuery = query.trim();
  const visibleResults = trimmedQuery ? results : [];
  const showLoading = loading && trimmedQuery.length > 0;

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    // 두 글자 미만은 서버도 Google 을 부르지 않는다(placesSearchCache.MIN_SEARCH_QUERY_CHARS) — 요청 자체를 보내지 않는다.
    if ([...trimmedQuery.replace(/\s+/g, "")].length < 2) return;

    const thisRequestId = ++requestIdRef.current;

    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        const url = `/api/places/search?region=${region}&q=${encodeURIComponent(trimmedQuery)}${onRegionChange && region === "domestic" ? "&overseasFallback=1" : ""}`;
        const res = await fetch(url);
        const data = (await res.json()) as { places?: Place[]; limited?: boolean; quotaResetAt?: string; overseasFallback?: boolean };
        if (requestIdRef.current === thisRequestId) {
          const places = data.places ?? [];
          setResults(places);
          setOverseasFound(Boolean(data.overseasFallback) && places.length > 0);
          setLimitedMessage(data.limited && places.length === 0 ? limitedSearchMessage(data.quotaResetAt) : null);
          trackFeatureEvent("place_search", surface, { query: trimmedQuery.slice(0, 80), region, resultCount: places.length, empty: places.length === 0 });
        }
      } catch {
        if (requestIdRef.current === thisRequestId) {
          setResults([]);
          setOverseasFound(false);
          setLimitedMessage(null);
        }
      } finally {
        if (requestIdRef.current === thisRequestId) setLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [trimmedQuery, region, surface, onRegionChange]);

  const handleSelect = (place: Place) => {
    // 해외로 다시 찾은 결과를 고르면 계획을 해외로 바꾼다(지도도 구글 지도로 바뀐다).
    if (overseasFound && region !== "international") onRegionChange?.("international");
    onSelect(place);
    setQuery("");
    setResults([]);
    setOverseasFound(false);
    setOpen(false);
  };

  return (
    <div className="relative">
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
        <Search size={14} className="shrink-0 text-slate-500" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="장소 검색… (예: 카이유칸 근처 맛집)"
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-slate-400"
        />
        {showLoading && <Loader2 size={14} className="shrink-0 animate-spin text-slate-500" />}
      </div>

      {open && visibleResults.length > 0 && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
          {overseasFound && <p className="border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-600">{OVERSEAS_FOUND_NOTICE}</p>}
          {visibleResults.map((p) => (
            <button
              key={p.id}
              onClick={() => handleSelect(p)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] text-slate-700">{p.name}</p>
                {/* 평점만 있고 리뷰수·카테고리가 없으면 "★4.7짜리 이름 모를
                    카페"가 "★4.5 해유관"보다 위에 보여도 구분이 안 된다
                    (작업지시서 2026-09-09 "계획 탭 지도에서 장소 정보가
                    좌표만 나옵니다" §4) — 카테고리를 같이 보여준다. */}
                <p className="truncate text-[10.5px] text-slate-500">{liveCategoryBucket(p.category)}</p>
              </div>
              {p.rating != null && (
                <span className="shrink-0 text-right text-[11px] tabular-nums text-slate-500">
                  <span className="block">★{p.rating.toFixed(1)}</span>
                  {p.reviewCount != null && <span className="block text-[10px]">{p.reviewCount.toLocaleString()}</span>}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {open && !showLoading && trimmedQuery && visibleResults.length === 0 && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[12px] text-slate-500 shadow-lg">
          {limitedMessage ?? "검색 결과가 없어요."}
        </div>
      )}
    </div>
  );
}
