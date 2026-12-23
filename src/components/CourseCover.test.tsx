import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { courseCoverPhoto } from "@/lib/courseCoverPhotos";
import CourseCover, { COURSE_COVER_CLASS, COURSE_COVER_SIZES } from "./CourseCover";

describe("CourseCover", () => {
  it("낮은 띠 높이 · sizes · 대체 텍스트를 갖고 lazy 가 아니다", () => {
    expect(COURSE_COVER_CLASS).toContain("h-[120px]");
    expect(COURSE_COVER_CLASS).toContain("sm:h-[180px]");
    expect(COURSE_COVER_CLASS).not.toContain("aspect-video");
    expect(COURSE_COVER_SIZES).toBe("(max-width: 640px) 100vw, 720px");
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
  });

  it("loading=eager 이고 fetchpriority=high 는 없다 (지도 우선순위 유지)", () => {
    const html = renderToStaticMarkup(<CourseCover photo={courseCoverPhoto("도쿄")!} region="도쿄" />);
    expect(html).toContain('loading="eager"');
    expect(html.toLowerCase()).not.toContain("fetchpriority");
  });
});
