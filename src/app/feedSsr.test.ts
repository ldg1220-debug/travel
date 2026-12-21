import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const queryMock = vi.fn();
vi.mock("@/lib/server/db", () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
vi.mock("@/lib/server/coursePageIndex", () => ({ fetchConfirmedCoursePages: async () => [] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }));

import { fetchInitialPublicFeed } from "@/lib/server/feedInitial";
import { FeedPage, resolveFeedRefresh } from "./(app)/feed/FeedClient";
import { metadata as feedMeta } from "./(app)/feed/page";
import { metadata as scrapMeta } from "./(app)/scrapbook/page";
import sitemap from "./sitemap";
import type { FeedPost } from "@/lib/api";

const row = { id: 7, title: "제주 후기", content: "첫째 날\n\n#성산일출봉 " + "가".repeat(300), images: [], createdAt: new Date("2026-12-01T00:00:00Z"), authorId: 1, authorName: "여행자", authorImage: null, tripTitle: null, region: "domestic" };
const post = (id: number): FeedPost => ({ ...(row as unknown as FeedPost), id, title: `후기${id}`, createdAt: "2026-12-01T00:00:00.000Z", content: "본문" , coursesSnapshot: null });

describe("feed SSR", () => {
  beforeEach(() => queryMock.mockReset());

  it("서버 조회는 public 만, 최대 10개, coursesSnapshot 없이, 본문은 미리보기 길이로", async () => {
    queryMock.mockResolvedValue({ rows: [row] });
    const posts = await fetchInitialPublicFeed();
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain("p.visibility = 'public'");
    expect(sql).not.toContain("coursesSnapshot");
    expect(sql).toContain("order by p.updated_at desc");
    expect(params).toEqual([10]);
    expect(posts![0].coursesSnapshot).toBeNull();
    expect(Array.from(posts![0].content).length).toBeLessThanOrEqual(121);
    expect(posts![0].content).not.toContain("#");
  });

  it("DB 오류면 null", async () => {
    queryMock.mockRejectedValueOnce(new Error("db"));
    expect(await fetchInitialPublicFeed()).toBeNull();
  });

  it("서버 렌더 HTML 에 /trip/{id} 링크가 있고 링크 안에 버튼이 없다", () => {
    const html = renderToStaticMarkup(createElement(FeedPage, { initialPosts: [post(7), post(5)] }));
    expect(html).toContain('href="/trip/7"');
    expect(html).toContain('href="/trip/5"');
    expect(html).toContain("후기7");
    expect(html).not.toContain("불러오는 중");
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>)[\s\S])*<button/);
  });

  it("서버 목록이 없으면(DB 오류) 불러오는 중으로 시작", () => {
    expect(renderToStaticMarkup(createElement(FeedPage, { initialPosts: null }))).toContain("불러오는 중");
  });

  it("첫 갱신 실패는 서버 카드를 지우지 않고, 진짜 0건·일반 실패는 구분된다", () => {
    expect(resolveFeedRefresh(true, null)).toBeNull();
    expect(resolveFeedRefresh(true, { posts: [], pagination: { page: 1, limit: 10, total: 0, hasMore: false } })).toEqual({ posts: [], hasMore: false });
    expect(resolveFeedRefresh(false, null)).toEqual({ posts: [], hasMore: false });
  });

  it("사이트맵에 /feed 있고 /scrapbook 없음", async () => {
    queryMock.mockResolvedValue({ rows: [] });
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain("https://www.tradule.co.kr/feed");
    expect(urls).toContain("https://www.tradule.co.kr/community");
    expect(urls).not.toContain("https://www.tradule.co.kr/scrapbook");
  });

  it("메타데이터: /feed canonical·openGraph(그림 포함), /scrapbook noindex", () => {
    expect(feedMeta.alternates?.canonical).toBe("/feed");
    expect(feedMeta.openGraph?.url).toBe("/feed");
    expect(JSON.stringify(feedMeta.openGraph?.images)).toContain("/opengraph-image");
    expect(scrapMeta.robots).toEqual({ index: false, follow: true });
  });
});
