"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, ExternalLink, Maximize2, X } from "lucide-react";
import { CordixIcon } from "@/components/icons/CordixIcon";
import { Button } from "@/components/ui/button";
import { FolderChips } from "@/components/FolderChips";
import { useGoogleMapsStatus, useKakaoMapsStatus } from "./MapProvider";
import { useItineraryStore } from "@/store/itineraryStore";
import { haversineDistanceMeters } from "@/lib/geo";
import { isDomesticCoordinate } from "@/lib/maps/regionForCoords";
import { fetchPlaceDetails, fetchTraduleReviews, type PlaceDetails, type TraduleReview } from "@/lib/api";
import { useBackButtonClose } from "@/lib/useBackButtonClose";
import { PlaceGlyph } from "./icons";
import { GoogleAttribution } from "@/components/GoogleAttribution";
import type { Place } from "@/lib/types";
import { TicketLink } from "@/components/TicketLink";
import { AffiliateDisclosureNote } from "@/components/AffiliateDisclosureNote";
import { plannerTicketLinkUrl } from "@/lib/ticketAffiliate";

// Always client-only — see PlaceMiniMap.tsx / lib/maps/mapResize.ts.
const PlaceMiniMap = dynamic(() => import("./PlaceMiniMap"), { ssr: false });

/** How far around the open place counts as "nearby" for the mini map's secondary pins — a same-neighborhood radius, not the whole city. */
const NEARBY_RADIUS_METERS = 5000;
const MAX_NEARBY_PINS = 6;

// Exported so /saved-places can reuse the same set for its category filter
// chips and inline category editor — one source of truth for what a saved
// place's `category` field is allowed to be set to from the UI.
export const CATEGORY_OPTIONS: { value: string; label: string }[] = [
  { value: "Cafe", label: "카페" },
  { value: "Restaurant", label: "음식점" },
  { value: "Attraction", label: "관광지" },
  { value: "Lodging", label: "숙소" },
  { value: "Museum", label: "박물관" },
  { value: "Park", label: "공원" },
];

function relativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}일 전`;
  return new Date(iso).toLocaleDateString("ko-KR", { month: "short", day: "numeric", year: "numeric" });
}

interface PlaceDetailOverlayProps {
  /** null = closed. Doubles as both "add new" (from search/trends) and "edit existing" (from the saved list) — upsertSavedPlace on the store handles both uniformly. */
  place: Place | null;
  onClose: () => void;
  onSave: (place: Place) => void;
  /** Present only when there's somewhere meaningful to schedule it (an activeDate) — renders a second "일정에 추가" action. */
  onSchedule?: (place: Place) => void;
  /** 일정 카드에서 열린 경우에만 — 상세 아래에 기존 "일정 수정"(날짜·시간·예산·삭제)으로 넘어가는 버튼을 단다(작업지시서 2026-10-16 §2-②). */
  onEdit?: () => void;
  /** 상세 조회로 실제 Google place id 를 알아낸 경우(합성 id 항목) — 호출부가 항목의 placeId 를 한 번 채운다(§2-⑤). */
  onResolvedPlaceId?: (place: Place, resolvedPlaceId: string) => void;
  /** 계획의 도시명(코스 페이지와 같은 값). 있고 입장권 판정이 맞으면 "입장권 확인" 링크를 단다. */
  ticketRegion?: string | null;
}

/**
 * "딥 다이브" detail overlay — a bottom sheet over whatever the planner
 * tab underneath was showing, so switching tabs/dates while it's open
 * isn't possible and closing it always returns to the exact same state.
 * Mini map reuses the same MapProvider-loaded SDK as the main planner
 * map (no second script load).
 */
export function PlaceDetailOverlay({ place, onClose, onSave, onSchedule, onEdit, onResolvedPlaceId, ticketRegion }: PlaceDetailOverlayProps) {
  const { isLoaded: googleLoaded } = useGoogleMapsStatus();
  const { isLoaded: kakaoLoaded } = useKakaoMapsStatus();
  const mapsLoaded = place ? (isDomesticCoordinate(place.lat, place.lng) ? kakaoLoaded : googleLoaded) : false;
  const savedPlaces = useItineraryStore((s) => s.savedPlaces);
  const [mapExpanded, setMapExpanded] = useState(false);
  // Resets the expanded-map state when a different place opens, without a
  // remount-on-key (this component wraps the whole sheet, not just the
  // form) — setState-during-render is React's sanctioned way to adjust
  // state in response to a prop change.
  const [lastPlaceId, setLastPlaceId] = useState(place?.id);
  if (place?.id !== lastPlaceId) {
    setLastPlaceId(place?.id);
    setMapExpanded(false);
  }
  // The parent that renders this overlay (discover/planner/course pages)
  // only pushes ONE back-button history entry, tied to whether the overlay
  // itself is open — expanding the map here was plain local state with no
  // history entry of its own, so a back-press had nothing to consume but
  // that single outer entry and closed the whole overlay instead of just
  // collapsing the map. This pushes a second, nested entry only while the
  // map is expanded, so back first collapses the map (this hook fires),
  // and only a second back-press closes the overlay (the parent's hook).
  useBackButtonClose(mapExpanded, () => setMapExpanded(false));

  // Google reviews + photo gallery + 주소·지도 링크 — 헤더 사진과 폼이 같은 조회 결과를 쓰도록 오버레이에서 한 번만 가져온다. Kakao(국내)/큐레이션/
  // 코스에서 저장된 합성 id 장소는 실제 Google id 가 아니라 name+좌표도 같이 보내 서버가 가장 가까운 실제 장소로 풀어낸다.
  const [fetched, setFetched] = useState<{ key: string; data: PlaceDetails | null } | null>(null);
  const detailsKey = place ? `${place.id}|${place.placeId}` : null;
  useEffect(() => {
    if (!place || !detailsKey) return;
    let alive = true;
    fetchPlaceDetails(place.placeId, { name: place.name, lat: place.lat, lng: place.lng }).then((d) => {
      if (!alive) return;
      setFetched({ key: detailsKey, data: d });
      if (d?.resolvedPlaceId && d.resolvedPlaceId !== place.placeId) onResolvedPlaceId?.(place, d.resolvedPlaceId);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 장소가 바뀔 때만 다시 조회(onResolvedPlaceId 정체성은 무시)
  }, [detailsKey]);
  const details = fetched && fetched.key === detailsKey ? fetched.data : null;
  const headerPhoto = place?.photoName ?? details?.photoNames?.[0];

  // Other 관심 장소 within a short walk/ride of the one being viewed — gives
  // the mini map actual geographic context ("what else is around here")
  // instead of an isolated pin with nothing else on screen.
  const nearbyPlaces = place
    ? savedPlaces
        .filter((p) => p.id !== place.id && haversineDistanceMeters(place, p) <= NEARBY_RADIUS_METERS)
        .slice(0, MAX_NEARBY_PINS)
    : [];

  return (
    <AnimatePresence>
      {place && (
        <motion.div
          className="fixed inset-0 z-[80] flex items-end justify-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            className="relative flex max-h-[88%] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 34 }}
          >
            {/* header — 실제 업체 사진이 있으면 사진(위치 맥락은 뒤의 결과
                지도가 담당), 없으면 기존 미니맵 */}
            <div className="relative h-40 w-full shrink-0 bg-[#eef2f4]">
              {headerPhoto ? (
                // eslint-disable-next-line @next/next/no-img-element -- served via our own /api/places/photo redirect proxy; see LivePlaceCard
                <img
                  src={`/api/places/photo?name=${encodeURIComponent(headerPhoto)}&w=800`}
                  alt={place.name}
                  className="h-full w-full object-cover"
                />
              ) : mapsLoaded ? (
                <button
                  type="button"
                  onClick={() => setMapExpanded(true)}
                  aria-label="지도 크게 보기"
                  className="relative block h-full w-full cursor-pointer"
                >
                  <PlaceMiniMap place={place} nearbyPlaces={nearbyPlaces} />
                  <span className="pointer-events-none absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-slate-500 shadow">
                    <Maximize2 size={13} />
                  </span>
                </button>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-slate-500">지도 로딩 중…</div>
              )}
              <button
                onClick={onClose}
                aria-label="닫기"
                className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 shadow"
              >
                <X size={14} color="#64748b" />
              </button>
            </div>

            {/* Keyed on place.id so switching to a different place (without
                the overlay ever fully closing) resets the form's local
                state via remount, instead of syncing it from a prop effect. */}
            <PlaceDetailForm key={place.id} place={place} details={details} onSave={onSave} onSchedule={onSchedule} onEdit={onEdit} ticketRegion={ticketRegion} />
          </motion.div>

          {/* 지도 크게 보기 — 미니맵을 탭하면 뜨는 전체화면 지도. 이 상태에서는
              제스처(드래그/핀치줌)를 켜서 실제로 둘러볼 수 있게 한다(작은
              미리보기는 고정 프레임이라 그럴 필요가 없어 꺼둔 것과 대비). */}
          {mapExpanded && mapsLoaded && (
            <div className="fixed inset-0 z-[100] flex flex-col bg-white">
              {/* 닫기 버튼을 지도 위에 떠 있는 오버레이 대신 지도 위쪽의
                  진짜 레이아웃 공간(별도 바)에 둔다 — 이전엔 absolute로
                  지도 위에 겹쳐뒀는데, 일부 실기기(카카오톡 인앱 브라우저
                  등)에서 겹치는 레이어가 통째로 안 보이는 사례가 있어 아예
                  지도와 같은 층에서 경쟁하지 않도록 구조를 바꿨다. */}
              <div
                className="flex shrink-0 items-center justify-end border-b border-slate-100 px-3 py-2"
                style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 0.5rem)" }}
              >
                <button
                  onClick={() => setMapExpanded(false)}
                  aria-label="지도 닫기"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100"
                >
                  <X size={18} color="#1e293b" />
                </button>
              </div>
              <div className="min-h-0 flex-1">
                <PlaceMiniMap place={place} nearbyPlaces={nearbyPlaces} interactive />
              </div>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface PlaceDetailFormProps {
  place: Place;
  onSave: (place: Place) => void;
  details: PlaceDetails | null;
  onSchedule?: (place: Place) => void;
  onEdit?: () => void;
  ticketRegion?: string | null;
}

function PlaceDetailForm({ place: basePlace, details, onSave, onSchedule, onEdit, ticketRegion }: PlaceDetailFormProps) {
  const router = useRouter();
  // 정보를 먼저 보여주고("view"), "관심 장소에 저장"을 눌러야만 폴더·메모
  // 입력("save")으로 넘어간다 — 작업지시서 2026-09-09 "장소 상세 화면
  // 통일" §3: "저장하려다 정보를 못 보는" 예전 순서를 뒤집는다(평점·사진·
  // 리뷰가 없는 장소일수록 예전엔 이 폼만 보여 "저장 다이얼로그"처럼
  // 보였다). "일정에 추가"는 폴더·메모와 무관하니 view 단계에서 바로
  // 실행된다.
  const [step, setStep] = useState<"view" | "save">("view");
  const [category, setCategory] = useState(basePlace.category);
  const [memo, setMemo] = useState(basePlace.memo ?? "");
  const [folderId, setFolderId] = useState(basePlace.folderId);
  // Which gallery photo is open full-screen — null = lightbox closed.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // Review text is clamped to 4 lines by default; toggled open per-review
  // by its merged-list key instead of a single flag, so expanding one
  // doesn't expand all.
  const [expandedReviews, setExpandedReviews] = useState<Set<string>>(new Set());
  const toggleReviewExpanded = (key: string) =>
    setExpandedReviews((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // 검색으로 담은 장소는 평점·주소가 이미 있고, 코스에서 저장된 일정은 이름·좌표뿐이라 런타임 조회 결과로 빈 칸을 채운다(저장하지 않는다).
  const place: Place = {
    ...basePlace,
    rating: basePlace.rating ?? details?.rating ?? undefined,
    reviewCount: basePlace.reviewCount ?? details?.reviewCount ?? undefined,
    address: basePlace.address ?? details?.address ?? undefined,
    googleMapsUri: basePlace.googleMapsUri ?? details?.googleMapsUri ?? undefined,
  };
  // 한도로 상세를 못 받은 경우에도 "지도에서 열기"는 좌표만으로 가능하다.
  const mapsLink =
    place.googleMapsUri ??
    (Number.isFinite(place.lat) && (place.lat !== 0 || place.lng !== 0)
      ? `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lng}`
      : undefined);

  // 트레쥴 회원들이 이 장소에 남긴 자체 리뷰 — placeId가 같은 걸로 매칭되므로
  // (구글로 재조회하지 않고 원래 저장된 id 그대로) 검색 경로와 무관하게 뜬다.
  const [traduleReviews, setTraduleReviews] = useState<TraduleReview[]>([]);
  useEffect(() => {
    let alive = true;
    fetchTraduleReviews(place.placeId).then((r) => {
      if (alive) setTraduleReviews(r);
    });
    return () => {
      alive = false;
    };
  }, [place.placeId]);

  const gallery = details?.photoNames ?? (place.photoName ? [place.photoName] : []);

  // 트레쥴 리뷰를 먼저 보여준다 — 우리 회원이 남긴 리뷰가 더 신뢰도 높은
  // 정보라 판단해서다. 각 항목은 출처 태그(트레쥴/구글)를 달아 구분한다.
  const mergedReviews = [
    ...traduleReviews.map((r) => ({
      key: `t-${r.id}`,
      source: "tradule" as const,
      author: r.authorName ?? "여행자",
      authorImage: r.authorImage,
      rating: r.rating as number | null,
      text: r.content,
      when: relativeTime(r.createdAt),
      images: r.images,
      tripPostId: r.tripPostId as number | undefined,
      authorPhotoUri: null as string | null,
      authorUri: null as string | null,
      googleMapsUri: null as string | null,
    })),
    ...(details?.reviews ?? []).map((r, i) => ({
      key: `g-${i}`,
      source: "google" as const,
      author: r.author,
      authorImage: null as string | null,
      rating: r.rating,
      text: r.text,
      when: r.when,
      images: [] as string[],
      tripPostId: undefined as number | undefined,
      authorPhotoUri: r.authorPhotoUri ?? null,
      authorUri: r.authorUri ?? null,
      googleMapsUri: r.googleMapsUri ?? null,
    })),
  ];

  return (
    <div className="flex-1 overflow-y-auto px-5 pb-6 pt-4">
      <div className="flex items-center gap-3">
        <span
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
          style={{ background: `${place.color}1A`, border: `1px solid ${place.color}33` }}
        >
          <PlaceGlyph icon={place.icon} size={20} color={place.color} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-semibold leading-tight text-slate-900">{place.name}</p>
          <p className="truncate text-[12px] text-slate-500">{place.address ?? place.category}</p>
        </div>
      </div>

      {step === "view" ? (
        <>
          {(place.rating != null || details?.openNow != null) && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
              {place.rating != null && (
                <span className="flex items-center gap-1 font-semibold text-slate-700">
                  <CordixIcon name="star" size={12} stroke="#fbbf24" accent="#fbbf24" />
                  {place.rating.toFixed(1)}
                  {place.reviewCount != null && <span className="font-normal text-slate-500">· 리뷰 {place.reviewCount.toLocaleString()}</span>}
                </span>
              )}
              {details?.openNow != null && (
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${details.openNow ? "bg-success-50 text-success-700" : "bg-rose-50 text-rose-600"}`}>
                  {details.openNow ? "영업 중" : "영업 종료"}
                </span>
              )}
            </div>
          )}

          {/* 사진 갤러리 — 실제 업체·음식 사진 (구글 Places 사진 프록시). 탭하면
              더 크게 볼 수 있는 라이트박스가 열린다. */}
          {gallery.length > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {gallery.map((name, i) => (
                <button key={name} onClick={() => setLightboxIndex(i)} className="shrink-0" aria-label={`${place.name} 사진 크게 보기`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- served via /api/places/photo redirect proxy */}
                  <img
                    src={`/api/places/photo?name=${encodeURIComponent(name)}&w=400`}
                    alt={place.name}
                    loading="lazy"
                    className="h-24 w-32 rounded-xl object-cover"
                  />
                </button>
              ))}
            </div>
          )}

          {lightboxIndex != null && (
            <PhotoLightbox
              photoNames={gallery}
              index={lightboxIndex}
              alt={place.name}
              onClose={() => setLightboxIndex(null)}
              onNavigate={setLightboxIndex}
            />
          )}

          {mapsLink && (
            <a
              href={mapsLink}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-success-50 px-3 py-1.5 text-[12px] font-semibold text-success-700 transition-colors hover:bg-success-100"
            >
              <ExternalLink size={12} /> 구글맵에서 메뉴판·전체 리뷰 보기
            </a>
          )}

          {/* 리뷰 — 트레쥴 회원 리뷰(있으면 먼저) + 구글 리뷰 최대 5개, 출처 태그로 구분 */}
          {mergedReviews.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-slate-500">리뷰</p>
              <div className="space-y-2.5">
                {mergedReviews.map((r) => (
                  <div key={r.key} className="rounded-xl bg-slate-50 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold ${
                            r.source === "tradule" ? "bg-brand-100 text-brand-700" : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {r.source === "tradule" ? "트레쥴" : "구글"}
                        </span>
                        {r.source === "google" && r.authorPhotoUri && (
                          // eslint-disable-next-line @next/next/no-img-element -- Google 리뷰 작성자 프로필 사진(정책상 표시 필수), googleusercontent 원본 URL
                          <img src={r.authorPhotoUri} alt="" referrerPolicy="no-referrer" loading="lazy" className="h-5 w-5 shrink-0 rounded-full object-cover" />
                        )}
                        {r.source === "google" && r.authorUri ? (
                          <a href={r.authorUri} target="_blank" rel="noreferrer" className="truncate text-[12px] font-semibold text-slate-700 hover:underline">
                            {r.author}
                          </a>
                        ) : (
                          <span className="truncate text-[12px] font-semibold text-slate-700">{r.author}</span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[11px] text-slate-500">
                        {r.rating != null && <CordixIcon name="star" size={10} stroke="#fbbf24" accent="#fbbf24" />}
                        {r.rating != null && r.rating}
                        {r.when && <span className="text-slate-500">· {r.when}</span>}
                      </span>
                    </div>
                    {r.text && (
                      <>
                        <p
                          className={`mt-1 text-[12px] leading-relaxed text-slate-600 ${expandedReviews.has(r.key) ? "" : "line-clamp-4"}`}
                        >
                          {r.text}
                        </p>
                        {r.text.length > 140 && (
                          <button
                            onClick={() => toggleReviewExpanded(r.key)}
                            className="mt-0.5 text-[11px] font-semibold text-slate-500 hover:text-slate-700"
                          >
                            {expandedReviews.has(r.key) ? "접기" : "더보기"}
                          </button>
                        )}
                      </>
                    )}
                    {r.source === "google" && r.googleMapsUri && (
                      <a href={r.googleMapsUri} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[11px] font-semibold text-slate-500 hover:underline">
                        Google Maps에서 원문 보기
                      </a>
                    )}
                    {r.images.length > 0 && (
                      <div className="mt-2 flex gap-1.5">
                        {r.images.slice(0, 3).map((url) => (
                          // eslint-disable-next-line @next/next/no-img-element -- uploaded blob URL
                          <img key={url} src={url} alt="" className="h-14 w-14 rounded-lg object-cover" />
                        ))}
                      </div>
                    )}
                    {r.tripPostId != null && (
                      <button
                        onClick={() => router.push(`/trip/${r.tripPostId}`)}
                        className="mt-1.5 text-[11px] font-semibold text-brand-600 hover:underline"
                      >
                        이 후기 보러가기
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 평점·리뷰 수·리뷰는 Google 값 — 표시할 때 출처를 밝힌다(작업지시서 2026-10-13 출처 표시). */}
          {(place.rating != null || place.reviewCount != null || mergedReviews.some((r) => r.source === "google")) && (
            <GoogleAttribution className="mt-3" />
          )}

          {(() => {
            const ticketUrl = plannerTicketLinkUrl({ category: place.category, name: place.name }, ticketRegion);
            if (!ticketUrl || !ticketRegion) return null;
            return (
              <div className="mt-3">
                <TicketLink url={ticketUrl} region={ticketRegion} spot={place.name} surface="planner" />
                <AffiliateDisclosureNote className="text-[11px] text-slate-500" />
              </div>
            );
          })()}

          <div className="mt-5 flex gap-2">
            {onSchedule && (
              <Button
                onClick={() => onSchedule({ ...place, category, memo: memo.trim() || undefined, folderId })}
                className="h-12 flex-1 rounded-2xl text-sm font-semibold text-white"
                style={{ background: place.color }}
              >
                일정에 추가
              </Button>
            )}
            <Button
              onClick={() => setStep("save")}
              variant="outline"
              className="h-12 flex-1 rounded-2xl border-slate-300 text-sm font-semibold text-slate-700"
            >
              관심 장소에 저장
            </Button>
          </div>
          {onEdit && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-slate-500">일정</p>
              <Button onClick={onEdit} variant="outline" className="h-12 w-full rounded-2xl border-slate-300 text-sm font-semibold text-slate-700">
                일정 수정 (날짜·시간·예산·삭제)
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          {/* 2단계 — "관심 장소에 저장"을 눌러야만 여기로 온다(작업지시서
              §3: "정보를 먼저 보고, 저장할지 정하고, 그다음 폴더를
              고른다"). 카테고리·관심 장소 폴더·메모는 저장에만 필요한
              정보라 일정 추가(위 view 단계)엔 없어도 된다. */}
          <p className="mb-2 mt-5 text-[11px] font-medium uppercase tracking-wide text-slate-500">카테고리</p>
          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_OPTIONS.map((c) => (
              <button
                key={c.value}
                onClick={() => setCategory(c.value)}
                className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  category === c.value ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 text-slate-600"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <p className="mb-2 mt-4 text-[11px] font-medium uppercase tracking-wide text-slate-500">관심 장소 폴더</p>
          <FolderChips value={folderId} onChange={setFolderId} />

          <label className="mb-2 mt-4 block text-[11px] font-medium uppercase tracking-wide text-slate-500">메모</label>
          <textarea
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="이 장소에 대한 메모를 남겨보세요"
            rows={3}
            className="w-full resize-none rounded-xl border border-slate-200 px-3 py-2 text-[13px] outline-none focus:border-slate-400"
          />

          <div className="mt-5 flex gap-2">
            <Button onClick={() => setStep("view")} variant="outline" className="h-12 flex-1 rounded-2xl border-slate-300 text-sm font-semibold text-slate-700">
              뒤로
            </Button>
            <Button
              onClick={() => onSave({ ...place, category, memo: memo.trim() || undefined, folderId })}
              className="h-12 flex-1 rounded-2xl text-sm font-semibold text-white"
              style={{ background: place.color }}
            >
              저장하기
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

interface PhotoLightboxProps {
  photoNames: string[];
  index: number;
  alt: string;
  onClose: () => void;
  onNavigate: (index: number) => void;
}

/** Full-screen photo viewer opened by tapping a gallery thumbnail — prev/next cycles through every photo the gallery has, not just the one that was tapped. */
function PhotoLightbox({ photoNames, index, alt, onClose, onNavigate }: PhotoLightboxProps) {
  const hasPrev = index > 0;
  const hasNext = index < photoNames.length - 1;

  return (
    <motion.div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/90"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <button
        onClick={onClose}
        aria-label="닫기"
        className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
      >
        <X size={18} />
      </button>

      {hasPrev && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onNavigate(index - 1);
          }}
          aria-label="이전 사진"
          className="absolute left-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:left-4"
        >
          <ChevronLeft size={20} />
        </button>
      )}

      {/* eslint-disable-next-line @next/next/no-img-element -- served via /api/places/photo redirect proxy */}
      <img
        src={`/api/places/photo?name=${encodeURIComponent(photoNames[index])}&w=1200`}
        alt={alt}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85vh] max-w-[92vw] rounded-lg object-contain"
      />

      {hasNext && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onNavigate(index + 1);
          }}
          aria-label="다음 사진"
          className="absolute right-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:right-4"
        >
          <ChevronRight size={20} />
        </button>
      )}

      <span className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/40 px-2.5 py-1 text-[11px] font-medium tabular-nums text-white">
        {index + 1} / {photoNames.length}
      </span>
    </motion.div>
  );
}
