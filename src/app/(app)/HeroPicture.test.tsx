import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HERO_EMPTY_SRC, HeroPicture } from "./HeroPicture";

describe("히어로 그림", () => {
  it("휴대폰 분기(<img>)에는 hero-mobile 이 없고 빈 data URI 만 쓴다", () => {
    const html = renderToStaticMarkup(<HeroPicture />);
    expect(html).not.toContain("hero-mobile");
    expect(html).toContain(`src="${HERO_EMPTY_SRC}"`);
  });

  it("PC 분기(<source min-width:640px>)는 hero-desktop 을 유지하고, 휴대폰에선 picture 가 숨겨진다", () => {
    const html = renderToStaticMarkup(<HeroPicture />);
    expect(html).toContain('media="(min-width: 640px)"');
    expect(html).toContain("/brand/hero-desktop.webp");
    expect(html).toMatch(/<picture class="[^"]*\bhidden\b[^"]*\bsm:block\b/);
  });
});
