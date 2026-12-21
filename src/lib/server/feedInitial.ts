import { pool } from "@/lib/server/db";
import { cleanDescription } from "@/lib/tripPostSeo";
import type { FeedPost } from "@/lib/api";

/** 서버 첫 화면에 싣는 후기 수. */
export const INITIAL_FEED_LIMIT = 10;
/** 서버가 HTML 에 싣는 본문 미리보기 길이(전문은 싣지 않는다). */
export const INITIAL_FEED_PREVIEW_CHARS = 120;

/**
 * 작업지시서 2026-12-22 feed-ssr-links — /feed 첫 화면(검색 로봇용 원본 HTML)에 들어갈 후기 목록.
 * 로그인 여부와 무관하게 visibility = 'public' 만 읽는다(친구공개·특정인공개·비공개는 쿼리에서 제외).
 * coursesSnapshot 은 싣지 않고 null 로 둔다. DB 오류면 null(→ 화면은 "불러오는 중…" 으로 시작, 페이지는 200).
 */
export async function fetchInitialPublicFeed(): Promise<FeedPost[] | null> {
  try {
    const result = await pool.query(
      `select p.id, p.title, p.content, p.images, p.created_at as "createdAt",
              p."userId" as "authorId", coalesce(u.nickname, '여행자') as "authorName", u.image as "authorImage",
              i.title as "tripTitle", i.region as "region"
       from trip_posts p
       join users u on u.id = p."userId"
       left join itineraries i on i.id = p."itineraryId"
       where p.visibility = 'public'
       order by p.updated_at desc
       limit $1`,
      [INITIAL_FEED_LIMIT],
    );
    return result.rows.map((row) => ({
      id: row.id,
      title: row.title,
      content: cleanDescription(row.content, INITIAL_FEED_PREVIEW_CHARS),
      images: Array.isArray(row.images) ? row.images : [],
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
      authorId: row.authorId,
      authorName: row.authorName ?? null,
      authorImage: row.authorImage ?? null,
      tripTitle: row.tripTitle ?? null,
      region: row.region ?? null,
      coursesSnapshot: null,
    }));
  } catch (err) {
    console.error("[feed] failed to load initial public posts:", err);
    return null;
  }
}
