"use client";

import { useEffect, useRef, useState } from "react";
import { ReviewThumb } from "@/components/ReviewThumb";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Loader2, Search } from "lucide-react";
import { CordixIcon } from "@/components/icons/CordixIcon";
import { EmptyStateCard } from "@/components/EmptyStateCard";
import { fetchCommunityPosts, type CommunityPostSummary } from "@/lib/api";
import { formatDateLabel } from "@/lib/timeline";
import { COMMUNITY_CATEGORIES, communityCategoryLabel, isCommunityCategory } from "@/lib/community";
import { LoginModal } from "@/components/LoginModal";
import { CommunityPostComposer } from "@/components/CommunityPostComposer";
import { UserProfileSheet } from "@/components/UserProfileSheet";
import { FilterChip } from "@/components/ui/gh";
import { CommunitySegmentTabs } from "@/components/CommunitySegmentTabs";

const SEARCH_DEBOUNCE_MS = 400;

/** 커뮤니티 게시판 — 여행 후기(/feed)와 별개로, 카테고리별 자유 게시판. 비로그인도 둘러볼 순 있지만 글쓰기는 로그인한 회원만. */
export function CommunityPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const [posts, setPosts] = useState<CommunityPostSummary[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [loginOpen, setLoginOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [profileUserId, setProfileUserId] = useState<number | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setLoading(true);
      fetchCommunityPosts(1, 15, { category: category === "all" ? undefined : category, q: query }).then((data) => {
        setPosts(data.posts);
        setHasMore(data.pagination.hasMore);
        setPage(1);
        setLoading(false);
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, category]);

  const loadMore = async () => {
    setLoadingMore(true);
    const next = page + 1;
    const data = await fetchCommunityPosts(next, 15, { category: category === "all" ? undefined : category, q: query });
    setPosts((prev) => [...prev, ...data.posts]);
    setHasMore(data.pagination.hasMore);
    setPage(next);
    setLoadingMore(false);
  };

  const handleWrite = () => {
    if (!session?.user) {
      setLoginOpen(true);
      return;
    }
    setComposerOpen(true);
  };

  return (
    <div className="min-h-full bg-gh-cream font-sans text-gh-ink">
      {/* 후기 피드(/feed)와 같은 틀: 제목 + 대표 CTA → 세그먼트 탭 → 둥근 검색 → 필터 칩. */}
      <div className="mx-auto max-w-5xl px-4 pb-28 pt-8 sm:px-6 lg:pt-10">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h1 className="text-[length:clamp(1.75rem,3vw,2.5rem)] font-extrabold leading-tight text-gh-ink">커뮤니티</h1>
          <button
            onClick={handleWrite}
            className="gh-focus flex min-h-12 shrink-0 items-center gap-1.5 rounded-full bg-[image:var(--sunset-gradient-strong)] px-6 text-[14px] font-bold text-white shadow-[0_8px_20px_rgb(201_74_18/20%)] transition-colors hover:brightness-110 sm:px-8 sm:text-[15px]"
          >
            <CordixIcon name="pencil" size={14} /> 글쓰기
          </button>
        </div>
        <CommunitySegmentTabs current="community" />

        <div className="mb-4 flex h-12 items-center gap-2 rounded-full border border-gh-line bg-white px-5 focus-within:border-gh-plum focus-within:shadow-[var(--gh-focus-ring)] sm:h-14">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="제목, 내용으로 검색"
            aria-label="커뮤니티 글 검색"
            className="min-w-0 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-gh-muted"
          />
          <Search size={19} className="shrink-0 text-gh-ink-2" aria-hidden />
        </div>

        <div className="-mx-4 mb-6 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          <FilterChip selected={category === "all"} onClick={() => setCategory("all")}>
            전체
          </FilterChip>
          {COMMUNITY_CATEGORIES.map((c) => (
            <FilterChip key={c.slug} selected={category === c.slug} onClick={() => setCategory(c.slug)}>
              {c.label}
            </FilterChip>
          ))}
        </div>

        {loading ? (
          <div className="py-24 text-center text-[13px] text-slate-500">불러오는 중…</div>
        ) : posts.length === 0 ? (
          <EmptyStateCard
            icon={<CordixIcon name="group" size={28} />}
            title={query ? "조건에 맞는 글이 없어요" : "아직 글이 없어요"}
            subtitle={query ? "다른 검색어로 찾아보세요." : "가장 먼저 글을 남겨보세요."}
          />
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            {posts.map((post) => (
              <CommunityPostCard
                key={post.id}
                post={post}
                onOpen={() => router.push(`/community/${post.id}`)}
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

      {loginOpen && <LoginModal reason="커뮤니티에 글을 쓰려면 로그인해주세요." onClose={() => setLoginOpen(false)} />}

      {composerOpen && (
        <CommunityPostComposer
          defaultCategory={isCommunityCategory(category) ? category : undefined}
          onClose={() => setComposerOpen(false)}
          onSaved={(id) => {
            setComposerOpen(false);
            router.push(`/community/${id}`);
          }}
        />
      )}

      {profileUserId != null && <UserProfileSheet userId={profileUserId} onClose={() => setProfileUserId(null)} />}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
function CommunityPostCard({ post, onOpen, onOpenProfile }: { post: CommunityPostSummary; onOpen: () => void; onOpenProfile: () => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onOpen();
      }}
      aria-label={post.title}
      className="gh-focus group block w-full cursor-pointer rounded-3xl border border-gh-line bg-white p-5 text-left shadow-[var(--gh-shadow-card)] transition-all hover:-translate-y-0.5 hover:shadow-[var(--gh-shadow-popover)]"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="rounded-full bg-[#fde6da] px-2.5 py-0.5 text-[12px] font-semibold text-[#9a3a10]">{communityCategoryLabel(post.category)}</span>
        <span className="shrink-0 text-[12.5px] text-gh-muted">{formatDateLabel(post.createdAt.slice(0, 10))}</span>
      </div>

      <div className="flex gap-3">
        <div className="min-w-0 flex-1">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onOpenProfile();
            }}
            className="gh-focus mb-2 flex items-center gap-1.5 rounded-full"
          >
            {post.authorImage ? (
              <ReviewThumb src={post.authorImage} size={20} className="h-5 w-5 shrink-0 rounded-full object-cover" />
            ) : (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[image:var(--sunset-gradient-strong)] text-[10px] font-bold text-white">
                {(post.authorName ?? "여").trim().charAt(0)}
              </span>
            )}
            <span className="truncate text-[13px] font-semibold text-gh-ink-2 hover:underline">{post.authorName ?? "여행자"}</span>
          </button>
          <h3 className="truncate text-[17px] font-bold tracking-tight text-gh-ink">{post.title}</h3>
          <p className="mt-1.5 line-clamp-2 text-[13.5px] leading-relaxed text-gh-ink-2">{post.content}</p>
          {post.commentCount > 0 && <p className="mt-1.5 text-[12px] font-semibold text-gh-muted">댓글 {post.commentCount}</p>}
        </div>
        {post.images[0] && (
          // eslint-disable-next-line @next/next/no-img-element -- uploaded blob URL
          <img src={post.images[0]} alt="" loading="lazy" className="h-[76px] w-[76px] shrink-0 rounded-2xl object-cover" />
        )}
      </div>
    </div>
  );
}
