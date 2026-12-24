"use client";

import { useEffect, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { GoogleAttribution } from "@/components/GoogleAttribution";
import { fetchPlaceDetails, type PlaceDetails } from "@/lib/api";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";

export interface CourseSpotDetailProps {
  name: string;
  category: string;
  lat: number;
  lng: number;
  placeId?: string;
  region: string;
  days: number;
}

/** 상세를 못 받아도 쓸 수 있는 구글 지도 링크 — googleMapsUri 가 없으면 이름+좌표 검색 URL. */
export function spotMapsLink(details: Pick<PlaceDetails, "googleMapsUri"> | null, spot: { name: string; lat: number; lng: number }): string {
  if (details?.googleMapsUri) return details.googleMapsUri;
  const hasCoord = Number.isFinite(spot.lat) && Number.isFinite(spot.lng) && (spot.lat !== 0 || spot.lng !== 0);
  const query = hasCoord ? `${spot.name} ${spot.lat},${spot.lng}` : spot.name;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/**
 * 코스 페이지 장소 버튼 + 상세 시트. 페이지는 서버 렌더 그대로이고, /api/places/details 는
 * 버튼을 누른 순간에만 부른다(열 때·봇 방문 때·미리 불러오기 없음). 결과는 저장하지 않는다.
 */
export function CourseSpotDetail(props: CourseSpotDetailProps) {
  const { name, category, lat, lng, placeId, region, days } = props;
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [details, setDetails] = useState<PlaceDetails | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 시트를 연 순간에만 조회하는 로딩 표시
    setLoading(true);
    fetchPlaceDetails(placeId ?? "", { name, lat, lng }).then((d) => {
      if (!alive) return;
      setDetails(d);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [open, placeId, name, lat, lng]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const photos = (details?.photoNames ?? []).slice(0, 3);
  const reviews = (details?.reviews ?? []).slice(0, 2);
  const hasGoogleValue = details?.rating != null || details?.reviewCount != null || reviews.length > 0;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          trackFeatureEvent("course_spot_detail", "course", { region, days });
        }}
        aria-haspopup="dialog"
        className="min-h-11 text-left text-[14px] font-medium text-gh-ink underline decoration-gh-line decoration-dotted underline-offset-4 hover:text-gh-plum dark:text-slate-100"
      >
        {name}
      </button>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center" role="dialog" aria-modal="true" aria-label={`${name} 상세`}>
          <div className="absolute inset-0 bg-gh-ink/40" onClick={() => setOpen(false)} />
          <div className="relative flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-gh-line bg-gh-cream shadow-[var(--gh-shadow-popover)] dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-2 px-5 pt-4">
              <div className="min-w-0 flex-1">
                <p className="break-words text-[17px] font-semibold leading-tight text-gh-ink dark:text-slate-100">{name}</p>
                <p className="mt-0.5 break-words text-[12px] text-gh-muted dark:text-slate-400">{details?.address ?? category}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="닫기"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gh-cream-deep text-gh-ink-2 dark:bg-slate-800"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 pb-6 pt-3">
              {loading && <p className="text-[12.5px] text-gh-muted">장소 정보를 불러오는 중…</p>}
              {!loading && details && (details.rating != null || details.openNow != null) && (
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  {details.rating != null && (
                    <span className="font-semibold text-gh-ink-2 dark:text-slate-200">
                      ★ {details.rating.toFixed(1)}
                      {details.reviewCount != null && <span className="font-normal text-gh-muted"> · 리뷰 {details.reviewCount.toLocaleString()}</span>}
                    </span>
                  )}
                  {details.openNow != null && (
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${details.openNow ? "bg-success-50 text-success-700" : "bg-rose-50 text-rose-600"}`}>
                      {details.openNow ? "영업 중" : "영업 종료"}
                    </span>
                  )}
                </div>
              )}
              {photos.length > 0 && (
                <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                  {photos.map((p) => (
                    // eslint-disable-next-line @next/next/no-img-element -- /api/places/photo 프록시
                    <img key={p} src={`/api/places/photo?name=${encodeURIComponent(p)}&w=400`} alt={name} loading="lazy" className="h-24 w-32 shrink-0 rounded-xl object-cover" />
                  ))}
                </div>
              )}
              <a
                href={spotMapsLink(details, { name, lat, lng })}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-success-50 px-4 text-[12.5px] font-semibold text-success-700 hover:bg-success-100"
              >
                <ExternalLink size={12} /> 구글 지도에서 보기<span className="sr-only"> (새 창)</span>
              </a>
              {reviews.length > 0 && (
                <div className="mt-4 space-y-2.5">
                  {reviews.map((r, i) => (
                    <div key={i} className="rounded-xl bg-gh-cream-deep px-3 py-2.5 dark:bg-slate-800">
                      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-gh-ink-2 dark:text-slate-200">
                        {r.authorPhotoUri && (
                          // eslint-disable-next-line @next/next/no-img-element -- Google 리뷰 작성자 사진(정책상 표시 필수)
                          <img src={r.authorPhotoUri} alt="" referrerPolicy="no-referrer" loading="lazy" className="h-5 w-5 rounded-full object-cover" />
                        )}
                        {r.authorUri ? (
                          <a href={r.authorUri} target="_blank" rel="noopener noreferrer" className="truncate hover:underline">{r.author}</a>
                        ) : (
                          <span className="truncate">{r.author}</span>
                        )}
                        {r.rating != null && <span className="font-normal text-gh-muted">· ★ {r.rating}</span>}
                        {r.when && <span className="font-normal text-gh-muted">· {r.when}</span>}
                      </div>
                      {r.text && <p className="mt-1 line-clamp-4 text-[12px] leading-relaxed text-gh-ink-2 dark:text-slate-300">{r.text}</p>}
                      {r.googleMapsUri && (
                        <a href={r.googleMapsUri} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-[11px] font-semibold text-gh-muted hover:underline">
                          Google Maps에서 원문 보기
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {hasGoogleValue && <GoogleAttribution className="mt-3" />}
              {!hasGoogleValue && !loading && <GoogleAttribution variant="place" className="mt-3" />}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
