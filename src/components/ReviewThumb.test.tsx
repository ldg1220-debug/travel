import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ReviewThumb } from "./ReviewThumb";

describe("후기 썸네일", () => {
  it("후기 사진 경로는 원본 URL 그대로가 아니라 /_next/image 최적화본 + sizes·lazy", () => {
    const src = "/api/blob/reviews/abc/photo.jpg";
    const html = renderToStaticMarkup(<ReviewThumb src={src} size={64} className="h-16 w-16" />);
    expect(html).toContain("/_next/image");
    expect(html).not.toContain(`src="${src}"`);
    expect(html).toContain('sizes="64px"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain("q=60");
  });

  it("후기 경로가 아닌 URL 은 최적화하지 않고 lazy·async 만 단다", () => {
    const html = renderToStaticMarkup(<ReviewThumb src="https://example.com/a.jpg" size={64} className="x" />);
    expect(html).not.toContain("/_next/image");
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
  });

  it("작성자 사진(16px): /api/blob/reviews/ 는 작은 최적화본, 외부 로그인 사진은 그대로", () => {
    const own = renderToStaticMarkup(<ReviewThumb src="/api/blob/reviews/1/a.jpg" size={16} className="h-4 w-4" />);
    expect(own).toContain("/_next/image");
    expect(own).toContain("w=32");
    const ext = renderToStaticMarkup(<ReviewThumb src="https://k.kakaocdn.net/p.jpg" size={16} className="h-4 w-4" />);
    expect(ext).toContain('src="https://k.kakaocdn.net/p.jpg"');
    expect(ext).not.toContain("/_next/image");
  });

  it("'..' 가 든 경로는 최적화하지 않는다", () => {
    const html = renderToStaticMarkup(<ReviewThumb src="/api/blob/reviews/../x.jpg" size={16} className="x" />);
    expect(html).not.toContain("/_next/image");
  });
});
