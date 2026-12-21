"use client";

import { ReviewThumb } from "@/components/ReviewThumb";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Loader2, Search } from "lucide-react";
import { CordixIcon } from "@/components/icons/CordixIcon";
import { fetchFeed, fetchFeedChecked, type FeedPost, type FeedResponse } from "@/lib/api";
import { formatDateLabel } from "@/lib/timeline";
import { LoginModal } from "@/components/LoginModal";
import { UserProfileSheet } from "@/components/UserProfileSheet";
import { CommunitySegmentTabs } from "@/components/CommunitySegmentTabs";
import { FilterChip } from "@/components/ui/gh";
import type { Region } from "@/lib/types";

const SEARCH_DEBOUNCE_MS = 400;
const REGION_OPTIONS: { value: Region | "all"; label: string }[] = [
  { value: "all", label: "전체" },
  { value: "domestic", label: "국내" },
  { value: "international", label: "해외" },
];
const SCOPE_OPTIONS: { value: "all" | "following"; label: string }[] = [
  { value: "all", label: "전체" },
  { value: "following", label: "트래블 메이트" },
];

/**
 * 갱신 결과를 화면 상태로 바꾼다. null 이면 "건드리지 않음". 조용한(silent) 첫 갱신이 실패(data=null)하면
 * 서버가 준 카드를 지우지 않는다. 일반 조회가 실패하면 예전처럼 빈 목록. 진짜 0건(data.posts=[])은 그대로 반영.
 */
export function resolveFeedRefresh(silent: boolean, data: FeedResponse | null): { posts: FeedPost[]; hasMore: boolean } | null {
  if (data) return { posts: data.posts, hasMore: data.pagination.hasMore };
  return silent ? null : { posts: [], hasMore: false };
}

/** Public feed of everyone's published 여행 후기 (blog/Instagram-style trip posts) — browsable without logging in, same as /discover. Supports filtering by region, scope(전체/트래블 메이트), and free-text search (post title/내용, 여행 제목, 다녀온 장소 이름). */
export function FeedPage({ initialPosts = null }: { initialPosts?: FeedPost[] | null }) {
  const router = useRouter();
  const { data: session } = useSession();
  const [posts, setPosts] = useState<FeedPost[]>(initialPosts ?? []);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(initialPosts == null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState<Region | "all">("all");
  const [scope, setScope] = useState<"all" | "following">("all");
  const [loginOpen, setLoginOpen] = useState(false);
  const [profileUserId, setProfileUserId] = useState<number | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 필터·검색을 한 번이라도 건드렸으면 true — 서버가 준 첫 목록을 "조용히" 갱신하는 건 건드리기 전 첫 갱신뿐이다.
  const touchedRef = useRef(false);

  useEffect(() => {
    const pristine = query === "" && region === "all" && scope === "all";
    if (!pristine) touchedRef.current = true;
    // 서버 목록이 있고 필터를 건드린 적 없으면: 카드를 지우거나 "불러오는 중…" 으로 되돌리지 않고, 실패하면 서버 카드를 그대로 둔다.
    const silent = initialPosts != null && !touchedRef.current;
    let stale = false;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (!silent) setLoading(true);
      fetchFeedChecked(1, 10, { region: region === "all" ? undefined : region, q: query, scope }).then((data) => {
        if (stale) return;
        const next = resolveFeedRefresh(silent, data);
        if (next) {
          setPosts(next.posts);
          setHasMore(next.hasMore);
          setPage(1);
        }
        setLoading(false);
      });
    }, silent ? 0 : SEARCH_DEBOUNCE_MS);
    return () => {
      stale = true;
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, region, scope, initialPosts]);

  const loadMore = async () => {
    setLoadingMore(true);
    const next = page + 1;
    const data = await fetchFeed(next, 10, { region: region === "all" ? undefined : region, q: query, scope });
    setPosts((prev) => [...prev, ...data.posts]);
    setHasMore(data.pagination.hasMore);
    setPage(next);
    setLoadingMore(false);
  };

  const handleScopeChange = (value: "all" | "following") => {
    if (value === "following" && !session?.user) {
      setLoginOpen(true);
      return;
    }
    setScope(value);
  };

  return (
    <div className="min-h-full bg-gh-cream font-sans text-gh-ink">
      {/* lg:max-w-3xl만으로는 넓은 데스크톱 창에서 여전히 콘텐츠가 가운데
          768px 안에 몰려 좌우가 비어 보였다 — 2xl에서 한 번 더 넓히고,
          아래 카드 grid도 2xl:grid-cols-3으로 맞춰 그 공간을 실제로 쓴다. */}
      {/* 시안 community.jpg — 제목 + 대표 CTA → 세그먼트 탭 → 둥근 검색 → 필터 칩 한 줄 → 사진 위 2열 카드. */}
      <div className="mx-auto max-w-5xl px-4 pb-28 pt-8 sm:px-6 lg:pt-10">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h1 className="text-[length:clamp(1.75rem,3vw,2.5rem)] font-extrabold leading-tight text-gh-ink">커뮤니티</h1>
          <button
            onClick={() => (session?.user ? router.push("/scrapbook?write=1") : setLoginOpen(true))}
            className="gh-focus flex min-h-12 shrink-0 items-center gap-1.5 rounded-full bg-[image:var(--sunset-gradient-strong)] px-5 text-[14px] font-bold text-white shadow-[0_8px_20px_rgb(201_74_18/20%)] transition-colors hover:brightness-110 sm:px-7 sm:text-[15px]"
          >
            <CordixIcon name="pencil" size={14} /> 나도 후기 쓰기
          </button>
        </div>
        <CommunitySegmentTabs current="feed" />

        <div className="mb-4 flex h-12 items-center gap-2 rounded-full border border-gh-line bg-white px-5 focus-within:border-gh-plum focus-within:shadow-[var(--gh-focus-ring)] sm:h-14">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="제목, 지역, 장소로 후기 검색"
            aria-label="후기 검색"
            className="min-w-0 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-gh-muted"
          />
          <Search size={19} className="shrink-0 text-gh-ink-2" aria-hidden />
        </div>

        {/* 지역(전체·국내·해외) 과 트래블 메이트(팔로우 범위) 는 서로 다른 필터라 기존처럼 따로 동작한다 — 한 줄에 나란히만 둔다. */}
        <div className="-mx-4 mb-6 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {REGION_OPTIONS.map((r) => (
            <FilterChip key={r.value} selected={region === r.value} onClick={() => setRegion(r.value)}>
              {r.label}
            </FilterChip>
          ))}
          <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-gh-line" />
          <FilterChip
            selected={scope === "following"}
            onClick={() => handleScopeChange(scope === "following" ? "all" : "following")}
          >
            {SCOPE_OPTIONS.find((s) => s.value === "following")?.label}
          </FilterChip>
        </div>

        {loading ? (
          <div className="py-24 text-center text-[13px] text-slate-500">불러오는 중…</div>
        ) : posts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-gh-line bg-white py-20 shadow-[var(--gh-shadow-card)] text-center">
            <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
              <CordixIcon name="feed-announce" size={24} />
            </span>
            <p className="text-sm font-semibold text-slate-700">
              {scope === "following"
                ? "트래블 메이트가 공개한 후기가 없어요"
                : query || region !== "all"
                  ? "조건에 맞는 후기가 없어요"
                  : "아직 공개된 후기가 없어요"}
            </p>
            <p className="mt-1 text-[13px] text-slate-500">
              {scope === "following"
                ? "관심 있는 사람과 트래블 메이트를 맺으면 여기서 후기를 모아볼 수 있어요."
                : query || region !== "all"
                  ? "다른 검색어나 지역으로 찾아보세요."
                  : "여행 보관함에서 첫 여행 후기를 남겨보세요."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            {posts.map((post) => (
              <FeedCard
                key={post.id}
                post={post}
                onOpenProfile={() => setProfileUserId(post.authorId)}
              />
            ))}
          </div>
        )}

        {hasMore && !loading && (
          <div className="mt-6 flex justify-center">
            <button
              onClick={loadMore}
              disabled={loadingMore}
              className="flex min-h-11 items-center gap-1.5 gh-focus rounded-full border border-gh-line bg-white px-4 py-2 text-[13px] font-semibold text-gh-ink-2 transition-colors hover:bg-gh-cream-deep disabled:opacity-60"
            >
              {loadingMore && <Loader2 size={13} className="animate-spin" />} 더 보기
            </button>
          </div>
        )}
      </div>

      {loginOpen && <LoginModal reason="트래블 메이트 피드를 보려면 로그인해주세요." onClose={() => setLoginOpen(false)} />}

      {profileUserId != null && <UserProfileSheet userId={profileUserId} onClose={() => setProfileUserId(null)} />}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// 리스트형 후기 카드 — 지역 태그·날짜 줄, 작성자 아바타·닉네임 줄, 제목,
// 본문 2줄 미리보기 + 우측 정사각 썸네일. 전엔 상단 와이드 사진 아래 글자만
// 있어 작성자/지역이 눈에 안 들어왔는데, 메타 정보를 위계대로 앞세운다.
function FeedCard({ post, onOpenProfile }: { post: FeedPost; onOpenProfile: () => void }) {
  // 본문의 "#장소이름" 해시태그는 상세에서만 의미가 있으니(호버 팝오버),
  // 미리보기에선 # 없이 장소 이름 텍스트만 남긴다.
  const preview = post.content.replace(/#(\S+)/g, "$1");
  return (
    // 제목이 진짜 링크(<a href="/trip/{id}">)이고, after 가상요소로 카드 전체로 늘려 카드 어디를 눌러도 열린다
    // (새 탭 열기·링크 복사 가능, 키보드 초점은 링크 한 번). 작성자 버튼은 링크 밖에서 z-10 으로 위에 얹어 프로필 창을 띄운다.
    <article className="group relative flex w-full flex-col rounded-3xl border border-gh-line bg-white p-3 text-left shadow-[var(--gh-shadow-card)] transition-all hover:-translate-y-0.5 hover:shadow-[var(--gh-shadow-popover)] has-[a:focus-visible]:shadow-[var(--gh-focus-ring)]">
      {post.images[0] ? (
        <ReviewThumb src={post.images[0]} size={480} className="aspect-[16/9] w-full rounded-2xl object-cover" />
      ) : (
        <div className="flex aspect-[16/9] w-full items-center justify-center rounded-2xl bg-gh-cream-deep text-gh-muted">
          <CordixIcon name="camera" size={26} />
        </div>
      )}
      <div className="flex flex-1 flex-col px-2 pb-1 pt-4">
        <span className="text-[12.5px] font-semibold text-gh-plum">
          {post.region === "domestic" ? "국내" : post.region === "international" ? "해외" : "여행"}
          {post.tripTitle && <span className="font-medium text-gh-muted"> · {post.tripTitle}</span>}
        </span>
        <h3 className="mt-1 truncate text-[17px] font-bold tracking-tight text-gh-ink">
          <Link
            href={`/trip/${post.id}`}
            prefetch={false}
            className="outline-none after:absolute after:inset-0 after:rounded-3xl after:content-['']"
          >
            {post.title}
          </Link>
        </h3>
        <p className="mt-1.5 line-clamp-2 text-[13.5px] leading-relaxed text-gh-ink-2">{preview}</p>
        <div className="mt-auto flex items-center gap-2 pt-4">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onOpenProfile();
            }}
            className="gh-focus relative z-10 flex min-w-0 items-center gap-2 rounded-full"
          >
            {post.authorImage ? (
              <ReviewThumb src={post.authorImage} size={28} className="h-7 w-7 shrink-0 rounded-full object-cover" />
            ) : (
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[image:var(--sunset-gradient-strong)] text-[11px] font-bold text-white">
                {(post.authorName ?? "여").trim().charAt(0)}
              </span>
            )}
            <span className="truncate text-[13px] font-semibold text-gh-ink hover:underline">{post.authorName ?? "여행자"}</span>
          </button>
          <span className="shrink-0 text-[12.5px] text-gh-muted">{formatDateLabel(post.createdAt.slice(0, 10))}</span>
        </div>
      </div>
    </article>
  );
}
