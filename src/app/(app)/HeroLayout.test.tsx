import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  HERO_BUTTON_PLACEHOLDER_CLASS,
  HERO_H1_CLASS,
  HERO_P_CLASS,
  HeroPlaceholder,
  HERO_COPY,
  HERO_COPY_VARIANT,
  HERO_METHOD_POINTS,
  HeroText,
  NewVisitorHeroText,
  pickLatestFeedPosts,
  shouldRenderLatestFeed,
} from "./HeroLayout";

describe("홈 히어로 CLS 방지", () => {
  it("자리표시자는 new 상태와 같은 h1·p 클래스와 버튼 줄 자리를 가진다", () => {
    const placeholder = renderToStaticMarkup(<HeroPlaceholder />);
    const newText = renderToStaticMarkup(<HeroText title="안녕하세요">x</HeroText>);
    expect(placeholder).toContain(`<h1 class="${HERO_H1_CLASS}">`);
    expect(placeholder).toContain(`<p class="${HERO_P_CLASS}">`);
    expect(newText).toContain(`<h1 class="${HERO_H1_CLASS}">`);
    expect(newText).toContain(`<p class="${HERO_P_CLASS}">`);
    expect(placeholder).toContain(`class="${HERO_BUTTON_PLACEHOLDER_CLASS}"`);
    expect(HERO_BUTTON_PLACEHOLDER_CLASS).toContain("min-h-12");
  });

  it("후기: 불러오는 중이거나 0건이면 자리를 차지하지 않는다", () => {
    expect(shouldRenderLatestFeed(null)).toBe(false);
    expect(shouldRenderLatestFeed([])).toBe(false);
    expect(shouldRenderLatestFeed([{}])).toBe(true);
  });

  it("자리표시자와 처음 온 방문자 문구는 글자가 완전히 같다(SSR HTML 에도 새 문구)", () => {
    const placeholder = renderToStaticMarkup(<HeroPlaceholder />);
    const newText = renderToStaticMarkup(<NewVisitorHeroText />);
    expect(placeholder).toContain(newText);
    expect(placeholder).toContain(HERO_COPY[HERO_COPY_VARIANT].body);
    expect(placeholder.match(/<h1/g)).toHaveLength(1);
  });

  it("카피 2안 모두 일자별 동선·이동 시간을 담고, '12' 같은 도시 수 숫자가 없다", () => {
    for (const c of Object.values(HERO_COPY)) {
      expect(c.body).toMatch(/이동 시간/);
      expect(c.body).toMatch(/동선|일자별/);
      expect(c.body).not.toMatch(/\d+개 (도시|지역)/);
    }
    expect(HERO_METHOD_POINTS).toHaveLength(3);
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
