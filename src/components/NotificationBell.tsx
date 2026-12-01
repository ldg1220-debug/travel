"use client";

import { pushSafely } from "@/lib/documentNavigation";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Bell, Megaphone } from "lucide-react";
import { acceptFollowRequest, fetchNotifications, markNotificationsRead, rejectFollowRequest, type AppNotification } from "@/lib/api";
import { UserProfileSheet } from "@/components/UserProfileSheet";

const POLL_INTERVAL_MS = 30_000;

function relativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}일 전`;
  return new Date(iso).toLocaleDateString("ko-KR", { month: "short", day: "numeric" });
}

/** 우측 상단 알림 벨 — 다른 사람이 나에게 트메를 신청하거나(수락/거절 필요), 신청을 수락하거나, 내 후기에 좋아요를 누르면 여기 쌓인다. 로그아웃 상태면 아예 렌더링하지 않는다. */
export function NotificationBell() {
  const { data: session } = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "announcement">("all");
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [profileUserId, setProfileUserId] = useState<number | null>(null);
  const [requestBusyId, setRequestBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);

  const loggedIn = !!session?.user;

  useEffect(() => {
    if (!loggedIn) return;
    let cancelled = false;
    const load = () => {
      fetchNotifications().then((data) => {
        if (!cancelled) {
          setNotifications(data.notifications);
          setUnreadCount(data.unreadCount);
        }
      });
    };
    load();
    const interval = setInterval(load, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [loggedIn]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next && unreadCount > 0) {
      setUnreadCount(0);
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      markNotificationsRead();
    }
  };

  const handleItemClick = (n: AppNotification) => {
    setOpen(false);
    if (n.postId != null) pushSafely(router, `/trip/${n.postId}`);
    else if (n.communityPostId != null) router.push(`/community/${n.communityPostId}`);
    else if (n.actorId != null) setProfileUserId(n.actorId);
  };

  const handleAccept = async (e: React.MouseEvent, n: AppNotification) => {
    e.stopPropagation();
    if (n.actorId == null) return;
    setRequestBusyId(n.id);
    setActionError(null);
    try {
      await acceptFollowRequest(n.actorId);
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, requestStatus: "accepted" } : x)));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "수락하지 못했어요");
    } finally {
      setRequestBusyId(null);
    }
  };

  const handleReject = async (e: React.MouseEvent, n: AppNotification) => {
    e.stopPropagation();
    if (n.actorId == null) return;
    setRequestBusyId(n.id);
    setActionError(null);
    try {
      await rejectFollowRequest(n.actorId);
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, requestStatus: "none" } : x)));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "거절하지 못했어요");
    } finally {
      setRequestBusyId(null);
    }
  };

  if (!loggedIn) return null;

  const visibleNotifications = filter === "announcement" ? notifications.filter((n) => n.type === "announcement") : notifications;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={handleToggle}
        aria-label="알림"
        className="relative flex h-11 w-11 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <Bell size={18} />
        {unreadCount > 0 && (
          <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900" />
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-[70] max-h-[70vh] w-72 overflow-y-auto rounded-2xl border border-slate-200 bg-white py-1.5 shadow-xl sm:w-80 dark:border-slate-700 dark:bg-slate-900">
          <p className="px-3.5 py-2 text-[13px] font-bold text-slate-800 dark:text-slate-100">알림</p>
          <div className="flex gap-1 px-3 pb-2">
            {(["all", "announcement"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                  filter === f
                    ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                    : "bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400"
                }`}
              >
                {f === "all" ? "전체" : "공지"}
              </button>
            ))}
          </div>
          {actionError && <p className="px-3.5 pb-2 text-[11.5px] text-rose-500">{actionError}</p>}
          {visibleNotifications.length === 0 ? (
            <p className="px-3.5 py-6 text-center text-[12.5px] text-slate-500">
              {filter === "announcement" ? "받은 공지가 없어요" : "아직 알림이 없어요"}
            </p>
          ) : (
            visibleNotifications.map((n) => (
              <button
                key={n.id}
                onClick={() => handleItemClick(n)}
                className={`flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800 ${
                  n.read ? "" : "bg-brand-50/60 dark:bg-brand-600/10"
                }`}
              >
                {n.type === "announcement" ? (
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-400 to-orange-500 text-white">
                    <Megaphone size={15} />
                  </span>
                ) : (
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-brand-600 to-brand-pink-600 text-xs font-bold text-white">
                    {n.actorImage ? (
                      // eslint-disable-next-line @next/next/no-img-element -- OAuth avatar / uploaded blob URL
                      <img src={n.actorImage} alt="" className="h-full w-full object-cover" />
                    ) : (
                      (n.actorName ?? "?").trim().charAt(0).toUpperCase()
                    )}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block whitespace-pre-line break-words text-[12.5px] leading-snug text-slate-700 dark:text-slate-200">
                    {n.type === "announcement" ? (
                      <>
                        <span className="font-semibold text-amber-600 dark:text-amber-400">[공지] </span>
                        {n.message}
                      </>
                    ) : (
                      <>
                        <span className="font-semibold">{n.actorName ?? "여행자"}</span>
                        {n.type === "follow_request"
                          ? "님이 트래블 메이트를 신청했어요"
                          : n.type === "follow_accept"
                            ? "님이 트래블 메이트 신청을 수락했어요"
                            : n.type === "comment"
                              ? n.communityPostId != null
                                ? "님이 회원님의 커뮤니티 글에 댓글을 남겼어요"
                                : "님이 회원님의 후기에 댓글을 남겼어요"
                              : n.communityPostId != null
                                ? "님이 회원님의 커뮤니티 글에 좋아요를 눌렀어요"
                                : "님이 회원님의 후기에 좋아요를 눌렀어요"}
                      </>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-slate-500">{relativeTime(n.createdAt)}</span>
                  {n.type === "follow_request" && n.requestStatus === "pending" && (
                    <span className="mt-1.5 flex gap-1.5">
                      <span
                        role="button"
                        onClick={(e) => handleAccept(e, n)}
                        className={`rounded-full bg-brand-700 px-3 py-1 text-[11px] font-semibold text-white transition-opacity hover:bg-brand-800 ${
                          requestBusyId === n.id ? "pointer-events-none opacity-60" : ""
                        }`}
                      >
                        수락
                      </span>
                      <span
                        role="button"
                        onClick={(e) => handleReject(e, n)}
                        className={`rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-500 transition-opacity hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 ${
                          requestBusyId === n.id ? "pointer-events-none opacity-60" : ""
                        }`}
                      >
                        거절
                      </span>
                    </span>
                  )}
                  {n.type === "follow_request" && n.requestStatus === "accepted" && (
                    <span className="mt-1 block text-[11px] font-semibold text-brand-600">수락함</span>
                  )}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {profileUserId != null && <UserProfileSheet userId={profileUserId} onClose={() => setProfileUserId(null)} />}
    </div>
  );
}
