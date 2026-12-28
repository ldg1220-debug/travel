import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  HERO_BUTTON_PLACEHOLDER_CLASS,
  HERO_H1_CLASS,
  HERO_LEAD,
  HERO_P_CLASS,
  HeroFrame,
  newVisitorTitle,
  pickLatestFeedPosts,
  shouldRenderLatestFeed,
} from "./HeroLayout";

describe("홈 히어로 CLS 방지", () => {
  const search = <form role="search" />;

  it("마운트 전과 처음 온 방문자는 버튼 자리만 빼고 HTML 이 같고, 버튼 줄 자리를 미리 잡는다", () => {
    const before = renderToStaticMarkup(<HeroFrame title={newVisitorTitle(13)} lead={HERO_LEAD} search={search} />);
    const after = renderToStaticMarkup(<HeroFrame title={newVisitorTitle(13)} lead={HERO_LEAD} search={search} buttons={<button>AI 코스 추천받기</button>} />);
    const upToButtons = (html: string) => html.slice(0, html.indexOf("</form>"));
    expect(upToButtons(before)).toBe(upToButtons(after));
    expect(before).toContain(`<h1 class="${HERO_H1_CLASS}">`);
    expect(before).toContain(`<p class="${HERO_P_CLASS}">`);
    expect(before).toContain(`class="${HERO_BUTTON_PLACEHOLDER_CLASS}"`);
    expect(HERO_BUTTON_PLACEHOLDER_CLASS).toContain("min-h-12");
    expect(before.match(/<h1/g)).toHaveLength(1);
  });

  it("제목의 도시 수는 넘겨받은 실제 값만 쓰고, 셀 수 없으면 숫자를 쓰지 않는다", () => {
    expect(renderToStaticMarkup(<>{newVisitorTitle(11)}</>)).toContain("11개 도시 여행 코스,");
    for (const n of [0, undefined]) {
      const html = renderToStaticMarkup(<>{newVisitorTitle(n)}</>);
      expect(html).toContain("도시별 여행 코스,");
      expect(html).not.toMatch(/\d+개/);
    }
  });

  it("후기: 불러오는 중이거나 0건이면 자리를 차지하지 않는다", () => {
    expect(shouldRenderLatestFeed(null)).toBe(false);
    expect(shouldRenderLatestFeed([])).toBe(false);
    expect(shouldRenderLatestFeed([{}])).toBe(true);
  });

  it("후기: 같은 작성자는 1건까지만, 남는 자리는 다른 작성자로 채운다", () => {
    const posts = [
      { id: 7, authorId: 1 },
      { id: 5, authorId: 1 },
      { id: 4, authorId: 2 },
      { id: 2, authorId: 1 },
      { id: 1, authorId: 3 },
    ];
    const r = pickLatestFeedPosts(posts, 4);
    expect(r.picked.map((p) => p.id)).toEqual([7, 4, 1]);
    expect(r.authorCount).toBe(3);
    expect(pickLatestFeedPosts(posts.filter((p) => p.authorId === 1), 4)).toEqual({ picked: [{ id: 7, authorId: 1 }], authorCount: 1 });
  });
});
