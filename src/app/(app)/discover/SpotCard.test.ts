import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SpotCard } from "./DiscoverClient";
import { DISCOVER_DATA } from "@/lib/discoverData";
import { DISCOVER_SPOT_IMAGES, spotCardPhotoSrc } from "@/lib/discoverSpotImages";

const DISCOVER_SPOTS = [...DISCOVER_DATA.domestic.trending, ...DISCOVER_DATA.domestic.favorites, ...DISCOVER_DATA.overseas.trending, ...DISCOVER_DATA.overseas.favorites];
const render = (spot: (typeof DISCOVER_SPOTS)[number]) =>
  renderToStaticMarkup(createElement(SpotCard, { spot, onAdd: () => {}, onOpenDetail: () => {} }));

describe("SpotCard 사진 유무", () => {
  it("사진 없는 카드는 <img> 없이 글자 카드", () => {
    const spot = DISCOVER_SPOTS.find((s) => !spotCardPhotoSrc(s));
    expect(spot).toBeTruthy();
    const html = render(spot!);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("discover/category");
    expect(html).toContain(spot!.name);
    expect(html).toContain(spot!.region);
    expect(html).toContain(spot!.tag);
  });
  it("사진 있는 카드는 사진 + 출처", () => {
    const spot = DISCOVER_SPOTS.find((s) => spotCardPhotoSrc(s) && DISCOVER_SPOT_IMAGES[s.id]);
    expect(spot).toBeTruthy();
    const html = render(spot!);
    expect(html).toContain("<img");
    expect(html).toContain(DISCOVER_SPOT_IMAGES[spot!.id].credit);
  });
});
