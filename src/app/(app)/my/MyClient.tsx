"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import { LogOut, ChevronRight, MessageCircle, UserRound, CircleUserRound, Bookmark, Plane } from "lucide-react";
import { CordixIcon, type CordixIconName } from "@/components/icons/CordixIcon";
import { ThemeToggle } from "@/components/ThemeToggle";
import { LoginModal } from "@/components/LoginModal";
import { ProfileSheet } from "@/components/ProfileSheet";
import { fetchFeed, fetchAdminContactId, type FeedPost } from "@/lib/api";
import { unsubscribeFromPush } from "@/lib/push";
import { ROOT_ADMIN_EMAIL } from "@/lib/server/rootAdmin";
import { formatDateLabel } from "@/lib/timeline";
import { useItineraryStore } from "@/store/itineraryStore";
import { clearRecentSearchesStorage } from "@/lib/useRecentSearches";

/** MY 제목 — 시안처럼 굵은 제목 아래 노을색 밑줄. */
function MyHeading() {
  return (
    <div className="mb-6">
      <h1 className="text-[length:clamp(1.75rem,3vw,2.5rem)] font-extrabold leading-tight text-gh-ink dark:text-slate-100">MY</h1>
      <span aria-hidden className="mt-1 block h-1 w-14 rounded-full bg-[image:var(--sunset-gradient)]" />
    </div>
  );
}

/** 비로그인 MY — 로그인하면 쓸 수 있는 것(설명 문구만). */
const MY_GUEST_FEATURES = [
  { Icon: CircleUserRound, title: "프로필", body: "로그인하시면 프로필을 설정할 수 있어요." },
  { Icon: Bookmark, title: "저장한 여행", body: "로그인하시면 저장한 여행을 모아볼 수 있어요." },
  { Icon: Plane, title: "여행 기록", body: "로그인하시면 여행 기록을 남길 수 있어요." },
] as const;

/** 메뉴 한 줄 — href가 있으면 Link, 없으면 버튼(onClick). 오른쪽은 항상 화살표(또는 커스텀 slot, 다크모드 토글용). */
function MenuRow({
  icon,
  label,
  sublabel,
  href,
  onClick,
  disabled,
  right,
}: {
  icon: CordixIconName;
  label: string;
  sublabel?: string;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  right?: React.ReactNode;
}) {
  const content = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gh-cream-deep text-gh-ink-2 dark:bg-slate-800 dark:text-slate-200">
        <CordixIcon name={icon} size={17} />
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-[13.5px] font-medium text-slate-800 dark:text-slate-100">{label}</span>
        {sublabel && <span className="block text-[11.5px] text-slate-500">{sublabel}</span>}
      </span>
      {right ?? <ChevronRight size={16} className="shrink-0 text-slate-300 dark:text-slate-600" />}
    </>
  );
  const className =
    "gh-focus flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-gh-cream disabled:opacity-50 disabled:hover:bg-transparent dark:hover:bg-slate-800";
  if (href) {
    return (
      <Link href={href} className={className}>
        {content}
      </Link>
    );
  }
  // 오른쪽에 자체 버튼(다크 모드 토글 등)이 있고 누를 동작이 없으면 줄 전체를 버튼으로 감싸지 않는다(버튼 안 버튼 = 하이드레이션 오류).
  if (!onClick && right) {
    return <div className={className}>{content}</div>;
  }
  return (
    <button onClick={onClick} disabled={disabled} className={className}>
      {content}
    </button>
  );
}

function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="mb-4 rounded-3xl border border-gh-line bg-white p-2 shadow-[var(--gh-shadow-card)] dark:border-slate-800 dark:bg-slate-900">
      {title && <p className="px-3 pb-1 pt-2 text-[11.5px] font-bold uppercase tracking-wide text-slate-500">{title}</p>}
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

/**
 * 로그인/프로필/메시지/내 후기/보관함/설정/약관 등 계정 관련 항목의 새
 * 중심지 — 탭바 도입(2026-08-15, B안)으로 AppBar의 햄버거 드로어에서
 * 이관된 항목들을 모은다. `ProfileSheet` 자체는 재사용(로직 재작성 안
 * 함) — 여기서는 non-mandatory 모드로 트리거만 새로 연다.
 */
export default function MyClient() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const clearPersonalDataOnLogout = useItineraryStore((s) => s.clearPersonalDataOnLogout);
  const [loginOpen, setLoginOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [myPosts, setMyPosts] = useState<FeedPost[] | null>(null);
  const [contactingAdmin, setContactingAdmin] = useState(false);

  const loggedIn = !!session?.user;

  useEffect(() => {
    if (!loggedIn) return;
    let cancelled = false;
    fetchFeed(1, 10, { scope: "mine" }).then((data) => {
      if (!cancelled) setMyPosts(data.posts);
    });
    return () => {
      cancelled = true;
    };
  }, [loggedIn]);

  // 문의하기 — AppBar 햄버거 드로어에 있던 것과 동일한 로직. 로그인
  // 상태면 관리자에게 쪽지로(관리자는 트래블 메이트가 아니어도 받을 수
  // 있게 서버에서 예외 허용해뒀다), 아니면 로그인 없이 바로 쓸 수 있는
  // 메일로 대신한다.
  const handleContactAdmin = async () => {
    if (!session?.user) {
      window.location.href = `mailto:${ROOT_ADMIN_EMAIL}`;
      return;
    }
    setContactingAdmin(true);
    try {
      const adminId = await fetchAdminContactId();
      if (adminId != null) router.push(`/messages/${adminId}`);
      else window.location.href = `mailto:${ROOT_ADMIN_EMAIL}`;
    } catch {
      window.location.href = `mailto:${ROOT_ADMIN_EMAIL}`;
    } finally {
      setContactingAdmin(false);
    }
  };

  const handleLogout = () => {
    unsubscribeFromPush().catch(() => {});
    // 공유 기기 대응(작업지시서 2026-08-17) — 서버 세션은 signOut()이
    // 정리하지만, 이 브라우저의 localStorage에 남아있는 여행 계획/최근
    // 검색어는 그대로면 다음 사람이 앱을 열었을 때 그대로 보인다. 둘 다
    // signOut() 이전에 지워 화면이 즉시 빈 상태로 전환되게 한다(먼저
    // signOut()이 세션을 지우면 리렌더 사이에 잠깐이라도 "로그아웃됐지만
    // 이전 계획이 아직 보이는" 창이 생길 수 있다).
    clearPersonalDataOnLogout();
    clearRecentSearchesStorage();
    signOut();
  };

  if (status !== "loading" && !loggedIn) {
    return (
      <div className="min-h-full bg-gh-cream font-sans text-gh-ink dark:bg-slate-950 dark:text-slate-100">
        <div className="mx-auto max-w-5xl px-4 pb-28 pt-8 sm:px-6 lg:pt-10">
          <MyHeading />
          {/* 시안 my.jpg — 넓은 중앙 로그인 안내 패널 + 로그인하면 쓸 수 있는 것 3칸(설명만, 가짜 값 없음). */}
          <section className="rounded-[1.75rem] border border-gh-line bg-white/90 px-5 pb-5 pt-10 shadow-[var(--gh-shadow-card)] sm:px-8 sm:pt-14 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex flex-col items-center text-center">
              <span className="flex h-20 w-20 items-center justify-center rounded-full bg-[#ffe8dc] text-[#c94a12] sm:h-24 sm:w-24 dark:bg-slate-800 dark:text-orange-300">
                <UserRound size={38} strokeWidth={1.6} aria-hidden />
              </span>
              <h2 className="mt-5 text-[1.6rem] font-bold leading-tight text-gh-ink sm:text-[2rem] dark:text-slate-100">로그인이 필요해요</h2>
              <p className="mt-3 max-w-sm text-[15px] leading-relaxed text-gh-muted dark:text-slate-400">
                프로필, 메시지, 저장한 여행을 보려면
                <br />
                로그인해 주세요.
              </p>
              <button
                onClick={() => setLoginOpen(true)}
                className="gh-focus mt-7 inline-flex min-h-[3.25rem] w-full max-w-xs items-center justify-center rounded-full bg-[image:var(--sunset-gradient-strong)] px-8 text-[16px] font-bold text-white shadow-[0_10px_24px_rgb(201_74_18/22%)] hover:brightness-110"
              >
                로그인하기
              </button>
            </div>
            <ul className="mt-10 grid gap-3 rounded-3xl bg-gh-cream/70 p-3 sm:grid-cols-3 sm:gap-4 sm:p-4 dark:bg-slate-900">
              {MY_GUEST_FEATURES.map(({ Icon, title, body }) => (
                <li key={title} className="flex items-center gap-4 rounded-2xl bg-white px-4 py-4 sm:flex-col sm:px-5 sm:py-7 sm:text-center dark:bg-slate-800/60">
                  <Icon size={30} strokeWidth={1.6} className="shrink-0 text-gh-ink dark:text-slate-200" aria-hidden />
                  <div>
                    <p className="text-[16px] font-bold text-gh-ink sm:text-[17px] dark:text-slate-100">{title}</p>
                    <p className="mt-1 text-[13px] leading-relaxed text-gh-muted dark:text-slate-400">{body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
        {loginOpen && <LoginModal onClose={() => setLoginOpen(false)} />}
      </div>
    );
  }

  return (
    <div className="min-h-full bg-gh-cream font-sans text-gh-ink dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto max-w-5xl px-4 pb-28 pt-8 sm:px-6 lg:pt-10">
        <MyHeading />

        {/* 프로필 요약 */}
        <div className="flex items-center gap-4 rounded-[1.75rem] border border-gh-line bg-white p-5 shadow-[var(--gh-shadow-card)] sm:p-6 dark:border-slate-800 dark:bg-slate-900">
          <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[image:var(--sunset-gradient-strong)] text-lg font-bold text-white">
            {session?.user?.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- OAuth avatar / uploaded blob URL
              <img src={session.user.image} alt="" className="h-full w-full object-cover" />
            ) : (
              (session?.user?.nickname ?? session?.user?.email ?? "?").trim().charAt(0).toUpperCase()
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[18px] font-bold text-gh-ink dark:text-slate-100">{session?.user?.nickname ?? "여행자"}</p>
            {session?.user?.email && <p className="truncate text-[13px] text-gh-muted">{session.user.email}</p>}
          </div>
          <button
            onClick={() => setProfileOpen(true)}
            className="gh-focus min-h-10 shrink-0 rounded-full border border-gh-line px-4 text-[13px] font-semibold text-gh-ink-2 transition-colors hover:bg-gh-cream-deep dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            프로필 편집
          </button>
        </div>

        {/* 바로가기 3칸 — 시안 my.jpg 의 프로필·저장한 여행·여행 기록 자리(실제 화면으로 이동만, 숫자 없음). */}
        <nav aria-label="MY 바로가기" className="mt-4 grid grid-cols-3 gap-2 sm:gap-4">
          {[
            { href: "/messages", Icon: MessageCircle, title: "메시지" },
            { href: "/scrapbook", Icon: Bookmark, title: "여행 보관함" },
            { href: "/saved-places", Icon: Plane, title: "관심 장소" },
          ].map(({ href, Icon, title }) => (
            <Link
              key={href}
              href={href}
              className="gh-focus flex min-h-24 flex-col items-center justify-center gap-2 rounded-2xl border border-gh-line bg-white px-2 py-4 text-center transition-colors hover:bg-gh-cream-deep sm:min-h-28 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800"
            >
              <Icon size={26} strokeWidth={1.6} className="text-gh-ink dark:text-slate-200" aria-hidden />
              <span className="text-[13.5px] font-bold text-gh-ink sm:text-[15px] dark:text-slate-100">{title}</span>
            </Link>
          ))}
        </nav>

        <div className="mt-6 lg:grid lg:grid-cols-2 lg:items-start lg:gap-4">
        <div>

        {/* 내 후기 — 최근 10개만. 전체 여행별 관리는 각 계획의 후기
            작성/수정 흐름을 그대로 쓰고, 여긴 훑어보기용 목록. */}
        <Section title="내 후기">
          {myPosts == null ? (
            <p className="px-3 py-4 text-center text-[12.5px] text-slate-500">불러오는 중…</p>
          ) : myPosts.length === 0 ? (
            <p className="px-3 py-4 text-center text-[12.5px] text-slate-500">아직 작성한 후기가 없어요</p>
          ) : (
            myPosts.map((post) => (
              <Link
                key={post.id}
                href={`/trip/${post.id}`}
                className="flex items-center gap-3 rounded-2xl px-3 py-2.5 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {post.images[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element -- uploaded blob URL
                  <img src={post.images[0]} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-xl object-cover" />
                ) : (
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-300 dark:bg-slate-800">
                    <CordixIcon name="camera" size={15} />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-slate-800 dark:text-slate-100">{post.title}</span>
                  <span className="block text-[11px] text-slate-500">{formatDateLabel(post.createdAt.slice(0, 10))}</span>
                </span>
                <ChevronRight size={15} className="shrink-0 text-slate-300 dark:text-slate-600" />
              </Link>
            ))
          )}
        </Section>

        </div>
        <div>
        <Section title="보관함">
          <MenuRow icon="trip-archive" label="여행 보관함" href="/scrapbook" />
          <MenuRow icon="saved-card-heart" label="관심 장소 보관함" href="/saved-places" />
        </Section>

        <Section title="설정">
          <MenuRow icon="settings" label="알림 · 계정 설정" onClick={() => setProfileOpen(true)} />
          <MenuRow
            icon="globe"
            label="다크 모드"
            right={<ThemeToggle />}
          />
          <MenuRow icon="message" label="문의하기" onClick={handleContactAdmin} disabled={contactingAdmin} sublabel={contactingAdmin ? "연결 중…" : undefined} />
        </Section>

        {session?.user?.isAdmin && (
          <Section title="관리자">
            <MenuRow icon="lock" label="관리자 대시보드" href="/admin" />
            <MenuRow icon="lock" label="신고 관리" href="/admin/reports" />
          </Section>
        )}

        <Section>
          <MenuRow icon="folder" label="트레쥴 소개" href="/about" />
          <MenuRow icon="folder" label="이용약관" href="/terms" />
          <MenuRow icon="folder" label="개인정보처리방침" href="/privacy" />
        </Section>

        </div>
        </div>

        <button
          onClick={handleLogout}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 py-3 text-[13px] font-semibold text-slate-500 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <LogOut size={15} />
          로그아웃
        </button>
      </div>

      {profileOpen && <ProfileSheet onClose={() => setProfileOpen(false)} />}
    </div>
  );
}
