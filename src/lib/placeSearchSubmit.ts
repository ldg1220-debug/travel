import { REQUIRED_LANDMARK_NAMES } from "@/lib/requiredLandmarkNames";
import type { Region } from "@/lib/types";

/**
 * 장소 검색창(계획 화면 지도 · 후기 작성)의 "제출할 때만 검색" 규칙 — 작업지시서 2026-12-27 §1-1·2.
 * 글자를 치는 동안에는 네트워크를 부르지 않고(무료 제안만), 엔터·검색 버튼을 눌렀을 때만 `/api/places/search` 를 부른다.
 */

/** 두 글자 미만은 서버도 Google 을 부르지 않는다(placesSearchCache.MIN_SEARCH_QUERY_CHARS) — 제출도 막는다. */
export function isSubmittableQuery(query: string): boolean {
  return [...query.replace(/\s+/g, "")].length >= 2;
}

/** 엔터로 제출할지 — 한글·일본어 조합 중의 엔터(글자 확정용)는 제출이 아니다. */
export function isSubmitKey(e: { key: string; nativeEvent?: { isComposing?: boolean }; isComposing?: boolean }): boolean {
  if (e.key !== "Enter") return false;
  return !(e.nativeEvent?.isComposing ?? e.isComposing ?? false);
}

/** 같은 검색어·같은 지역 키 — 공백·대소문자 차이는 같은 검색으로 본다. */
export function submitKey(region: Region, query: string): string {
  return `${region}|${query.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ")}`;
}

export type SubmitOutcome = "done" | "retry";
export type SubmitResult<T> = { status: "skipped" } | { status: "stale" } | { status: "ok"; value: T; outcome: SubmitOutcome };

/**
 * 제출 한 번당 요청 한 번을 보장하는 문지기.
 * - 같은 키를 이어서 다시 제출하면(검색 중 포함) 부르지 않는다("skipped").
 * - 실패했거나 한도로 막힌 검색(outcome "retry")은 다시 시도할 수 있다.
 * - 늦게 온 이전 응답은 "stale" 로 알려 새 결과를 덮지 못하게 한다.
 */
export class SearchSubmitGate {
  private lastKey: string | null = null;
  private seq = 0;

  /** 보관 중인 직전 제출을 잊는다 — 장소를 골라 입력칸을 비운 뒤 같은 검색을 다시 할 수 있게. */
  reset(): void {
    this.lastKey = null;
    this.seq++;
  }

  async submit<T>(key: string, run: () => Promise<{ value: T; outcome: SubmitOutcome }>): Promise<SubmitResult<T>> {
    if (this.lastKey === key) return { status: "skipped" };
    this.lastKey = key;
    const id = ++this.seq;
    let res: { value: T; outcome: SubmitOutcome };
    try {
      res = await run();
    } catch (err) {
      if (this.seq === id) this.lastKey = null;
      throw err;
    }
    if (this.seq !== id) return { status: "stale" };
    if (res.outcome === "retry") this.lastKey = null;
    return { status: "ok", value: res.value, outcome: res.outcome };
  }
}

export interface SearchSuggestion {
  /** 목록에 보이는 글자 */
  label: string;
  /** 제출할 검색어 — 명소는 도시 이름을 붙여 같은 이름의 다른 장소가 나오지 않게 한다. */
  searchText: string;
  kind: "recent" | "landmark";
}

const DOMESTIC_LANDMARK_CITIES = new Set(["경주", "제주", "부산"]);
const compact = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, "");

/** 치는 동안 보여 줄 무료 제안(네트워크 0회) — 최근 검색어 먼저, 그다음 우리 명소 사전 이름. 최대 `max` 개. */
export function suggestPlaceSearches(query: string, region: Region, recentQueries: readonly string[], max = 5): SearchSuggestion[] {
  const q = compact(query);
  if (!q) return [];
  const out: SearchSuggestion[] = [];
  const seen = new Set<string>();
  const push = (s: SearchSuggestion) => {
    const k = compact(s.searchText);
    if (k === q || seen.has(k) || out.length >= max) return; // 입력과 똑같으면 제안하지 않는다
    seen.add(k);
    out.push(s);
  };
  for (const r of recentQueries) if (compact(r).includes(q)) push({ label: r, searchText: r, kind: "recent" });
  for (const [city, names] of Object.entries(REQUIRED_LANDMARK_NAMES)) {
    if (DOMESTIC_LANDMARK_CITIES.has(city) !== (region === "domestic")) continue;
    for (const name of names) {
      const searchText = name.includes(city) ? name : `${city} ${name}`;
      if (compact(searchText).includes(q)) push({ label: searchText, searchText, kind: "landmark" });
    }
  }
  return out;
}

/** 검색 버튼 모양 — 배경색이 있어 처음 온 사람도 버튼으로 알아본다. 높이 44px(h-11). 계획 화면과 후기 작성 화면이 같이 쓴다. */
export const SEARCH_BUTTON_CLASS =
  "flex h-11 min-w-14 shrink-0 items-center justify-center rounded-xl bg-gh-plum px-3 text-[13px] font-bold text-white transition-opacity hover:opacity-90 disabled:bg-slate-200 disabled:text-slate-600";

/** 입력칸 글자 크기 — 아이폰은 16px 보다 작은 입력칸을 누르면 화면을 확대하므로 휴대폰에서는 16px. */
export const SEARCH_INPUT_TEXT_CLASS = "text-[16px] md:text-[13px]";

/** 검색 전 안내 한 줄 — 제안이 떠 있어도 항상 보인다(검색은 버튼·엔터로만 나가므로). 입력이 비어 있으면 null. */
export function searchHint(query: string, hasSuggestions: boolean): string | null {
  const q = query.trim();
  if (!q) return null;
  if (!isSubmittableQuery(q)) return "두 글자 이상 쓰면 검색할 수 있어요.";
  return hasSuggestions ? "찾는 곳이 없으면 검색을 누르세요." : "검색 버튼을 눌러 찾아보세요.";
}
