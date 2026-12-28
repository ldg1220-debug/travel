"use client";

import { useMemo, useRef, useState } from "react";
import { Search, Loader2 } from "lucide-react";
import { trackFeatureEvent, type FeatureEventSurface } from "@/lib/trackFeatureEvent";
import { liveCategoryBucket } from "@/lib/liveCategoryBucket";
import { classifySearchResponse, limitedSearchMessage, OVERSEAS_FOUND_NOTICE, SEARCH_RETRY_MESSAGE } from "@/lib/placeSearchNotice";
import { SEARCH_BUTTON_CLASS, SEARCH_INPUT_TEXT_CLASS, searchHint, isSubmitKey, isSubmittableQuery, SearchSubmitGate, submitKey, suggestPlaceSearches } from "@/lib/placeSearchSubmit";
import { useRecentSearches } from "@/lib/useRecentSearches";
import type { Place, Region } from "@/lib/types";

interface PlacesSearchInputProps {
  region: Region;
  onSelect: (place: Place) => void;
  /** 지정하면 국내 모드에서 해외 도시 이름(예: 삿포로)을 해외로 다시 찾아 주고, 그 결과를 고르면 계획 region 을 바꾼다(작업지시서 2026-12-13). */
  onRegionChange?: (region: Region) => void;
  /** Which page embeds this box — defaults to "planner" since that's where it originated; CourseClient passes "course". */
  surface?: FeatureEventSurface;
  /**
   * 목록(제안·결과·안내)의 최대 높이 클래스. 지도 위에 얹힌 검색창은 지도 영역 안에서 끝나도록 줄여 넘치면 목록 안에서 스크롤한다
   * (작업지시서 2026-12-27 후속: 모바일 지도 최소 높이 260px − 위 여백 12px − 입력줄 약 44px − 간격 4px − 아래 "인기 스팟" 버튼 자리 약 50px ≈ 150px → 9rem).
   */
  listMaxClass?: string;
}

/**
 * The map's quick "장소 검색" box — routes through the same `/api/places/search`
 * endpoint (Google Places / Kakao Local + landmark-radius "X 근처 Y" parsing)
 * that 여행 계획짜기(discover)'s search uses, instead of Google's raw
 * Autocomplete Suggestion API. Autocomplete only ever prefix-matches a real
 * place's own name, so "카이유칸 근처 맛집" returned nothing — this box now
 * behaves identically to discover's search for that kind of query.
 *
 * 작업지시서 2026-12-27 — 검색은 엔터·검색 버튼을 눌렀을 때만 부른다(치는 도중 자동 검색 없음).
 * 치는 동안에는 최근 검색어·명소 사전 이름만 무료로 제안한다(네트워크 0회).
 */
export function PlacesSearchInput({ region, onSelect, onRegionChange, surface = "planner", listMaxClass = "max-h-72" }: PlacesSearchInputProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [overseasFound, setOverseasFound] = useState(false);
  const [limitedMessage, setLimitedMessage] = useState<string | null>(null);
  /** 결과가 어떤 검색(지역+검색어)의 것인지 — 입력이 이와 달라지면 이전 결과를 새 검색어의 결과처럼 보이지 않게 한다. */
  const [shownKey, setShownKey] = useState<string | null>(null);

  const gateRef = useRef(new SearchSubmitGate());
  const { recent } = useRecentSearches();

  const trimmedQuery = query.trim();
  const currentKey = submitKey(region, trimmedQuery);
  const resultsAreCurrent = shownKey === currentKey;
  const visibleResults = trimmedQuery && resultsAreCurrent ? results : [];
  const showLoading = loading && trimmedQuery.length > 0;
  const canSubmit = isSubmittableQuery(trimmedQuery);
  const suggestions = useMemo(
    () =>
      suggestPlaceSearches(
        trimmedQuery,
        region,
        recent.filter((r) => (r.scope === "domestic") === (region === "domestic")).map((r) => r.q),
      ),
    [trimmedQuery, region, recent],
  );

  const hint = resultsAreCurrent ? null : searchHint(trimmedQuery, suggestions.length > 0);

  const submit = async (text: string) => {
    const q = text.trim();
    if (!isSubmittableQuery(q)) return;
    const key = submitKey(region, q);
    setOpen(true);
    {
      const out = await gateRef.current.submit(key, async () => {
        setLoading(true);
        try {
          const url = `/api/places/search?region=${region}&q=${encodeURIComponent(q)}${onRegionChange && region === "domestic" ? "&overseasFallback=1" : ""}`;
          const res = await fetch(url);
          const data = (await res.json()) as { places?: Place[]; limited?: boolean; quotaResetAt?: string; overseasFallback?: boolean; source?: string };
          const kind = classifySearchResponse({ ok: res.ok, source: data.source, limited: data.limited, places: data.places });
          const failed = kind === "failed";
          const limited = kind === "limited";
          const places = kind === "ok" ? (data.places ?? []) : [];
          return { value: { places, data, limited, failed }, outcome: limited || failed ? ("retry" as const) : ("done" as const) };
        } catch {
          return { value: null, outcome: "retry" as const };
        }
      });
      if (out.status !== "ok") return; // 같은 검색이 이미 나갔거나(skipped), 더 새 검색에 밀린 응답(stale — 로딩은 새 검색이 끈다)
      setLoading(false);
      setShownKey(key);
      if (!out.value) {
        setResults([]);
        setOverseasFound(false);
        setLimitedMessage(SEARCH_RETRY_MESSAGE);
        return;
      }
      const { places, data, limited, failed } = out.value;
      if (failed) {
        setResults([]);
        setOverseasFound(false);
        setLimitedMessage(SEARCH_RETRY_MESSAGE);
        return;
      }
      setResults(places);
      setOverseasFound(Boolean(data.overseasFallback) && places.length > 0);
      setLimitedMessage(limited ? limitedSearchMessage(data.quotaResetAt) : null);
      trackFeatureEvent("place_search", surface, { query: q.slice(0, 80), region, resultCount: places.length, empty: places.length === 0 });
    }
  };

  const handleSelect = (place: Place) => {
    // 해외로 다시 찾은 결과를 고르면 계획을 해외로 바꾼다(지도도 구글 지도로 바뀐다).
    if (overseasFound && region !== "international") onRegionChange?.("international");
    onSelect(place);
    setQuery("");
    setResults([]);
    setShownKey(null);
    setOverseasFound(false);
    gateRef.current.reset();
    setLoading(false);
    setOpen(false);
  };

  return (
    <div className="relative">
      <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 pl-3">
        <Search size={14} className="shrink-0 text-slate-500" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (isSubmitKey(e)) {
              e.preventDefault();
              void submit(query);
            }
          }}
          onFocus={() => setOpen(true)}
          enterKeyHint="search"
          placeholder="장소 검색… (예: 카이유칸 근처 맛집)"
          className={`min-w-0 flex-1 bg-transparent py-2 outline-none placeholder:text-slate-400 ${SEARCH_INPUT_TEXT_CLASS}`}
        />
        {showLoading && <Loader2 size={14} className="shrink-0 animate-spin text-slate-500" />}
        <button
          type="button"
          aria-label="장소 검색"
          disabled={!canSubmit}
          onClick={() => void submit(query)}
          className={SEARCH_BUTTON_CLASS}
        >
          검색
        </button>
      </div>

      {open && !showLoading && suggestions.length > 0 && !resultsAreCurrent && (
        <div className={`absolute inset-x-0 top-full z-30 mt-1 ${listMaxClass} overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg`}>
          {suggestions.map((sg) => (
            <button
              key={`${sg.kind}-${sg.searchText}`}
              type="button"
              onClick={() => {
                setQuery(sg.searchText);
                void submit(sg.searchText);
              }}
              className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50"
            >
              <span className="min-w-0 flex-1 truncate">{sg.label}</span>
              <span className="shrink-0 text-[10.5px] text-slate-400">{sg.kind === "recent" ? "최근" : "명소"}</span>
            </button>
          ))}
          {hint && <p className="sticky bottom-0 border-t border-slate-100 bg-white px-3 py-1.5 text-[11.5px] text-slate-600">{hint}</p>}
        </div>
      )}

      {open && visibleResults.length > 0 && (
        <div className={`absolute inset-x-0 top-full z-30 mt-1 ${listMaxClass} overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg`}>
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

      {open && !showLoading && hint && suggestions.length === 0 && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[12px] text-slate-500 shadow-lg">
          {hint}
        </div>
      )}

      {open && !showLoading && trimmedQuery && resultsAreCurrent && visibleResults.length === 0 && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[12px] text-slate-500 shadow-lg">
          {limitedMessage ?? "검색 결과가 없어요."}
        </div>
      )}
    </div>
  );
}
