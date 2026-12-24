import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { courseCoverPhoto } from "@/lib/courseCoverPhotos";
import CourseCover, { COURSE_COVER_CLASS, COURSE_COVER_SIZES } from "./CourseCover";

describe("CourseCover", () => {
  it("Golden Hour 커버 비율(모바일 16:9 · 데스크톱 16:7) · sizes · 대체 텍스트를 갖고 lazy 가 아니다", () => {
    expect(COURSE_COVER_CLASS).toContain("aspect-[16/9]");
    expect(COURSE_COVER_CLASS).toContain("lg:aspect-[16/7]");
    expect(COURSE_COVER_CLASS).toContain("rounded-3xl");
    expect(COURSE_COVER_CLASS).not.toContain("aspect-video");
    expect(COURSE_COVER_SIZES).toBe("(max-width: 1023px) 100vw, 720px");
    const html = renderToStaticMarkup(<CourseCover photo={courseCoverPhoto("도쿄")!} region="도쿄" />);
    expect(html).toContain('alt="도쿄 센소지 가미나리몬 사진"');
    expect(html).toContain("sizes=");
    expect(html).toContain("srcSet=");
    expect(html).not.toContain('loading="lazy"');
    expect(html).toContain("CC BY-SA 3.0");
    // 띠 비율 사진 · quality 60 (next/image URL 은 인코딩되어 있다)
    expect(html).toContain("strips%2Ftokyo.webp");
    expect(html).not.toContain("photos%2Ftokyo.webp");
    expect(html).toContain("q=60");
    expect(html).toContain('width="1600"');
    expect(html).toContain('height="480"');
    expect(html).toContain("commons.wikimedia.org");
    // 사진 크레딧은 사진 우하단 오버레이 칩(P1-1)
    expect(html).toContain("absolute bottom-2 right-2");
    expect(html).toContain("bg-black/45");
    expect(html).toContain('data-lcp="cover"');
  });

  it("loading=eager · fetchPriority=high — 표지가 LCP 후보라 가장 먼저 받는다(12/18 합의)", () => {
    const html = renderToStaticMarkup(<CourseCover photo={courseCoverPhoto("도쿄")!} region="도쿄" />);
    expect(html).toContain('loading="eager"');
    expect(html.toLowerCase()).toContain("fetchpriority=\"high\"");
    expect(html).not.toContain('rel="preload"');
  });
});
