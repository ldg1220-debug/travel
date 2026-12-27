"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X, Loader2, Plus, Hash, ImageDown } from "lucide-react";
import { CordixIcon } from "@/components/icons/CordixIcon";
import { VisibilitySelector } from "@/components/VisibilitySelector";
import type { SavedPlan, Region } from "@/lib/types";
import { classifySearchResponse, limitedSearchMessage, SEARCH_RETRY_MESSAGE } from "@/lib/placeSearchNotice";
import { isSubmitKey, isSubmittableQuery, SearchSubmitGate, submitKey, suggestPlaceSearches } from "@/lib/placeSearchSubmit";
import { useRecentSearches } from "@/lib/useRecentSearches";
import { fetchMyReviews, fetchMyTripPost, fetchTripPost, saveTripPost, searchPlacesWithNotice, uploadReviewPhotos, type Review, type Visibility } from "@/lib/api";
import { PlaceReviewEditSheet, type PlaceStub } from "@/components/PlaceReviewEditSheet";
import { PhotoLightbox } from "@/components/PhotoLightbox";
import { ScheduleSnapshotCapture } from "@/components/ScheduleSnapshotCapture";
import { hashtagSlug } from "@/lib/hashtag";
import { resizeImageFiles } from "@/lib/imageResize";
import { dataUrlToBlob } from "@/lib/dataUrl";
import { EmojiPickerButton } from "@/components/EmojiPicker";

const MAX_IMAGES = 10;
const AUTOSAVE_INTERVAL_MS = 10 * 60 * 1000;

/** Unique places from a trip's schedule, in visiting order. */
function uniquePlaces(plan: SavedPlan): PlaceStub[] {
  const ordered = [...plan.items].sort((a, b) => (a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date)));
  const seen = new Set<string>();
  const out: PlaceStub[] = [];
  for (const item of ordered) {
    if (seen.has(item.placeId)) continue;
    seen.add(item.placeId);
    out.push({ placeId: item.placeId, name: item.name });
  }
  return out;
}

// 여행 보관함에서 여는 전체 여행 후기 작성 — 블로그/인스타그램형으로
// 제목 + 본문 + 사진 갤러리를 자유롭게 쓴다. `plan`이 있으면 그 계획에
// 담긴 장소들을 "다녀온 장소"로 자동으로 가져오고, 없거나(완전 새로
// 작성) 부족하면 검색으로 장소를 더 추가할 수 있다 — 계획에 없던 곳도
// 후기에 남길 수 있어야 하므로. 이미 남긴 장소별 별점/코멘트가 있으면
// 다시 입력할 필요 없이 그대로 붙는다.
export function TripPostComposer({
  plan,
  itineraryId,
  postId: initialPostId,
  snapshotPlan,
  onClose,
}: {
  plan: SavedPlan | null;
  itineraryId: number | null;
  /**
   * Opens directly editing this specific post (e.g. from its own
   * /trip/[id] page's "수정하기") instead of looking one up by
   * itineraryId — the only way to reach a plan-less post, which has no
   * itineraryId to search by.
   */
  postId?: number;
  /**
   * Which plan "일정 이미지로 저장" captures — defaults to `plan` when
   * omitted. Separate from `plan` because editing an already-published
   * post always passes `plan={null}` (그 글의 "다녀온 장소" 목록은 이미
   * 저장된 리뷰에서 오지, 실시간 계획에서 다시 채우지 않음), but a linked
   * plan may still exist locally and be worth snapshotting.
   */
  snapshotPlan?: SavedPlan | null;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const [extraPlaces, setExtraPlaces] = useState<PlaceStub[]>([]);
  const [postId, setPostId] = useState<number | null>(initialPostId ?? null);
  const [resolvedItineraryId, setResolvedItineraryId] = useState<number | null>(itineraryId);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [visibleToUserIds, setVisibleToUserIds] = useState<number[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [autoSaved, setAutoSaved] = useState(false);
  const [activePlace, setActivePlace] = useState<PlaceStub | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // 일정 이미지 저장 — 렌더 중인 ScheduleSnapshotCapture가 있으면(non-null)
  // 화면 밖에서 캡처가 진행 중이라는 뜻. 계획은 나중에 삭제될 수 있어도
  // 이 스냅샷은 일반 사진처럼 업로드돼 글에 영구히 남는다.
  const [snapshotting, setSnapshotting] = useState(false);
  const contentRef = useRef<HTMLTextAreaElement | null>(null);
  // 10분마다 자동으로 임시저장 — 글을 쓰다가 앱을 닫거나 실수로 벗어나도
  // 마지막 저장 이후 최대 10분치만 잃게 하려는 안전망. 직전 저장(수동이든
  // 자동이든) 시점의 스냅샷과 비교해 실제로 바뀐 게 있을 때만 조용히
  // 저장한다 — 매번 인터벌마다 무의미하게 쓰기를 반복하지 않기 위함.
  const lastSavedSnapshotRef = useRef<string | null>(null);
  const autoSaveRef = useRef<() => void>(() => {});

  const effectiveSnapshotPlan = snapshotPlan !== undefined ? snapshotPlan : plan;

  const planPlaces = useMemo(() => (plan ? uniquePlaces(plan) : []), [plan]);
  const places = useMemo(() => {
    const seen = new Set(planPlaces.map((p) => p.placeId));
    return [...planPlaces, ...extraPlaces.filter((p) => !seen.has(p.placeId))];
  }, [planPlaces, extraPlaces]);

  useEffect(() => {
    let cancelled = false;

    // Adds any reviewed places that aren't already part of the linked
    // plan's own schedule as chips, so ad-hoc places tagged in an earlier
    // save reappear on reopen instead of silently vanishing from the list.
    const applyExtraPlacesFromReviews = (reviewList: { placeId: string; placeName: string }[]) => {
      const known = new Set(planPlaces.map((p) => p.placeId));
      setExtraPlaces(
        reviewList.filter((r) => !known.has(r.placeId)).map((r) => ({ placeId: r.placeId, name: r.placeName })),
      );
    };

    if (initialPostId) {
      // The only entry point that can reach a plan-less post: itineraryId
      // is null for it, so fetchMyTripPost(itineraryId) is a permanent
      // no-op — we must look the post up directly by its own id instead.
      fetchTripPost(initialPostId).then((data) => {
        if (cancelled || !data) {
          setLoading(false);
          return;
        }
        const { post, placeReviews } = data;
        setResolvedItineraryId(post.itineraryId);
        setPostId(post.id);
        setTitle(post.title);
        setContent(post.content);
        setImages(post.images);
        setVisibility(post.visibility);
        setVisibleToUserIds(post.visibleToUserIds);
        setReviews(
          Object.fromEntries(
            placeReviews.map((r) => [
              r.placeId,
              { ...r, id: 0, itineraryId: post.itineraryId, tripPostId: post.id, isPublic: false, createdAt: "", updatedAt: "" },
            ]),
          ),
        );
        applyExtraPlacesFromReviews(placeReviews);
        setLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }

    // A brand-new plan-less compose (no `itineraryId`, no `initialPostId`)
    // has no trip post yet to scope place reviews by, so it starts empty —
    // fetching would otherwise mean either showing every plan-less review
    // the user has ever written across unrelated past posts, or (before
    // tripPostId scoping existed) actually reusing/overwriting one of them.
    Promise.all([
      itineraryId ? fetchMyReviews(itineraryId) : Promise.resolve([]),
      itineraryId ? fetchMyTripPost(itineraryId) : Promise.resolve(null),
    ]).then(([allReviews, post]) => {
      if (cancelled) return;
      setReviews(Object.fromEntries(allReviews.map((r) => [r.placeId, r])));
      applyExtraPlacesFromReviews(allReviews);
      if (post) {
        setPostId(post.id);
        setTitle(post.title);
        setContent(post.content);
        setImages(post.images);
        setVisibility(post.visibility);
        setVisibleToUserIds(post.visibleToUserIds);
      } else if (plan) {
        setTitle(plan.name);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only load once per open, not on every plan/itineraryId/planPlaces identity change
  }, [itineraryId, initialPostId]);

  // 자동저장이 "실제로 바뀐 게 있을 때만" 동작하도록 비교할 스냅샷 —
  // 전부 원시값/원시값 배열이라 JSON.stringify 비교로 충분하다.
  const buildSnapshot = () => JSON.stringify({ title, content, images, visibility, visibleToUserIds });

  // 자동저장 로직은 매 렌더마다 최신 title/content/... 를 클로저로 잡아
  // ref에 새로 담아둔다 — 아래 useEffect의 setInterval은 loading이 false로
  // 바뀌는 시점에 딱 한 번만 만들고 그 뒤로 다시 만들지 않는데(타이핑할
  // 때마다 인터벌이 리셋되면 "10분마다"가 지켜지지 않으므로), 실행 시점엔
  // 항상 최신 상태를 봐야 하니 ref로 우회한다. ref 갱신 자체는 렌더 중이
  // 아니라 렌더 후(매 렌더마다 도는 이 이펙트)에 이뤄져야 한다.
  useEffect(() => {
    autoSaveRef.current = async () => {
      if (saving) return;
      if (!title.trim() || !content.trim()) return; // 수동 저장과 달리 에러 표시 없이 조용히 건너뜀
      const snapshot = buildSnapshot();
      if (snapshot === lastSavedSnapshotRef.current) return; // 마지막 저장 이후 바뀐 게 없으면 스킵
      try {
        const { id } = await saveTripPost({
          id: postId ?? undefined,
          itineraryId: resolvedItineraryId ?? undefined,
          title: title.trim(),
          content: content.trim(),
          images,
          visibility,
          visibleToUserIds,
        });
        setPostId(id);
        lastSavedSnapshotRef.current = snapshot;
        setAutoSaved(true);
        setTimeout(() => setAutoSaved(false), 2000);
      } catch {
        // 자동저장 실패는 조용히 넘어간다 — 수동 저장 버튼은 여전히 쓸 수 있고, 10분 뒤 다시 시도된다.
      }
    };
  });

  useEffect(() => {
    if (loading) return;
    lastSavedSnapshotRef.current = buildSnapshot();
    const id = setInterval(() => {
      void autoSaveRef.current();
    }, AUTOSAVE_INTERVAL_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 의도적으로 loading에만 반응한다 — 인터벌은 로딩이 끝난 시점에 한 번만 만들고 입력마다 다시 만들지 않아야 "10분마다"가 지켜진다(최신 로직은 autoSaveRef로 참조).
  }, [loading]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const resized = await resizeImageFiles(Array.from(files).slice(0, MAX_IMAGES - images.length));
      const urls = await uploadReviewPhotos(resized);
      setImages((prev) => [...prev, ...urls].slice(0, MAX_IMAGES));
    } catch (e) {
      setError(e instanceof Error ? e.message : "업로드에 실패했어요");
    } finally {
      setUploading(false);
    }
  };

  // ScheduleSnapshotCapture가 화면 밖에서 렌더 → PNG로 변환 → onCaptured로
  // dataURL을 돌려주면, 그걸 File로 바꿔 여느 사진과 똑같이 업로드한다 —
  // 그래야 이 계획이 나중에 삭제돼도 글에 남은 사진 URL은 그대로 살아있다.
  const handleSnapshotCaptured = async (dataUrl: string) => {
    setSnapshotting(false);
    setUploading(true);
    setError(null);
    try {
      const blob = dataUrlToBlob(dataUrl);
      const file = new File([blob], `${effectiveSnapshotPlan?.name ?? "일정"}.png`, { type: "image/png" });
      const urls = await uploadReviewPhotos([file]);
      setImages((prev) => [...prev, ...urls].slice(0, MAX_IMAGES));
    } catch {
      setError("일정 이미지를 저장하지 못했어요");
    } finally {
      setUploading(false);
    }
  };

  const handleSnapshotError = () => {
    setSnapshotting(false);
    setError("일정 이미지를 만들지 못했어요");
  };

  const insertAtCursor = (text: string) => {
    const el = contentRef.current;
    if (!el) {
      setContent((prev) => (prev ? `${prev} ${text}` : text));
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const next = content.slice(0, start) + text + content.slice(end);
    setContent(next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + text.length;
    });
  };

  const insertHashtag = (place: PlaceStub) => insertAtCursor(`#${hashtagSlug(place.name)} `);

  const handleSave = async (): Promise<number | null> => {
    if (!title.trim() || !content.trim()) {
      setError("제목과 내용을 입력해주세요");
      return null;
    }
    setSaving(true);
    setError(null);
    try {
      const { id } = await saveTripPost({
        id: postId ?? undefined,
        itineraryId: resolvedItineraryId ?? undefined,
        title: title.trim(),
        content: content.trim(),
        images,
        visibility,
        visibleToUserIds,
      });
      setPostId(id);
      lastSavedSnapshotRef.current = buildSnapshot();
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
      return id;
    } catch {
      setError("저장에 실패했어요");
      return null;
    } finally {
      setSaving(false);
    }
  };

  // 계획 없는("완전 새로 작성") 후기의 장소 리뷰는 이제 특정 trip_posts
  // 글에 묶여야 하므로, 글이 아직 한 번도 저장되지 않았다면(postId 없음)
  // "장소 추가"/장소 칩을 누르는 시점에 제목·내용을 먼저 저장해 id를
  // 확보한다 — 계획에 묶인 경우(itineraryId 있음)는 원래도 문제없어서
  // 그대로 통과시킨다.
  const ensurePlaceReviewTarget = async (): Promise<boolean> => {
    if (itineraryId != null || postId != null) return true;
    if (!title.trim() || !content.trim()) {
      setError("제목과 내용을 먼저 입력하면 다녀온 장소를 추가할 수 있어요");
      return false;
    }
    return (await handleSave()) != null;
  };

  const openSearch = async () => {
    if (!(await ensurePlaceReviewTarget())) return;
    setSearchOpen((v) => !v);
  };

  const openPlace = async (p: PlaceStub) => {
    if (!(await ensurePlaceReviewTarget())) return;
    setActivePlace(p);
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[90%] w-full max-w-lg flex-col overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="truncate text-lg font-bold">여행 후기 쓰기</h3>
          <button onClick={onClose} aria-label="닫기" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100">
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div className="py-16 text-center text-[13px] text-slate-500">불러오는 중…</div>
        ) : (
          <>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="제목 (예: 벚꽃 가득했던 오사카 3박4일)"
              className="mb-3 w-full rounded-2xl border border-slate-200 px-3.5 py-3 text-[15px] font-semibold outline-none focus:border-brand-500"
            />

            <div className="mb-3 flex flex-wrap gap-2">
              {images.map((url, i) => (
                <div key={url} className="relative h-20 w-20 overflow-hidden rounded-xl">
                  <button type="button" onClick={() => setLightboxIndex(i)} className="block h-full w-full" aria-label="사진 크게 보기">
                    {/* eslint-disable-next-line @next/next/no-img-element -- uploaded blob URL */}
                    <img src={url} alt="" className="h-full w-full object-cover" />
                  </button>
                  {i === 0 && (
                    <span className="pointer-events-none absolute left-1 top-1 rounded-full bg-black/55 px-1.5 py-0.5 text-[9px] font-semibold text-white">대표</span>
                  )}
                  <button
                    onClick={() => setImages((prev) => prev.filter((u) => u !== url))}
                    className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/50 text-white"
                    aria-label="사진 삭제"
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
              {images.length < MAX_IMAGES && (
                <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 text-slate-500 hover:border-brand-400 hover:text-brand-500">
                  {uploading ? <Loader2 size={18} className="animate-spin" /> : <CordixIcon name="camera" size={18} />}
                  <span className="text-[10px]">{images.length}/{MAX_IMAGES}</span>
                  <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => handleFiles(e.target.files)} disabled={uploading} />
                </label>
              )}
            </div>

            {effectiveSnapshotPlan && (
              <button
                type="button"
                onClick={() => setSnapshotting(true)}
                disabled={snapshotting || uploading || images.length >= MAX_IMAGES}
                className="mb-3 flex items-center gap-1.5 self-start rounded-full border border-brand-200 bg-brand-50/60 px-3 py-1.5 text-[12px] font-semibold text-brand-700 transition-colors hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {snapshotting ? <Loader2 size={13} className="animate-spin" /> : <ImageDown size={13} />}
                {snapshotting ? "캡처 중…" : "일정 이미지로 저장"}
              </button>
            )}

            <textarea
              ref={contentRef}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="이번 여행은 어땠나요? 자유롭게 남겨보세요. #장소이름 을 붙이면 그 장소 후기와 연결돼요"
              rows={12}
              className="min-h-[30vh] w-full resize-y rounded-2xl border border-slate-200 p-3 text-[13.5px] leading-relaxed outline-none focus:border-brand-500"
            />
            {/* 입력창 테두리 안에 겹쳐두면 눈에 잘 안 띈다는 피드백 — 박스 밖,
                자기만의 자리를 가진 버튼으로 뺐다. */}
            <div className="mb-2 mt-1.5">
              <EmojiPickerButton
                onSelect={insertAtCursor}
                label="이모지"
                className="flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-500 hover:border-brand-400 hover:text-brand-700"
              />
            </div>

            {places.length > 0 && (
              <div className="mb-4 flex flex-wrap gap-1.5">
                {places.map((p) => (
                  <button
                    key={p.placeId}
                    onClick={() => insertHashtag(p)}
                    className="flex items-center gap-0.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-500 transition-colors hover:bg-brand-50 hover:text-brand-700"
                  >
                    <Hash size={10} /> {hashtagSlug(p.name)}
                  </button>
                ))}
              </div>
            )}

            <div className="mb-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[12.5px] font-semibold text-slate-600">다녀온 장소 {places.length > 0 && `(${places.length})`}</p>
                <button
                  onClick={openSearch}
                  className="flex items-center gap-1 text-[12px] font-semibold text-brand-600 hover:text-brand-800"
                >
                  <Plus size={13} /> 장소 추가
                </button>
              </div>

              {searchOpen && (
                <PlaceSearchBox
                  defaultRegion={plan?.region ?? "international"}
                  excludeIds={new Set(places.map((p) => p.placeId))}
                  onAdd={(place) => {
                    setExtraPlaces((prev) => [...prev, place]);
                    setSearchOpen(false);
                  }}
                />
              )}

              {places.length === 0 ? (
                <p className="rounded-2xl bg-slate-50 p-3 text-center text-[12.5px] text-slate-500">
                  아직 담긴 장소가 없어요 — 검색해서 추가해보세요
                </p>
              ) : (
                <div className="max-h-40 space-y-1.5 overflow-y-auto">
                  {places.map((p) => {
                    const existing = reviews[p.placeId];
                    const isExtra = extraPlaces.some((e) => e.placeId === p.placeId);
                    return (
                      <div key={p.placeId} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[12.5px]">
                        <button onClick={() => openPlace(p)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                          <span className="min-w-0 flex-1 truncate font-semibold text-slate-700">{p.name}</span>
                          {existing ? (
                            <span className="flex shrink-0 items-center gap-0.5 font-semibold text-amber-500">
                              <CordixIcon name="star" size={11} stroke="#fbbf24" accent="#fbbf24" /> {existing.rating.toFixed(1)}
                            </span>
                          ) : (
                            <span className="shrink-0 text-slate-500">작성하기</span>
                          )}
                        </button>
                        {isExtra && (
                          <button
                            onClick={() => setExtraPlaces((prev) => prev.filter((e) => e.placeId !== p.placeId))}
                            aria-label={`${p.name} 제거`}
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-slate-200 hover:text-slate-500"
                          >
                            <X size={11} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="mb-4">
              <p className="mb-2 text-[12.5px] font-semibold text-slate-600">공개 범위</p>
              <VisibilitySelector
                value={visibility}
                onChange={setVisibility}
                visibleToUserIds={visibleToUserIds}
                onVisibleToUserIdsChange={setVisibleToUserIds}
              />
            </div>

            {error && <p className="mb-3 text-center text-[12px] text-rose-500">{error}</p>}
            {autoSaved && <p className="mb-3 text-center text-[12px] text-success-500">임시 저장됐어요</p>}

            <button
              onClick={handleSave}
              disabled={saving || uploading}
              className="h-12 w-full rounded-2xl bg-brand-700 text-sm font-semibold text-white transition-opacity hover:bg-brand-800 disabled:opacity-60"
            >
              {saving ? "저장 중…" : saved ? "저장됨 ✓" : postId ? "수정 저장" : "여행 후기 저장"}
            </button>
          </>
        )}
      </div>

      {activePlace && (
        <PlaceReviewEditSheet
          itineraryId={resolvedItineraryId}
          tripPostId={resolvedItineraryId == null ? postId : null}
          place={activePlace}
          existing={reviews[activePlace.placeId]}
          onClose={() => setActivePlace(null)}
          onSaved={(review) => {
            setReviews((prev) => ({ ...prev, [review.placeId]: review }));
            setActivePlace(null);
          }}
        />
      )}

      {lightboxIndex != null && (
        <PhotoLightbox images={images} index={lightboxIndex} onClose={() => setLightboxIndex(null)} onNavigate={setLightboxIndex} />
      )}

      {snapshotting && effectiveSnapshotPlan && (
        <ScheduleSnapshotCapture plan={effectiveSnapshotPlan} onCaptured={handleSnapshotCaptured} onError={handleSnapshotError} />
      )}
    </div>
  );
}

/** Inline search box for adding a place to a 여행 후기 beyond whatever a linked plan already had — same /api/places/search backend the planner's own search box uses. */
function PlaceSearchBox({
  defaultRegion,
  excludeIds,
  onAdd,
}: {
  defaultRegion: Region;
  excludeIds: Set<string>;
  onAdd: (place: PlaceStub) => void;
}) {
  const [region, setRegion] = useState<Region>(defaultRegion);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlaceStub[]>([]);
  const [loading, setLoading] = useState(false);
  const gateRef = useRef(new SearchSubmitGate());
  const { recent } = useRecentSearches();
  /** 결과가 어떤 검색(지역+검색어)의 것인지 — 입력이 달라지면 이전 결과·"결과 없음"을 새 검색어의 것처럼 보이지 않게 한다. */
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [limitedMessage, setLimitedMessage] = useState<string | null>(null);

  const trimmedQuery = query.trim();
  const resultsAreCurrent = shownKey === submitKey(region, trimmedQuery);
  const visibleResults = trimmedQuery && resultsAreCurrent ? results : [];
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

  // 작업지시서 2026-12-27 — 검색은 엔터·검색 버튼을 눌렀을 때만 부른다(치는 도중 자동 검색 없음).
  const submit = async (text: string) => {
    const q = text.trim();
    if (!isSubmittableQuery(q)) return;
    const key = submitKey(region, q);
    const out = await gateRef.current.submit(key, async () => {
      setLoading(true);
      try {
        const { places: found, limited, quotaResetAt, source } = await searchPlacesWithNotice(region, q);
        const kind = classifySearchResponse({ source, limited, places: found });
        const failed = kind === "failed";
        const isLimited = kind === "limited";
        const places = kind === "ok" ? found : [];
        const message = failed ? SEARCH_RETRY_MESSAGE : isLimited ? limitedSearchMessage(quotaResetAt) : null;
        return { value: { places, message }, outcome: isLimited || failed ? ("retry" as const) : ("done" as const) };
      } catch {
        return { value: null, outcome: "retry" as const };
      }
    });
    if (out.status !== "ok") return; // 같은 검색이 이미 나갔거나(skipped), 더 새 검색에 밀린 응답(stale)
    setLoading(false);
    setShownKey(key);
    if (!out.value) {
      setResults([]);
      setLimitedMessage(SEARCH_RETRY_MESSAGE);
      return;
    }
    setLimitedMessage(out.value.message);
    setResults(out.value.places.filter((p) => !excludeIds.has(p.id)).map((p) => ({ placeId: p.id, name: p.name })));
  };

  return (
    <div className="mb-3 rounded-2xl border border-slate-200 p-2.5">
      <div className="mb-2 flex gap-1.5">
        {(["domestic", "international"] as const).map((r) => (
          <button
            key={r}
            onClick={() => setRegion(r)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              region === r ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-500"
            }`}
          >
            {r === "domestic" ? "국내" : "해외"}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1 rounded-xl bg-slate-50 pl-3">
        <CordixIcon name="search" size={14} className="shrink-0 text-slate-500" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (isSubmitKey(e)) {
              e.preventDefault();
              void submit(query);
            }
          }}
          enterKeyHint="search"
          placeholder="장소 검색"
          className="min-w-0 flex-1 bg-transparent py-2 text-[13px] outline-none"
        />
        {loading && <Loader2 size={13} className="shrink-0 animate-spin text-slate-500" />}
        <button
          type="button"
          aria-label="장소 검색"
          disabled={!canSubmit}
          onClick={() => void submit(query)}
          className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-xl px-2 text-[12px] font-semibold text-brand-700 disabled:text-slate-300"
        >
          검색
        </button>
      </div>
      {!loading && !resultsAreCurrent && suggestions.length > 0 && (
        <div className="mt-2 overflow-hidden rounded-xl border border-slate-100">
          {suggestions.map((sg) => (
            <button
              key={`${sg.kind}-${sg.searchText}`}
              type="button"
              onClick={() => {
                setQuery(sg.searchText);
                void submit(sg.searchText);
              }}
              className="flex min-h-11 w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12.5px] text-slate-700 hover:bg-brand-50"
            >
              <span className="min-w-0 flex-1 truncate">{sg.label}</span>
              <span className="shrink-0 text-[10.5px] text-slate-400">{sg.kind === "recent" ? "최근" : "명소"}</span>
            </button>
          ))}
        </div>
      )}
      {!loading && canSubmit && !resultsAreCurrent && suggestions.length === 0 && <p className="mt-2 px-1 text-[12px] text-slate-500">검색 버튼을 눌러 찾아보세요.</p>}
      {!loading && resultsAreCurrent && visibleResults.length === 0 && trimmedQuery && <p className="mt-2 px-1 text-[12px] text-slate-500">{limitedMessage ?? "검색 결과가 없어요."}</p>}
      {visibleResults.length > 0 && (
        <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
          {visibleResults.map((p) => (
            <button
              key={p.placeId}
              onClick={() => onAdd(p)}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12.5px] hover:bg-brand-50"
            >
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <Plus size={13} className="shrink-0 text-brand-600" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
