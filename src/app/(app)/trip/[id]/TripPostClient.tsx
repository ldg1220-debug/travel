"use client";

import { markPlanOrigin } from "@/lib/planSaveSource";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Link as LinkIcon, ChevronLeft, Heart, Download, X } from "lucide-react";
import { CordixIcon } from "@/components/icons/CordixIcon";
import {
  acceptFollowRequest,
  copyTripPostToPlan,
  deleteTripPost,
  fetchFollowStatus,
  fetchTripPost,
  followUser,
  likeTripPost,
  saveTripPost,
  unfollowUser,
  unlikeTripPost,
  type FollowStatus,
  type TripPostDetail,
  type TripPostPlaceReview,
  type Visibility,
} from "@/lib/api";
import { formatDateLabel } from "@/lib/timeline";
import { shareToKakao } from "@/lib/kakaoShare";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import { hashtagSlug } from "@/lib/hashtag";
import { daysToLabel, matchEnabledCourseRegion } from "@/lib/coursePages";
import { VisibilitySelector } from "@/components/VisibilitySelector";
import { LoginModal } from "@/components/LoginModal";
import { ReportModal } from "@/components/ReportModal";
import { PhotoLightbox } from "@/components/PhotoLightbox";
import { TripPostComments } from "@/components/TripPostComments";
import { UserProfileSheet } from "@/components/UserProfileSheet";
import { useItineraryStore } from "@/store/itineraryStore";
import { suppressStaleActiveDateCorrection } from "@/lib/plannerSession";
import CourseLink from "@/components/CourseLink";

// 카카오톡 공유 링크로 들어오는 첫 진입점(로그인 여부와 무관하게 누구나 열림,
// 대부분 모바일)이라 초기 JS를 가볍게 유지하는 게 중요하다 — 글쓴이만 쓰는
// "수정하기"/"내보내기"는 눌렀을 때만 필요한 무거운 컴포넌트라 클릭 시점에
// 별도 청크로 불러온다(둘 다 상태로 열고 닫는 모달이라 SSR이 필요 없다).
const ExportPostModal = dynamic(() => import("@/components/ExportPostModal").then((m) => m.ExportPostModal), { ssr: false });
const TripPostComposer = dynamic(() => import("@/components/TripPostComposer").then((m) => m.TripPostComposer), { ssr: false });

// 비로그인 상태로 "담아가기"를 누르면 로그인 후 이 자리로 돌아와(next-auth
// signIn 기본 콜백 URL이 현재 페이지) 같은 후기의 코스를 이어서 담아준다 —
// 작업지시서 2026-09-14 "후기에 코스 스냅샷 저장 + 담아가기" §4 "여기서
// 그냥 로그인 화면만 띄우고 끝나면 이탈합니다". sessionStorage를 쓴다 —
// 로그인 왕복 사이에만 살아있으면 되고, 다른 탭·기기로 새지 않아야 한다.
const PENDING_COPY_KEY = "tradule:pendingTripCopyPostId";

/** Standalone public view of one 여행 후기 (blog/Instagram-style trip post) — what a 카카오톡 공유 link or "링크 복사" opens for anyone, logged in or not, if the post was published to the feed (or you're its author). */
export function TripPostDetailPage({ initialView }: { initialView?: React.ReactNode } = {}) {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { data: session } = useSession();
  const savedPlans = useItineraryStore((s) => s.savedPlans);
  const loadPlan = useItineraryStore((s) => s.loadPlan);
  const setActiveDate = useItineraryStore((s) => s.setActiveDate);
  const [post, setPost] = useState<TripPostDetail | null>(null);
  const [placeReviews, setPlaceReviews] = useState<TripPostPlaceReview[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [togglingVisibility, setTogglingVisibility] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [followStatus, setFollowStatus] = useState<FollowStatus | null>(null);
  const [followBusy, setFollowBusy] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginReason, setLoginReason] = useState("트래블 메이트를 맺으려면 로그인해주세요.");
  const [profileUserId, setProfileUserId] = useState<number | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [copying, setCopying] = useState(false);

  const reload = () => {
    const id = Number(params.id);
    fetchTripPost(id).then((data) => {
      if (!data) return;
      setPost(data.post);
      setPlaceReviews(data.placeReviews);
      setIsOwner(data.isOwner);
    });
  };

  const reviewBySlug = useMemo(
    () => new Map(placeReviews.map((r) => [hashtagSlug(r.placeName).toLowerCase(), r])),
    [placeReviews],
  );

  // "누가 · 어떤 여행 · 언제" 요약 한 줄 — 본문 아래 표기와 카카오톡 공유
  // 미리보기(description) 양쪽에 그대로 쓴다. 예전엔 공유 카드에 본문을
  // 60자에서 그냥 잘라 넣었더니 문장이 어색하게 끊겼는데, 이 요약은
  // 후기마다 항상 같은 형태로 깔끔하게 끝난다.
  const metaLine = post
    ? [post.authorName ?? "여행자", post.tripTitle, formatDateLabel(post.createdAt.slice(0, 10))].filter(Boolean).join(" · ")
    : "";
  // metaLine 그대로는 카카오톡 공유 설명에 쓰고, 화면에 보이는 줄은 작성자
  // 닉네임만 따로 떼서 탭하면 프로필이 뜨게 한다 — 나머지(여행 제목·날짜)는
  // 그 뒤에 일반 텍스트로 붙인다.
  const metaLineRest = post ? [post.tripTitle, formatDateLabel(post.createdAt.slice(0, 10))].filter(Boolean).join(" · ") : "";

  // 이 후기와 연결된 계획이 이 기기에 저장돼 있으면 "일정 보기"로 바로
  // 플래너로 넘어갈 수 있게 한다 — 없으면(다른 기기·서버 전용 계획) 조용히
  // 숨긴다, 계획을 가져오는 건 별개의 기능이라 여기서 시도하지 않는다.
  const linkedPlan = post?.itineraryId != null ? savedPlans.find((p) => p.remoteId === post.itineraryId) : undefined;
  const openLinkedPlan = () => {
    if (!linkedPlan) return;
    // plan.activeDate는 마지막으로 보고 있던 날짜일 뿐 여행 시작일이 아닐 수
    // 있어서(AppBar의 저장된 계획 미리보기와 같은 이유) 그 계획에 실제로
    // 일정이 잡힌 첫 날짜로 직접 이동시킨다 — 일정이 하나도 없으면
    // activeDate로 대체한다.
    const firstScheduledDate =
      linkedPlan.items.length > 0 ? [...linkedPlan.items].map((i) => i.date).sort()[0] : linkedPlan.activeDate;
    loadPlan(linkedPlan.id);
    setActiveDate(firstScheduledDate);
    // 이 점프가 PlannerBoard의 "activeDate가 과거면 오늘로 되돌린다"는
    // 세션당 1회 보정에 걸려 되돌아가지 않도록 미리 표시해둔다 — 자세한
    // 이유는 lib/plannerSession.ts 참고.
    suppressStaleActiveDateCorrection();
    router.push("/planner");
  };

  useEffect(() => {
    const id = Number(params.id);
    fetchTripPost(id).then((data) => {
      if (!data) {
        setNotFound(true);
        return;
      }
      setPost(data.post);
      setPlaceReviews(data.placeReviews);
      setIsOwner(data.isOwner);
    });
  }, [params.id]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1600);
  };

  // "내 계획으로 담아가기" — 로그인 상태면 바로 서버에 새 계획을 만들고
  // 플래너로 넘어간다. 비로그인이면 의도를 sessionStorage에 남기고
  // 로그인부터 시킨다 — next-auth signIn 기본 콜백 URL이 현재 페이지라
  // 로그인 후 이 자리로 돌아오면 아래 useEffect가 이어서 실행한다.
  // 작업지시서 2026-09-14 "후기에 코스 스냅샷 저장 + 담아가기" §4.
  const runCopy = async (postId: number, resumed = false) => {
    setCopying(true);
    try {
      const result = await copyTripPostToPlan(postId);
      // 로그인 후 이어가기(PENDING_COPY_KEY)로 들어온 경우만 plan_copy_resume 1건(작업지시서 2026-11-29).
      if (resumed) trackFeatureEvent("plan_copy_resume", undefined, { source: "trip_post", ok: Boolean(result) });
      if (!result) {
        showToast("담아가지 못했어요");
        setCopying(false);
        return;
      }
      trackFeatureEvent("plan_copy_completed", undefined, { source: "trip_post" });
      markPlanOrigin("trip-post");
      // 작업지시서 2026-09-14 "공유 링크에도 담아가기" §7 "담아온 계획에
      // 출처 표시" — 새 계획 페이지로 넘어가면 이 컴포넌트가 언마운트돼
      // 토스트가 안 보이므로, 잠깐 보여준 뒤 넘어간다(그동안 copying은
      // 계속 true — "담는 중…" 문구가 이 짧은 delay 내내 유지된다).
      showToast(`${post?.authorName ?? "여행자"}님의 코스를 담았어요`);
      setTimeout(() => router.push(`/planner/${result.shareToken}`), 700);
    } catch {
      if (resumed) trackFeatureEvent("plan_copy_resume", undefined, { source: "trip_post", ok: false });
      showToast("담아가지 못했어요");
      setCopying(false);
    }
  };
  const COPY_LOGIN_REASON = "이 코스를 담아가려면 로그인해주세요.";
  const handleCopyToMyPlans = () => {
    if (!post) return;
    trackFeatureEvent("plan_copy_click", undefined, { source: "trip_post" });
    if (!session?.user) {
      try {
        sessionStorage.setItem(PENDING_COPY_KEY, String(post.id));
      } catch {
        // 프라이빗 모드 등으로 sessionStorage를 못 쓰면 그냥 매번 다시
        // 눌러야 할 뿐 — 로그인 자체는 계속 진행한다.
      }
      trackFeatureEvent("plan_copy_login_shown", undefined, { source: "trip_post" });
      setLoginReason(COPY_LOGIN_REASON);
      setLoginOpen(true);
      return;
    }
    void runCopy(post.id);
  };
  useEffect(() => {
    if (!post || !session?.user) return;
    let pending: string | null = null;
    try {
      pending = sessionStorage.getItem(PENDING_COPY_KEY);
    } catch {
      return;
    }
    if (pending !== String(post.id)) return;
    sessionStorage.removeItem(PENDING_COPY_KEY);
    // 마이크로태스크로 미룬다 — runCopy가 곧바로 setCopying(true)를 부르는데,
    // 이펙트 본문에서 동기적으로 setState를 부르면 안 된다는 규칙
    // (react-hooks/set-state-in-effect) 때문이다.
    queueMicrotask(() => {
      void runCopy(post.id, true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runCopy는 이 렌더의 post/router를 그대로 참조하는 안정적인 클로저일 뿐이라, 의존성에 넣으면 매 렌더 재실행된다.
  }, [post, session?.user]);

  // 남의 후기를 볼 때만 팔로우 상태를 조회 — 팔로우 버튼과 "트메공개" 접근
  // 가능 여부 표시에 쓴다.
  const refreshFollowStatus = () => {
    if (!post || isOwner || !session?.user) return;
    fetchFollowStatus(post.authorId).then(setFollowStatus);
  };
  useEffect(() => {
    if (!post || isOwner || !session?.user) return;
    let cancelled = false;
    fetchFollowStatus(post.authorId).then((next) => {
      if (!cancelled) setFollowStatus(next);
    });
    return () => {
      cancelled = true;
    };
  }, [post, isOwner, session?.user]);

  const handleToggleFollow = async () => {
    if (!post) return;
    if (!session?.user) {
      setLoginReason("트래블 메이트를 맺으려면 로그인해주세요.");
      setLoginOpen(true);
      return;
    }
    setFollowBusy(true);
    try {
      if (followStatus?.isFollowing || followStatus?.isPendingOutgoing) {
        await unfollowUser(post.authorId); // 트메 끊기 또는 내가 보낸 신청 취소
      } else if (followStatus?.isPendingIncoming) {
        await acceptFollowRequest(post.authorId); // 상대가 보낸 신청 수락
      } else {
        await followUser(post.authorId); // 트메 신청
      }
      const next = await fetchFollowStatus(post.authorId);
      setFollowStatus(next);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "요청을 처리하지 못했어요");
    } finally {
      setFollowBusy(false);
    }
  };

  const handleOpenReport = () => {
    if (!session?.user) {
      setLoginReason("신고하려면 로그인해주세요.");
      setLoginOpen(true);
      return;
    }
    setReportOpen(true);
  };

  const handleToggleLike = async () => {
    if (!post) return;
    if (!session?.user) {
      setLoginReason("좋아요를 누르려면 로그인해주세요.");
      setLoginOpen(true);
      return;
    }
    const wasLiked = post.isLiked;
    setLikeBusy(true);
    // 낙관적 업데이트 — 좋아요는 빈번한 저강도 액션이라 응답을 기다리지 않고 바로 반영한다.
    setPost((prev) => (prev ? { ...prev, isLiked: !wasLiked, likesCount: prev.likesCount + (wasLiked ? -1 : 1) } : prev));
    try {
      if (wasLiked) {
        await unlikeTripPost(post.id);
      } else {
        await likeTripPost(post.id);
      }
    } catch {
      // 실패했으면 낙관적으로 반영했던 상태를 되돌린다.
      setPost((prev) => (prev ? { ...prev, isLiked: wasLiked, likesCount: prev.likesCount + (wasLiked ? 1 : -1) } : prev));
      showToast("좋아요를 처리하지 못했어요");
    } finally {
      setLikeBusy(false);
    }
  };

  // 작성 시점의 공개 범위 선택과 별개로, 다 쓴 후에도 전체 편집 화면을
  // 다시 열지 않고 바로 공개 범위를 바꿀 수 있게 한다.
  const handleChangeVisibility = async (visibility: Visibility, visibleToUserIds: number[]) => {
    if (!post) return;
    setTogglingVisibility(true);
    try {
      await saveTripPost({
        id: post.id,
        title: post.title,
        content: post.content,
        images: post.images,
        visibility,
        visibleToUserIds,
      });
      setPost((prev) => (prev ? { ...prev, visibility, visibleToUserIds } : prev));
      showToast("공개 범위가 변경됐어요");
    } catch {
      showToast("변경에 실패했어요");
    } finally {
      setTogglingVisibility(false);
    }
  };

  const handleDelete = async () => {
    if (!post) return;
    setDeleting(true);
    try {
      await deleteTripPost(post.id);
      router.push("/scrapbook");
    } catch {
      showToast("삭제에 실패했어요");
      setDeleting(false);
    }
  };

  const handleShare = async () => {
    if (!post) return;
    const url = `${window.location.origin}/trip/${post.id}`;
    // post.images는 도메인 없는 상대 경로(/api/blob/...)라, 카카오 서버가
    // 썸네일을 가져가려면 완전한 URL이 필요하다.
    const imageUrl = post.images[0] ? `${window.location.origin}${post.images[0]}` : undefined;
    try {
      await shareToKakao({ title: post.title, description: metaLine, url, imageUrl });
    } catch {
      showToast("카카오톡 공유에 실패했어요");
    }
  };

  const handleCopyLink = async () => {
    const url = `${window.location.origin}/trip/${params.id}`;
    await navigator.clipboard.writeText(url);
    showToast("링크가 복사되었어요");
  };

  if (notFound) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center bg-slate-50 px-6 text-center">
        <p className="text-sm font-semibold text-slate-700">후기를 찾을 수 없어요</p>
        <p className="mt-1 text-[13px] text-slate-500">비공개 후기이거나 삭제되었을 수 있어요.</p>
      </div>
    );
  }

  if (!post) {
    if (initialView) return <>{initialView}</>;
    return <div className="flex min-h-full items-center justify-center bg-slate-50 text-[13px] text-slate-500">불러오는 중…</div>;
  }

  // 작업지시서 2026-09-18 §4 "후기 페이지와 상호 링크하세요" — 제목에서
  // 공개된 코스 페이지 지역명을 찾는다(coursePages.ts, 구조화된 지역
  // 컬럼이 없어 텍스트 매칭으로 대신한다).
  const matchedCourseRegion = matchEnabledCourseRegion(post.title);

  return (
    <div className="min-h-full bg-slate-50 font-sans text-slate-900">
      <div className="mx-auto max-w-lg px-4 pb-24 pt-6 sm:px-6">
        <button
          onClick={() => router.back()}
          className="mb-4 flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
          aria-label="뒤로"
        >
          <ChevronLeft size={17} />
        </button>

        {post.images.length > 0 && (
          <div className="mb-4 overflow-hidden rounded-2xl">
            {post.images.length === 1 ? (
              // 대표사진 한 장뿐일 땐 고정 높이로 잘라내지 않는다 — 세로로 긴
              // 사진이 h-40 박스에 object-cover로 눌리면 위아래가 거의 다
              // 잘려나가던 문제. object-contain + 넉넉한 max-height로 원본
              // 비율 그대로 보여준다.
              <button onClick={() => setLightbox({ images: post.images, index: 0 })} aria-label="사진 크게 보기" className="block w-full bg-slate-100">
                {/* eslint-disable-next-line @next/next/no-img-element -- uploaded blob URL */}
                <img src={post.images[0]} alt="" className="max-h-[70vh] w-full object-contain" />
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {post.images.slice(0, 4).map((url, i) => (
                  <button
                    key={url}
                    onClick={() => setLightbox({ images: post.images, index: i })}
                    aria-label="사진 크게 보기"
                    className={i === 0 && post.images.length === 3 ? "col-span-2" : ""}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- uploaded blob URL */}
                    <img src={url} alt="" className="h-40 w-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="mb-1 flex items-center justify-between gap-2">
          <p className="min-w-0 flex-1 truncate text-[12.5px] text-slate-500">
            <button onClick={() => setProfileUserId(post.authorId)} className="font-semibold text-slate-600 hover:underline dark:text-slate-300">
              {post.authorName ?? "여행자"}
            </button>
            {metaLineRest && ` · ${metaLineRest}`}
          </p>
          {!isOwner && (
            <button
              onClick={handleToggleFollow}
              disabled={followBusy}
              className={`shrink-0 rounded-full px-3 py-1 text-[11.5px] font-semibold transition-colors disabled:opacity-60 ${
                followStatus?.isFollowing || followStatus?.isPendingOutgoing
                  ? "border border-slate-200 bg-white text-slate-500"
                  : "bg-brand-700 text-white hover:bg-brand-800"
              }`}
            >
              {followStatus?.isFollowing
                ? "메이트 ✓"
                : followStatus?.isPendingOutgoing
                  ? "요청됨"
                  : followStatus?.isPendingIncoming
                    ? "수락하기"
                    : "메이트 신청"}
            </button>
          )}
          {!isOwner && (
            <button onClick={handleOpenReport} aria-label="신고하기" className="shrink-0 text-[11px] text-slate-500 hover:text-slate-700 hover:underline">
              신고
            </button>
          )}
        </div>
        <h1 className="text-xl font-bold tracking-tight">{post.title}</h1>

        {isOwner && (
          <div className="mt-3 space-y-2">
            <div>
              <p className="mb-1.5 text-[12px] font-semibold text-slate-500">공개 범위</p>
              <VisibilitySelector
                value={post.visibility}
                onChange={(v) => handleChangeVisibility(v, post.visibleToUserIds)}
                visibleToUserIds={post.visibleToUserIds}
                onVisibleToUserIdsChange={(ids) => handleChangeVisibility(post.visibility, ids)}
              />
              {togglingVisibility && <p className="mt-1 text-[11px] text-slate-500">변경 중…</p>}
            </div>
            {linkedPlan && (
              <button
                onClick={openLinkedPlan}
                className="flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl border border-brand-200 bg-brand-50/60 text-[13px] font-semibold text-brand-700 transition-colors hover:bg-brand-50"
              >
                <CordixIcon name="compass" size={14} /> 일정 보기
              </button>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => setEditOpen(true)}
                className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white text-[13px] font-semibold text-slate-600 transition-colors hover:bg-slate-50"
              >
                <CordixIcon name="pencil" size={14} /> 수정하기
              </button>
              {confirmingDelete ? (
                <>
                  <button
                    onClick={handleDelete}
                    disabled={deleting}
                    className="flex h-10 items-center justify-center rounded-2xl bg-rose-500 px-4 text-[13px] font-semibold text-white transition-colors hover:bg-rose-600 disabled:opacity-60"
                  >
                    {deleting ? "삭제 중…" : "삭제 확인"}
                  </button>
                  <button
                    onClick={() => setConfirmingDelete(false)}
                    disabled={deleting}
                    className="flex h-10 items-center justify-center rounded-2xl border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-500 transition-colors hover:bg-slate-50"
                  >
                    취소
                  </button>
                </>
              ) : (
                <button
                  onClick={() => setConfirmingDelete(true)}
                  aria-label="후기 삭제"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white text-rose-400 transition-colors hover:bg-rose-50 hover:text-rose-500"
                >
                  <CordixIcon name="trash" size={15} accent="currentColor" />
                </button>
              )}
            </div>
          </div>
        )}

        <p className="mt-4 whitespace-pre-wrap text-[14px] leading-relaxed text-slate-700">
          {post.content.split(/(#\S+)/g).map((part, i) => {
            if (part.startsWith("#")) {
              const review = reviewBySlug.get(part.slice(1).toLowerCase());
              if (review) return <HashtagMention key={i} review={review} />;
            }
            return <Fragment key={i}>{part}</Fragment>;
          })}
        </p>

        {post.coursesSnapshot && post.coursesSnapshot.items.length > 0 && (
          <div className="mt-6">
            <p className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-slate-700">
              <CordixIcon name="compass" size={14} className="text-brand-600" /> 이 여행의 코스
            </p>
            <div className="rounded-2xl border border-slate-200 bg-white p-3">
              <ol className="space-y-1.5">
                {[...post.coursesSnapshot.items]
                  .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))
                  .map((item, i) => (
                    <li key={item.id} className="flex items-center gap-2 text-[13px] text-slate-700">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[10.5px] font-bold text-brand-700">
                        {i + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    </li>
                  ))}
              </ol>
              {!isOwner && (
                // 작업지시서 2026-09-14 "공유 링크에도 담아가기" §7 "본인
                // 후기에서 담아가기 버튼 숨김" — 자기 자신의 코스를 자기
                // 계획으로 "담아갈" 이유가 없다.
                <button
                  onClick={handleCopyToMyPlans}
                  disabled={copying}
                  className="mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl bg-brand-700 text-[13px] font-semibold text-white transition-colors hover:bg-brand-800 disabled:opacity-60"
                >
                  <Download size={14} /> {copying ? "담는 중…" : "내 계획으로 담아가기"}
                </button>
              )}
            </div>
            {matchedCourseRegion && (
              // 작업지시서 2026-09-18 "트레쥴이 구글에 7페이지만 올라가
              // 있습니다" §4 "후기 페이지와 상호 링크하세요" — 후기→코스
              // 방향. 제목에서 찾은 지역명 기반 휴리스틱이라(구조화된
              // 지역 컬럼이 없음) 항상 정확하진 않지만, 없는 것보다 낫다.
              <CourseLink
                href={`/course/${encodeURIComponent(matchedCourseRegion)}/${encodeURIComponent(daysToLabel(3))}`}
                className="mt-2 block text-[12.5px] text-brand-700 hover:underline"
              >
                {matchedCourseRegion} {daysToLabel(3)} 코스 페이지 보기 →
              </CourseLink>
            )}
          </div>
        )}

        {placeReviews.length > 0 && (
          <div className="mt-6">
            <p className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-slate-700">
              <CordixIcon name="pin" size={14} className="text-brand-600" /> 다녀온 장소
            </p>
            <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
              {placeReviews.map((r) => (
                <div key={r.placeId} className="flex items-start gap-2 border-b border-slate-50 pb-2 text-[13px] last:border-0 last:pb-0">
                  {r.images[0] && (
                    <button onClick={() => setLightbox({ images: r.images, index: 0 })} aria-label={`${r.placeName} 사진 크게 보기`} className="shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element -- uploaded blob URL */}
                      <img src={r.images[0]} alt="" className="h-10 w-10 rounded-lg object-cover" />
                    </button>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5">
                      <span className="font-semibold text-slate-800">{r.placeName}</span>
                      <span className="flex items-center gap-0.5 text-[11.5px] font-semibold text-rating">
                        <CordixIcon name="star" size={10} stroke="#fbbf24" accent="#fbbf24" /> {r.rating.toFixed(1)}
                      </span>
                    </p>
                    <p className="truncate text-[12px] text-slate-500">{r.content}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-6 flex gap-2">
          <button
            onClick={handleToggleLike}
            disabled={likeBusy}
            aria-label="좋아요"
            className={`flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-2xl border px-4 text-[13px] font-semibold transition-colors disabled:opacity-60 ${
              post.isLiked ? "border-rose-200 bg-rose-50 text-rose-500" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
            }`}
          >
            <Heart size={15} fill={post.isLiked ? "currentColor" : "none"} /> {post.likesCount}
          </button>
          <button
            onClick={handleShare}
            className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[#FEE500] text-[13px] font-semibold text-black/85 transition-opacity hover:opacity-90"
          >
            <CordixIcon name="share" size={15} /> 카카오톡 공유
          </button>
          <button
            onClick={handleCopyLink}
            className="flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-600 transition-colors hover:bg-slate-50"
          >
            <LinkIcon size={15} /> 링크 복사
          </button>
          <button
            onClick={() => setExportOpen(true)}
            aria-label="내보내기"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50"
          >
            <Download size={15} />
          </button>
        </div>

        <TripPostComments
          postId={post.id}
          isOwner={isOwner}
          onRequireLogin={() => {
            setLoginReason("댓글을 남기려면 로그인해주세요.");
            setLoginOpen(true);
          }}
        />
      </div>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-slate-900/90 px-3.5 py-2 text-xs text-white">
          {toast}
        </div>
      )}

      {lightbox && (
        <PhotoLightbox
          images={lightbox.images}
          index={lightbox.index}
          onClose={() => setLightbox(null)}
          onNavigate={(index) => setLightbox((prev) => (prev ? { ...prev, index } : prev))}
        />
      )}

      {editOpen && (
        <TripPostComposer
          plan={null}
          itineraryId={null}
          postId={post.id}
          snapshotPlan={linkedPlan ?? null}
          onClose={() => {
            setEditOpen(false);
            reload();
          }}
        />
      )}

      {exportOpen && (
        <ExportPostModal
          title={post.title}
          content={post.content}
          images={post.images}
          placeReviews={placeReviews}
          linkedPlan={linkedPlan ?? null}
          url={`${window.location.origin}/trip/${post.id}`}
          authorName={post.authorName}
          isOwner={isOwner}
          onClose={() => setExportOpen(false)}
        />
      )}

      {loginOpen && <LoginModal reason={loginReason} eventReason={loginReason === COPY_LOGIN_REASON ? "plan_copy" : undefined} copySource="trip_post" onClose={() => setLoginOpen(false)} />}
      {reportOpen && <ReportModal targetType="trip_post" targetId={post.id} onClose={() => setReportOpen(false)} />}

      {profileUserId != null && (
        <UserProfileSheet userId={profileUserId} onClose={() => setProfileUserId(null)} onChange={refreshFollowStatus} />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// A "#장소이름" mention inside the free-form body — clicking it surfaces the
// author's short per-place review without leaving the post, instead of
// making readers scroll down to "다녀온 장소". Click-only (no hover-open):
// a hover popover that vanishes the instant the pointer drifts off a small
// tag read as too fragile/small to actually read.
const POPOVER_WIDTH = 384; // w-96
const POPOVER_MARGIN = 8;

function HashtagMention({ review }: { review: TripPostPlaceReview }) {
  const [open, setOpen] = useState(false);
  // Hovering shows a volatile preview that vanishes the moment the pointer
  // leaves; clicking "pins" it open so it survives the pointer leaving, and
  // clicking again (while pinned) force-closes it immediately instead of
  // waiting for a mouseleave that may never come (mobile has none at all).
  const [pinned, setPinned] = useState(false);
  const [shift, setShift] = useState(0);
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setPinned(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  useEffect(() => {
    // The popover is centered on the tag by default (translateX(-50%)), but
    // near a screen edge that pushes half of it off-screen — clamp with a
    // pixel shift so it stays fully visible instead of getting clipped.
    if (!open || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const anchorCenter = rect.left + rect.width / 2;
    const halfWidth = POPOVER_WIDTH / 2;
    let next = 0;
    if (anchorCenter - halfWidth < POPOVER_MARGIN) {
      next = POPOVER_MARGIN - (anchorCenter - halfWidth);
    } else if (anchorCenter + halfWidth > window.innerWidth - POPOVER_MARGIN) {
      next = window.innerWidth - POPOVER_MARGIN - (anchorCenter + halfWidth);
    }
    setShift(next);
  }, [open]);

  return (
    <span
      ref={ref}
      className="relative inline-block"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => {
        if (!pinned) setOpen(false);
      }}
    >
      <button
        type="button"
        onClick={() => {
          if (pinned) {
            setPinned(false);
            setOpen(false);
          } else {
            setPinned(true);
            setOpen(true);
          }
        }}
        className="font-semibold text-brand-600 underline decoration-brand-200 underline-offset-2 hover:text-brand-700"
      >
        #{hashtagSlug(review.placeName)}
      </button>
      {open && (
        <span
          className="absolute bottom-full left-1/2 z-20 mb-2 w-96 rounded-2xl border border-slate-200 bg-white p-5 text-left text-[13px] normal-case shadow-2xl"
          style={{ transform: `translateX(calc(-50% + ${shift}px))` }}
        >
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="닫기"
            className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
          <span className="mb-3 flex items-center gap-3.5 pr-6">
            {review.images[0] && (
              // eslint-disable-next-line @next/next/no-img-element -- uploaded blob URL
              <img src={review.images[0]} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[16px] font-bold text-slate-800">{review.placeName}</span>
              <span className="flex items-center gap-0.5 text-[13.5px] font-semibold text-rating">
                <CordixIcon name="star" size={13} stroke="#fbbf24" accent="#fbbf24" /> {review.rating.toFixed(1)}
              </span>
            </span>
          </span>
          <span className="block text-[14.5px] leading-relaxed text-slate-600">{review.content}</span>
        </span>
      )}
    </span>
  );
}
