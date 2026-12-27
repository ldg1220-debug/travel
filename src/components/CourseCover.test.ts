import { createElement } from "react";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { courseCoverPhoto } from "@/lib/courseCoverPhotos";
import CourseCover, { courseCoverPreloadProps, COURSE_COVER_CLASS, COURSE_COVER_MOBILE_FOCUS_CLASS, COURSE_COVER_QUALITY, COURSE_COVER_SIZES, COURSE_COVER_WIDTH, COURSE_COVER_HEIGHT } from "./CourseCover";

const CITIES = ["도쿄", "오사카", "후쿠오카", "방콕", "다낭", "하노이", "세부", "홍콩", "타이베이", "부산", "제주", "경주", "삿포로"];

const renderCover = (city: string) => renderToStaticMarkup(createElement(CourseCover, { photo: courseCoverPhoto(city)!, region: city }));

/** CourseCover 가 실제로 <Image> 에 넘긴 src(/_next/image?url=…)를 풀어 사이트 루트 경로로 돌려준다. */
function renderedCoverSrc(city: string): string {
  const html = renderCover(city);
  const match = html.match(/\/_next\/image\?url=([^&"]+)/);
  expect(match, `${city}: next/image src 를 찾지 못함`).toBeTruthy();
  return decodeURIComponent(match![1]);
}

// vitest 는 src/**/*.test.ts 만 실행한다 — 예전 CourseCover.test.tsx 는 CI 에서 돌지 않아 strips/ 누락(삿포로 404)을 놓쳤다.
describe("CourseCover", () => {
  it("Golden Hour 커버 비율(휴대폰 18:7 · 태블릿 16:9 · 데스크톱 16:7) · sizes · 대체 텍스트를 갖고 lazy 가 아니다", () => {
    expect(COURSE_COVER_CLASS).toContain("aspect-[18/7]");
    expect(COURSE_COVER_CLASS).toContain("md:aspect-[16/9]");
    expect(COURSE_COVER_CLASS).toContain("lg:aspect-[16/7]");
    // 768px 이상(md·lg)은 이전 비율 그대로 — 접두어 없는 16:9 를 다시 넣지 않는다(그러면 휴대폰도 16:9 로 돌아간다).
    expect(COURSE_COVER_CLASS).not.toMatch(/(^|\s)aspect-\[16\/9\]/);
    expect(COURSE_COVER_CLASS).toContain("rounded-3xl");
    expect(COURSE_COVER_CLASS).not.toContain("aspect-video");
    expect(COURSE_COVER_SIZES).toBe("(max-width: 1023px) 100vw, 720px");
    const html = renderCover("도쿄");
    expect(html).toContain('alt="도쿄 센소지 가미나리몬 사진"');
    expect(html).toContain("sizes=");
    expect(html).toContain("srcSet=");
    expect(html).not.toContain('loading="lazy"');
    expect(html).toContain("CC BY-SA 3.0");
    // 16:9 표지 원본(1600×900) · quality 60 (next/image URL 은 인코딩되어 있다). 1600×480 띠(strips/)를 쓰지 않는다.
    expect(html).toContain("photos%2Ftokyo.webp");
    expect(html).not.toContain("strips%2Ftokyo.webp");
    // 테스트 환경의 next/image 는 next.config qualities 를 모르고 기본 q=75 로 떨어지므로, 품질값은 export 상수로 확인한다(앱은 qualities [60,75] 사용).
    expect(COURSE_COVER_QUALITY).toBe(60);
    expect(COURSE_COVER_WIDTH).toBe(1600);
    expect(COURSE_COVER_HEIGHT).toBe(900);
    expect(html).toContain('width="1600"');
    expect(html).toContain('height="900"');
    expect(html).toContain("commons.wikimedia.org");
    // 사진 크레딧은 사진 우하단 오버레이 칩(P1-1) — 작가 이름이 긴 도시도 390px 에서 잘리지 않게 줄바꿈으로 두고 truncate 는 쓰지 않는다.
    expect(html).toContain("absolute bottom-2 right-2");
    expect(html).toContain("bg-black/45");
    expect(html).toContain("line-clamp-2");
    expect(html).toContain("break-words");
    expect(html).not.toContain("truncate");
    expect(html).toContain('data-lcp="cover"');
  });

  // 2026-12-25 피클 지시 — 휴대폰(768px 미만) 표지 높이 202px → 140px 안팎. 768px 이상은 바뀌지 않는다.
  it("휴대폰(<768px) 표지 — 18:7 띠와 도시별 세로 초점은 max-md 에서만 적용된다", () => {
    expect(COURSE_COVER_MOBILE_FOCUS_CLASS).toBe("max-md:object-[50%_var(--cover-mobile-focus)]");
    const html = renderCover("오사카");
    expect(html).toContain("max-md:object-[50%_var(--cover-mobile-focus)]");
    expect(html).toContain("--cover-mobile-focus:0%");
    // 768px 이상은 이전처럼 object-center.
    expect(COURSE_COVER_CLASS).toContain("object-center");
  });

  it.each(CITIES)("%s — 휴대폰 초점 mobileFocus 가 있고 18:7 띠(object-position)에 실린다", (city) => {
    const photo = courseCoverPhoto(city)!;
    expect(photo.mobileFocus).toMatch(/^\d{1,3}%$/);
    const y = parseInt(photo.mobileFocus, 10);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(100);
    const html = renderCover(city);
    expect(html).toContain(`--cover-mobile-focus:${photo.mobileFocus}`);
    expect(html).toContain("max-md:object-[50%_var(--cover-mobile-focus)]");
  });

  it("loading=eager · 표지 <img> 는 fetchPriority 없음(휴대폰에서 지도와 high 경쟁 방지, 2026-12-27)", () => {
    const html = renderCover("도쿄");
    expect(html).toContain('loading="eager"');
    expect(html).not.toContain('loading="lazy"');
    expect(html.toLowerCase()).not.toContain("fetchpriority");
    expect(html).toContain('data-nimg="1"');
  });

  it("표지 preload 는 768px 이상에서만 high — <img> 와 같은 srcSet·sizes", () => {
    const { href, options } = courseCoverPreloadProps(courseCoverPhoto("도쿄")!);
    expect(options.fetchPriority).toBe("high");
    expect(options.media).toBe("(min-width: 768px)");
    expect(options.imageSizes).toBe(COURSE_COVER_SIZES);
    expect(href).toContain("photos%2Ftokyo.webp");
    expect(renderCover("도쿄")).toContain("srcSet=");
  });

  // 2026-12-25 — 기존 테스트는 photos/ 경로만 확인해 CourseCover 가 strips/ 를 가리켜 삿포로가 404 가 난 것을 놓쳤다.
  // 그래서 courseCoverPhoto 가 아니라 CourseCover 가 실제로 렌더한 <Image> src 기준으로 13개 도시 파일 존재를 확인한다.
  it.each(CITIES)("%s 표지 — CourseCover 가 참조하는 경로의 파일이 public 에 있다", (city) => {
    const photo = courseCoverPhoto(city)!;
    const src = renderedCoverSrc(city);
    expect(src).toBe(photo.src);
    expect(src).toMatch(/^\/course-covers\/photos\/[a-z]+\.webp$/);
    expect(src).not.toContain("/strips/");
    expect(existsSync(path.join(process.cwd(), "public", src)), `없는 표지 파일: ${src}`).toBe(true);
  });

  it("13개 색인 도시 표지 경로는 모두 서로 다르고, 삿포로도 photos/sapporo.webp 를 가리킨다", () => {
    const srcs = CITIES.map(renderedCoverSrc);
    expect(new Set(srcs).size).toBe(CITIES.length);
    expect(srcs[CITIES.indexOf("삿포로")]).toBe("/course-covers/photos/sapporo.webp");
  });
});
