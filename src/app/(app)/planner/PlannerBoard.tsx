"use client";

import { currentPlanViewVia } from "@/lib/planViewVia";
import { consumePlanSaveSource, copyOriginFromPlanCopySource, markPlanOrigin } from "@/lib/planSaveSource";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import {
  Clock,
  X,
  Wallet,
  Sparkles,
  Footprints,
  TrainFront,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Minus,
  Plus,
  Save,
  CalendarDays,
  Maximize2,
  Minimize2,
  ImageDown,
  ExternalLink,
  Download,
} from "lucide-react";
import { CordixIcon } from "@/components/icons/CordixIcon";
import { planAreaLabel, planCategoryIcon, planCategoryLabel, planPlacePhoto } from "@/lib/planPlaceCard";
import { AffiliateDisclosureNote } from "@/components/AffiliateDisclosureNote";
import { bookingProviders, hasAffiliateLink } from "@/lib/affiliates";
import { PlannerFlightSection } from "@/components/PlannerFlightSection";
import { flightDatesForPlan } from "@/lib/flightDates";
import { PlannerEsimSection } from "@/components/PlannerEsimSection";
import { resolveLodgingCity, lodgingAffiliateProviders, mergeLodgingProviders, nextIsoDate, stayDatesFromItems } from "@/lib/lodgingAffiliate";
import { Badge } from "@/components/ui/badge";
import { MonthCalendar } from "@/components/MonthCalendar";
import { LoginModal } from "@/components/LoginModal";
import { PENDING_SHARED_COPY_KEY, parsePendingSharedCopy, shouldResumeSharedCopy, type PendingSharedCopy } from "@/lib/planCopyResume";
import { catalogPlaceFor, detailPlaceForItem } from "@/lib/catalogPlace";
import { formatPlanDay } from "@/lib/planDay";
import { useItineraryStore, MAX_SAVED_PLANS } from "@/store/itineraryStore";
import { useIsClient } from "@/lib/useIsClient";
import { MapProvider, useGoogleMapsStatus, useKakaoMapsStatus } from "./MapProvider";
import { PlaceGlyph } from "./icons";
import { Pin } from "./MapMarkers";
import { PlacesSearchInput } from "./PlacesSearchInput";
import { PlaceSearchPanel } from "./PlaceSearchPanel";
import { RangeSelectPlaceModal } from "./RangeSelectPlaceModal";
import { TrendSheet } from "./TrendSheet";
import { PlaceDetailOverlay } from "./PlaceDetailOverlay";
import { ScheduleModal } from "@/components/ScheduleModal";
import { pickOpeningDate, pickScheduleDefaultDate } from "@/lib/plannerDefaultDate";
import { SavePlanModal } from "@/components/SavePlanModal";
import { SchedulePlanPickerModal, type SchedulePlanTarget } from "@/components/SchedulePlanPickerModal";
import {
  pad2,
  formatTime,
  hourFromTime,
  minutesFromTime,
  rangesOverlap,
  formatDateLabelShort,
  courseSpanLabel,
  shiftItemsToStart,
  todayISODate,
  dateWindow,
  shiftISODate,
  daysBetweenInclusive,
  TIMELINE_HOURS,
  SLOT_HEIGHT,
  VISIBLE_DAYS,
  MIN_VISIBLE_DAYS,
  MAX_VISIBLE_DAYS,
  DAY_MINUTES,
  MIN_DURATION_MINUTES,
  RESIZE_STEP_MINUTES,
} from "@/lib/timeline";
import { styleForCategory } from "@/lib/placeStyle";
import { calculateTransits, type TransitBlock } from "@/lib/transit";
import { copySharedItineraryToPlan, fetchSharedItinerary, logLodgingCtaEvent, type CopyPlanChoice, type RouteLegResult } from "@/lib/api";
import { TripStartDateSheet } from "@/components/TripStartDateSheet";
import { useBackButtonClose } from "@/lib/useBackButtonClose";
import { syncPlanToServer } from "@/lib/planSync";
import { shareToKakao } from "@/lib/kakaoShare";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import { currentBrowserKind } from "@/lib/browserKind";
import { resolvePlanCopySource, planCopyProps, courseMeta, createSheetAbandonReporter, bindSheetAbandon, viewerBannerKind, viewerSaveButtonAction, COURSE_VIEWER_BANNER_TEXT, type PlanCopySource } from "@/lib/planCopySource";
import { EmptyStateCard } from "@/components/EmptyStateCard";
import { ShareImageSheet } from "@/components/ShareImageSheet";
import type { ShareImageData, ShareImageDaySection } from "@/components/ShareImageCapture";
import { ROUTE_OPTIMIZED_ONCE_KEY } from "@/lib/tripStatus";
import { nudgeGoogleMapResize } from "@/lib/maps/mapResize";
import { nudgeKakaoMapResize, getKakaoMaps, type KakaoMapInstance } from "@/lib/maps/kakao-map";
import { hasStaleActiveDateCorrectionRun, suppressStaleActiveDateCorrection } from "@/lib/plannerSession";
import { kakaoBoundsFor } from "./KakaoMapPrimitives";
import { isDomesticCoordinate } from "@/lib/maps/regionForCoords";
import { currencySymbol, groupBudgetByCurrency } from "@/lib/types";
import type { CurrencyCode, ItineraryItem, Place } from "@/lib/types";
import type { ClickedPlaceState, MapClickInfo, RouteLeg } from "./PlannerGoogleMap";
import { useRouteLegs, routeLegKey, type RouteLegStop } from "./useRouteLegs";
import { loadTravelpayoutsDriveScript } from "@/lib/travelpayoutsDrive";

// Always client-only: the Maps SDK/canvas must never be part of the
// server-rendered (or hydration-replayed) HTML — see PlannerGoogleMap.tsx.
const PlannerGoogleMap = dynamic(() => import("./PlannerGoogleMap"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">지도 불러오는 중…</div>,
});
// 국내(domestic) 계획일 때 렌더되는 카카오맵 버전 — PlannerGoogleMap과
// 동일한 인터랙션(드래그로 일정 배치, 지도 클릭으로 관심 장소 저장 등)을
// 제공한다. 유일한 차이는 지도 클릭 시 구글의 라벨 붙은 업체 아이콘 자동
// 이름 인식(PlacesService)에 대응하는 기능이 카카오 SDK엔 없어서, 좌표
// 클릭은 항상 이름 없이(빈 placeId) 들어온다는 점 — handleMapClick이
// 이미 그 경우 일반 라벨("선택한 위치")로 대체하도록 돼 있어 그대로 동작한다.
const PlannerKakaoMap = dynamic(() => import("./PlannerKakaoMap"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">지도 불러오는 중…</div>,
});

interface PlannerBoardProps {
  /** Set when viewing /planner/[shareToken] — enables collaborative polling sync. */
  shareToken?: string;
}

// 비로그인으로 공유 링크의 "담아가기"를 누르면 로그인 후 이 자리로
// 돌아와(next-auth signIn 기본 콜백 URL이 현재 페이지) 이어서 담아준다 —
// 작업지시서 2026-09-14 "공유 링크에도 담아가기" §2, TripPostClient.tsx의
// PENDING_COPY_KEY와 같은 패턴. sessionStorage를 쓴다 — 로그인 왕복
// 사이에만 살아있으면 되고, 다른 탭·기기로 새지 않아야 한다.

const PLANNER_TABS = [
  { key: "schedule", label: "일정" },
  { key: "saved", label: "관심 장소" },
] as const;
type PlannerTabKey = (typeof PLANNER_TABS)[number]["key"];

type ScheduleTarget =
  | { mode: "create"; place: Place }
  | { mode: "edit"; place: Place; item: ItineraryItem };

const EMPTY_SCHEDULE: ItineraryItem[] = [];

/**
 * Tailwind v4's default palette (text-slate-900 etc.) is defined in oklch(),
 * which html-to-image's SVG-serialize-then-rasterize approach doesn't
 * reliably resolve — the exported PNG can render that text fully invisible
 * (transparent, or blended into a similarly-toned background) even though
 * it looks completely normal live in the browser. Walking the subtree and
 * copying each element's already-browser-resolved computed color/
 * background/border (always plain rgb()/rgba(), never oklch()) into inline
 * styles right before capture sidesteps the serializer entirely. Returns a
 * restore function that undoes it once the capture is done.
 */
function inlineComputedColors(root: HTMLElement): () => void {
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
  const prev = elements.map((el) => ({
    el,
    color: el.style.color,
    backgroundColor: el.style.backgroundColor,
    borderColor: el.style.borderColor,
  }));
  for (const el of elements) {
    const computed = getComputedStyle(el);
    el.style.color = computed.color;
    el.style.backgroundColor = computed.backgroundColor;
    el.style.borderColor = computed.borderColor;
  }
  return () => {
    for (const p of prev) {
      p.el.style.color = p.color;
      p.el.style.backgroundColor = p.backgroundColor;
      p.el.style.borderColor = p.borderColor;
    }
  };
}

// 탭이 열려있는 동안(새로고침 전까지) "activeDate가 과거에 멈춰있으면
// 오늘로 따라잡는다" 보정을 딱 한 번만 적용한다 — 자세한 이유는
// lib/plannerSession.ts 참고. setActiveDate로 의도적인 과거 점프를 하는
// 외부 진입점(AppBar 미리보기, 여행 후기 "일정 보기", 홈 "진행 중인
// 계획" 등)은 router.push("/planner") 전에 그 파일의
// suppressStaleActiveDateCorrection()을 호출해, 이 세션의 보정 기회를
// "이미 썼다"고 표시해두어야 한다 — 그래야 이 mount effect가 그 점프를
// 되돌리지 않는다.

// ─────────────────────────────────────────────────────────────
export function PlannerBoard({ shareToken }: PlannerBoardProps) {
  return (
    // useSearchParams() (for the /discover -> ?openDetail=... handoff)
    // requires a Suspense boundary so Next.js can still statically render
    // everything around it.
    <Suspense fallback={null}>
      <MapProvider>
        <PlannerBoardInner shareToken={shareToken} />
      </MapProvider>
    </Suspense>
  );
}

function PlannerBoardInner({ shareToken }: PlannerBoardProps) {
  const router = useRouter();
  const { isLoaded: googleMapsLoaded, loadError: googleMapsError } = useGoogleMapsStatus();
  const { isLoaded: kakaoMapsLoaded, loadError: kakaoMapsError } = useKakaoMapsStatus();
  // Bounding-box reference for the drag-ghost's absolute x/y — only ever
  // read inside event handlers (never during render), so a plain ref is
  // fine here (no ref-callback/state dance needed).
  const boardRef = useRef<HTMLDivElement | null>(null);
  const slotRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const googleMapRef = useRef<google.maps.Map | null>(null);
  const kakaoMapRef = useRef<KakaoMapInstance | null>(null);
  // See handlePlaceDiscovered below — set right before an explicit pan/zoom
  // so the next "smart zoom" effect run (triggered by that same places
  // update) skips its own fitBounds instead of immediately undoing it.
  const skipNextFitRef = useRef(false);

  // Places to schedule + the single global itinerary come straight from
  // Zustand (src/store/itineraryStore.ts) — no local/hardcoded data here.
  const places = useItineraryStore((s) => s.places);
  const activeDate = useItineraryStore((s) => s.activeDate);
  const currentCity = useItineraryStore((s) => s.currentCity);
  const viewerModeActive = useItineraryStore((s) => s.viewerModeActive);
  const viewerPlanTitle = useItineraryStore((s) => s.viewerPlanTitle);
  // 공유 계획을 보는 중이면 그 계획의 도시, 아니면 내 currentCity. 기본값 "새 여행"/미확인이면 "" → 숙소 링크·버튼이 숨는다.
  const lodgingCity = resolveLodgingCity({ viewerMode: viewerModeActive, viewerTitle: viewerPlanTitle, currentCity }) ?? "";
  const setActiveDate = useItineraryStore((s) => s.setActiveDate);
  const items = useItineraryStore((s) => s.items);
  const isHourTaken = useItineraryStore((s) => s.isHourTaken);
  const hasConflictStore = useItineraryStore((s) => s.hasConflict);
  const addItem = useItineraryStore((s) => s.addItem);
  const moveItem = useItineraryStore((s) => s.moveItem);
  const resizeItem = useItineraryStore((s) => s.resizeItem);
  const retimeItem = useItineraryStore((s) => s.retimeItem);
  const removeItem = useItineraryStore((s) => s.removeItem);
  const clearDate = useItineraryStore((s) => s.clearDate);
  const clearAllItems = useItineraryStore((s) => s.clearAllItems);
  const savedPlans = useItineraryStore((s) => s.savedPlans);
  const activePlanId = useItineraryStore((s) => s.activePlanId);
  const savePlanAs = useItineraryStore((s) => s.savePlanAs);
  const promoteDraftToPlan = useItineraryStore((s) => s.promoteDraftToPlan);
  const loadPlan = useItineraryStore((s) => s.loadPlan);
  const setPlanRemoteInfo = useItineraryStore((s) => s.setPlanRemoteInfo);
  const addPlaces = useItineraryStore((s) => s.addPlaces);
  const optimizeRoute = useItineraryStore((s) => s.optimizeRoute);
  const region = useItineraryStore((s) => s.region);
  const setRegion = useItineraryStore((s) => s.setRegion);
  const setItems = useItineraryStore((s) => s.setItems);
  const setViewerModeActive = useItineraryStore((s) => s.setViewerModeActive);
  const savedPlaces = useItineraryStore((s) => s.savedPlaces);
  const removeSavedPlace = useItineraryStore((s) => s.removeSavedPlace);
  const upsertSavedPlace = useItineraryStore((s) => s.upsertSavedPlace);
  // Personal hour-grid zoom (1.0–2.0×, default 1.5×) — feedback was that the
  // stock 56px/hour row felt cramped next to something like Notion
  // Calendar. Every pixel-based positioning calc below uses this instead of
  // the bare SLOT_HEIGHT constant, which stays the 1.0× baseline.
  const timelineZoom = useItineraryStore((s) => s.timelineZoom);
  const setTimelineZoom = useItineraryStore((s) => s.setTimelineZoom);
  const slotHeight = SLOT_HEIGHT * timelineZoom;
  // Personal desktop map-panel height (px), drag-resizable via a handle at
  // the map's bottom edge — see the resize handlers and the
  // --planner-map-h usage further down. Mobile is unaffected (still the
  // responsive h-[45%]); this only kicks in at the md breakpoint.
  const plannerMapHeight = useItineraryStore((s) => s.plannerMapHeight);
  const setPlannerMapHeight = useItineraryStore((s) => s.setPlannerMapHeight);
  const setPlannerTabBarHidden = useItineraryStore((s) => s.setPlannerTabBarHidden);
  const [liveMapHeight, setLiveMapHeight] = useState<number | null>(null);
  const mapHeight = liveMapHeight ?? plannerMapHeight;

  // 모바일 하단 탭바 접기/펴기 — 아래로 스크롤하면 접어서 타임라인에
  // 세로 공간을 더 내주고, 위로 스크롤하거나 맨 위 근처로 돌아오면 다시
  // 편다(탭바를 아예 안 그리면 다른 탭으로 갈 방법이 뒤로가기뿐이라는
  // 지적 반영 — BottomTabBar.tsx 참고). 아주 작은 스크롤(관성/바운스)에
  // 반응해 깜빡이지 않도록 최소 이동량을 요구한다.
  const lastScrollTopRef = useRef(0);
  const SCROLL_HIDE_THRESHOLD_PX = 8;
  const NEAR_TOP_PX = 24;
  const handleBoardScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop;
    const delta = top - lastScrollTopRef.current;
    if (top <= NEAR_TOP_PX) {
      setPlannerTabBarHidden(false);
    } else if (delta > SCROLL_HIDE_THRESHOLD_PX) {
      setPlannerTabBarHidden(true);
    } else if (delta < -SCROLL_HIDE_THRESHOLD_PX) {
      setPlannerTabBarHidden(false);
    }
    lastScrollTopRef.current = top;
  };
  // 이 화면을 벗어날 때(다른 탭으로 이동 등) 접힌 채로 남아있지 않게 리셋 —
  // 다음에 어느 탭이든 처음 볼 땐 항상 펼쳐진 상태여야 한다.
  useEffect(() => {
    return () => setPlannerTabBarHidden(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 언마운트 시 1회만, setPlannerTabBarHidden identity는 zustand라 안정적이지만 의도적으로 deps에서 뺐다.
  }, []);

  // A place just found via the map's search box, not yet scheduled — shown
  // as a single temporary pin (see scheduleMapPlaces below) so it stays
  // tappable/draggable onto a slot, without permanently cluttering the map
  // with every place ever searched for across the whole session (that's
  // what `places` used to do — see PR history for "맵에 남아있는 스팟포인트").
  // Declared here (ahead of `isDomestic` below, not at its previous spot
  // further down) so a still-unscheduled overseas search result — e.g.
  // picked while only a domestic item like an airport is scheduled so far —
  // still counts toward which map engine renders, instead of momentarily
  // being pinned on a Kakao map that has no tiles outside Korea.
  const [pendingSearchPlace, setPendingSearchPlace] = useState<Place | null>(null);

  // Which map SDK to render — derived from the *actual coordinates* on this
  // plan (majority vote) rather than trusted blindly from the `region`
  // flag. That flag is global and last-write-wins — any /discover browsing
  // session (even for a totally different plan) overwrites it via its own
  // setRegion calls — so it can easily be stale by the time this plan is
  // opened. Scheduled `items` + the pending search pin are what's actually
  // being shown on the map right now, so they alone decide when present.
  // `savedPlaces` (관심 장소) is likewise global, not scoped to this plan,
  // so it only breaks the tie when there's nothing else yet to sample (a
  // brand new, still-empty plan) — otherwise a domestic 관심 장소 saved
  // while browsing something unrelated could outvote every place actually
  // on this plan's itinerary (e.g. Kakao rendering for a Fukuoka plan
  // because more domestic spots had been heart-saved elsewhere than there
  // were scheduled Fukuoka stops).
  const itemPlaces = items.map((it) => catalogPlaceFor(it, places)).filter((p): p is Place => p != null);
  const mapPlaces = pendingSearchPlace ? [...itemPlaces, pendingSearchPlace] : itemPlaces;
  const regionSample = mapPlaces.length > 0 ? mapPlaces : savedPlaces;
  const isDomestic =
    regionSample.length > 0
      ? regionSample.filter((p) => isDomesticCoordinate(p.lat, p.lng)).length > regionSample.length / 2
      : region === "domestic";
  const mapsLoaded = isDomestic ? kakaoMapsLoaded : googleMapsLoaded;
  const mapsError = isDomestic ? kakaoMapsError : googleMapsError;

  // 일정(schedule) vs 관심 장소(saved) — governs both the lower panel's
  // content and which marker set the map above it renders.
  const [tab, setTab] = useState<PlannerTabKey>("schedule");
  // 일정 탭은 "오늘" 날짜(서버 UTC ↔ 브라우저 시간대)·localStorage 값에 따라 글자가 달라져, 첫 렌더를 서버와 맞추려고 마운트 이후에 그린다(React #418).
  const clientReady = useIsClient();
  const [selectedSavedId, setSelectedSavedId] = useState<string | null>(null);
  // Map click-to-save: any coordinate or POI tap on the map opens this
  // popup — the ref (not the popup state itself) lets the async Places
  // lookup below ignore a stale response if the user clicks elsewhere
  // before it resolves.
  const [clickedPlace, setClickedPlace] = useState<ClickedPlaceState | null>(null);
  const clickedPlaceIdRef = useRef<string | null>(null);

  // "딥 다이브" detail overlay — opened from a saved-list row, a search
  // selection, or a trend card tap while on the 관심 장소 tab.
  const [detailPlace, setDetailPlace] = useState<Place | null>(null);
  // 일정 카드에서 상세 시트를 연 경우 그 항목 — 시트 아래 "일정 수정" 버튼과 placeId 채우기에 쓴다.
  const [detailScheduleItem, setDetailScheduleItem] = useState<ItineraryItem | null>(null);
  // Opens via local state, not a route change — without this, the Android
  // back button skips past the overlay straight to whatever page was open
  // before /planner.
  useBackButtonClose(detailPlace !== null, () => setDetailPlace(null));

  // ── multi-day (Notion-style) timeline window ──
  // Adjustable via the +/- control next to the date nav — clamped to
  // [MIN_VISIBLE_DAYS, MAX_VISIBLE_DAYS] so the grid can't collapse to 0
  // columns or grow wide enough to become unusable.
  const [visibleDays, setVisibleDays] = useState(VISIBLE_DAYS);
  // The visible day-column window used to be anchored directly at
  // `activeDate`, so tapping a day header that wasn't already the leftmost
  // column (e.g. picking 7/12 while viewing 7/11-7/13) reset the whole
  // window to start there instead of just switching which day's route/pins
  // show on the map — the window would jump to 7/12-7/14 and 7/11 would
  // fall out of view. `windowStart` anchors the visible columns instead,
  // changed only by the prev/next chevrons and the month-view jump; a day
  // header click only moves `activeDate` (which day's route is shown),
  // leaving the window itself untouched.
  const [windowStart, setWindowStart] = useState(activeDate);
  const visibleDates = useMemo(() => dateWindow(windowStart, visibleDays), [windowStart, visibleDays]);

  // `activeDate` can jump to somewhere outside the currently visible column
  // window from *outside* this component's own day-header clicks — e.g. the
  // AppBar's "저장된 계획 미리보기" calendar calls the store's setActiveDate
  // directly before routing here, and PlannerBoard doesn't necessarily
  // remount for that navigation (same route, already mounted, possibly
  // already showing this very plan) so windowStart would otherwise be left
  // stuck wherever it was. Re-anchor the window whenever that happens, and
  // in the same beat also re-fit the visible day count to that plan's real
  // span (min~max item date) — a jump-in like this is exactly when "I just
  // opened/switched to a multi-day plan" is true, whereas re-fitting on
  // *every* activeDate change (including plain day-header clicks within the
  // window) would keep stomping on a visibleDays the user deliberately
  // picked with +/-. A same-window day-header click never trips either of
  // these (its date is by definition already inside visibleDates), so the
  // window/day-count still only move via the prev/next chevrons, +/-, and
  // month-view jump in that ordinary case — matching the comment above
  // windowStart's declaration.
  //
  // `activePlanId` changing is tracked as a second, independent trigger for
  // the same day-count re-fit: switching to a different saved plan (or the
  // draft) is always a genuine "just opened this plan" moment even on the
  // rare occasion its activeDate happens to already equal today's date (the
  // hydration default), which would otherwise slip through the activeDate
  // check above with no visible change to react to.
  //
  // Both are adjusted during render (React's "adjusting state when a prop
  // changes" pattern) rather than in a useEffect, so the re-anchor lands in
  // the same commit instead of flashing the stale window for one frame
  // first.
  const [lastSyncedActiveDate, setLastSyncedActiveDate] = useState(activeDate);
  const [lastSyncedPlanId, setLastSyncedPlanId] = useState(activePlanId);
  const activeDateChanged = activeDate !== lastSyncedActiveDate;
  const planChanged = activePlanId !== lastSyncedPlanId;
  if (activeDateChanged || planChanged) {
    if (activeDateChanged) setLastSyncedActiveDate(activeDate);
    if (planChanged) setLastSyncedPlanId(activePlanId);
    if (planChanged || !visibleDates.includes(activeDate)) {
      setWindowStart(activeDate);
      const itemDates = [...new Set(items.map((i) => i.date))].sort();
      if (itemDates.length > 0) {
        const span = daysBetweenInclusive(itemDates[0], itemDates[itemDates.length - 1]);
        setVisibleDays(Math.min(MAX_VISIBLE_DAYS, Math.max(MIN_VISIBLE_DAYS, span)));
      }
    }
  }

  // `activeDate` persists across sessions (see itineraryStore's partialize)
  // so someone mid-planning a future trip finds it exactly where they left
  // it — but if it's stuck in the PAST (left the app open on a date that's
  // since gone by), that reads as a bug: the schedule looks empty because
  // the visible window is anchored days behind "today," not because nothing
  // was ever added. Catch back up to today once per tab session in that case
  // only (a future activeDate — deliberate trip planning — is left
  // untouched) — the effect above then re-anchors windowStart to match.
  // Guarded by a module-scope flag rather than "run once on mount" because
  // PlannerBoard remounts on every navigation back to /planner; without the
  // guard, navigating to a deliberately-past-dated saved plan (see above)
  // would immediately get "corrected" right back to today.
  useEffect(() => {
    if (!hasStaleActiveDateCorrectionRun()) {
      suppressStaleActiveDateCorrection();
      // 오늘 일정이 없고 오늘 이후 장소가 있으면 오늘 대신 가장 이른 장소 날짜로 연다(2026-12-13 지시서 §1-2).
      // 일정 칸 창 시작은 위 "adjusting state during render" 보정이 activeDate 를 따라 맞춘다.
      const opening = pickOpeningDate({ items, activeDate, today: todayISODate() });
      if (opening) setActiveDate(opening);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount only
  }, []);

  // Month-grid view toggle — the day-column strip only ever shows a few
  // days at once; this swaps it for a full month at a glance (Notion/Google
  // Calendar style), with a dot under any day that already has stops.
  // Tapping a day jumps the strip there and collapses back automatically.
  const [monthViewOpen, setMonthViewOpen] = useState(false);
  const markedDates = useMemo(() => new Set(items.map((i) => i.date)), [items]);

  // Map collapse — the map area normally always eats 45% of the screen;
  // collapsing it (keeping just the search bar visible) hands that space
  // to the schedule list, useful once you're mostly reviewing/editing a
  // plan rather than actively picking new spots off the map.
  const [mapCollapsed, setMapCollapsed] = useState(false);
  const toggleMapCollapsed = () => {
    const wasCollapsed = mapCollapsed;
    setMapCollapsed(!wasCollapsed);
    // Expanding again: the Maps SDK doesn't notice its container resizing
    // back up on its own (see nudgeGoogleMapResize/nudgeKakaoMapResize), so
    // force a re-measure once the CSS transition has actually finished —
    // center/zoom are left as they were, no need to re-fit bounds, since
    // collapsing never moved the camera in the first place.
    if (wasCollapsed) {
      if (isDomestic && kakaoMapRef.current) {
        const map = kakaoMapRef.current;
        setTimeout(() => nudgeKakaoMapResize(map), 320);
      } else if (!isDomestic && googleMapRef.current) {
        const map = googleMapRef.current;
        setTimeout(() => nudgeGoogleMapResize(map), 320);
      }
    }
  };

  // 일정만 크게 보기 — on a phone, map(45%) + tabs + toolbar + day headers
  // left only a few rows of the actual hour grid on screen at once even
  // after the whole-page-scroll fix, since all of that chrome still sits
  // above the grid on every screen. This forces the map to its collapsed
  // height and hides the tab switcher + action toolbar, leaving just the
  // day headers + grid to fill the screen; the same button un-collapses
  // everything again.
  const [scheduleExpanded, setScheduleExpanded] = useState(false);

  // "이미지로 저장" — captures the schedule panel (day headers + timeline)
  // as a PNG, Notion-screenshot style, so a plan can be shared/glanced at
  // outside the app without everyone needing to open it here. Shows a
  // preview first instead of downloading immediately — if the capture came
  // out wrong (broken layout, unexpected date range), no file lands on the
  // device; downloading is a deliberate second step from the preview.
  const scheduleCaptureRef = useRef<HTMLDivElement | null>(null);
  // The 24-hour grid lives inside its own scrollable div (only ~4-5 hours
  // fit on screen at once) — html-to-image renders exactly what's laid out,
  // which for an `overflow-y-auto` container is only its clipped viewport,
  // not the full scrolled content. Temporarily lifting that clip for the
  // capture is what makes the exported image show the whole day.
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const [capturing, setCapturing] = useState(false);
  // 캡처가 끝나자마자 바로 다운로드하는 대신, 먼저 미리보기로 보여주고
  // 필요할 때만 저장하게 한다 — 결과물이 기대와 다르면(레이아웃이 깨졌거나
  // 원하던 날짜 범위가 아니거나) 원치 않는 파일이 기기에 남지 않는다.
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);
  const handleCaptureSchedule = async () => {
    const capture = scheduleCaptureRef.current;
    const scroller = timelineScrollRef.current;
    if (!capture || capturing) return;
    setCapturing(true);

    // Both this panel and its inner scroll area are `flex-1` (flex: 1 1
    // 0%), which is what makes the panel scrollable in the first place —
    // flex-grow/shrink actively resizes them to fit the flex parent
    // regardless of `height`, so `height: auto` alone does nothing. A
    // flex CHILD that overflows its box also doesn't stretch the box to
    // contain it (default `overflow: visible` just lets the overflow
    // paint past the boundary without the parent growing) — so
    // `toPng`, which sizes its output canvas to the target element's own
    // rect, would crop to the small on-screen viewport unless BOTH levels
    // are freed from flex sizing here, not just the inner scroller.
    const targets = [capture, scroller].filter((el): el is HTMLDivElement => el != null);
    const prevStyles = targets.map((el) => ({ flex: el.style.flex, height: el.style.height, overflow: el.style.overflow }));
    // On a narrow phone, each day column is only ~100px wide — barely
    // enough to show a truncated place name live, and outright unreadable
    // once html-to-image rasterizes it (font metrics in the cloned/
    // serialized DOM don't quite match the live layout, so already-tight
    // text overlaps further). Forcing a desktop-width capture regardless
    // of the viewing device gives every day column the same ~220px a
    // laptop browser would have, so the exported PNG is legible no matter
    // how narrow the phone that generated it is.
    const prevWidth = capture.style.width;
    const captureWidth = Math.max(900, 42 + visibleDates.length * 220);
    try {
      capture.style.width = `${captureWidth}px`;
      for (const el of targets) {
        el.style.flex = "none";
        el.style.overflow = "visible";
        el.style.height = "auto";
      }
      // Let layout settle before html-to-image measures the DOM.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

      const restoreColors = inlineComputedColors(capture);
      try {
        const { toPng } = await import("html-to-image");
        const dataUrl = await toPng(capture, { backgroundColor: "#ffffff", pixelRatio: 2 });
        setCapturedPreviewUrl(dataUrl);
      } finally {
        restoreColors();
      }
    } catch {
      showToast("이미지 저장에 실패했어요");
    } finally {
      capture.style.width = prevWidth;
      targets.forEach((el, i) => {
        el.style.flex = prevStyles[i].flex;
        el.style.height = prevStyles[i].height;
        el.style.overflow = prevStyles[i].overflow;
      });
      setCapturing(false);
    }
  };

  // 미리보기에서 "저장" 버튼을 눌렀을 때만 실제로 다운로드한다.
  const handleSaveCapturedPreview = () => {
    if (!capturedPreviewUrl) return;
    const link = document.createElement("a");
    link.download = `${currentCity || "일정"}-${activeDate}.png`;
    link.href = capturedPreviewUrl;
    // Some browsers only honor `download` (i.e. keep the suggested filename
    // instead of falling back to a generic one) when the anchor is actually
    // attached to the document at click time.
    document.body.appendChild(link);
    link.click();
    link.remove();
    setCapturedPreviewUrl(null);
  };

  // 계획 저장 / 비우기 — the toolbar's quick actions for the whole working
  // itinerary (as opposed to clearDate's single-day clear in the map area).
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  // 카카오톡 공유 — needs a logged-in owner (the shared link is served from
  // that user's saved itinerary row, POST /api/itineraries requires auth).
  const { data: session } = useSession();
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginReason, setLoginReason] = useState<string | null>(null);
  // `currentCity` is only a best-guess label (updated whenever a discover
  // spot/route gets scheduled) and can be stale — e.g. left over from
  // browsing a different city before this plan was ever saved. Once the
  // working itinerary matches a saved plan, its real name is what a
  // recipient should see, not that guess (see the same fix in AppBar.tsx).
  const activePlan = savedPlans.find((p) => p.id === activePlanId);
  const planTitle = activePlan?.name ?? currentCity;

  // "카카오톡 공유" — 스크랩북 모티프 작업지시서(파트 B-2) 반영. 클릭
  // 즉시 공유하는 대신, 먼저 전용 스크랩북 레이아웃 공유 이미지 시트를
  // 연다(ShareImageSheet) — 실제 카카오 전송은 그 시트가 이미지를 만들고
  // 업로드한 뒤 이 함수가 넘겨주는 `shareViaKakaoWithImage`로 위임한다.
  // "이미지로 저장"(handleCaptureSchedule, 정밀 그리드)은 완전히 별개
  // 경로로 그대로 둔다 — 사용자 피드백: 두 버튼은 이름부터 용도가 다르다
  // ("저장"은 나를 위한 정확한 시간표, "공유"는 남에게 보내는 예쁜 요약).
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const handleShareToKakao = () => {
    if (!session?.user) {
      setLoginReason("카카오톡으로 공유하려면 로그인해주세요.");
      setLoginOpen(true);
      return;
    }
    if (items.length === 0) {
      showToast("공유할 일정이 없어요");
      return;
    }
    setShareSheetOpen(true);
  };
  const shareViaKakaoWithImage = async (imageUrl: string) => {
    // 작업지시서 2026-09-16 §3-①/§3-② — 뷰어 모드(남의 계획/콘텐츠를
    // 보는 중)에서는 공유 자체가 곧 저장이라 막는다. syncPlanToServer도
    // 같은 조건으로 다시 막지만(방어의 실제 위치), 여기서 먼저 끊어야
    // 사용자에게 원인이 분명한 토스트를 보여줄 수 있다.
    if (useItineraryStore.getState().viewerModeActive) {
      showToast("남의 계획은 공유할 수 없어요 — 먼저 내 계획으로 담아가세요");
      return;
    }
    // Reusing the active plan's own remoteId (if it has one from an
    // earlier save/share) updates that plan's own server row and link
    // instead of always creating a fresh row — otherwise every share
    // from an account collided on "the user's one itinerary," so sharing
    // a second, different plan silently overwrote and reused the same
    // link a previous recipient already had open.
    const { id, shareToken: token } = await syncPlanToServer(
      activePlan?.id ?? "unsaved-share",
      region,
      items,
      planTitle,
      activePlan?.remoteId,
    );
    if (activePlan) setPlanRemoteInfo(activePlan.id, id, token);
    const url = `${window.location.origin}/planner/${token}`;
    const dates = [...new Set(items.map((i) => i.date))].sort();
    const dateRangeLabel =
      dates.length === 0 ? "" : dates.length === 1 ? formatDateLabelShort(dates[0]) : `${formatDateLabelShort(dates[0])} ~ ${formatDateLabelShort(dates[dates.length - 1])}`;
    await shareToKakao({
      title: planTitle ? `${planTitle} 여행 계획` : "여행 계획",
      description: dateRangeLabel,
      url,
      imageUrl,
    });
  };

  const scheduleByDate = useMemo(() => {
    const map: Record<string, ItineraryItem[]> = {};
    for (const date of visibleDates) {
      map[date] = items.filter((i) => i.date === date).slice().sort((a, b) => a.time.localeCompare(b.time));
    }
    return map;
  }, [items, visibleDates]);

  // 공유 이미지는 activeDate에 일정이 있으면 그 날짜, 없으면 일정이 있는
  // 첫 보이는 날짜를 쓴다 — 완전히 빈 날짜를 공유하는 상황을 피한다.
  // (정사각(1:1) 포맷 전용 — 스토리는 바로 아래 shareImageDays를 쓴다.)
  const shareImageDate = scheduleByDate[activeDate]?.length ? activeDate : (visibleDates.find((d) => scheduleByDate[d]?.length) ?? activeDate);
  const shareImageDates = [...new Set(items.map((i) => i.date))].sort();
  // 스토리(9:16) 포맷용 — 작업지시서 2026-09-15 "공유 품질 4건" §2: 창에
  // 보이는(visibleDates) 날짜가 아니라 계획 전체(items)의 모든 날짜를
  // 담는다. 번호(order)는 날짜 경계와 무관하게 전체 여정에서 이어진다 —
  // course-brief 스팟 번호(assembleDaySpots의 baseOrder)와 같은 관례.
  const shareImageDays: ShareImageDaySection[] = useMemo(() => {
    let order = 0;
    return shareImageDates
      .map((date, i) => {
        const dayItems = items.filter((it) => it.date === date).slice().sort((a, b) => a.time.localeCompare(b.time));
        return {
          date,
          dayLabel: shareImageDates.length > 1 ? `Day ${i + 1}/${shareImageDates.length}` : undefined,
          items: dayItems.map((it) => ({ time: it.time, name: it.name, order: ++order })),
        };
      })
      .filter((d) => d.items.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shareImageDates is derived from items each render, listing it too would be redundant
  }, [items]);
  const shareImageData: ShareImageData = {
    cityName: planTitle || "",
    date: shareImageDate,
    dayLabel: shareImageDates.length > 1 ? `Day ${shareImageDates.indexOf(shareImageDate) + 1}/${shareImageDates.length}` : undefined,
    items: (scheduleByDate[shareImageDate] ?? []).map((it, i) => ({ time: it.time, name: it.name, order: i + 1 })),
    days: shareImageDays,
  };

  // A stop can now run past midnight (e.g. 22:00 → next-day 06:00) — for
  // each visible date, find the previous day's stop (if any) whose
  // [start, start+duration) tail spills into this date, and how many
  // minutes of this date's morning it still occupies. `scheduleByDate` is
  // only keyed by `visibleDates`, so the previous day's items are read
  // straight from `items` since that previous date may be scrolled
  // off-screen (e.g. the leftmost visible column).
  const spilloverByDate = useMemo(() => {
    const map: Record<string, { item: ItineraryItem; minutes: number } | null> = {};
    for (const date of visibleDates) {
      const prevDate = shiftISODate(date, -1);
      let found: { item: ItineraryItem; minutes: number } | null = null;
      for (const it of items) {
        if (it.date !== prevDate) continue;
        const minutes = minutesFromTime(it.time) + it.durationMinutes - DAY_MINUTES;
        if (minutes > 0 && (!found || minutes > found.minutes)) found = { item: it, minutes };
      }
      map[date] = found;
    }
    return map;
  }, [items, visibleDates]);

  const orderByDate = useMemo(() => {
    const map: Record<string, Record<string, number>> = {};
    for (const date of visibleDates) {
      const order: Record<string, number> = {};
      scheduleByDate[date].forEach((s, i) => (order[s.placeId] = i + 1));
      map[date] = order;
    }
    return map;
  }, [scheduleByDate, visibleDates]);

  const transitByDate = useMemo(() => {
    const map: Record<string, Record<number, TransitBlock>> = {};
    for (const date of visibleDates) {
      const blocks = calculateTransits(scheduleByDate[date], hourFromTime);
      const byHour: Record<number, TransitBlock> = {};
      blocks.forEach((b) => (byHour[b.hour] = b));
      map[date] = byHour;
    }
    return map;
  }, [scheduleByDate, visibleDates]);

  // A stable empty-array fallback (module-level, not a fresh literal per
  // render) so `schedule` has a consistent identity when the active date
  // has no items — scheduleMapPlaces (below) depends on it in a useMemo.
  const schedule = scheduleByDate[activeDate] ?? EMPTY_SCHEDULE;
  const orderByPlace = orderByDate[activeDate] ?? {};
  // 통화별로 각각 더한다(환율 환산 없이) — 같은 여행이라도 항공/숙소는
  // 원화, 현지 비용은 엔화 등으로 섞여 있을 수 있어서다.
  const totalBudgetByCurrency = groupBudgetByCurrency(items);
  // 예산 내역 팝업 — "all"이면 계획 전체, 날짜 문자열이면 그 날짜만 골라 보여준다.
  const [budgetBreakdownScope, setBudgetBreakdownScope] = useState<"all" | string | null>(null);
  // 숙소 예약 팝업 — 이미 일정을 짜고 있는(currentCity가 정해진) 유저는
  // 곧 숙소를 예약할 사람이라, 그 순간 바로 "이 도시 숙소" 딥링크를 보여준다.
  // discover의 LivePlaceCard가 특정 업체 하나를 검색하는 것과 달리, 여기는
  // 도시 단위(currentCity)로 검색 딥링크를 연다 — 특정 숙소를 추천하는 게
  // 아니라 "이 도시에서 숙소를 찾아보라"는 진입점.
  //
  // null = 닫힘, 아니면 어느 진입점("header" 상단 배지 / "timeline" 일정
  // 2곳 이상 채운 뒤 뜨는 배너)에서 열었는지 — 전환 추적(logLodgingCtaEvent)
  // 이 두 위치 중 어디가 더 잘 눌리는지 나중에 비교할 수 있게 같이 남긴다.
  const [lodgingPickerPlacement, setLodgingPickerPlacement] = useState<"header" | "timeline" | null>(null);
  // 작업지시서 2026-10-30 — Travelpayouts 제휴 링크(Agoda · Trip.com · Booking.com, 일본은 Rakuten)를 먼저, 기존 직접 제휴 링크는 뒤에, 커미션 없는 네이버는 맨 아래.
  // 계획의 날짜가 있으면 체크인/체크아웃에 실린다(날짜 미정이면 생략).
  const lodgingProviders = useMemo(() => {
    if (!lodgingCity) return [];
    return mergeLodgingProviders(lodgingAffiliateProviders({ city: lodgingCity, region, surface: "planner", ...stayDatesFromItems(items), today: todayISODate() }), bookingProviders(lodgingCity, region));
  }, [lodgingCity, region, items]);
  // Travelpayouts Drive 스니펫을 이 페이지가 실제로 제휴 링크를 보여줄
  // 때만 불러온다 — 작업지시서 2026-09-11 "계획 탭 동선을 실제 경로로"
  // §4: 계획 탭은 도시에 따라 숙소 제휴 링크가 있을 수도, 없을 수도 있어
  // (레이아웃처럼 항상 켜두면 낭비 + 공유 토큰 노출), 이 조건이 참이
  // 되는 순간에만 주입한다. 한 번 넣으면 계속 남아있고(loadTravelpayoutsDriveScript
  // 자체가 중복 주입을 막는다), 이후 조건이 다시 거짓이 돼도 이미 붙은
  // 스크립트를 빼지는 않는다 — 벤더 스크립트를 런타임에 안전하게 제거할
  // 방법이 없다(전역 상태를 남길 수 있음).
  useEffect(() => {
    if (hasAffiliateLink(lodgingProviders)) loadTravelpayoutsDriveScript();
  }, [lodgingProviders]);
  // "○일차 일정 근처 숙소 보기"(timeline) — 그 날짜 하루(체크인 = 그 날, 체크아웃 = 다음 날)와 그 날 일정의 중심 좌표로 만든다. 좌표는 지원하는 공급자(Booking.com)만 쓴다.
  const nearbyDay = useMemo(() => {
    const dayItems = items.filter((i) => i.date === activeDate);
    const dates = [...new Set(items.map((i) => i.date))].sort();
    const dayNumber = items.find((i) => i.date === activeDate && i.dayNumber != null)?.dayNumber ?? dates.indexOf(activeDate) + 1;
    const undated = items.some((i) => i.dayNumber != null);
    const coords =
      dayItems.length > 0
        ? { lat: dayItems.reduce((n, i) => n + i.coordinates.lat, 0) / dayItems.length, lng: dayItems.reduce((n, i) => n + i.coordinates.lng, 0) / dayItems.length }
        : undefined;
    return { dayNumber: dayNumber > 0 ? dayNumber : undefined, coords, dates: undated ? {} : { checkIn: activeDate, checkOut: nextIsoDate(activeDate) } };
  }, [items, activeDate]);
  const pickerProviders = useMemo(() => {
    if (!lodgingCity) return [];
    if (lodgingPickerPlacement !== "timeline") return lodgingProviders;
    return mergeLodgingProviders(
      lodgingAffiliateProviders({ city: lodgingCity, region, surface: "planner", ...nearbyDay.dates, coords: nearbyDay.coords, day: nearbyDay.dayNumber, today: todayISODate() }),
      bookingProviders(lodgingCity, region),
    );
  }, [lodgingCity, region, lodgingPickerPlacement, lodgingProviders, nearbyDay]);
  const openLodgingPicker = (placement: "header" | "timeline") => {
    if (!lodgingCity) return;
    setLodgingPickerPlacement(placement);
    logLodgingCtaEvent("open", placement, lodgingCity, region);
  };
  const budgetBreakdownItems = useMemo(() => {
    if (budgetBreakdownScope == null) return [];
    const source = budgetBreakdownScope === "all" ? items : (scheduleByDate[budgetBreakdownScope] ?? []);
    return source
      .filter((i) => (i.budget ?? 0) > 0)
      .slice()
      .sort((a, b) => (a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date)));
  }, [budgetBreakdownScope, items, scheduleByDate]);
  const budgetBreakdownByCurrency = groupBudgetByCurrency(budgetBreakdownItems);

  const [scheduleTarget, setScheduleTarget] = useState<ScheduleTarget | null>(null);
  // 계획별로 사용자가 마지막으로 장소를 넣은 날짜 — 일정 넣기 창 기본 날짜(저장 데이터 아님, 화면 상태).
  const [lastAddedByPlan, setLastAddedByPlan] = useState<Record<string, string>>({});
  const lastAddedKey = activePlanId ?? "draft";
  // Place waiting on "어떤 계획에 추가할까요?" before its ScheduleModal opens —
  // only shown when there's an actual choice to make (see handleScheduleFromDetail).
  const [schedulePickerPlace, setSchedulePickerPlace] = useState<Place | null>(null);
  const [pressingId, setPressingId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ place: Place; x: number; y: number } | null>(null);
  const [hoverSlot, setHoverSlot] = useState<{ date: string; hour: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [gridDragItemId, setGridDragItemId] = useState<string | null>(null);
  // Live-updated (via onDragMove) 15-minute-snapped target of an in-flight
  // grid drag — shown in the drag ghost so the user can actually see which
  // slot they're about to drop into, instead of only finding out after the
  // fact. The hour-cell highlight alone wasn't precise enough to aim by.
  const [dragPreviewSlot, setDragPreviewSlot] = useState<{ date: string; hour: number; minute: number } | null>(null);
  // Whether the current grid drag started with Ctrl/Cmd held — mirrors the
  // check in handleGridDragEnd exactly (both read the drag's original
  // activatorEvent, not a live key state), so the "복제" hint shown while
  // dragging always matches what actually happens on drop.
  const [dragIsDuplicate, setDragIsDuplicate] = useState(false);

  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firedLong = useRef(false);
  const startPos = useRef<{ x: number; y: number } | null>(null);
  const last = useRef({ x: 0, y: 0 });
  // Set by onDown right before a press starts — lets the shared onUp/drag
  // logic tell a map pin (which, since the P2/P7 map-scoping fix, only ever
  // represents an already-scheduled stop or the one pending search result)
  // apart from a TrendSheet suggestion card (an independent "try adding
  // this" invitation that should stay tap-to-add-again-able until the
  // dedicated duplicate-via-drag feature exists, instead of editing the
  // first occurrence it happens to share an id with).
  const pressSource = useRef<"trend" | "pin">("trend");

  // ── drag-to-create: press-and-hold an EMPTY grid cell to drop a
  // 15-minute draft stop there. Two ways to grow it from there, both kept:
  // (1) keep holding past the long-press and drag — resizes live, with
  // auto-scroll near the top/bottom edge so the drag can reach hours
  // currently off-screen; (2) let go, then use the same top/bottom resize
  // handles ScheduledCard already has for fine adjustment. Finally filled
  // via place search — the reverse of the existing flow, which always
  // requires picking a place first.
  //
  // An earlier version tried (1) by calling setPointerCapture only once the
  // long-press timer fired, with no preventDefault anywhere — that let a
  // still-in-progress native scroll/pan win the touch sequence before
  // capture could claim it, so dragging after the box appeared silently did
  // nothing. Fixed by explicitly preventDefault()-ing every pointermove
  // once the drag is actually committed (past the long-press), which is
  // what actually suppresses the browser's own default touch scrolling —
  // capture alone only redirects *event dispatch*, not default behavior.
  const rangeSelectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rangeSelectStart = useRef<{ x: number; y: number } | null>(null);
  // Set once the long-press commits and capture is engaged — while this is
  // non-null, pointermove keeps resizing live (and driving auto-scroll)
  // instead of watching for the pending-press cancel threshold.
  const activeRangeDrag = useRef<{ date: string; el: HTMLDivElement; anchorMinutes: number; pointerId: number; commitClientY: number } | null>(null);
  const [rangeSelect, setRangeSelect] = useState<{ date: string; startMinutes: number; durationMinutes: number } | null>(null);
  const [rangeSelectTarget, setRangeSelectTarget] = useState<{ date: string; startMinutes: number; durationMinutes: number } | null>(null);
  // Shown the instant a press lands (before the 500ms long-press even
  // commits) at the 15-minute-snapped point under the finger, so the press
  // visibly registers right away instead of the timetable looking
  // unresponsive for half a second. Purely a paint effect — setting this
  // state doesn't call preventDefault/setPointerCapture, so it can't
  // interfere with the scroll-safety the long-press timing relies on.
  const [pressIndicator, setPressIndicator] = useState<{ date: string; startMinutes: number } | null>(null);
  // A back-press cancels whichever step is active — the draft (still on
  // the grid) or the search modal — rather than stepping back one screen,
  // matching every other modal here. Treated as ONE overlay (not two
  // separate useBackButtonClose calls) on purpose: the "장소 검색" button
  // below flips rangeSelect→null and rangeSelectTarget→{...} in the same
  // click handler, i.e. the same React commit. Two independent hook
  // instances there used to race — the closing one's cleanup calls
  // history.back() (to consume the entry it pushed), which is asynchronous,
  // so by the time that back-navigation actually fires, the opening one had
  // already pushed ITS entry on top; the resulting popstate lands on the
  // just-opened hook's listener and immediately closes the modal that had
  // barely rendered (read as "the button does nothing"). Combining them
  // means `isOpen` stays continuously true across the handoff, so the
  // effect never tears down and re-runs in between — one push at the start
  // of the drag-select flow, one back()/pop at the very end.
  useBackButtonClose(rangeSelect !== null || rangeSelectTarget !== null, () => {
    setRangeSelect(null);
    setRangeSelectTarget(null);
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 1600);
  }, []);

  // "비우기" (both the single-tap 오늘 일정 비우기 icon next to the map, and
  // the toolbar's whole-plan 비우기) is destructive — a mis-tap while
  // AppBar's autosave is watching would push the empty result to whatever
  // server row activePlanId/draft pointed at within ~1.5s, with no version
  // history to recover from (now there is — itinerary_revisions, #258 —
  // but this toast is still the fast, no-round-trip undo for the common
  // case: a single mis-tap noticed right away). Both buttons are also
  // fully disabled in 뷰어 모드 (isViewerMode below) — 작업지시서
  // 2026-09-16 "계획 덮어쓰기가 재발했습니다" §3-①. 전체 비우기(툴바)는
  // 이 토스트에 더해 누르기 전에 "확인" 단계도 거친다(아래 clearConfirmOpen).
  // 작업지시서 2026-09-16 "남은 작업 + 데이터 안전장치" §3: 창을 10초로
  // 맞춘다(기존 8초에서 소폭 연장).
  const [undoToast, setUndoToast] = useState<{ message: string; onUndo: () => void } | null>(null);
  const undoToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showUndoToast = (message: string, onUndo: () => void) => {
    setUndoToast({ message, onUndo });
    if (undoToastTimer.current) clearTimeout(undoToastTimer.current);
    undoToastTimer.current = setTimeout(() => setUndoToast(null), 10000);
  };

  // 계획 저장 직후 공유 유도 — 작업지시서 2026-09-14 "공유 링크에도
  // 담아가기" §3: "계획을 다 짠 직후가 공유 확률이 가장 높은 순간인데
  // 그때 아무 말이 없다". 브라우저당 딱 한 번만 보여준다("매번 뜨면
  // 짜증난다") — localStorage에 본 적 있는지 남긴다.
  const [shareNudgeOpen, setShareNudgeOpen] = useState(false);
  const shareNudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const SHARE_NUDGE_SEEN_KEY = "tradule:shareNudgeSeenV1";
  const maybeShowShareNudge = () => {
    try {
      if (localStorage.getItem(SHARE_NUDGE_SEEN_KEY)) return;
      localStorage.setItem(SHARE_NUDGE_SEEN_KEY, "1");
    } catch {
      return; // localStorage 불가하면 조용히 스킵한다 — "한 번만" 보장을 못 하면 안 보여주는 쪽이 "매번 뜨는" 것보다 안전하다.
    }
    setShareNudgeOpen(true);
    if (shareNudgeTimer.current) clearTimeout(shareNudgeTimer.current);
    shareNudgeTimer.current = setTimeout(() => setShareNudgeOpen(false), 6000);
  };

  // ── Task 3: shared-link viewing (one-time load, not live collaboration) ──
  // Used to poll and push local edits straight back to the shared row every
  // ~1s, so anyone with the link could silently overwrite it for everyone
  // else (an accidental 비우기 from one viewer emptied it permanently, with
  // no way back). A shared link now behaves like a snapshot instead: it
  // loads once, and reopening the same link later shows the original data
  // exactly as it was sent.
  //
  // ⚠️ "local edits stay local" turned out to be only half-enforced —
  // 작업지시서 2026-09-16 "계획 덮어쓰기가 재발했습니다" §1/§2 실측:
  // loading someone else's (or course-open's) content here writes straight
  // into the SAME items/region the user's own working plan uses, without
  // touching activePlanId — so AppBar's autosave and the 초대하기/카카오톡
  // 공유 buttons, which key off activePlanId's remoteId, would silently
  // push this borrowed content over whatever real plan (or draft) was
  // active before navigating here. setViewerModeActive(true) below (for
  // anyone but the plan's own owner) is the actual fix: every save/share
  // path now refuses to run while it's set (see itineraryStore.ts
  // flushLiveState/savePlanAs and planSync.ts's syncPlanToServer).
  const hasJumpedToSharedDateRef = useRef(false);

  const { data: sharedData } = useQuery({
    queryKey: ["shared-itinerary", shareToken],
    queryFn: () => fetchSharedItinerary(shareToken as string),
    enabled: Boolean(shareToken),
    staleTime: Infinity,
  });

  // UI 게이팅용 — 스토어의 viewerModeActive와 같은 조건이지만, 저기는
  // 저장/공유 경로의 실제 방어(store/planSync.ts)라 렌더링 쪽에서 굳이
  // 다시 구독하지 않고 여기서 같은 조건을 그대로 계산한다("계획 저장"/
  // "카카오톡 공유"/"비우기" 버튼을 비활성화하는 용도일 뿐 — 실제 방어는
  // 이 값과 무관하게 이미 걸려 있다).
  // 이 화면의 내용이 "내 현재 계획"의 것인가 — 소유자라도 지금 열린 계획(activePlanId, 없으면 진행 중 초안)의 shareToken 이 이 URL 의 토큰과 다르면 items 는 빌려온 내용이다.
  // 작업지시서 2026-10-19 "담아간 계획의 상단 제목": 그때 헤더가 이전에 열려 있던 다른 여행("0711 오사카")의 제목을 보였고, 스위처로 계획을 바꾸면 빌려온 내용이
  // 그 계획에 흘러들 수 있었다 → 일치하지 않으면 뷰어 모드(제목은 이 계획의 실제 제목, 저장/스냅샷 차단)로 취급한다.
  const ownerMatchesOpenPlan = useItineraryStore((st) => {
    if (!shareToken) return false;
    const open = st.activePlanId ? st.savedPlans.find((p) => p.id === st.activePlanId) : st.draft;
    return open?.shareToken === shareToken;
  });
  // 시스템 코스 계획(비소유자)의 날짜는 빌드 시점 자리표시일 — 항공 칸에 넘기지 않는다(날짜 없는 조회).
  const flightPlanDates = useMemo(
    () => flightDatesForPlan(items, todayISODate(), { isContentPlan: sharedData?.isContentPlan === true, isOwner: sharedData?.isOwner === true }),
    [items, sharedData?.isContentPlan, sharedData?.isOwner],
  );

  const isViewerMode = Boolean(shareToken) && sharedData != null && (!sharedData.isOwner || !ownerMatchesOpenPlan);

  useEffect(() => {
    if (!sharedData) return;
    setViewerModeActive(!sharedData.isOwner || !ownerMatchesOpenPlan, sharedData.title, sharedData.isContentPlan === true);
  }, [sharedData, ownerMatchesOpenPlan, setViewerModeActive]);

  useEffect(() => {
    if (!sharedData) return;

    // 소유자 본인은 계속 정상 편집 화면(뷰어 모드 아님) — 그 외(공유
    // 받은 사람, course-open 콘텐츠를 연 누구나)는 이 내용이 "내
    // activePlanId가 가리키는 진짜 계획"이 아니라는 신호를 켠다.
    // 작업지시서 2026-09-16 "남은 작업 + 데이터 안전장치" §5: 상단 헤더가
    // 뷰어 모드에서도 activePlanId가 가리키는 내 계획 제목을 그대로
    // 보여줬다 — 지금 보고 있는 계획(sharedData)의 실제 제목을 넘긴다.
    setRegion(sharedData.region);
    setItems(sharedData.placesData);

    if (!hasJumpedToSharedDateRef.current && sharedData.placesData.length > 0) {
      hasJumpedToSharedDateRef.current = true;
      const itemDates = [...new Set(sharedData.placesData.map((i) => i.date))].sort();
      const earliestDate = itemDates[0];
      setActiveDate(earliestDate);
      setWindowStart(earliestDate);
      // 표시할 날짜 수를 이 계획의 실제 날짜 수에 맞춘다 — 작업지시서
      // 2026-09-08 "블로그에서 넘어온 코스가 비어 있습니다" §3: 아래
      // "adjusting state during render" 보정(activeDateChanged 블록)이
      // 원래 이 일을 맡고 있었지만, 그 보정은 `!visibleDates.includes(activeDate)`
      // 조건으로만 트리거되는데, 바로 위 setWindowStart(earliestDate)가
      // windowStart를 activeDate와 똑같이 맞춰버려 그 조건이 항상 거짓이
      // 된다 — 그래서 visibleDays 보정이 공유 링크를 처음 열 때는 전혀
      // 실행되지 않고 이전 값(기본 VISIBLE_DAYS=3, 또는 같은 세션에서
      // 앞서 보던 다른 계획의 값)이 그대로 남아 요청한 days와 다른 날짜
      // 수가 보였다(실측: 통영 1일 요청 → 2일 표시, 오사카 2일 요청 →
      // 4일 표시). 스토어의 items가 아니라 이 sharedData를 직접 기준으로
      // 계산해 타이밍에 흔들리지 않게 한다.
      const span = daysBetweenInclusive(itemDates[0], itemDates[itemDates.length - 1]);
      setVisibleDays(Math.min(MAX_VISIBLE_DAYS, Math.max(MIN_VISIBLE_DAYS, span)));
    }

    // A viewer's local `places` catalog may not have every place the trip's
    // items reference (e.g. the owner found it via search on their own
    // session) — synthesize a minimal marker so it's still visible.
    const missing = sharedData.placesData
      .filter((item) => !places.some((p) => p.id === item.placeId))
      .map((item) => {
        const { color, icon } = styleForCategory("Place", item.placeId);
        return {
          id: item.placeId,
          placeId: item.placeId,
          name: item.name,
          category: "Place",
          color,
          lat: item.coordinates.lat,
          lng: item.coordinates.lng,
          icon,
        } satisfies Place;
      });
    if (missing.length > 0) addPlaces(missing);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `places` intentionally excluded: only need it to seed missing markers once per incoming snapshot, not on every local places change
  }, [sharedData, setRegion, setItems, addPlaces, setActiveDate, setViewerModeActive]);

  // 이 화면을 벗어나면(다른 라우트로 이동해 언마운트되거나, shareToken
  // 자체가 없어지면) 뷰어 모드를 반드시 끈다 — zustand 스토어는 컴포넌트
  // 언마운트와 무관하게 살아남으므로, 여기서 안 끄면 남의 계획을 한 번
  // 본 뒤로 계속 자동 저장이 막힌 채로 남는다.
  useEffect(() => {
    if (!shareToken) return;
    return () => useItineraryStore.getState().leaveSharedView(shareToken);
  }, [shareToken]);

  // 코스 계획 화면 도착(course_plan_view) — 비소유자가 콘텐츠 계획을 뷰어로 열면 화면당 1번(작업지시서 2026-11-30).
  const coursePlanViewSent = useRef(false);
  useEffect(() => {
    if (!sharedData || sharedData.isOwner || sharedData.isContentPlan !== true || coursePlanViewSent.current) return;
    coursePlanViewSent.current = true;
    trackFeatureEvent("course_plan_view", "course", { region: sharedData.region ?? "", source: "course", via: currentPlanViewVia(), ...courseMeta(sharedData.title, sharedData.placesData) });
  }, [sharedData]);

  // "내 계획으로 담아가기" — 공유 링크를 받은 사람이 그 계획을 자기 것으로
  // 복사한다. 작업지시서 2026-09-14 "공유 링크에도 담아가기" §2. 로그인
  // 상태면 바로 서버에 새 계획을 만들고 그 계획으로 넘어간다. 비로그인이면
  // 의도를 sessionStorage에 남기고 로그인부터 시킨다 — next-auth signIn
  // 기본 콜백 URL이 현재 페이지라 로그인 후 이 공유 링크로 돌아오면 아래
  // effect가 이어서 실행한다(trip-posts copy, TripPostClient.tsx와 같은
  // 패턴 — §2 "#249에서 이미 만드신 흐름입니다. 재사용하세요").
  const [copyingShared, setCopyingShared] = useState(false);
  // TripPostClient.tsx의 runCopy와 같은 이유로 useCallback으로 감싸지
  // 않는다 — 이 렌더의 sharedData/shareToken을 그대로 참조하는 평범한
  // 클로저일 뿐이고, 아래 effect에서만 한 번 호출된다.
  // 담아가기 시트 — 작업지시서 2026-10-19: 누르면 바로 담지 않고 "언제 떠나세요?" 시트부터 연다. "assign"은 날짜 미정으로 담은 내 계획에 나중에 날짜를 정하는 같은 시트.
  const [dateSheet, setDateSheet] = useState<"copy" | "assign" | null>(null);
  const sharedSpanDays = (() => {
    const dates = (sharedData?.placesData ?? []).map((i) => i.date).sort();
    return dates.length === 0 ? 1 : daysBetweenInclusive(dates[0], dates[dates.length - 1]);
  })();
  const COPY_LOGIN_REASON = "이 계획을 담아가려면 로그인해주세요.";
  const copySource = resolvePlanCopySource(sharedData?.isContentPlan);
  const copyProps = (extra: Record<string, unknown> = {}, source: PlanCopySource = copySource) => planCopyProps(source, sharedData?.region, extra, courseMeta(sharedData?.title, sharedData?.placesData));
  const runCopyShared = async (token: string, choice: CopyPlanChoice = {}, resumed = false, storedSource?: string | null) => {
    const evSource = resolvePlanCopySource(sharedData?.isContentPlan, storedSource);
    setCopyingShared(true);
    const result = await copySharedItineraryToPlan(token, choice).catch(() => null);
    // 로그인 후 이어가기(PENDING_SHARED_COPY_KEY)로 들어온 경우만 plan_copy_resume 1건(작업지시서 2026-11-29).
    if (resumed) trackFeatureEvent("plan_copy_resume", "planner", copyProps({ ok: Boolean(result) }, evSource));
    if (!result) {
      showToast("담아가지 못했어요");
      setCopyingShared(false);
      return;
    }
    trackFeatureEvent("plan_copy_completed", "planner", copyProps({}, evSource));
    markPlanOrigin(copyOriginFromPlanCopySource(evSource));
    // 작업지시서 2026-10-19 §1⑤ — copy_plan { region, days, startOffsetDays, undated }
    trackFeatureEvent("copy_plan", "planner", {
      region: sharedData?.region ?? "",
      days: sharedSpanDays,
      startOffsetDays: choice.startDate ? daysBetweenInclusive(todayISODate(), choice.startDate) - 1 : 0,
      undated: Boolean(choice.undated),
    });
    // 작업지시서 §7 "담아온 계획에 출처 표시" — 새 계획 페이지로 넘어가면
    // 이 컴포넌트가 언마운트돼 토스트가 안 보이므로, 잠깐 보여준 뒤 넘어간다.
    showToast(`${sharedData?.authorName ?? "여행자"}님의 계획을 담았어요`);
    // 방금 만든 복사본을 현재 계획으로 전환한다 — 안 그러면 헤더가 이전에 열려 있던 다른 여행의 제목을 보이고 자동 저장도 그쪽을 향한다(작업지시서 2026-10-19 §4②).
    // 저장 한도(10개)에 걸려 전환하지 못하면 위 ownerMatchesOpenPlan 가 뷰어 모드로 취급해 제목은 복사본 것으로 나오고 아무것도 덮어쓰지 않는다.
    useItineraryStore.getState().adoptRemotePlan({ id: result.id, title: result.title, region: result.region, placesData: result.placesData, shareToken: result.shareToken });
    setTimeout(() => router.push(`/planner/${result.shareToken}`), 700);
  };
  const handleCopySharedItinerary = (extra: Record<string, unknown> = {}) => {
    if (!shareToken) return;
    trackFeatureEvent("plan_copy_click", "planner", copyProps({ ...extra, browser: currentBrowserKind() }));
    setDateSheet("copy");
  };
  // 시트에서 날짜(또는 미정)를 고른 뒤 — 비로그인이면 선택값을 함께 남기고 로그인시킨다(날짜 선택 → 로그인 → 담기 순서에서 선택값 유지, §1④).
  const handleCopyChoice = (choice: CopyPlanChoice) => {
    if (!shareToken) return;
    trackFeatureEvent("plan_copy_choice", "planner", copyProps({ undated: Boolean(choice.undated) }));
    abandonRef.current?.settle();
    setDateSheet(null);
    if (!session?.user) {
      try {
        sessionStorage.setItem(PENDING_SHARED_COPY_KEY, JSON.stringify({ token: shareToken, ...choice, source: copySource }));
      } catch {
        // 프라이빗 모드 등으로 sessionStorage를 못 쓰면 그냥 매번 다시
        // 눌러야 할 뿐 — 로그인 자체는 계속 진행한다.
      }
      trackFeatureEvent("plan_copy_login_shown", "planner", copyProps());
      setLoginReason(COPY_LOGIN_REASON);
      setLoginOpen(true);
      return;
    }
    void runCopyShared(shareToken, choice);
  };
  // 담아가기 시트가 열린 채 화면이 사라지면 plan_copy_sheet_abandon 1건(시트 열 때마다 최대 1번).
  // via: "pagehide"(탭 닫기·숨김) | "unmount"(뒤로 가기 등 앱 안 이동). 선택·닫기로 끝난 시트는 settle 되어 보내지 않는다.
  const abandonRef = useRef<ReturnType<typeof createSheetAbandonReporter> | null>(null);
  useEffect(() => {
    if (dateSheet !== "copy") return;
    const reporter = createSheetAbandonReporter((via) => trackFeatureEvent("plan_copy_sheet_abandon", "planner", copyProps({ via })));
    abandonRef.current = reporter;
    const unbind = bindSheetAbandon(reporter, window, document);
    return () => {
      unbind();
      // 선택·닫기는 settle 로 이미 끝났으므로, 여기까지 살아 있으면 화면이 사라진 것(언마운트).
      reporter.fire("unmount");
      if (abandonRef.current === reporter) abandonRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- copyProps 는 렌더마다 새로 만들어지는 클로저라 시트 열림 상태만 의존한다.
  }, [dateSheet]);
  useEffect(() => {
    if (!shareToken || !session?.user) return;
    let pending: PendingSharedCopy | null = null;
    try {
      pending = parsePendingSharedCopy(sessionStorage.getItem(PENDING_SHARED_COPY_KEY));
    } catch {
      return;
    }
    if (!pending || !shouldResumeSharedCopy(pending, shareToken, true)) return;
    const choice: CopyPlanChoice = { startDate: pending.startDate, undated: pending.undated };
    sessionStorage.removeItem(PENDING_SHARED_COPY_KEY);
    // 마이크로태스크로 미룬다 — runCopyShared가 곧바로 setCopyingShared(true)를
    // 부르는데, 이펙트 본문에서 동기적으로 setState를 부르면 안 된다는
    // 규칙(react-hooks/set-state-in-effect) 때문이다.
    queueMicrotask(() => {
      void runCopyShared(shareToken, choice, true, pending?.source);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runCopyShared는 이 렌더의 shareToken을 그대로 참조하는 안정적인 클로저일 뿐이라, 의존성에 넣으면 매 렌더 재실행된다.
  }, [shareToken, session?.user]);

  // 날짜 미정으로 담은 내 계획(항목에 dayNumber)이거나, 보고 있는 게 콘텐츠 공유 일정(날짜가 "만든 날"일 뿐)이면 날짜 대신 "N일차"로 보여 준다.
  const viewerContentPlan = useItineraryStore((st) => st.viewerContentPlan);
  // 공용 규칙(src/lib/planDay.ts) — 컬럼 헤더·토스트·예산 팝업·숙소 배너 모두 이걸로 날짜 또는 "N일차"를 정한다.
  const dayLabel = (date: string) => formatPlanDay(date, items, viewerContentPlan);
  const hasUndatedItems = !isViewerMode && items.some((i) => i.dayNumber != null);

  const searchParams = useSearchParams();
  const openDetailId = searchParams.get("openDetail");

  const registerAt = (
    place: Place,
    date: string,
    hour: number,
    minute = 0,
    budget?: number,
    durationMinutes?: number,
    budgetCurrency?: CurrencyCode,
  ) => {
    addItem({
      placeId: place.id,
      name: place.name,
      date,
      time: formatTime(hour, minute),
      coordinates: { lat: place.lat, lng: place.lng },
      budget,
      budgetCurrency,
      durationMinutes,
    });
  };

  const openCreateModal = (place: Place) => setScheduleTarget({ mode: "create", place });

  // 일정 카드 클릭 → 장소 상세 시트를 먼저(검색으로 담은 장소와 같은 컴포넌트), 그 아래 버튼으로 기존 "일정 수정" 모달 — 작업지시서
  // 2026-10-16 §2-②. 코스에서 저장된 항목은 이름·좌표뿐이라 시트가 열 때 런타임으로 사진·평점·주소를 조회한다.
  const openEditModal = (item: ItineraryItem) => {
    const place = detailPlaceForItem(item, places, fallbackDisplay);
    setDetailScheduleItem(item);
    setDetailPlace(place);
  };

  const cancelPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    setPressingId(null);
  };

  // ── desktop map-panel resize handle — same pointer-capture pattern as
  // ScheduledCard's own resize handles (immediate capture on this small
  // dedicated element's own pointerdown, live-local-state during drag,
  // committed to the store on release). ──
  const mapResizeRef = useRef<{ y: number; height: number } | null>(null);
  const handleMapResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    mapResizeRef.current = { y: e.clientY, height: plannerMapHeight };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const handleMapResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const anchor = mapResizeRef.current;
    if (!anchor) return;
    const next = Math.max(280, Math.min(800, Math.round(anchor.height + (e.clientY - anchor.y))));
    setLiveMapHeight(next);
  };
  const handleMapResizeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!mapResizeRef.current) return;
    mapResizeRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Already released — nothing to do.
    }
    setLiveMapHeight((h) => {
      if (h != null) setPlannerMapHeight(h);
      return null;
    });
  };

  // ── empty-cell range-select (see refs/state above) ──
  const cancelPendingRangeSelect = () => {
    if (rangeSelectTimer.current) clearTimeout(rangeSelectTimer.current);
    rangeSelectTimer.current = null;
    rangeSelectStart.current = null;
    setPressIndicator(null);
  };

  // Auto-scroll the board while a committed range-drag's pointer sits near
  // the top/bottom edge of the visible area, so the drag can reach hours
  // currently off-screen instead of getting stuck at the viewport edge.
  const autoScrollFrame = useRef<number | null>(null);
  const autoScrollSpeed = useRef(0);
  const AUTO_SCROLL_EDGE_PX = 64;
  const AUTO_SCROLL_MAX_SPEED = 14;
  const stopAutoScroll = () => {
    if (autoScrollFrame.current != null) cancelAnimationFrame(autoScrollFrame.current);
    autoScrollFrame.current = null;
    autoScrollSpeed.current = 0;
  };
  const runAutoScroll = () => {
    const el = boardRef.current;
    if (!el || autoScrollSpeed.current === 0) {
      autoScrollFrame.current = null;
      return;
    }
    el.scrollTop += autoScrollSpeed.current;
    autoScrollFrame.current = requestAnimationFrame(runAutoScroll);
  };
  const updateAutoScroll = (clientY: number) => {
    const el = boardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let speed = 0;
    if (clientY > rect.bottom - AUTO_SCROLL_EDGE_PX) {
      speed = (Math.min(1, (clientY - (rect.bottom - AUTO_SCROLL_EDGE_PX)) / AUTO_SCROLL_EDGE_PX)) * AUTO_SCROLL_MAX_SPEED;
    } else if (clientY < rect.top + AUTO_SCROLL_EDGE_PX) {
      speed = -(Math.min(1, (rect.top + AUTO_SCROLL_EDGE_PX - clientY) / AUTO_SCROLL_EDGE_PX)) * AUTO_SCROLL_MAX_SPEED;
    }
    autoScrollSpeed.current = speed;
    if (speed !== 0 && autoScrollFrame.current == null) autoScrollFrame.current = requestAnimationFrame(runAutoScroll);
    else if (speed === 0) stopAutoScroll();
  };

  /**
   * Real presses aren't perfectly still — lift-off in particular tends to
   * carry a few px of unintentional slide as contact area shrinks (common
   * capacitive-touchscreen behavior). Without a floor, that alone was
   * enough sub-15-minute rounding noise to occasionally round the very
   * first live-grow tick straight up to MIN_DRAG_SELECT_MINUTES(30), so a
   * plain press-and-release read as a deliberate 30-minute drag and jumped
   * straight to the modal instead of leaving the 15-minute box to activate
   * (reported live, 2026-08-15: "짧게 눌렀다 뗐을때 15분짜리 박스 안 남아,
   * 모달은 열려"). Mirrors the pending-phase's own 8px cancel-threshold
   * (see handleGridCellDown/Move above) for the same reason, just applied
   * after commit instead of before.
   */
  const RANGE_GROW_DEADZONE_PX = 16;

  // Recomputes the live duration for a committed range-drag — same anchored
  // (start fixed, duration grows/shrinks) math as the bottom resize handle
  // below, just fed by the ongoing grid-cell drag instead of the handle's
  // own pointer events. Re-reads the day column's rect fresh every call
  // (rather than a value cached once at press-start) so it stays correct
  // even as auto-scroll moves the column under the finger.
  const updateActiveRangeDrag = (clientY: number) => {
    const active = activeRangeDrag.current;
    if (!active) return;
    // Below the dead zone, leave the duration exactly as the long-press
    // commit set it (RESIZE_STEP_MINUTES) — don't even recompute. Once past
    // it, growth uses the live absolute position (not a delta from here),
    // same as always, so auto-scroll dragging the column under a
    // now-stationary finger still keeps working mid-drag.
    if (Math.abs(clientY - active.commitClientY) < RANGE_GROW_DEADZONE_PX) return;
    const top = active.el.getBoundingClientRect().top;
    const raw = ((clientY - top) / slotHeight) * 60;
    const pointerMinutes = Math.round(raw / RESIZE_STEP_MINUTES) * RESIZE_STEP_MINUTES;
    const durationMinutes = Math.max(RESIZE_STEP_MINUTES, Math.min(DAY_MINUTES - active.anchorMinutes, pointerMinutes - active.anchorMinutes));
    setRangeSelect({ date: active.date, startMinutes: active.anchorMinutes, durationMinutes });
  };

  // Pointerdown on an empty grid cell shows an immediate 15-minute-snapped
  // press indicator (so the tap visibly registers right away) and arms a
  // short long-press — never calls preventDefault/setPointerCapture itself,
  // so an ordinary touch-scroll swipe over the timeline is completely
  // unaffected while we're still waiting to see if this is a hold. Only a
  // press held mostly still for the delay commits: it drops a 15-minute
  // draft at that time and, from that point on, keeps tracking the SAME
  // touch (capture + preventDefault on every subsequent move — see the
  // comment on the refs above for why plain capture alone wasn't enough)
  // so continuing to drag without lifting grows the draft live, with
  // auto-scroll near the viewport edge. Letting go and grabbing the
  // separate top/bottom resize handles afterward still works too. 140ms
  // (halved from 280ms, 2026-08-15 — still felt sluggish) rather than the
  // map-pin drag's 500ms; the 8px cancel-threshold below still guards
  // against mistaking a scroll for a hold during the pending phase. A
  // shorter delay also modestly helps the touch-scroll-hijack race noted
  // below — the sooner touch-action:none actually lands, the less time
  // Chrome's own gesture recognizer has to lean toward "this is a scroll"
  // first.
  const RANGE_SELECT_LONG_PRESS_MS = 140;
  /** A release at or above this opens the modal directly (no confirm bar) — reads as an intentional pick, not just the long-press's initial 15-minute commit. Below this, handleGridCellUp leaves the box as-is instead of discarding it (see there) — tap-to-confirm/the resize handles are still available. */
  const MIN_DRAG_SELECT_MINUTES = 30;
  const handleGridCellDown = (e: React.PointerEvent<HTMLDivElement>, date: string) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-scheduled-card], [data-spillover-strip]")) return;
    const el = e.currentTarget;
    const pointerId = e.pointerId;
    const top = el.getBoundingClientRect().top;
    const raw = ((e.clientY - top) / slotHeight) * 60;
    const anchorMinutes = Math.max(0, Math.min(DAY_MINUTES - RESIZE_STEP_MINUTES, Math.round(raw / RESIZE_STEP_MINUTES) * RESIZE_STEP_MINUTES));
    rangeSelectStart.current = { x: e.clientX, y: e.clientY };
    setPressIndicator({ date, startMinutes: anchorMinutes });
    rangeSelectTimer.current = setTimeout(() => {
      setPressIndicator(null);
      setRangeSelect({ date, startMinutes: anchorMinutes, durationMinutes: RESIZE_STEP_MINUTES });
      try {
        el.setPointerCapture(pointerId);
        // setPointerCapture only redirects *event dispatch* — it doesn't by
        // itself stop the browser's own default touch scrolling for this
        // pointer, and calling preventDefault() on the ongoing pointermoves
        // (handleGridCellMove below) can lose that race if Chrome's own
        // gesture recognizer already leaned toward "this is a scroll" from
        // the small pre-commit movement, even though it stayed under our
        // 8px cancel threshold. Setting touch-action:none directly on the
        // element right now — synchronously, via the DOM node rather than
        // waiting on a React re-render — is what actually and reliably
        // suppresses it; restored on release/cancel below.
        el.style.touchAction = "none";
        // The original pointerdown Y (not "now") — the dead zone in
        // updateActiveRangeDrag measures from where the finger actually
        // first touched, so drift accumulated across the whole press (not
        // just after commit) counts toward it.
        activeRangeDrag.current = { date, el, anchorMinutes, pointerId, commitClientY: rangeSelectStart.current?.y ?? e.clientY };
      } catch {
        // Pointer already released before the timer fired — the draft still
        // shows (from setRangeSelect above), just without live-drag growth;
        // the resize handles remain available either way.
      }
    }, RANGE_SELECT_LONG_PRESS_MS);
  };

  const handleGridCellMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeRangeDrag.current) {
      // Committed — suppress native scroll for this pointer (we're driving
      // our own auto-scroll instead) and resize live.
      e.preventDefault();
      updateActiveRangeDrag(e.clientY);
      updateAutoScroll(e.clientY);
      return;
    }
    const anchor = rangeSelectStart.current;
    if (!anchor) return;
    // Still waiting on the long-press — cancel it if this looks like a
    // scroll/normal gesture instead of a held-still press.
    if (Math.hypot(e.clientX - anchor.x, e.clientY - anchor.y) > 8) cancelPendingRangeSelect();
  };

  /** Shared cleanup for both a real release and a cancelled gesture — pointer capture, touch-action, refs, auto-scroll. Doesn't touch `rangeSelect` itself; callers decide what happens to the draft. */
  const releaseActiveRangeDrag = (e: React.PointerEvent<HTMLDivElement>, active: NonNullable<typeof activeRangeDrag.current>) => {
    try {
      e.currentTarget.releasePointerCapture(active.pointerId);
    } catch {
      // Already released — nothing to do.
    }
    active.el.style.touchAction = "";
    activeRangeDrag.current = null;
    stopAutoScroll();
  };

  const handleGridCellUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = activeRangeDrag.current;
    if (active) {
      releaseActiveRangeDrag(e, active);
      // Straight into the modal on release for a real drag — no more
      // confirm bar (계획 탭 후속 작업지시서, 2026-08-15). Below the
      // threshold, LEAVE the box as-is instead of discarding it — a plain
      // press-and-release with no further drag commits at
      // RESIZE_STEP_MINUTES(15) via handleGridCellDown's timer, and an
      // earlier version silently dropped that here on the theory that it
      // reads as an accidental tap. Live feedback (2026-08-15) was the
      // opposite: pressing a slot should visibly "activate" it and hold —
      // the user then grows/shrinks it via the top/bottom handles or a
      // fresh drag, or taps the box (confirmRangeSelect) to open the modal
      // as-is. Only a release that already reached a decisive size skips
      // straight to the modal.
      if (rangeSelect && rangeSelect.durationMinutes >= MIN_DRAG_SELECT_MINUTES) {
        setRangeSelectTarget(rangeSelect);
        setRangeSelect(null);
      }
      return;
    }
    cancelPendingRangeSelect();
  };

  /**
   * pointercancel ≠ pointerup — a cancel means the BROWSER interrupted the
   * gesture (most often its own touch-scroll recognizer deciding to take
   * over mid-drag despite the synchronous touch-action:none set at commit
   * time; a known-fragile race noted on handleGridCellDown above), not that
   * the user chose to let go. Unlike handleGridCellUp, this never opens the
   * modal even if the box had already reached MIN_DRAG_SELECT_MINUTES — an
   * interruption isn't a confirmation. Just cleanup, `rangeSelect` is left
   * exactly as it was (same "leave it, don't discard" as handleGridCellUp's
   * below-threshold case) — the box stays on screen at whatever size it had
   * reached, and the tap-to-confirm handler on the box itself (below) or
   * the resize handles are how the user picks it back up.
   */
  const handleGridCellCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = activeRangeDrag.current;
    if (active) {
      releaseActiveRangeDrag(e, active);
      return;
    }
    cancelPendingRangeSelect();
  };

  /** Tap-to-confirm on the draft box itself — the only way to open the modal for a draft that a pointercancel froze mid-drag (see handleGridCellCancel above), and also just a faster path than re-dragging when the box already looks right. No threshold check here: seeing the box at all means a real drag already committed past the long-press. */
  const confirmRangeSelect = () => {
    if (!rangeSelect) return;
    setRangeSelectTarget(rangeSelect);
    setRangeSelect(null);
  };

  // ── draft resize handles — same math/pattern as ScheduledCard's own
  // handles below, just writing into local `rangeSelect` state instead of
  // dispatching to the store. Immediate setPointerCapture on their own
  // pointerdown is safe here (unlike the large grid cells above) because
  // these are small dedicated handle elements, not something a user would
  // ever try to scroll the page from. ──
  const draftResizeRef = useRef<{ y: number; duration: number } | null>(null);
  const handleDraftResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (!rangeSelect) return;
    draftResizeRef.current = { y: e.clientY, duration: rangeSelect.durationMinutes };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const handleDraftResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const anchor = draftResizeRef.current;
    if (!anchor) return;
    const deltaMinutes = ((e.clientY - anchor.y) / slotHeight) * 60;
    const snapped = Math.round((anchor.duration + deltaMinutes) / RESIZE_STEP_MINUTES) * RESIZE_STEP_MINUTES;
    setRangeSelect((cur) => {
      if (!cur) return cur;
      const clamped = Math.max(RESIZE_STEP_MINUTES, Math.min(DAY_MINUTES - cur.startMinutes, snapped));
      return { ...cur, durationMinutes: clamped };
    });
    updateAutoScroll(e.clientY);
  };
  const handleDraftResizeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draftResizeRef.current) return;
    draftResizeRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Already released — nothing to do.
    }
    stopAutoScroll();
  };

  const draftTopResizeRef = useRef<{ y: number; start: number; duration: number } | null>(null);
  const handleDraftTopResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (!rangeSelect) return;
    draftTopResizeRef.current = { y: e.clientY, start: rangeSelect.startMinutes, duration: rangeSelect.durationMinutes };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const handleDraftTopResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const anchor = draftTopResizeRef.current;
    if (!anchor) return;
    const end = anchor.start + anchor.duration;
    const deltaMinutes = ((e.clientY - anchor.y) / slotHeight) * 60;
    const snappedStart = Math.round((anchor.start + deltaMinutes) / RESIZE_STEP_MINUTES) * RESIZE_STEP_MINUTES;
    const clampedStart = Math.max(0, Math.min(snappedStart, end - RESIZE_STEP_MINUTES));
    setRangeSelect((cur) => (cur ? { date: cur.date, startMinutes: clampedStart, durationMinutes: end - clampedStart } : cur));
    updateAutoScroll(e.clientY);
  };
  const handleDraftTopResizeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draftTopResizeRef.current) return;
    draftTopResizeRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Already released — nothing to do.
    }
    stopAutoScroll();
  };

  // Approximate coordinates for a manually-typed (unsearched) place — see
  // RangeSelectPlaceModal. Averages this plan's own scheduled stops so the
  // marker lands somewhere in the right city, not literally nowhere;
  // Seoul is the last-resort default already used elsewhere (LiveResultsMap
  // etc.) whenever there's nothing else to go on.
  const fallbackCoordsForManualPlace = () => {
    const sample = itemPlaces.length > 0 ? itemPlaces : savedPlaces;
    if (sample.length === 0) return { lat: 37.5665, lng: 126.978 };
    return {
      lat: sample.reduce((sum, p) => sum + p.lat, 0) / sample.length,
      lng: sample.reduce((sum, p) => sum + p.lng, 0) / sample.length,
    };
  };

  const handleRangeSelectConfirm = (place: Place, startMinutes: number, durationMinutes: number) => {
    if (!rangeSelectTarget) return;
    const { date } = rangeSelectTarget;
    addPlaces([place]);
    registerAt(place, date, Math.floor(startMinutes / 60), startMinutes % 60, undefined, durationMinutes);
    setRangeSelectTarget(null);
    showToast(`${place.name} · ${dayLabel(date)} ${pad2(Math.floor(startMinutes / 60))}:${pad2(startMinutes % 60)}`);
  };

  // Search result / trend-sheet selection adapter target: both land here as
  // an already-normalized Place, get merged into the map's place list, and
  // immediately become schedulable like any seeded/trend marker.
  //
  // A single search-discovered place needs the map to pan/zoom straight to
  // it, not the generic "smart zoom" fitBounds below — that fits every
  // *existing* marker too, so searching for a place in a totally different
  // city/country than whatever's already on the map (e.g. the Fukuoka/
  // Yufuin seed data) zoomed out far enough to fit both, looking like a
  // country-level view instead of landing on the place just searched for.
  // skipNextFitRef tells the smart-zoom effect below to skip its own
  // fitBounds this one time, so this explicit pan/zoom isn't immediately
  // overridden once `places` updates and that effect re-runs.
  // Pans/zooms whichever map engine is currently active (region-dependent)
  // to a single place — shared by handlePlaceDiscovered/panToSavedPlace
  // below so neither has to know which SDK is live.
  const panToAndZoom = (place: Place) => {
    if (isDomestic) {
      const map = kakaoMapRef.current;
      if (!map) return;
      // Re-measure before panning — on the packaged app, picking a search
      // result closes the on-screen keyboard, which resizes the WebView's
      // visible viewport (and the map container with it) right around the
      // same moment. The SDK computed panTo/setLevel against whatever size
      // it last measured, so panning immediately (before that resize
      // settles) lands the camera off from the actual place — the "map
      // shows a spot away from what I searched for on the app" bug. Never
      // observed on desktop web since nothing resizes the container there
      // after a search selection. See mapResize.ts.
      nudgeKakaoMapResize(map, () => {
        map.panTo(new (getKakaoMaps().LatLng)(place.lat, place.lng));
        map.setLevel(4);
      });
    } else {
      const map = googleMapRef.current;
      if (!map) return;
      nudgeGoogleMapResize(map, () => {
        map.panTo({ lat: place.lat, lng: place.lng });
        map.setZoom(15);
      });
    }
  };

  const handlePlaceDiscovered = (place: Place) => {
    addPlaces([place]);
    setPendingSearchPlace(place);
    // 검색 결과를 고르면 지도만 이동하고 정보 카드가 안 뜨던 문제(작업지시서
    // 2026-09-09 "계획 탭 지도에서 장소 정보가 좌표만 나옵니다" §4) — 검색
    // 결과엔 이미 평점·카테고리·주소가 다 있으니, POI 클릭과 같은 말풍선을
    // 그대로 띄운다(재조회 불필요).
    clickedPlaceIdRef.current = place.placeId || null;
    setClickedPlace({ place, loading: false });
    showToast(`${place.name} added to map`);
    skipNextFitRef.current = true;
    panToAndZoom(place);
  };

  const panToSavedPlace = (place: Place) => {
    setSelectedSavedId(place.id);
    panToAndZoom(place);
  };

  // Single entry point for "open the detail overlay for this place" —
  // every trigger (관심 장소 search, saved-list row, trend card tap, the
  // /discover -> ?openDetail handoff) goes through this so the main map
  // is always panned/zoomed to match, not just whichever trigger happened
  // to also call panToSavedPlace before.
  const openDetailFor = (place: Place) => {
    setDetailPlace(place);
    panToSavedPlace(place);
  };

  // ── /discover -> /planner?openDetail={placeId} handoff ──
  // /discover pushes the clicked spot into `places` (via addPlaces) before
  // navigating here, so it's already findable by id; no second map
  // provider or API round-trip needed on the /discover side.
  useEffect(() => {
    if (!openDetailId) return;
    const found = places.find((p) => p.id === openDetailId) ?? savedPlaces.find((p) => p.id === openDetailId);
    if (found) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- genuinely syncing from an external system (the URL), not state derivable during render; the URL cleanup right below is itself only valid in an effect
      setTab("saved");
      openDetailFor(found);
    }
    // Plain history.replaceState rather than router.replace() — this is a
    // display-only cleanup (no new RSC payload/content needed for the same
    // page), and router.replace() was observed to not actually update the
    // visible URL for a search-param-only change to the current route.
    window.history.replaceState(null, "", "/planner");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires once per incoming openDetailId, not on every places/savedPlaces update
  }, [openDetailId]);

  // 관심 장소 tab's search — a selection opens the detail overlay (mini
  // map + category/memo edit) rather than saving immediately; the actual
  // savedPlaces write happens on the overlay's own "저장하기" button.
  const handleSavedPlaceDiscovered = (place: Place) => {
    openDetailFor(place);
  };

  const handleSaveDetailPlace = (place: Place) => {
    upsertSavedPlace(place);
    showToast(`${place.name} 저장됨`);
    setDetailPlace(null);
  };

  // 좌표만 아는 동안(placeId 조회 중이거나, 애초에 placeId가 없는 바닥
  // 좌표 클릭) 보여줄 임시 Place — 이름 외 다른 필드는 비워 말풍선이
  // "불러오는 중…"/"선택한 위치"만 보여주게 한다.
  const placeholderClickedPlace = (lat: number, lng: number, name: string): Place => {
    const id = `map-click-${lat.toFixed(5)},${lng.toFixed(5)}`;
    const { color, icon } = styleForCategory("Place", id);
    return { id, placeId: "", name, category: "Place", color, icon, lat, lng };
  };

  // Map click-to-save/schedule: a POI icon click carries a placeId — Google-only,
  // Kakao's SDK has no equivalent so a domestic click's `info.placeId` is
  // always null and this branch never runs for it. 작업지시서 2026-09-09
  // "계획 탭 지도에서 장소 정보가 좌표만 나옵니다" §2/§3: 예전엔
  // PlacesService.getDetails(fields:["name"])로 이름만(그것도 지도
  // 언어대로, 대개 영문) 받아왔는데, 이제 /api/places/search?placeId=로
  // 서버를 거쳐 탐색 탭과 같은 전체 정보(한글 이름·평점·리뷰수·카테고리·
  // 주소·사진)를 받는다. 바닥 좌표 클릭(placeId 없음)은 그냥 일반
  // 라벨("선택한 위치")로 대체한다.
  const handleMapClick = (info: MapClickInfo) => {
    if (info.placeId) {
      clickedPlaceIdRef.current = info.placeId;
      setClickedPlace({ place: placeholderClickedPlace(info.lat, info.lng, "불러오는 중…"), loading: true });
      fetch(`/api/places/search?placeId=${encodeURIComponent(info.placeId)}`)
        .then((res) => res.json())
        .then((data: { places?: Place[] }) => {
          // Ignore a response that arrives after the user's already clicked
          // somewhere else (or closed the popup).
          if (clickedPlaceIdRef.current !== info.placeId) return;
          const found = data.places?.[0];
          setClickedPlace({ place: found ?? placeholderClickedPlace(info.lat, info.lng, "선택한 위치"), loading: false });
        })
        .catch(() => {
          if (clickedPlaceIdRef.current !== info.placeId) return;
          setClickedPlace({ place: placeholderClickedPlace(info.lat, info.lng, "선택한 위치"), loading: false });
        });
    } else {
      clickedPlaceIdRef.current = null;
      setClickedPlace({ place: placeholderClickedPlace(info.lat, info.lng, "선택한 위치"), loading: false });
    }
  };

  const handleSaveClickedPlace = () => {
    if (!clickedPlace) return;
    upsertSavedPlace(clickedPlace.place);
    showToast(`${clickedPlace.place.name} 관심 장소에 저장됨`);
    setClickedPlace(null);
  };

  // 지도 말풍선의 "일정에 추가" — handleScheduleFromDetail(관심 장소 →
  // 일정)과 같은 패턴: 계획이 여러 개면 어느 계획에 넣을지 먼저 묻고,
  // 하나뿐이면(또는 없으면) 바로 ScheduleModal을 연다.
  const handleScheduleClickedPlace = () => {
    if (!clickedPlace) return;
    const place = clickedPlace.place;
    addPlaces([place]);
    setClickedPlace(null);
    setTab("schedule");
    if (savedPlans.length > 0) {
      setSchedulePickerPlace(place);
    } else {
      openCreateModal(place);
    }
  };

  // 지도 말풍선(요약)을 탭하면 같은 장소의 전체 상세 시트를 연다 —
  // 작업지시서 2026-09-09 "장소 상세 화면 통일" §3: "말풍선(요약) → 누르면
  // → 상세 시트(전체)". 이미 있는 openDetailFor(관심 장소 탭의 "딥 다이브")
  // 를 그대로 재사용 — 새 컴포넌트를 만들지 않는다.
  const handleOpenClickedPlaceDetail = () => {
    if (!clickedPlace || clickedPlace.loading) return;
    const place = clickedPlace.place;
    setClickedPlace(null);
    openDetailFor(place);
  };

  // "관심 장소 -> 일정" — closes the detail overlay and opens the same
  // ScheduleModal used everywhere else, instead of silently auto-filling
  // the next free hour, so this path stays consistent with "no more
  // silent auto-add." When more than one saved plan exists, asks which one
  // the place should land in first (SchedulePlanPickerModal below) instead
  // of always dropping it into whatever the working itinerary currently
  // holds — with just one (or zero) plans there's no real choice to make,
  // so that step is skipped.
  const handleScheduleFromDetail = (place: Place) => {
    setDetailPlace(null);
    setTab("schedule");
    if (savedPlans.length > 0) {
      setSchedulePickerPlace(place);
    } else {
      openCreateModal(place);
    }
  };

  // Whether switching the working itinerary to a different saved plan right
  // now would drop something un-snapshotted — either edits that have
  // diverged from `activePlanId`'s last save, or (with no active plan at
  // all) any stops in an itinerary that was never saved as a plan yet.
  const hasUnsavedPlanChanges = activePlanId
    ? JSON.stringify(items) !== JSON.stringify(activePlan?.items ?? [])
    : items.length > 0;

  const handleSchedulePlanPicked = (target: SchedulePlanTarget) => {
    const place = schedulePickerPlace;
    setSchedulePickerPlace(null);
    if (!place) return;
    if (target.type === "existing") {
      // loadPlan swaps activeDate to that plan's own last-saved date, which
      // can land far outside the currently visible 3-day window — without
      // this, the new stop gets added successfully but silently scrolls out
      // of view (looks exactly like "it didn't get added" — see the
      // schedule-window comment above windowStart's declaration).
      const plan = savedPlans.find((p) => p.id === target.planId);
      loadPlan(target.planId);
      if (plan) {
        setWindowStart(plan.activeDate);
        showToast(`"${plan.name}" 계획으로 전환했어요`);
      }
    } else if (target.type === "new") {
      clearAllItems();
      savePlanAs(target.name);
    }
    openCreateModal(place);
  };

  const handleOptimizeRoute = () => {
    const optimized = optimizeRoute(activeDate);
    showToast(optimized ? "동선이 최적화되었습니다" : "최적화하려면 3개 이상의 장소가 필요해요");
    // 홈 온보딩 스테퍼 3단계("동선 자동 정리") 완료 신호 — 서버 저장 불필요.
    if (optimized) localStorage.setItem(ROUTE_OPTIMIZED_ONCE_KEY, "1");
  };

  // ── slot hit-testing (multi-day grid, keyed by "date|hour") ──
  const registerSlotRef = useCallback((date: string, hour: number, el: HTMLDivElement | null) => {
    slotRefs.current[`${date}|${hour}`] = el;
  }, []);

  const slotUnder = (cx: number, cy: number): { date: string; hour: number } | null => {
    for (const [key, el] of Object.entries(slotRefs.current)) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) {
        const [date, hourStr] = key.split("|");
        return { date, hour: Number(hourStr) };
      }
    }
    return null;
  };

  const startDrag = (place: Place, clientX: number, clientY: number) => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return;
    setDrag({ place, x: clientX - rect.left, y: clientY - rect.top });

    const move = (ev: PointerEvent) => {
      const r = boardRef.current!.getBoundingClientRect();
      setDrag((d) => (d ? { ...d, x: ev.clientX - r.left, y: ev.clientY - r.top } : d));
      setHoverSlot(slotUnder(ev.clientX, ev.clientY));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const dropped = slotUnder(ev.clientX, ev.clientY);
      if (dropped) {
        if (isHourTaken(dropped.date, dropped.hour)) showToast(`${pad2(dropped.hour)}:00 is already booked`);
        else {
          // Dragging a pin that's already on today's schedule reschedules
          // it (moveItem) instead of adding a second stop at the same
          // place — only a brand-new (not-yet-scheduled) pin creates one.
          const existing = pressSource.current === "pin" ? schedule.find((s) => s.placeId === place.id) : undefined;
          if (existing) moveItem(existing.id, dropped.date, dropped.hour);
          else {
            registerAt(place, dropped.date, dropped.hour, 0);
            if (place.id === pendingSearchPlace?.id) setPendingSearchPlace(null);
          }
          showToast(`${place.name} · ${dayLabel(dropped.date)} ${pad2(dropped.hour)}:00`);
        }
      }
      setDrag(null);
      setHoverSlot(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ── marker press handlers (click vs long-press-drag) ──
  const onDown = (place: Place, e: React.PointerEvent) => {
    e.preventDefault();
    firedLong.current = false;
    startPos.current = { x: e.clientX, y: e.clientY };
    last.current = { x: e.clientX, y: e.clientY };
    setPressingId(place.id);
    pressTimer.current = setTimeout(() => {
      firedLong.current = true;
      setPressingId(null);
      // Safe to dismiss the trend sheet here (if the press started on a
      // card) — drag tracking is already bound to window-level listeners
      // at this point, not to the card element, so closing the sheet out
      // from under the pointer can't cause the drag to lose its target.
      setSheetOpen(false);
      startDrag(place, last.current.x, last.current.y);
    }, 500);
  };
  // TrendSheet cards and map pins share onDown/onUp/startDrag, but only a
  // map pin should be treated as "editing/moving an existing stop" when its
  // id happens to match one already on today's schedule — see pressSource.
  const onTrendDown = (place: Place, e: React.PointerEvent) => {
    pressSource.current = "trend";
    onDown(place, e);
  };
  const onPinDown = (place: Place, e: React.PointerEvent) => {
    pressSource.current = "pin";
    onDown(place, e);
  };
  const onUp = (place: Place) => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
      setPressingId(null);
      if (!firedLong.current) {
        // Map pins only reach onUp on the 일정 tab (their OverlayView is
        // tab-gated below), so this branch only matters for TrendSheet
        // cards, which are shown on both tabs.
        if (tab === "saved") openDetailFor(place);
        else {
          // A tap on a pin that's already scheduled today opens it for
          // editing instead of silently offering to add a duplicate stop —
          // but only for an actual map pin; a TrendSheet card stays
          // tap-to-add-again-able (see pressSource above).
          const existing = pressSource.current === "pin" ? schedule.find((s) => s.placeId === place.id) : undefined;
          if (existing) openEditModal(existing);
          else openCreateModal(place);
        }
      }
      // Close after the click/no-click decision is made, not before —
      // closing on pointerdown would shift the sheet's cards mid-tap and
      // the pointerup could land on the wrong element (or the backdrop).
      setSheetOpen(false);
    }
  };
  const onMove = (e: React.PointerEvent) => {
    last.current = { x: e.clientX, y: e.clientY };
    if (!startPos.current || firedLong.current) return;
    if (Math.hypot(e.clientX - startPos.current.x, e.clientY - startPos.current.y) > 8) cancelPress();
  };

  // Keyboard equivalent of a quick tap on a map pin (drag-to-reschedule has
  // no keyboard analog, but view/edit does) — same branch onUp takes for a
  // press that didn't turn into a long-press-drag.
  const activatePin = (place: Place) => {
    if (tab === "saved") {
      openDetailFor(place);
    } else {
      const existing = schedule.find((s) => s.placeId === place.id);
      if (existing) openEditModal(existing);
      else openCreateModal(place);
    }
    setSheetOpen(false);
  };
  // Same idea for TrendSheet cards — pressSource is always "trend" there,
  // so onUp's short-tap branch never does the existing-stop lookup above.
  const activateTrend = (place: Place) => {
    if (tab === "saved") openDetailFor(place);
    else openCreateModal(place);
    setSheetOpen(false);
  };

  useEffect(() => () => cancelPress(), []);

  // ── dnd-kit: reordering already-scheduled items across the grid ──
  const dndSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  // Shared by the live drag preview (onDragMove, below) and the actual drop
  // (handleGridDragEnd) so what the user sees while dragging always matches
  // what happens when they let go.
  //
  // Sub-hour precision: derive the drop time from the dragged card's
  // absolute top edge against a stable per-day reference (that day column's
  // hour-0 cell), snapped to 15-minute steps — not from an offset against
  // whichever cell dnd-kit's collision detection resolved as `over`. The
  // draggable card and each droppable cell are the same height, so for a
  // sub-cell-height drag the "over" cell can flip to the next hour before
  // the pointer has even cleared the current one; an offset measured
  // against THAT cell then goes negative and clamps to :00, which is
  // exactly why drops used to always snap to the top of an hour regardless
  // of where the ghost visually hovered.
  const computeDropSlot = (
    active: DragEndEvent["active"] | DragMoveEvent["active"],
    over: DragEndEvent["over"] | DragMoveEvent["over"],
  ): { date: string; hour: number; minute: number } | null => {
    if (!over) return null;
    const data = over.data.current as { date: string; hour: number } | undefined;
    if (!data) return null;
    const dayTop = slotRefs.current[`${data.date}|0`]?.getBoundingClientRect().top;
    const activeTop = active.rect.current.translated?.top ?? over.rect.top;
    const totalMinutesFromDayTop = dayTop != null ? ((activeTop - dayTop) / slotHeight) * 60 : data.hour * 60;
    const snappedTotalMinutes = Math.max(
      0,
      Math.min(DAY_MINUTES - RESIZE_STEP_MINUTES, Math.round(totalMinutesFromDayTop / RESIZE_STEP_MINUTES) * RESIZE_STEP_MINUTES),
    );
    return { date: data.date, hour: Math.floor(snappedTotalMinutes / 60), minute: snappedTotalMinutes % 60 };
  };

  const handleGridDragEnd = (event: DragEndEvent) => {
    setGridDragItemId(null);
    setDragPreviewSlot(null);
    const { active, over } = event;
    if (!over) return;
    const itemId = String(active.id).replace(/^sched-/, "");
    const item = items.find((i) => i.id === itemId);
    if (!item) return;

    const slot = computeDropSlot(active, over);
    if (!slot) return;
    const { date: dropDate, hour: dropHour, minute: dropMinute } = slot;

    // Ctrl/Cmd-held drag duplicates the stop at the drop slot instead of
    // moving it — e.g. booking the same hotel again for a second night
    // without re-searching it from scratch.
    const activatorEvent = event.activatorEvent as PointerEvent | undefined;
    const isDuplicate = Boolean(activatorEvent?.ctrlKey || activatorEvent?.metaKey);

    if (isDuplicate) {
      addItem({
        placeId: item.placeId,
        name: item.name,
        date: dropDate,
        time: formatTime(dropHour, dropMinute),
        coordinates: item.coordinates,
        budget: item.budget,
        durationMinutes: item.durationMinutes,
      });
      showToast(`${item.name} 복제됨 · ${dayLabel(dropDate)} ${pad2(dropHour)}:${pad2(dropMinute)}`);
      return;
    }

    if (item.date === dropDate && hourFromTime(item.time) === dropHour && minutesFromTime(item.time) % 60 === dropMinute) return;

    const occupant = items.find(
      (i) =>
        i.id !== itemId &&
        i.date === dropDate &&
        rangesOverlap(minutesFromTime(i.time), i.durationMinutes, dropHour * 60 + dropMinute, item.durationMinutes),
    );
    moveItem(itemId, dropDate, dropHour, dropMinute);
    showToast(
      occupant ? "일정이 서로 교체되었습니다" : `${item.name} · ${dayLabel(dropDate)} ${pad2(dropHour)}:${pad2(dropMinute)}`,
    );
  };

  const dragItem = gridDragItemId ? items.find((i) => i.id === gridDragItemId) ?? null : null;
  const dragItemPlace = dragItem ? catalogPlaceFor(dragItem, places) ?? fallbackDisplay(dragItem.name) : null;

  // 오늘(activeDate) 스케줄의 스톱 간 실제 경로 — 작업지시서 2026-09-11
  // "계획 탭 동선을 실제 경로로" §3. `item.coordinates`를 직접 쓴다(예전
  // routePoints처럼 `places` 카탈로그에서 다시 찾지 않는다) — 이 스톱을
  // 추가할 당시 좌표가 이미 아이템 자체에 있고, 카탈로그에 없는 스톱이라고
  // 구간에서 조용히 빠지는 일이 없다. 지도가 activeDate만 보여주므로
  // 여러 날짜가 동시에 그려지는 타임라인(§ TransitBlock)과 달리 여기선
  // activeDate 하나만 조회하면 된다.
  const routeLegStops: RouteLegStop[] = useMemo(
    () => schedule.map((s) => ({ placeId: s.placeId, lat: s.coordinates.lat, lng: s.coordinates.lng })),
    [schedule],
  );
  const routeLegResults = useRouteLegs(routeLegStops);
  // routeLegResults가 이제 안정적인 참조를 유지하므로(useRouteLegs 참고)
  // 이 결과도 useMemo로 감싸 실제로 바뀔 때만 새 배열/객체를 만든다 —
  // 작업지시서 2026-09-11 "해외 경로가 조용히 직선으로 떨어지고
  // 있습니다" §4: 매 렌더 새 leg 객체(특히 fallbackPath 배열)를 만들면
  // react-google-maps/api의 Polyline이 참조 변화만으로 계속 다시 그려
  // 사라진 것처럼 보이는 버그로 이어졌다.
  const routeLegs: RouteLeg[] = useMemo(
    () =>
      routeLegStops.slice(0, -1).map((a, i) => {
        const b = routeLegStops[i + 1];
        return {
          fallbackPath: [
            { lat: a.lat, lng: a.lng },
            { lat: b.lat, lng: b.lng },
          ] as [{ lat: number; lng: number }, { lat: number; lng: number }],
          path: routeLegResults.get(routeLegKey(a, b))?.path ?? null,
          // 아직 결과가 없으면(조회 중) true로 둔다 — 값이 오기 전까지는
          // "실제 경로로 확인됨"이라고 단언할 수 없다(기존 폴백 표시와
          // 같은 기본값). 작업지시서 2026-09-15 "도보 구간이 직선으로
          // 그려집니다" §4.
          estimated: routeLegResults.get(routeLegKey(a, b))?.estimated ?? true,
        };
      }),
    [routeLegStops, routeLegResults],
  );

  // activeDate의 TransitBlock(estimateTransit — 직선거리 기반 추정치,
  // src/lib/transit.ts)을 실제 값으로 업그레이드하기 위한 조회표.
  // transit.ts의 코멘트가 이미 이 방향을 예고해뒀다: "Real Distance
  // Matrix lookup... treat it as an upgrade over estimateTransit()'s
  // synchronous result rather than a replacement... must never block the
  // timeline on a network round trip". 그 방향 그대로 — estimateTransit은
  // 손대지 않고(즉시 뜨는 폴백), 실제 값이 확인되면 아래 렌더에서 그 값
  // 으로 갈아 끼운다. TransitBlock.fromId/toId는 아이템 id라 placeId
  // 기준인 routeLegResults와 키가 다르므로 activeDate의 schedule 순서로
  // 매핑해준다 — 다른 날짜(visibleDates의 나머지)는 지도에도 안 그려주는
  // 날짜라 실제 경로를 조회하지 않으므로 이 표에도 없다(작업지시서
  // 2026-09-11 §2 "사용자가 장소를 직접 추가하면 그 구간은 다시
  // 추정값이 됩니다" — activeDate만이라도 실제값으로 바꿔 섞임을 줄인다).
  const activeDateRealTransit = useMemo(() => {
    const map: Record<string, RouteLegResult> = {};
    for (let i = 0; i + 1 < schedule.length; i++) {
      const a = schedule[i];
      const b = schedule[i + 1];
      const real = routeLegResults.get(routeLegKey({ placeId: a.placeId }, { placeId: b.placeId }));
      if (real?.durationMin != null) map[`${a.id}>${b.id}`] = real;
    }
    return map;
  }, [schedule, routeLegResults]);

  // Map pins for the 일정 tab — restricted to today's actually-scheduled
  // stops (plus, if there is one, the single place just found via the map
  // search box but not yet scheduled) instead of the full `places` catalog,
  // which only ever grows across a whole session and used to leave every
  // previously-searched place (even from an unrelated city) permanently
  // pinned on the map. Also naturally limits the pins/route to the active
  // day — switching days shows only that day's stops, not every day at once.
  // 작업지시서 2026-10-16 §2-③ — (a) 로컬 카탈로그에 없는 항목(코스에서 저장된 공유 계획 등)은 항목 자신의 좌표로 핀을 만든다(예전엔
  // fallbackDisplay 의 (0,0) 이라 핀이 엉뚱한 곳에 찍히거나 사라졌다). (b) 선택한 날에 일정이 없으면(만든 날짜가 지나 오늘로 보정된 경우 등)
  // 일정이 있는 가장 이른 날을 지도에 보여 준다 — 빈 지도가 기본 위치(다른 도시)로 남지 않게.
  const mapStops = useMemo(() => {
    if (schedule.length > 0 || items.length === 0) return schedule;
    const firstDate = items.reduce((min, i) => (i.date < min ? i.date : min), items[0].date);
    return items.filter((i) => i.date === firstDate);
  }, [schedule, items]);
  const scheduleMapPlaces = useMemo(() => {
    const scheduled = mapStops
      .map((s) => {
        const known = catalogPlaceFor(s, places);
        if (known) return known;
        return { ...fallbackDisplay(s.name), lat: s.coordinates.lat, lng: s.coordinates.lng };
      })
      .map((p, i) => ({ ...p, id: mapStops[i].placeId }));
    const scheduledIds = new Set(scheduled.map((p) => p.id));
    if (pendingSearchPlace && !scheduledIds.has(pendingSearchPlace.id)) {
      return [...scheduled, pendingSearchPlace];
    }
    return scheduled;
  }, [mapStops, places, pendingSearchPlace]);

  const selectedSavedPlace = selectedSavedId ? savedPlaces.find((p) => p.id === selectedSavedId) ?? null : null;

  // Whichever list the current tab is actually showing markers for — the
  // map's smart-zoom (below) fits to this, not always `places`, so
  // switching tabs re-frames the camera to what's actually visible.
  const visibleMarkerPlaces = tab === "schedule" ? scheduleMapPlaces : savedPlaces;

  // Frozen at first paint — after that, every viewport change goes through
  // fitBounds (below) instead of fighting the imperative map with a
  // reactive center/zoom prop.
  const [mapCenter] = useState(() =>
    visibleMarkerPlaces.length === 0
      ? { lat: 33.5904, lng: 130.4017 } // Fukuoka
      : {
          lat: visibleMarkerPlaces.reduce((sum, p) => sum + p.lat, 0) / visibleMarkerPlaces.length,
          lng: visibleMarkerPlaces.reduce((sum, p) => sum + p.lng, 0) / visibleMarkerPlaces.length,
        },
  );

  // Fits whichever map engine is currently active (region-dependent) to a
  // set of places — reads the live ref directly rather than taking a map
  // param, so callers (onMapLoad, the smart-zoom effect below) don't need
  // to know which SDK is live either.
  const fitToPlaces = useCallback(
    (list: Place[]) => {
      if (list.length === 0) return;
      if (isDomestic) {
        const map = kakaoMapRef.current;
        if (!map) return;
        if (list.length === 1) {
          map.panTo(new (getKakaoMaps().LatLng)(list[0].lat, list[0].lng));
          map.setLevel(4);
          return;
        }
        map.setBounds(kakaoBoundsFor(list), 56);
      } else {
        const map = googleMapRef.current;
        if (!map) return;
        if (list.length === 1) {
          map.panTo({ lat: list[0].lat, lng: list[0].lng });
          map.setZoom(15);
          return;
        }
        const bounds = new google.maps.LatLngBounds();
        list.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
        map.fitBounds(bounds, 56);
      }
    },
    [isDomestic],
  );

  const onGoogleMapLoad = useCallback(
    (map: google.maps.Map) => {
      googleMapRef.current = map;
      fitToPlaces(visibleMarkerPlaces);
    },
    [fitToPlaces, visibleMarkerPlaces],
  );

  const onKakaoMapLoad = useCallback(
    (map: KakaoMapInstance) => {
      kakaoMapRef.current = map;
      fitToPlaces(visibleMarkerPlaces);
    },
    [fitToPlaces, visibleMarkerPlaces],
  );

  // Smart zoom: every time the visible marker set changes — via search,
  // the trend sheet, scheduling, or switching tabs — re-fit the viewport
  // so the whole spread stays visible, instead of leaving the camera
  // parked wherever it happened to be.
  useEffect(() => {
    const mapReady = isDomestic ? kakaoMapRef.current : googleMapRef.current;
    if (!mapReady) return;
    if (skipNextFitRef.current) {
      skipNextFitRef.current = false;
      return;
    }
    fitToPlaces(visibleMarkerPlaces);
  }, [visibleMarkerPlaces, fitToPlaces, isDomestic]);

  // Shifts relative to `activeDate` (the day actually being viewed), not
  // `windowStart` (the window's anchor) — a day-header click can move
  // activeDate ahead of windowStart without moving the window (see the
  // comment above), so a chevron press anchored on windowStart could land
  // on a date at or before what was already on screen, showing that day's
  // (unexpectedly different) places instead of the next/previous one.
  // Only re-anchor the window when the new day actually falls outside the
  // currently visible columns, instead of always sliding it by one.
  const shiftWindow = (days: number) => {
    const next = shiftISODate(activeDate, days);
    setActiveDate(next);
    if (!visibleDates.includes(next)) setWindowStart(next);
  };

  // 데스크톱 제목 옆 날짜 — 일정이 있으면 그 첫날~마지막 날, 없으면 지금 보이는 날짜 칸(표시만).
  const headingDates = (() => {
    const d = [...new Set(items.map((i) => i.date).filter(Boolean))].sort();
    return d.length > 0 ? d : visibleDates;
  })();

  return (
    <DndContext
      sensors={dndSensors}
      onDragStart={(e) => {
        setGridDragItemId(String(e.active.id).replace(/^sched-/, ""));
        const activatorEvent = e.activatorEvent as PointerEvent | undefined;
        setDragIsDuplicate(Boolean(activatorEvent?.ctrlKey || activatorEvent?.metaKey));
      }}
      onDragMove={(e) => setDragPreviewSlot(computeDropSlot(e.active, e.over))}
      onDragEnd={handleGridDragEnd}
      onDragCancel={() => {
        setGridDragItemId(null);
        setDragPreviewSlot(null);
      }}
    >
      {/* The whole board is now ONE scroll container (this div), not a fixed
          h-full/overflow-hidden shell with the map pinned and only the
          schedule scrolling inside a small leftover region — on a real
          phone, map(45%) + tabs + toolbar + day headers ate nearly all of
          the remaining 55%, leaving the actual hour grid only a sliver tall
          to scroll within (worse still inside some in-app browsers, whose
          dvh accounting is unreliable). Scrolling the map away with
          everything else means the schedule gets the full viewport once
          you scroll past it, on any browser. */}
      <div ref={boardRef} onScroll={handleBoardScroll} className="relative flex h-full flex-col overflow-y-auto bg-white font-sans md:bg-gh-cream md:pb-10 dark:bg-slate-950">
        {/* 공유 링크 방문자용 배너 — 작업지시서 2026-09-14 "공유 링크에도
            담아가기" §2/§4: 지금까지 이 화면은 누구 계획인지 전혀 표시하지
            않았고("첫인상"이 그냥 빈 계획판), 받은 사람이 그 계획을 자기
            것으로 만들 방법도 없었다. 작성자 이름 + 담아가기 버튼 하나로
            둘 다 해소한다. 원작자 본인에게는 보이지 않는다(isOwner). */}
        {shareToken && sharedData && !sharedData.isOwner && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 bg-brand-50 px-4 py-2.5">
            <p className="min-w-0 truncate text-[13px] text-slate-700">
              {viewerBannerKind(sharedData.isContentPlan) === "course" ? (
                <span className="font-semibold text-brand-800">{COURSE_VIEWER_BANNER_TEXT}</span>
              ) : (
                <>
                  <span className="font-semibold text-brand-800">{sharedData.authorName}</span>님의 계획이에요
                </>
              )}
            </p>
            <button
              onClick={() => handleCopySharedItinerary()}
              disabled={copyingShared}
              className="flex h-8 shrink-0 items-center gap-1 gh-focus rounded-full bg-[image:var(--sunset-gradient-strong)] px-3 text-[12.5px] font-semibold text-white transition-colors hover:brightness-110 disabled:opacity-60"
            >
              <Download size={13} /> {copyingShared ? "담는 중…" : "내 계획으로 담아가기"}
            </button>
          </div>
        )}
        {shareToken && sharedData && !sharedData.isOwner && sharedData.isContentPlan && (
          <p className="shrink-0 border-b border-slate-100 bg-white px-4 py-1.5 text-[12px] text-slate-500">
            {courseSpanLabel(sharedSpanDays)} 코스 · 날짜는 담을 때 정해요
          </p>
        )}
        {hasUndatedItems && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 bg-amber-50 px-4 py-2">
            <p className="min-w-0 truncate text-[12.5px] text-slate-700">날짜 미정 계획이에요</p>
            <button
              onClick={() => setDateSheet("assign")}
              className="gh-focus h-8 shrink-0 rounded-full bg-gh-plum-deep px-3 text-[12.5px] font-semibold text-white"
            >
              날짜 정하기
            </button>
          </div>
        )}
        {/* 데스크톱 제목(시안 planner.jpg) — 모바일은 상단바가 제목을 보여 주므로 md+ 에서만. 표시만, 로직 없음. */}
        {!scheduleExpanded && (
          <div className="hidden items-end justify-between gap-4 px-6 pb-4 pt-6 md:flex">
            <div className="min-w-0">
              <h1 className="text-[length:clamp(1.75rem,2.6vw,2.4rem)] font-extrabold leading-tight text-gh-ink dark:text-slate-100">여행 일정 계획</h1>
              <p className="mt-1.5 flex items-center gap-1.5 truncate text-[15px] text-gh-muted">
                <CordixIcon name="pin" size={15} className="shrink-0" />
                {(isViewerMode ? sharedData?.title : planTitle) || "새 여행"}
                {headingDates.length > 0 && (
                  <span>
                    {" "}— {formatDateLabelShort(headingDates[0])}
                    {headingDates.length > 1 ? ` ~ ${formatDateLabelShort(headingDates[headingDates.length - 1])}` : ""}
                  </span>
                )}
              </p>
            </div>
          </div>
        )}
        {/* ── MAP AREA — real Google Maps, auto-fit to every visible place ── */}
        {/* min-h is a safety floor: h-[45%] depends on the flex ancestor
            chain resolving before the Maps SDK measures the container (it
            only measures once, on mount) — without a concrete fallback
            size, a layout race could leave the map permanently at 0px.
            h-[45%] alone made sense for a narrow phone viewport, but this
            page has no max-width on desktop (see (app)/layout.tsx — `main`
            is plain flex-1, no centering column), so on a wide browser
            window the map stretched edge-to-edge while its height stayed
            pinned to 45% of viewport HEIGHT regardless of width — the
            wider the window, the flatter/less noticeable it got. md+ uses a
            personal, drag-resizable height instead (--planner-map-h, set
            below; handle is the strip at the bottom of this container). */}
        <div
          className={`relative w-full shrink-0 overflow-hidden bg-[#eef2f4] transition-[height] duration-300 md:mx-6 md:w-auto md:rounded-3xl md:border md:border-gh-line md:shadow-[var(--gh-shadow-card)] ${
            mapCollapsed || scheduleExpanded ? "h-14 min-h-14" : "h-[45%] min-h-[260px] md:h-[var(--planner-map-h)] md:min-h-[var(--planner-map-h)]"
          }`}
          style={{ ["--planner-map-h" as string]: `${mapHeight}px` }}
        >
          {!mapCollapsed && !scheduleExpanded && (
            <div
              onPointerDown={handleMapResizeDown}
              onPointerMove={handleMapResizeMove}
              onPointerUp={handleMapResizeUp}
              onPointerCancel={handleMapResizeUp}
              className="absolute inset-x-0 bottom-0 z-30 hidden h-2.5 cursor-ns-resize touch-none items-center justify-center md:flex"
              aria-label="지도 높이 조절"
              role="slider"
              aria-valuemin={280}
              aria-valuemax={800}
              aria-valuenow={mapHeight}
            >
              <span className="h-1 w-10 rounded-full bg-slate-900/15" />
            </div>
          )}
          {tab === "schedule" && (
            // PC 는 검색창 폭을 줄여(max-w-xl) 목록이 지도 전체를 덮지 않게 한다. 남는 빈 자리는 지도를 그대로 만질 수 있게 pointer-events-none.
            <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex items-center gap-2 [&>*]:pointer-events-auto">
              <div className="min-w-0 flex-1 md:mr-auto md:max-w-xl">
                <PlacesSearchInput region={region} onSelect={handlePlaceDiscovered} onRegionChange={setRegion} listMaxClass="max-h-36 md:max-h-[min(18rem,calc(var(--planner-map-h)-7.25rem))]" />
              </div>
              <button
                onClick={toggleMapCollapsed}
                aria-label={mapCollapsed ? "지도 펼치기" : "지도 접기"}
                aria-pressed={mapCollapsed}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white/90 text-slate-500 shadow-sm backdrop-blur transition-colors hover:bg-slate-50 hover:text-slate-700"
              >
                {mapCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
              </button>
              <button
                onClick={() => {
                  if (schedule.length === 0) return;
                  const snapshot = items;
                  clearDate(activeDate);
                  showUndoToast(`${dayLabel(activeDate)} 일정을 비웠어요`, () => setItems(snapshot));
                }}
                disabled={schedule.length === 0 || isViewerMode}
                aria-label="오늘 일정 비우기"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white/90 text-slate-500 shadow-sm backdrop-blur transition-colors hover:bg-slate-50 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <CordixIcon name="trash" size={15} />
              </button>
            </div>
          )}

          {/* Collapsed: keep TrendSheet/the map mounted (unmounting would drop
              the live map ref and re-trigger the whole Maps SDK load) but
              visually hidden, so expanding back just needs a resize nudge
              instead of a full re-init. */}
          <div className={mapCollapsed || scheduleExpanded ? "hidden" : "contents"}>
          {/* Available on both tabs — a tap routes to the schedule modal
              or the 딥 다이브 detail overlay depending on `tab` (see onUp
              above); trending spots still merge into the shared `places`
              catalog either way. */}
          <TrendSheet
            open={sheetOpen}
            onOpenChange={setSheetOpen}
            onDown={onTrendDown}
            onUp={onUp}
            onMove={onMove}
            onCancel={cancelPress}
            onActivate={activateTrend}
            pressingId={pressingId}
            nearAnchors={schedule.map((s) => s.coordinates)}
          />

          {isDomestic ? (
            <PlannerKakaoMap
              mapsError={Boolean(mapsError)}
              mapsLoaded={mapsLoaded}
              mapCenter={mapCenter}
              onMapLoad={onKakaoMapLoad}
              tab={tab}
              routeLegs={routeLegs}
              places={scheduleMapPlaces}
              orderByPlace={orderByPlace}
              pressingId={pressingId}
              draggingPlaceId={drag?.place.id ?? null}
              onDown={onPinDown}
              onUp={onUp}
              onMove={onMove}
              onCancel={cancelPress}
              onActivate={activatePin}
              savedPlaces={savedPlaces}
              selectedSavedPlace={selectedSavedPlace}
              onSelectSaved={setSelectedSavedId}
              onMapClick={handleMapClick}
              clickedPlace={clickedPlace}
              onCloseClickedPlace={() => setClickedPlace(null)}
              onSaveClickedPlace={handleSaveClickedPlace}
              onScheduleClickedPlace={handleScheduleClickedPlace}
              onOpenClickedPlaceDetail={handleOpenClickedPlaceDetail}
            />
          ) : (
            <PlannerGoogleMap
              mapsError={Boolean(mapsError)}
              mapsLoaded={mapsLoaded}
              mapCenter={mapCenter}
              onMapLoad={onGoogleMapLoad}
              tab={tab}
              routeLegs={routeLegs}
              places={scheduleMapPlaces}
              orderByPlace={orderByPlace}
              pressingId={pressingId}
              draggingPlaceId={drag?.place.id ?? null}
              onDown={onPinDown}
              onUp={onUp}
              onMove={onMove}
              onCancel={cancelPress}
              onActivate={activatePin}
              savedPlaces={savedPlaces}
              selectedSavedPlace={selectedSavedPlace}
              onSelectSaved={setSelectedSavedId}
              onMapClick={handleMapClick}
              clickedPlace={clickedPlace}
              onCloseClickedPlace={() => setClickedPlace(null)}
              onSaveClickedPlace={handleSaveClickedPlace}
              onScheduleClickedPlace={handleScheduleClickedPlace}
              onOpenClickedPlaceDetail={handleOpenClickedPlaceDetail}
            />
          )}
          </div>
        </div>

        {/* ── LOWER PANEL — 일정 timeline vs 관심 장소 search+list ── */}
        <div className="flex flex-col border-t border-slate-200 bg-white md:mx-6 md:mt-5 md:rounded-3xl md:border md:border-gh-line md:shadow-[var(--gh-shadow-card)] dark:border-slate-800 dark:bg-slate-900">
          {!scheduleExpanded && (
          <div className="px-4 pt-3 md:px-6 md:pt-2">
            <div className="inline-flex w-full rounded-2xl bg-gh-cream-deep p-1 md:rounded-none md:border-b md:border-gh-line md:bg-transparent md:p-0 md:shadow-none dark:bg-slate-800 md:dark:bg-transparent">
              {PLANNER_TABS.map((t) => {
                const active = tab === t.key;
                return (
                  <button
                    key={t.key}
                    onClick={() => setTab(t.key)}
                    className={`gh-focus relative z-10 flex-1 rounded-xl px-3 py-2 text-[13px] font-semibold transition-colors md:min-h-12 md:flex-none md:rounded-none md:px-5 md:text-[16px] ${
                      active ? "text-slate-900 md:font-bold md:text-gh-ink" : "text-slate-500 hover:text-slate-700 md:text-gh-muted"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="plannerTabPill"
                        className="absolute inset-0 -z-10 rounded-xl bg-white shadow-sm md:inset-x-2 md:inset-y-auto md:bottom-0 md:h-[3px] md:rounded-full md:bg-[image:var(--sunset-gradient)] md:shadow-none"
                        transition={{ type: "spring", stiffness: 500, damping: 34 }}
                      />
                    )}
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>
          )}

          {tab === "schedule" && !clientReady ? (
            <div className="min-h-[240px]" aria-hidden />
          ) : tab === "schedule" ? (
            <>
              <div className="px-5 pb-2 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900">
                      <Clock size={16} color="white" />
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-[15px] font-bold text-slate-900">일정</span>
                    {totalBudgetByCurrency.length > 0 && (
                      <button
                        onClick={() => setBudgetBreakdownScope("all")}
                        aria-label="총 예산 내역 보기"
                      >
                        <Badge className="gap-1 rounded-full border-success-200 bg-success-50 px-2.5 py-1 text-[13px] font-bold tabular-nums text-success-700 hover:bg-success-100">
                          <Wallet size={13} />
                          총 예산{" "}
                          {totalBudgetByCurrency
                            .map((c) => `${currencySymbol(c.currency)}${c.total.toLocaleString()}`)
                            .join(" · ")}
                        </Badge>
                      </button>
                    )}
                    {/* 일정을 짜는 중이라는 건 곧 숙소를 예약할 사람이라는
                        뜻 — 그 순간 바로 이 도시 숙소 딥링크를 보여준다.
                        승인된 제휴 프로그램이 하나도 없으면(lodgingProviders
                        가 빈 배열, affiliates.ts 참고) 이 CTA 자체를 숨긴다 —
                        눌러도 빈 팝업만 뜨는 걸 막기 위함. */}
                    {lodgingCity && lodgingProviders.length > 0 && (
                      <button onClick={() => openLodgingPicker("header")} aria-label={`${lodgingCity} 숙소 예약`}>
                        <Badge className="gap-1 rounded-full border-brand-200 bg-brand-50 px-2.5 py-1 text-[13px] font-bold text-brand-800 hover:bg-brand-100">
                          <CordixIcon name="bed" size={13} stroke="#732A00" accent="#732A00" />
                          숙소 예약
                        </Badge>
                      </button>
                    )}
                  </div>

                  <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                    <button
                      onClick={() => setMonthViewOpen((v) => !v)}
                      aria-label={monthViewOpen ? "월간 달력 접기" : "월간 달력 보기"}
                      aria-pressed={monthViewOpen}
                      className={`flex h-7 w-7 items-center justify-center rounded-full border transition-colors ${
                        monthViewOpen ? "border-gh-plum-deep bg-gh-plum-deep text-white" : "border-slate-200 text-slate-500 hover:bg-slate-50"
                      }`}
                    >
                      <CalendarDays size={13} />
                    </button>
                    <button
                      onClick={() => shiftWindow(-1)}
                      aria-label="이전 날짜"
                      className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 text-slate-500 hover:bg-slate-50"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <button
                      onClick={() => shiftWindow(1)}
                      aria-label="다음 날짜"
                      className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 text-slate-500 hover:bg-slate-50"
                    >
                      <ChevronRight size={13} />
                    </button>
                    <div className="ml-1 flex items-center gap-0.5 rounded-full border border-slate-200 px-0.5 py-0.5">
                      <button
                        onClick={() => setVisibleDays((d) => Math.max(MIN_VISIBLE_DAYS, d - 1))}
                        disabled={visibleDays <= MIN_VISIBLE_DAYS}
                        aria-label="보이는 일수 줄이기"
                        className="flex h-6 w-6 items-center justify-center rounded-full text-slate-500 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <Minus size={11} />
                      </button>
                      <span className="min-w-[32px] text-center text-[11px] font-semibold tabular-nums text-slate-600">
                        {visibleDays}일
                      </span>
                      <button
                        onClick={() => setVisibleDays((d) => Math.min(MAX_VISIBLE_DAYS, d + 1))}
                        disabled={visibleDays >= MAX_VISIBLE_DAYS}
                        aria-label="보이는 일수 늘리기"
                        className="flex h-6 w-6 items-center justify-center rounded-full text-slate-500 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                    {/* 시간칸 크기(개인 설정, 1.0~2.0배, 기본 1.5배) — Notion Calendar 등에
                        비해 56px/시간 기본값이 답답하다는 피드백으로 추가. 0.25배 단위. */}
                    <div className="ml-1 flex items-center gap-0.5 rounded-full border border-slate-200 px-0.5 py-0.5">
                      <button
                        onClick={() => setTimelineZoom(Math.max(1, Math.round((timelineZoom - 0.25) * 100) / 100))}
                        disabled={timelineZoom <= 1}
                        aria-label="시간칸 크기 줄이기"
                        className="flex h-6 w-6 items-center justify-center rounded-full text-slate-500 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <Minus size={11} />
                      </button>
                      <span className="min-w-[36px] text-center text-[11px] font-semibold tabular-nums text-slate-600">
                        {timelineZoom}배
                      </span>
                      <button
                        onClick={() => setTimelineZoom(Math.min(2, Math.round((timelineZoom + 0.25) * 100) / 100))}
                        disabled={timelineZoom >= 2}
                        aria-label="시간칸 크기 늘리기"
                        className="flex h-6 w-6 items-center justify-center rounded-full text-slate-500 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                    <button
                      onClick={() => setScheduleExpanded((v) => !v)}
                      aria-label={scheduleExpanded ? "축소해서 보기" : "일정만 크게 보기"}
                      aria-pressed={scheduleExpanded}
                      className={`ml-1 flex h-7 w-7 items-center justify-center rounded-full border transition-colors ${
                        scheduleExpanded ? "border-gh-plum-deep bg-gh-plum-deep text-white" : "border-slate-200 text-slate-500 hover:bg-slate-50"
                      }`}
                    >
                      {scheduleExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                    </button>
                  </div>
                </div>

                {!scheduleExpanded && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => {
                      // 뷰어 모드: 막힌 버튼 대신 담아가기 시트를 연다(작업지시서 2026-12-09).
                      const action = viewerSaveButtonAction(isViewerMode);
                      if (action.openCopySheet && shareToken && sharedData && !sharedData.isOwner) handleCopySharedItinerary(action.extra);
                      else if (!action.openCopySheet) setSaveModalOpen(true);
                    }}
                    // 작업지시서 2026-09-16 "계획 덮어쓰기가 재발했습니다" §3-①:
                    // 뷰어 모드(남의 계획/콘텐츠를 보는 중)에서는 "계획
                    // 저장"을 아예 못 누르게 한다 — 쓸 수 있는 건 위 배너의
                    // "내 계획으로 담아가기"뿐이다.
                    // 내 계획인데 다른 계획이 열려 있는 뷰어 모드는 담아가기 대상이 아니므로 기존처럼 막는다.
                    disabled={copyingShared || (isViewerMode && Boolean(sharedData?.isOwner))}
                    className="flex items-center gap-1.5 gh-focus rounded-full border-[1.5px] border-[#e2603a] bg-white px-4 py-2 text-[13.5px] font-bold text-[#b8431c] transition-colors hover:bg-[#fff1ea] disabled:cursor-not-allowed disabled:opacity-30 dark:bg-transparent dark:text-orange-300"
                  >
                    <Save size={15} />
                    계획 저장
                  </button>
                  <button
                    onClick={handleCaptureSchedule}
                    disabled={capturing || schedule.length === 0}
                    className="flex items-center gap-1.5 gh-focus rounded-full border border-gh-line px-3.5 py-2 text-[13.5px] font-semibold text-gh-ink-2 transition-colors hover:bg-gh-cream-deep disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <ImageDown size={15} />
                    {capturing ? "저장 중…" : "이미지로 저장"}
                  </button>
                  <button
                    onClick={handleShareToKakao}
                    disabled={items.length === 0 || isViewerMode}
                    className="flex items-center gap-1.5 gh-focus rounded-full border border-gh-line px-3.5 py-2 text-[13.5px] font-semibold text-gh-ink-2 transition-colors hover:bg-gh-cream-deep disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <CordixIcon name="share" size={15} />
                    카카오톡 공유
                  </button>
                  {clearConfirmOpen ? (
                    <div className="flex items-center gap-2 rounded-full border border-rose-200 bg-rose-50 px-3.5 py-2">
                      <span className="text-[13.5px] font-medium text-rose-600">전체 비울까요?</span>
                      <button
                        onClick={() => {
                          const snapshot = items;
                          clearAllItems();
                          setClearConfirmOpen(false);
                          showUndoToast("일정을 비웠어요", () => setItems(snapshot));
                        }}
                        className="text-[13.5px] font-bold text-rose-600"
                      >
                        확인
                      </button>
                      <button onClick={() => setClearConfirmOpen(false)} className="text-[13.5px] text-slate-500">
                        취소
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setClearConfirmOpen(true)}
                      disabled={items.length === 0 || isViewerMode}
                      className="flex items-center gap-1.5 gh-focus rounded-full border border-gh-line px-3.5 py-2 text-[13.5px] font-semibold text-gh-ink-2 transition-colors hover:bg-gh-cream-deep disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <CordixIcon name="trash" size={15} />
                      비우기
                    </button>
                  )}
                  <button
                    onClick={handleOptimizeRoute}
                    disabled={schedule.length < 3}
                    className="group gh-focus relative ml-auto inline-flex items-center gap-1.5 rounded-full p-[1.5px] text-[13px] font-semibold shadow-sm transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:pointer-events-none"
                    style={{ background: "var(--sunset-gradient-strong)" }}
                  >
                    <span className="flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-gh-ink transition-colors group-hover:bg-transparent group-hover:text-white dark:bg-slate-900 dark:text-slate-100">
                      <Sparkles size={12} />
                      동선 최적화
                    </span>
                  </button>
                </div>
                )}
              </div>

              {/* 일정을 이미 2곳 이상 채운 날은 여행 일정 자체가 구체화된
                  시점이라, "일정을 다 짠 뒤 예약"이라는 자연스러운 흐름에
                  더 맞는 자리에도 같은 CTA를 하나 더 둔다(상단 배지와
                  나란히 — 어느 쪽이 더 잘 눌리는지는 logLodgingCtaEvent로
                  비교). */}
              {!monthViewOpen && schedule.length >= 2 && lodgingCity && lodgingProviders.length > 0 && (
                <div className="px-4 pb-1 pt-2">
                  <button
                    onClick={() => openLodgingPicker("timeline")}
                    className="flex w-full items-center gap-3 rounded-2xl border border-brand-100 bg-brand-50/70 px-4 py-3 text-left transition-colors hover:bg-brand-50"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-brand-600 shadow-sm">
                      <CordixIcon name="bed" size={17} className="text-brand-600" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-bold text-brand-800">
                        {dayLabel(activeDate)} 일정 근처 숙소 보기
                      </span>
                      <span className="block text-[11.5px] text-brand-700/80">{lodgingCity}에서 예약 가능한 숙소를 확인해보세요</span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-brand-500" />
                  </button>
                </div>
              )}

              {/* 해외 계획만 — 숙소 CTA 아래 데이터 eSIM(각 사 홈페이지). 국내·도시 미정은 렌더 안 함. */}
              {!monthViewOpen && <PlannerFlightSection city={lodgingCity} defaultDepart={flightPlanDates?.depart} defaultReturn={flightPlanDates?.ret} />}
              {!monthViewOpen && <PlannerEsimSection city={lodgingCity} />}

              {monthViewOpen ? (
                <div className="px-5 pb-6 pt-1">
                  <MonthCalendar
                    selected={activeDate}
                    onSelect={(date) => {
                      // Unlike a day-header tap, jumping in from the month
                      // view can land far outside the current window, so
                      // the window has to follow here.
                      setWindowStart(date);
                      setActiveDate(date);
                      setMonthViewOpen(false);
                    }}
                    markedDates={markedDates}
                  />
                </div>
              ) : (
                <div ref={scheduleCaptureRef} className="flex flex-col bg-white">
              {/* day-column headers */}
              <div className="flex border-b border-slate-100 px-4">
                <div className="w-[42px] shrink-0" />
                {visibleDates.map((date) => {
                  const dayItems = scheduleByDate[date] ?? [];
                  const count = dayItems.length;
                  const dayBudgetByCurrency = groupBudgetByCurrency(dayItems);
                  const isFirst = date === activeDate;
                  return (
                    <div
                      key={date}
                      role="button"
                      tabIndex={0}
                      onClick={() => setActiveDate(date)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") setActiveDate(date);
                      }}
                      className="min-w-0 flex-1 cursor-pointer px-1 pb-2 text-center"
                    >
                      <div className={`text-[12px] font-semibold ${isFirst ? "text-slate-900" : "text-slate-500"}`}>
                        {dayLabel(date)}
                      </div>
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        {count}개 장소
                      </div>
                      {dayBudgetByCurrency.length > 0 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setBudgetBreakdownScope(date);
                          }}
                          className="mt-0.5 truncate text-[11px] font-bold text-success-600 hover:underline"
                        >
                          {dayBudgetByCurrency.map((c) => `${currencySymbol(c.currency)}${c.total.toLocaleString()}`).join(" · ")}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div ref={timelineScrollRef} className="px-4 pb-6">
                {/* select-none(+webkit-touch-callout) on the whole grid — 실제
                    원인 확인(2026-08-15, 사용자 스크린샷): 빈 시간대의 "—"
                    표시가 그냥 선택 가능한 텍스트였다. 그 위에서 롱프레스하면
                    커스텀 드래그보다 먼저(또는 대신) OS 네이티브 텍스트
                    선택 팝업("복사/공유/모두 선택/웹 검색")이 뜨면서 우리
                    포인터 시퀀스가 pointercancel로 끊겼다 — #183에서 막은
                    "박스가 사라지는" 증상의 실제 유발 지점이 바로 이거였다.
                    이 레이어(시간 눈금 라벨 + 요일 컬럼) 전체를 선택 불가로
                    만들어 애초에 그 팝업이 뜰 일을 없앤다. */}
                <div
                  className="flex select-none [-webkit-touch-callout:none]"
                  style={{ height: TIMELINE_HOURS.length * slotHeight }}
                >
                  {/* hour gutter */}
                  <div className="w-[42px] shrink-0">
                    {TIMELINE_HOURS.map((h) => (
                      <div
                        key={h}
                        className="flex items-start justify-end pr-2 pt-0.5 text-[10.5px] font-semibold tabular-nums text-slate-500"
                        style={{ height: slotHeight }}
                      >
                        {pad2(h)}:00
                      </div>
                    ))}
                  </div>

                  {/* day columns — a background grid of hour drop-targets, with
                      variable-height scheduled cards absolute-positioned on
                      top by start-minute/duration instead of one-per-cell */}
                  {visibleDates.map((date) => {
                    const dayItems = scheduleByDate[date] ?? [];
                    const spillover = spilloverByDate[date];
                    const isCovered = (h: number) =>
                      dayItems.some((it) => rangesOverlap(minutesFromTime(it.time), it.durationMinutes, h * 60, 60)) ||
                      (spillover != null && rangesOverlap(0, spillover.minutes, h * 60, 60));

                    return (
                      <div
                        key={date}
                        className="relative min-w-0 flex-1 border-l border-slate-100"
                        onPointerDown={(e) => handleGridCellDown(e, date)}
                        onPointerMove={handleGridCellMove}
                        onPointerUp={handleGridCellUp}
                        onPointerCancel={handleGridCellCancel}
                      >
                        {/* 시간대 구분용 연한 회색 선 — 예전엔 빈 칸의 "—" 표시
                            하나로만 시간 경계를 알 수 있었다("가시성이 떨어진다"는
                            지적). DroppableCell 자체 border는 mx-0.5/my-0.5 여백
                            때문에 경계와 살짝 어긋나므로, 시간 눈금(왼쪽 05:00 등)과
                            픽셀 단위로 맞는 별도 장식 레이어로 그린다 — 클릭/드래그에
                            안 끼어들게 pointer-events-none. 맨 위(0시간째)는 컬럼 위쪽
                            테두리가 따로 없어 생략(첫 줄에 붙는 선이 어색해 보임). */}
                        {TIMELINE_HOURS.slice(1).map((h, i) => (
                          <div
                            key={h}
                            className="pointer-events-none absolute inset-x-0 h-px bg-slate-100"
                            style={{ top: (i + 1) * slotHeight }}
                          />
                        ))}
                        {spillover && (() => {
                          const spillPlace = catalogPlaceFor(spillover.item, places) ?? fallbackDisplay(spillover.item.name);
                          const spillHeight = (spillover.minutes / 60) * slotHeight;
                          return (
                            <button
                              data-spillover-strip
                              onClick={() => openEditModal(spillover.item)}
                              className="absolute inset-x-0.5 top-0 z-10 flex cursor-pointer items-start overflow-hidden rounded-b-lg text-left"
                              style={{
                                height: spillHeight,
                                background: `repeating-linear-gradient(135deg, ${spillPlace.color}1A, ${spillPlace.color}1A 6px, ${spillPlace.color}0D 6px, ${spillPlace.color}0D 12px)`,
                                borderBottom: `1px solid ${spillPlace.color}40`,
                              }}
                              aria-label={`${spillPlace.name} 전날부터 이어지는 일정 수정`}
                            >
                              {spillHeight >= 20 && (
                                <span className="truncate px-1.5 pt-0.5 text-[9px] font-semibold" style={{ color: spillPlace.color }}>
                                  🌙 {spillPlace.name} 계속
                                </span>
                              )}
                            </button>
                          );
                        })()}
                        {/* 누르는 즉시(롱프레스 확정 전) 15분 단위로 스냅된 지점에
                            바로 뜨는 표시 — "여기를 잡고 있다"는 게 눈에 바로 보이도록. */}
                        {pressIndicator?.date === date && (
                          <div
                            className="pointer-events-none absolute inset-x-0.5 z-20 flex items-center justify-center rounded-md border border-dashed border-brand-500 bg-brand-500/25"
                            style={{
                              top: (pressIndicator.startMinutes / 60) * slotHeight,
                              height: (RESIZE_STEP_MINUTES / 60) * slotHeight,
                            }}
                          >
                            <span className="whitespace-nowrap text-[9px] font-semibold text-brand-700">
                              {formatTime(Math.floor(pressIndicator.startMinutes / 60), pressIndicator.startMinutes % 60)}
                            </span>
                          </div>
                        )}
                        {/* 빈 시간대를 눌러 잡으면(long-press) 기본 길이(15분)의
                            임시 일정이 뜬다 — 장소부터 고르는 기존 흐름과 반대로,
                            시간부터 정하고 장소를 검색해 채우는 흐름. 놓는
                            즉시(handleGridCellUp) 30분 이상이면 바로 모달로
                            넘어가고, 그 미만이면(단순 탭, 또는 pointercancel로
                            일찍 끊긴 드래그 — handleGridCellCancel 참고) 박스가
                            그 크기로 남는다 — 위/아래 손잡이로 더 늘리거나
                            줄이고, 박스 자체를 탭하면(confirmRangeSelect) 그
                            크기 그대로 모달이 열린다. 손잡이 쪽 pointerdown이
                            이미 preventDefault를 걸어(아래) 손잡이를
                            누른 탭은 이 onClick까지 안 올라온다. */}
                        {rangeSelect?.date === date && (
                          <div
                            role="button"
                            tabIndex={0}
                            aria-label="이 시간대로 일정 추가"
                            onClick={confirmRangeSelect}
                            className="absolute inset-x-0.5 z-20 cursor-pointer overflow-hidden rounded-lg border-2 border-dashed border-brand-500 bg-brand-500/15"
                            style={{
                              top: (rangeSelect.startMinutes / 60) * slotHeight,
                              height: (rangeSelect.durationMinutes / 60) * slotHeight,
                            }}
                          >
                            {/* 라벨을 손잡이와 별도 레이어(절대 위치)로 겹쳐 그려서 —
                                ScheduledCard의 손잡이와 같은 방식 — 15분처럼 아주 짧은
                                구간에서도 손잡이 높이 때문에 글자가 밀리거나 겹쳐
                                뭉개지지 않는다. */}
                            <div className="flex h-full items-center justify-center overflow-hidden px-1.5">
                              <span className="truncate whitespace-nowrap text-[10px] font-semibold text-brand-700">
                                {formatTime(Math.floor(rangeSelect.startMinutes / 60), rangeSelect.startMinutes % 60)} · {rangeSelect.durationMinutes}분
                              </span>
                            </div>
                            <div
                              onPointerDown={handleDraftTopResizeDown}
                              onPointerMove={handleDraftTopResizeMove}
                              onPointerUp={handleDraftTopResizeUp}
                              onPointerCancel={handleDraftTopResizeUp}
                              className="absolute inset-x-0 top-0 flex h-2.5 cursor-ns-resize touch-none items-start justify-center"
                            >
                              <span className="mt-0.5 h-0.5 w-6 rounded-full bg-brand-600" />
                            </div>
                            <div
                              onPointerDown={handleDraftResizeDown}
                              onPointerMove={handleDraftResizeMove}
                              onPointerUp={handleDraftResizeUp}
                              onPointerCancel={handleDraftResizeUp}
                              className="absolute inset-x-0 bottom-0 flex h-2.5 cursor-ns-resize touch-none items-end justify-center"
                            >
                              <span className="mb-0.5 h-0.5 w-6 rounded-full bg-brand-600" />
                            </div>
                          </div>
                        )}
                        {TIMELINE_HOURS.map((h) => {
                          const highlighted = hoverSlot?.date === date && hoverSlot?.hour === h;
                          const covered = isCovered(h);
                          const transit = !covered ? transitByDate[date]?.[h] : undefined;
                          // activeDate(지도가 실제 경로를 조회해준 날짜)만
                          // 실제 값으로 갈아 끼운다 — 다른 날짜는 여전히
                          // estimateTransit의 즉시 폴백을 그대로 보여준다.
                          const real = transit && date === activeDate ? activeDateRealTransit[`${transit.fromId}>${transit.toId}`] : undefined;
                          const minutes = real?.durationMin ?? transit?.minutes;

                          return (
                            <DroppableCell key={h} date={date} hour={h} highlighted={highlighted} registerRef={registerSlotRef} slotHeight={slotHeight}>
                              {highlighted ? (
                                <div className="flex h-full items-center justify-center">
                                  <span className="text-[10.5px] font-semibold text-[#FF6B6B]">Drop here</span>
                                </div>
                              ) : !covered ? (
                                <div className="flex h-full items-center justify-center">
                                  {transit ? (
                                    <span
                                      className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-medium ${
                                        real ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                                      }`}
                                      title={real ? "실제 경로 기준" : "직선거리 추정치"}
                                    >
                                      {transit.mode === "walk" ? <Footprints size={9} /> : <TrainFront size={9} />}
                                      {minutes}분{real ? "" : "~"}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-medium text-slate-200">—</span>
                                  )}
                                </div>
                              ) : null}
                            </DroppableCell>
                          );
                        })}

                        {dayItems.map((item, index) => {
                          const place = catalogPlaceFor(item, places);
                          const display = place ?? fallbackDisplay(item.name);
                          const order = orderByDate[date]?.[item.placeId];
                          const startMinutes = minutesFromTime(item.time);
                          const prevItem = index > 0 ? dayItems[index - 1] : null;
                          const nextItem = dayItems[index + 1];
                          const minStartMinutes = prevItem ? minutesFromTime(prevItem.time) + prevItem.durationMinutes : 0;
                          const maxDurationMinutes = (nextItem ? minutesFromTime(nextItem.time) : DAY_MINUTES) - startMinutes;

                          return (
                            <ScheduledCard
                              key={item.id}
                              item={item}
                              display={display}
                              order={order}
                              minStartMinutes={minStartMinutes}
                              maxDurationMinutes={maxDurationMinutes}
                              slotHeight={slotHeight}
                              onOpenEdit={openEditModal}
                              onRemove={removeItem}
                              onResize={resizeItem}
                              onRetime={retimeItem}
                            />
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-3 px-4 pb-6 pt-3">
              <PlaceSearchPanel region={region} onRegionChange={setRegion} onSelect={handleSavedPlaceDiscovered} />
              {savedPlaces.length === 0 ? (
                <EmptyStateCard
                  icon={<CordixIcon name="pin" size={28} className="text-brand-600" />}
                  title="아직 저장한 장소가 없어요"
                  subtitle="위에서 검색해서 담아보세요."
                />
              ) : (
                <div className="space-y-2">
                  {savedPlaces.map((p) => (
                    <div
                      key={p.id}
                      onClick={() => openDetailFor(p)}
                      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl border bg-white px-3 py-2.5 text-left shadow-sm transition-colors ${
                        selectedSavedId === p.id ? "border-slate-900" : "border-slate-200"
                      }`}
                    >
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                        style={{ background: p.color }}
                      >
                        <PlaceGlyph icon={p.icon} size={14} color="white" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-slate-900">{p.name}</p>
                        <p className="truncate text-[10.5px] text-slate-500">{p.memo || p.address || p.category}</p>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          panToSavedPlace(p);
                        }}
                        aria-label={`${p.name} 지도에서 보기`}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                      >
                        <CordixIcon name="pin" size={13} stroke="#94a3b8" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSavedPlace(p.id);
                          if (selectedSavedId === p.id) setSelectedSavedId(null);
                        }}
                        aria-label={`${p.name} 저장 해제`}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                      >
                        <X size={12} color="#94a3b8" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* drag ghost (map marker → slot) */}
        <AnimatePresence>
          {drag && (
            <motion.div
              className="pointer-events-none absolute z-50 -translate-x-1/2 -translate-y-full drop-shadow-2xl"
              style={{ left: drag.x, top: drag.y }}
              initial={{ scale: 1 }}
              animate={{ scale: 1.15 }}
            >
              <Pin place={drag.place} solid />
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── schedule modal (create new stop, or edit an existing one) ── */}
        {scheduleTarget && (
          <ScheduleModal
            place={scheduleTarget.place}
            initialDate={
              scheduleTarget.mode === "edit"
                ? scheduleTarget.item.date
                : pickScheduleDefaultDate({ items, activeDate, today: todayISODate(), lastAddedDate: lastAddedByPlan[lastAddedKey] })
            }
            initialHour={scheduleTarget.mode === "edit" ? hourFromTime(scheduleTarget.item.time) : undefined}
            initialMinute={scheduleTarget.mode === "edit" ? Number(scheduleTarget.item.time.split(":")[1]) : 0}
            mode={scheduleTarget.mode}
            showBudget
            initialBudget={scheduleTarget.mode === "edit" ? scheduleTarget.item.budget : undefined}
            initialCurrency={scheduleTarget.mode === "edit" ? (scheduleTarget.item.budgetCurrency ?? "KRW") : "KRW"}
            showDuration
            initialDuration={scheduleTarget.mode === "edit" ? scheduleTarget.item.durationMinutes : undefined}
            isHourTaken={(date, hour) => {
              if (scheduleTarget.mode === "edit" && scheduleTarget.item.date === date && hourFromTime(scheduleTarget.item.time) === hour) {
                return false;
              }
              return isHourTaken(date, hour);
            }}
            hasConflict={(date, startMinutes, durationMinutes) =>
              hasConflictStore(date, startMinutes, durationMinutes, scheduleTarget.mode === "edit" ? scheduleTarget.item.id : undefined)
            }
            onClose={() => setScheduleTarget(null)}
            onConfirm={(date, hour, minute, budget, duration, currency) => {
              if (scheduleTarget.mode === "create") {
                addPlaces([scheduleTarget.place]);
                registerAt(scheduleTarget.place, date, hour, minute, budget, duration, currency);
                setLastAddedByPlan((m) => ({ ...m, [lastAddedKey]: date }));
                // 넣은 날짜가 보이는 일정 칸 밖이면 그 날짜로 이동해 방금 넣은 장소가 보이게 한다.
                if (!visibleDates.includes(date)) {
                  setActiveDate(date);
                  setWindowStart(date);
                }
                if (scheduleTarget.place.id === pendingSearchPlace?.id) setPendingSearchPlace(null);
              } else {
                moveItem(scheduleTarget.item.id, date, hour, minute, budget, currency);
                if (duration != null) resizeItem(scheduleTarget.item.id, duration);
              }
              showToast(`${scheduleTarget.place.name} · ${dayLabel(date)} ${pad2(hour)}:${pad2(minute)}`);
              setScheduleTarget(null);
            }}
            onDelete={
              scheduleTarget.mode === "edit"
                ? () => {
                    removeItem(scheduleTarget.item.id);
                    setScheduleTarget(null);
                  }
                : undefined
            }
          />
        )}

        {/* ── 빈 시간대를 드래그해 30분 이상 채운 채로 놓으면
             (handleGridCellUp) 바로 이 모달로 넘어간다 — 예전엔 여기
             확인/취소 바가 한 단계 더 있었지만(2026-08-15 이전), 하는
             일이 모달 열기뿐이라 단계만 늘리고 화면 맨 아래라 시선도 안
             가 걷어냈다. 30분 미만인 채로 놓으면 모달로 안 넘어오고
             그리드 위 박스만 그 크기로 남는다 — 탭하거나(confirmRangeSelect)
             손잡이로 더 늘려서 확정한다. ── */}
        {rangeSelectTarget && (
          <RangeSelectPlaceModal
            date={rangeSelectTarget.date}
            startMinutes={rangeSelectTarget.startMinutes}
            durationMinutes={rangeSelectTarget.durationMinutes}
            region={region}
            onRegionChange={setRegion}
            hasConflict={hasConflictStore}
            fallbackCoords={fallbackCoordsForManualPlace}
            onClose={() => {
              // rangeSelect는 이 시점엔 이미 null이지만(드래그 종료와 동시에
              // 모달로 넘어가며 비웠음), 방어적으로 같이 정리 — 어떤 경로로
              // 닫히든(X, 백드롭 클릭, 뒤로가기) 점선 선택 박스가 남지 않게.
              setRangeSelect(null);
              setRangeSelectTarget(null);
            }}
            onConfirm={handleRangeSelectConfirm}
          />
        )}

        {/* 예산 내역 팝업 — 상단 총 예산 배지 또는 요일 탭의 일별 예산을 누르면 뜬다 */}
        {budgetBreakdownScope != null && (
          <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center">
            <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setBudgetBreakdownScope(null)} />
            <div className="relative w-full max-w-sm rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-[15px] font-bold text-slate-900">
                  <Wallet size={16} className="text-success-600" />
                  {budgetBreakdownScope === "all" ? "전체 예산 내역" : `${dayLabel(budgetBreakdownScope)} 예산 내역`}
                </h3>
                <button
                  onClick={() => setBudgetBreakdownScope(null)}
                  aria-label="닫기"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
                >
                  <X size={16} />
                </button>
              </div>

              {budgetBreakdownItems.length === 0 ? (
                <p className="py-8 text-center text-[13px] text-slate-500">등록된 예산이 없어요</p>
              ) : (
                <>
                  <div className="max-h-[50vh] space-y-2 overflow-y-auto">
                    {budgetBreakdownItems.map((i) => (
                      <div key={i.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13.5px] font-semibold text-slate-800">{i.name}</p>
                          <p className="text-[11.5px] text-slate-500">
                            {budgetBreakdownScope === "all" ? `${dayLabel(i.date)} · ` : ""}
                            {i.time}
                          </p>
                        </div>
                        <span className="shrink-0 text-[13.5px] font-bold tabular-nums text-success-700">
                          {currencySymbol(i.budgetCurrency ?? "KRW")}
                          {(i.budget ?? 0).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 space-y-1 border-t border-slate-100 pt-3">
                    {budgetBreakdownByCurrency.map((c) => (
                      <div key={c.currency} className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-slate-600">{c.currency} 합계</span>
                        <span className="text-[15px] font-bold tabular-nums text-success-700">
                          {currencySymbol(c.currency)}
                          {c.total.toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* 숙소 예약 팝업 — discover의 LivePlaceCard와 같은 제휴 딥링크
            버튼(src/lib/affiliates.ts)을 도시 단위로 보여준다. 캠핑장류·
            cityId 미매핑이면 커미션 없는 네이버 대체 링크만 남을 수 있어
            (PR #204/#205) hasAffiliateLink가 항상 true는 아니다 — 배지·
            대가성 고지 둘 다 실제 제휴 링크가 하나라도 있을 때만 뜨게
            조건부로 둔다. */}
        {lodgingPickerPlacement && lodgingCity && pickerProviders.length > 0 && (
          <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center">
            <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setLodgingPickerPlacement(null)} />
            <div className="relative w-full max-w-sm rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-[15px] font-bold text-slate-900">
                  <CordixIcon name="bed" size={16} className="text-brand-600" />
                  {lodgingCity} 숙소 예약
                  {hasAffiliateLink(pickerProviders) && (
                    <span className="rounded bg-slate-100 px-1.5 py-px text-[10px] font-medium text-slate-500">제휴</span>
                  )}
                </h3>
                <button
                  onClick={() => setLodgingPickerPlacement(null)}
                  aria-label="닫기"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
                >
                  <X size={16} />
                </button>
              </div>
              <p className="mb-3 text-[12.5px] text-slate-500">이 여행 지역 기준으로 숙소를 검색해요.</p>
              {hasAffiliateLink(pickerProviders) && <AffiliateDisclosureNote className="mb-3 text-[11px] text-slate-500" />}
              <div className="grid grid-cols-1 gap-2">
                {pickerProviders.map((p) => (
                  <a
                    key={p.key}
                    href={p.url}
                    target="_blank"
                    // sponsored+nofollow per Google's affiliate-link policy; noreferrer for privacy.
                    rel={p.isAffiliate ? "sponsored nofollow noreferrer" : "nofollow noreferrer"}
                    onClick={() => {
                      logLodgingCtaEvent("click", lodgingPickerPlacement, lodgingCity, region, p.label, p.isAffiliate);
                      trackFeatureEvent("lodging_click", "planner", {
                        provider: p.key,
                        region,
                        day: lodgingPickerPlacement === "timeline" ? (nearbyDay.dayNumber ?? null) : null,
                        hasDates: lodgingPickerPlacement === "timeline" ? Boolean(nearbyDay.dates.checkIn) : Boolean(stayDatesFromItems(items).checkIn),
                      });
                      setLodgingPickerPlacement(null);
                    }}
                    style={{ color: p.brand, borderColor: `${p.brand}55` }}
                    className="flex h-11 items-center justify-between rounded-xl border bg-white px-4 text-[13.5px] font-semibold transition-colors hover:bg-slate-50"
                  >
                    {p.label}
                    <ExternalLink size={14} />
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 저장 직후 공유 유도 — maybeShowShareNudge 주석 참고. toast와
            겹치지 않도록 더 위(bottom-20)에 둔다 — "저장됨" 토스트는
            1.6초면 사라지지만, 그 짧은 순간 둘이 겹쳐도 이 카드가 위에
            떠 있으면 자연스럽다. */}
        <AnimatePresence>
          {shareNudgeOpen && (
            <motion.div
              initial={{ opacity: 0, y: 10, x: "-50%" }}
              animate={{ opacity: 1, y: 0, x: "-50%" }}
              exit={{ opacity: 0, y: 10, x: "-50%" }}
              className="fixed bottom-20 left-1/2 z-[60] flex items-center gap-2.5 rounded-full bg-slate-900/90 py-2 pl-3.5 pr-2 text-xs text-white"
            >
              <span>저장했어요. 동행에게 공유할까요?</span>
              <button
                onClick={() => {
                  setShareNudgeOpen(false);
                  if (shareNudgeTimer.current) clearTimeout(shareNudgeTimer.current);
                  handleShareToKakao();
                }}
                className="flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 font-semibold text-white transition-colors hover:bg-white/25"
              >
                카카오톡으로 보내기
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* toast */}
        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: 10, x: "-50%" }}
              animate={{ opacity: 1, y: 0, x: "-50%" }}
              exit={{ opacity: 0, y: 10, x: "-50%" }}
              className="fixed bottom-6 left-1/2 z-[60] rounded-full bg-slate-900/90 px-3.5 py-2 text-xs text-white"
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>

        {/* undo toast — for destructive 비우기 actions (see showUndoToast) */}
        <AnimatePresence>
          {undoToast && (
            <motion.div
              initial={{ opacity: 0, y: 10, x: "-50%" }}
              animate={{ opacity: 1, y: 0, x: "-50%" }}
              exit={{ opacity: 0, y: 10, x: "-50%" }}
              className="fixed bottom-6 left-1/2 z-[60] flex items-center gap-2.5 rounded-full bg-slate-900/90 py-2 pl-3.5 pr-2 text-xs text-white"
            >
              <span>{undoToast.message}</span>
              <button
                onClick={() => {
                  undoToast.onUndo();
                  setUndoToast(null);
                  if (undoToastTimer.current) clearTimeout(undoToastTimer.current);
                }}
                className="rounded-full bg-white/15 px-2.5 py-1 font-semibold text-white transition-colors hover:bg-white/25"
              >
                실행 취소
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {dateSheet && (
          <TripStartDateSheet
            mode={dateSheet}
            days={dateSheet === "copy" ? sharedSpanDays : Math.max(1, new Set(items.map((i) => i.date)).size)}
            busy={copyingShared}
            onShown={dateSheet === "copy" ? () => trackFeatureEvent("plan_copy_sheet_shown", "planner", copyProps()) : undefined}
            onClose={() => {
              // 고르지 않고 닫음(닫기·바깥 탭) — 담아가기 날짜 시트에서만 남긴다(측정만).
              if (dateSheet === "copy") trackFeatureEvent("plan_copy_sheet_dismiss", "planner", copyProps());
              abandonRef.current?.settle();
              setDateSheet(null);
            }}
            onConfirm={(startDate) => {
              if (dateSheet === "copy") {
                handleCopyChoice({ startDate });
              } else {
                // 날짜 미정 계획에 날짜를 정한다 — 일차 간격·시각은 그대로, 임시 표기(dayNumber)는 걷어 낸다.
                setItems(shiftItemsToStart(items, startDate).map(({ dayNumber: _d, ...rest }) => (void _d, rest)));
                setActiveDate(startDate);
                setWindowStart(startDate);
                setDateSheet(null);
                showToast("날짜를 정했어요");
              }
            }}
            onUndated={dateSheet === "copy" ? () => handleCopyChoice({ undated: true }) : undefined}
          />
        )}

        <PlaceDetailOverlay
          place={detailPlace}
          ticketRegion={lodgingCity || null}
          onClose={() => {
            setDetailPlace(null);
            setDetailScheduleItem(null);
          }}
          onSave={handleSaveDetailPlace}
          onSchedule={detailScheduleItem ? undefined : handleScheduleFromDetail}
          onEdit={
            detailScheduleItem && !isViewerMode
              ? () => {
                  const item = detailScheduleItem;
                  const place = detailPlace;
                  setDetailPlace(null);
                  setDetailScheduleItem(null);
                  if (place) setScheduleTarget({ mode: "edit", place, item });
                }
              : undefined
          }
          onResolvedPlaceId={
            detailScheduleItem && !isViewerMode
              ? (_place, resolved) => useItineraryStore.getState().fillItemPlaceId(detailScheduleItem.id, resolved)
              : undefined
          }
        />

        {saveModalOpen && (
          <SavePlanModal
            atCap={savedPlans.length >= MAX_SAVED_PLANS}
            savedPlans={savedPlans}
            activePlan={activePlan ?? null}
            onClose={() => setSaveModalOpen(false)}
            onSave={(name, overwriteId) => {
              // "계획 저장"이 진행 중인 계획(초안)에서 눌린 거면 그 내용을
              // 새 계획으로 "전환"(promoteDraftToPlan) — 초안이 비워짐.
              // 이미 열려 있는 이름 붙은 계획을 다른 이름으로 저장/덮어쓰는
              // 경우는 초안과 무관하므로 그냥 savePlanAs.
              const wasOnDraft = useItineraryStore.getState().activePlanId == null;
              const planId = overwriteId ? savePlanAs(name, overwriteId) : wasOnDraft ? promoteDraftToPlan(name) : savePlanAs(name);
              setSaveModalOpen(false);
              showToast(overwriteId ? `"${name}" 덮어썼어요` : `"${name}" 저장됨`);
              trackFeatureEvent("plan_save", "planner", { overwrite: Boolean(overwriteId), source: consumePlanSaveSource() });
              maybeShowShareNudge();
              if (planId && session?.user) {
                const plan = useItineraryStore.getState().savedPlans.find((p) => p.id === planId);
                if (plan) {
                  // 로컬 저장은 항상 성공하지만, 서버 동기화(다른 기기에서
                  // 보이게 하는 부분)는 실패할 수 있다 — 그걸 조용히
                  // 삼키면 사용자는 "저장됨" 토스트만 보고 다른 기기에
                  // 안 뜰 때까지 아무것도 잘못됐다는 걸 알 길이 없다.
                  syncPlanToServer(planId, plan.region, plan.items, plan.name, plan.remoteId)
                    .then(({ id, shareToken: token }) => setPlanRemoteInfo(planId, id, token))
                    .catch(() => showToast(`"${name}" 서버 동기화에 실패했어요 — 다른 기기에서 안 보일 수 있어요`));
                }
              } else if (planId && !session?.user) {
                showToast(`"${name}" 이 기기에만 저장됐어요 — 다른 기기에서 보려면 로그인해주세요`);
              }
            }}
          />
        )}

        {schedulePickerPlace && (
          <SchedulePlanPickerModal
            placeName={schedulePickerPlace.name}
            savedPlans={savedPlans}
            activePlanId={activePlanId}
            hasUnsavedChanges={hasUnsavedPlanChanges}
            atCap={savedPlans.length >= MAX_SAVED_PLANS}
            onClose={() => setSchedulePickerPlace(null)}
            onConfirm={handleSchedulePlanPicked}
          />
        )}

        {loginOpen && <LoginModal reason={loginReason ?? undefined} eventReason={loginReason === COPY_LOGIN_REASON ? "plan_copy" : undefined} copySource={copySource} onClose={() => setLoginOpen(false)} />}
      </div>

      <DragOverlay>
        {dragItem && dragItemPlace ? (
          <div
            className="flex items-center gap-2 rounded-xl px-2.5 py-2 shadow-xl"
            style={{ background: `${dragItemPlace.color}F2`, width: 168 }}
          >
            <PlaceGlyph icon={dragItemPlace.icon} size={14} color="white" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-semibold text-white">{dragItemPlace.name}</p>
              {/* Live 15분 단위 스냅 미리보기 — 시간 칸 하이라이트만으로는
                  정확히 어디에 놓일지 가늠하기 어렵다는 피드백에 따라, 실제
                  드롭 시 계산과 같은 로직으로 지금 이 위치에 놓으면 몇 시
                  몇 분이 될지 드래그 중에도 보여준다. */}
              <p className="text-[10px] tabular-nums text-white/80">
                {dragPreviewSlot ? `${pad2(dragPreviewSlot.hour)}:${pad2(dragPreviewSlot.minute)}` : dragItem.time}
                {dragIsDuplicate && <span className="ml-1 font-semibold text-white">· 복제</span>}
              </p>
            </div>
          </div>
        ) : null}
      </DragOverlay>

      {capturedPreviewUrl && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center">
          <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]" onClick={() => setCapturedPreviewUrl(null)} />
          <div className="relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <p className="text-[13px] font-semibold text-slate-700 dark:text-slate-200">일정 이미지 미리보기</p>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handleSaveCapturedPreview}
                  className="flex items-center gap-1 rounded-full bg-slate-900 px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                >
                  <ImageDown size={13} /> 저장
                </button>
                <button
                  onClick={() => setCapturedPreviewUrl(null)}
                  aria-label="닫기"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="overflow-auto p-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- ephemeral local data URL, not a static asset */}
              <img src={capturedPreviewUrl} alt="일정 미리보기" className="w-full rounded-xl border border-slate-100 dark:border-slate-800" />
            </div>
          </div>
        </div>
      )}

      <ShareImageSheet
        open={shareSheetOpen}
        data={shareImageData}
        onClose={() => setShareSheetOpen(false)}
        onShareViaKakao={shareViaKakaoWithImage}
        onTrack={(format) => trackFeatureEvent("plan_share", "planner", { format })}
      />
    </DndContext>
  );
}

function fallbackDisplay(name: string): Place {
  const { color, icon } = styleForCategory("Place");
  return { id: "", placeId: "", name, category: "", color, lat: 0, lng: 0, icon };
}

// ── a single droppable hour cell within a day column ──
interface DroppableCellProps {
  date: string;
  hour: number;
  highlighted: boolean;
  registerRef: (date: string, hour: number, el: HTMLDivElement | null) => void;
  slotHeight: number;
  children: React.ReactNode;
}

function DroppableCell({ date, hour, highlighted, registerRef, slotHeight, children }: DroppableCellProps) {
  const { setNodeRef, isOver } = useDroppable({ id: `cell-${date}-${hour}`, data: { date, hour } });
  const showHighlight = highlighted || isOver;
  return (
    <div
      ref={(el) => {
        setNodeRef(el);
        registerRef(date, hour, el);
      }}
      className={`mx-0.5 my-0.5 rounded-lg transition-all ${
        showHighlight ? "border border-dashed border-[#FF6B6B] bg-[#FF6B6B]/10" : "border border-dashed border-transparent"
      }`}
      style={{ height: slotHeight - 4 }}
    >
      {children}
    </div>
  );
}

// ── a scheduled stop, draggable to any other slot/day; click to edit;
// both edges drag-resize its length in 15-minute steps — the bottom handle
// grows/shrinks downward (end time moves), the top handle grows/shrinks
// upward (start time moves, end time stays put) ──
interface ScheduledCardProps {
  item: ItineraryItem;
  display: Place;
  order: number | undefined;
  /** How long this stop is allowed to grow to via the bottom resize handle — the gap to the next stop, or to end-of-day if it's the day's last one. */
  maxDurationMinutes: number;
  /** Earliest minutes-from-day-start the top resize handle may reach — the previous stop's end, or day start (0). */
  minStartMinutes: number;
  /** Personal zoom-scaled px-per-hour (see PlannerBoardInner's `slotHeight`) — passed down instead of importing the bare SLOT_HEIGHT constant so this card's own positioning/resize math matches whatever zoom the user has set. */
  slotHeight: number;
  onOpenEdit: (item: ItineraryItem) => void;
  onRemove: (id: string) => void;
  onResize: (id: string, durationMinutes: number) => void;
  onRetime: (id: string, startMinutes: number, durationMinutes: number) => void;
}

function ScheduledCard({ item, display, order, maxDurationMinutes, minStartMinutes, slotHeight, onOpenEdit, onRemove, onResize, onRetime }: ScheduledCardProps) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `sched-${item.id}`,
    data: { itemId: item.id },
  });

  const baseStart = minutesFromTime(item.time);

  // Live-resize state: each handle tracks pointer movement locally for
  // instant visual feedback and only commits to the store on pointerup,
  // instead of dispatching a store update on every pixel moved.
  const [liveDuration, setLiveDuration] = useState<number | null>(null);
  const [liveStartMinutes, setLiveStartMinutes] = useState<number | null>(null);
  const resizeStartRef = useRef<{ y: number; duration: number } | null>(null);
  const topResizeStartRef = useRef<{ y: number; start: number; duration: number } | null>(null);
  const pendingTopRef = useRef<{ start: number; duration: number } | null>(null);

  const handleResizeDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    resizeStartRef.current = { y: e.clientY, duration: item.durationMinutes };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const handleResizeMove = (e: React.PointerEvent) => {
    if (!resizeStartRef.current) return;
    const deltaMinutes = ((e.clientY - resizeStartRef.current.y) / slotHeight) * 60;
    const snapped =
      Math.round((resizeStartRef.current.duration + deltaMinutes) / RESIZE_STEP_MINUTES) * RESIZE_STEP_MINUTES;
    setLiveDuration(Math.max(MIN_DURATION_MINUTES, Math.min(maxDurationMinutes, snapped)));
  };
  const handleResizeUp = (e: React.PointerEvent) => {
    if (!resizeStartRef.current) return;
    resizeStartRef.current = null;
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    setLiveDuration((current) => {
      if (current != null) onResize(item.id, current);
      return null;
    });
  };

  const handleTopResizeDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    topResizeStartRef.current = { y: e.clientY, start: baseStart, duration: item.durationMinutes };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const handleTopResizeMove = (e: React.PointerEvent) => {
    if (!topResizeStartRef.current) return;
    const { y, start, duration } = topResizeStartRef.current;
    const end = start + duration;
    const deltaMinutes = ((e.clientY - y) / slotHeight) * 60;
    const snappedStart = Math.round((start + deltaMinutes) / RESIZE_STEP_MINUTES) * RESIZE_STEP_MINUTES;
    const clampedStart = Math.max(minStartMinutes, Math.min(snappedStart, end - MIN_DURATION_MINUTES));
    pendingTopRef.current = { start: clampedStart, duration: end - clampedStart };
    setLiveStartMinutes(clampedStart);
    setLiveDuration(end - clampedStart);
  };
  const handleTopResizeUp = (e: React.PointerEvent) => {
    if (!topResizeStartRef.current) return;
    topResizeStartRef.current = null;
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    if (pendingTopRef.current) {
      onRetime(item.id, pendingTopRef.current.start, pendingTopRef.current.duration);
      pendingTopRef.current = null;
    }
    setLiveStartMinutes(null);
    setLiveDuration(null);
  };

  // Keyboard equivalents of the pointer-drag handles above — arrow keys
  // step by RESIZE_STEP_MINUTES, Home/End jump to the allowed extremes.
  const handleBottomResizeKeyDown = (e: React.KeyboardEvent) => {
    let next: number | null = null;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
      next = Math.min(maxDurationMinutes, item.durationMinutes + RESIZE_STEP_MINUTES);
    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
      next = Math.max(MIN_DURATION_MINUTES, item.durationMinutes - RESIZE_STEP_MINUTES);
    } else if (e.key === "Home") {
      next = MIN_DURATION_MINUTES;
    } else if (e.key === "End") {
      next = maxDurationMinutes;
    } else {
      return;
    }
    e.preventDefault();
    if (next !== item.durationMinutes) onResize(item.id, next);
  };

  const handleTopResizeKeyDown = (e: React.KeyboardEvent) => {
    const end = baseStart + item.durationMinutes;
    const latestStart = end - MIN_DURATION_MINUTES;
    let next: number | null = null;
    if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      next = Math.max(minStartMinutes, baseStart - RESIZE_STEP_MINUTES);
    } else if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      next = Math.min(latestStart, baseStart + RESIZE_STEP_MINUTES);
    } else if (e.key === "Home") {
      next = minStartMinutes;
    } else if (e.key === "End") {
      next = latestStart;
    } else {
      return;
    }
    e.preventDefault();
    if (next !== baseStart) onRetime(item.id, next, end - next);
  };

  const effectiveStart = liveStartMinutes ?? baseStart;
  const effectiveDuration = liveDuration ?? item.durationMinutes;
  const effectiveTimeLabel = liveStartMinutes != null ? formatTime(Math.floor(effectiveStart / 60), effectiveStart % 60) : item.time;
  const top = (effectiveStart / 60) * slotHeight;
  const rawHeight = (Math.max(MIN_DURATION_MINUTES, effectiveDuration) / 60) * slotHeight;
  // A stop can now run past midnight (see MAX_DURATION_MINUTES) — this
  // column only renders one day, so clip the visible block at the day
  // boundary instead of letting it bleed past the bottom of the grid; the
  // spillover strip in the *next* day's column (see spilloverByDate above)
  // shows the rest.
  const dayBottomPx = TIMELINE_HOURS.length * slotHeight;
  const height = Math.min(rawHeight, dayBottomPx - top);
  const spillsToNextDay = top + rawHeight > dayBottomPx;
  // Narrow day columns (3+ day view on a phone) leave so little width that
  // icon + name + badge + delete crammed into one row truncates the name to
  // a single character. 45+ minutes is tall enough for two lines, so give
  // the name its own full-width row and push icon/time/badge/delete to a
  // second, denser row underneath. A 15/30-minute stop is too short for two
  // lines at all (they'd clip/overlap), so those render name+time+duration
  // together on one truncating line instead — see the `roomy ? … : …` below.
  const roomy = effectiveDuration >= 45;
  // 시안 planner.jpg — 카드가 넓고(≥150px, 컨테이너 쿼리) 1시간 이상이면 왼쪽에 사진(저장소의 무료 사진이 맞을 때만, Google 호출 없음)
  // 또는 같은 크기의 분류 아이콘 칸, 이름 아래 "지역 · 분류" 한 줄을 보인다. 좁은 칸(휴대폰 3일 보기)은 기존 모양 그대로.
  const tall = effectiveDuration >= 60;
  const photo = tall ? planPlacePhoto({ placeId: display.placeId || item.placeId, name: item.name, originalName: item.originalName }) : null;
  const categoryLabel = planCategoryLabel(item.category ?? display.category);
  const metaLine = [planAreaLabel(display.address), categoryLabel].filter(Boolean).join(" · ");

  return (
    <motion.div
      ref={setNodeRef}
      data-scheduled-card
      {...listeners}
      {...attributes}
      onClick={() => onOpenEdit(item)}
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: isDragging ? 0.3 : 1, scale: 1 }}
      style={{
        transform: transform ? CSS.Translate.toString(transform) : undefined,
        background: `color-mix(in srgb, ${display.color} 5%, white)`,
        border: `1px solid ${display.color}40`,
        touchAction: "none",
        top,
        height,
      }}
      className="@container pointer-events-auto absolute inset-x-0.5 z-10 flex cursor-pointer items-center overflow-hidden rounded-lg shadow-[0_1px_3px_rgb(48_37_43/6%)] @[150px]:rounded-xl"
    >
      <span className="self-stretch" style={{ width: 4, background: display.color }} />
      {roomy ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1 @[150px]:px-2">
          {tall && (
            <span
              className="hidden h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg @[150px]:flex @[220px]:h-14 @[220px]:w-14"
              style={{ background: `${display.color}1f` }}
            >
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- 저장소 정적 무료 사진(위키미디어), Google 호출 아님
                <img src={photo.src} alt="" title={`사진: ${photo.credit} · ${photo.license}`} loading="lazy" draggable={false} className="h-full w-full object-cover" />
              ) : (
                <PlaceGlyph icon={planCategoryIcon(categoryLabel, display.icon)} size={18} color={display.color} />
              )}
            </span>
          )}
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
          <p className="truncate text-[11px] font-semibold leading-tight text-slate-900 @[150px]:text-[13px] @[150px]:font-bold">{display.name}</p>
          {metaLine && <p className="hidden truncate text-[10.5px] leading-tight text-slate-500 @[150px]:block">{metaLine}</p>}
          {tall && categoryLabel && <p className="truncate text-[9.5px] leading-tight text-slate-500 @[150px]:hidden">{categoryLabel}</p>}
          <div className="flex min-w-0 items-center gap-1">
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md" style={{ background: display.color }}>
              <PlaceGlyph icon={display.icon} size={9} color="white" />
            </span>
            <span className="min-w-0 flex-1 truncate text-[9px] tabular-nums leading-tight text-slate-500">
              {effectiveTimeLabel} · {effectiveDuration}분{spillsToNextDay ? " · 🌙다음날" : ""}
            </span>
            {order != null && (
              <span
                className="shrink-0 rounded-full px-1.5 text-[9px] font-semibold leading-4 text-white"
                style={{ background: display.color }}
              >
                #{order}
              </span>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRemove(item.id);
              }}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full hover:bg-white/70"
              aria-label="삭제"
            >
              <X size={9} color="#94a3b8" />
            </button>
          </div>
          </div>
        </div>
      ) : (
        // 15/30분짜리 칸은 두 줄을 넣기엔 세로 공간이 부족해 글자가 깨지므로,
        // 이름·시간·소요시간을 한 줄에 이어 붙이고 그 한 줄만 truncate한다.
        <div className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5">
          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md" style={{ background: display.color }}>
            <PlaceGlyph icon={display.icon} size={9} color="white" />
          </span>
          <p className="min-w-0 flex-1 truncate text-[10px] leading-tight text-slate-900">
            <span className="font-semibold">{display.name}</span>{" "}
            <span className="tabular-nums text-slate-500">
              {effectiveTimeLabel} · {effectiveDuration}분
            </span>
          </p>
          {order != null && (
            <span
              className="shrink-0 rounded-full px-1.5 text-[9px] font-semibold leading-4 text-white"
              style={{ background: display.color }}
            >
              #{order}
            </span>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.id);
            }}
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full hover:bg-white/70"
            aria-label="삭제"
          >
            <X size={9} color="#94a3b8" />
          </button>
        </div>
      )}

      {/* top-edge resize handle — drag (or arrow keys when focused) to change this stop's start time in 15-minute steps, growing/shrinking upward with the end time held fixed */}
      <div
        onPointerDown={handleTopResizeDown}
        onPointerMove={handleTopResizeMove}
        onPointerUp={handleTopResizeUp}
        onPointerCancel={handleTopResizeUp}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleTopResizeKeyDown}
        role="slider"
        tabIndex={0}
        aria-label={`${display.name} 시작 시간 조절`}
        aria-valuemin={minStartMinutes}
        aria-valuemax={baseStart + item.durationMinutes - MIN_DURATION_MINUTES}
        aria-valuenow={effectiveStart}
        aria-valuetext={effectiveTimeLabel}
        className="absolute inset-x-0 top-0 flex h-2.5 cursor-ns-resize touch-none items-start justify-center focus:outline-none focus-visible:bg-slate-900/10"
      >
        <span className="mt-0.5 h-0.5 w-5 rounded-full bg-slate-400/60" />
      </div>

      {/* bottom-edge resize handle — drag (or arrow keys when focused) to change this stop's length in 15-minute steps */}
      <div
        onPointerDown={handleResizeDown}
        onPointerMove={handleResizeMove}
        onPointerUp={handleResizeUp}
        onPointerCancel={handleResizeUp}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleBottomResizeKeyDown}
        role="slider"
        tabIndex={0}
        aria-label={`${display.name} 소요 시간 조절`}
        aria-valuemin={MIN_DURATION_MINUTES}
        aria-valuemax={maxDurationMinutes}
        aria-valuenow={effectiveDuration}
        aria-valuetext={`${effectiveDuration}분`}
        className="absolute inset-x-0 bottom-0 flex h-2.5 cursor-ns-resize touch-none items-end justify-center focus:outline-none focus-visible:bg-slate-900/10"
      >
        <span className="mb-0.5 h-0.5 w-5 rounded-full bg-slate-400/60" />
      </div>
    </motion.div>
  );
}

// Pin/MarkerContent live in ./MapMarkers now — moved out so PlannerGoogleMap.tsx
// (dynamic-imported with ssr:false) doesn't need a circular import back into
// this file.
