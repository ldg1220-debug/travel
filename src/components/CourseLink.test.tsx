import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import CourseLink from "./CourseLink";

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}

describe("CourseLink", () => {
  it("href·내용은 그대로 <a href> 로 렌더된다", () => {
    const html = renderToStaticMarkup(<CourseLink href="/course/jeju/3" className="x">제주</CourseLink>);
    expect(html).toMatch(/^<a class="x" href="\/course\/jeju\/3">제주<span aria-hidden="true"[^>]*><\/span><\/a>$/);
  });

  it("prefetch 를 다시 켤 수 없다 (소스에서 prefetch={false} 고정)", () => {
    const src = readFileSync(join(__dirname, "CourseLink.tsx"), "utf8");
    expect(src).toMatch(/<Link \{\.\.\.props\} prefetch=\{false\}>/);
  });
});

describe("코스 페이지로 가는 링크 회귀 방지", () => {
  // 코스 주소를 만드는 표현이 들어간 <Link>/<NextLink> 는 prefetch={false} 가 없으면 실패한다.
  // 새 코스 링크는 CourseLink 를 쓰면 된다.
  const COURSE_HREF = /courseCanonicalPath\(|courseHref|courseLink\.href|featured\.href|\bp\.href|\/course\/\$\{/;
  it("next/link 를 직접 쓰는 코스 링크가 없다", () => {
    const bad: string[] = [];
    for (const f of walk(join(process.cwd(), "src"))) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/<(Link|NextLink)\b(?:[^<>]|=>|\{[^{}]*\})*?>/g)) {
        if (COURSE_HREF.test(m[0]) && !/prefetch=\{false\}/.test(m[0])) bad.push(`${f}: ${m[0].slice(0, 80)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("코스 카드·허브·코스 페이지가 CourseLink 를 쓴다", () => {
    const expectUses = (rel: string, min: number) => {
      const s = readFileSync(join(process.cwd(), rel), "utf8");
      expect((s.match(/<CourseLink\b/g) ?? []).length).toBeGreaterThanOrEqual(min);
    };
    expectUses("src/components/PopularCourseCards.tsx", 2);
    expectUses("src/app/(app)/HomeClient.tsx", 1);
    expectUses("src/app/(app)/course/[region]/[days]/page.tsx", 4);
    expectUses("src/app/(app)/course/[region]/page.tsx", 2);
    expectUses("src/app/(app)/course/all/page.tsx", 1);
  });

  it("router.prefetch 로 코스 주소를 미리 불러오지 않는다", () => {
    const bad = walk(join(process.cwd(), "src")).filter((f) => /router\.prefetch\([^)]*course/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
