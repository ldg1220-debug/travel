import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  HERO_BUTTON_PLACEHOLDER_CLASS,
  HERO_H1_CLASS,
  HERO_P_CLASS,
  HeroPlaceholder,
  HeroText,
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
});
