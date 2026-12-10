import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CourseSpotDetail, spotMapsLink } from "./CourseSpotDetail";

describe("CourseSpotDetail", () => {
  it("렌더 시 버튼만 그리고 details 를 부르지 않는다", () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const html = renderToStaticMarkup(createElement(CourseSpotDetail, { name: "도쿄 스카이트리", category: "전망대", lat: 35.71, lng: 139.81, placeId: "p1", region: "도쿄", days: 3 }));
    expect(html).toContain("<button");
    expect(html).toContain("도쿄 스카이트리");
    expect(html).toContain("min-h-11");
    expect(html).not.toContain("role=\"dialog\"");
    expect(f).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("빈 응답이면 이름+좌표 지도 링크, 있으면 googleMapsUri", () => {
    const spot = { name: "이치란", lat: 35.7, lng: 139.8 };
    expect(spotMapsLink(null, spot)).toContain("https://www.google.com/maps/search/?api=1&query=");
    expect(spotMapsLink({ googleMapsUri: null }, spot)).toContain(encodeURIComponent("이치란"));
    expect(spotMapsLink({ googleMapsUri: "https://maps.google.com/?cid=1" }, spot)).toBe("https://maps.google.com/?cid=1");
  });
});
