import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("CourseLinkPending 자리 차지 방지", () => {
  const src = readFileSync(join(__dirname, "CourseLinkPending.tsx"), "utf8");
  const outer = src.match(/<span aria-hidden="true" className="([^"]*)">/)?.[1] ?? "";

  it("바깥 span 은 absolute 로 흐름 밖에 있다", () => {
    expect(outer.split(/\s+/)).toContain("absolute");
  });

  it("바깥 span 에 inline-block·relative 가 없다 (카드 높이·칩 폭이 바뀐다)", () => {
    const cls = outer.split(/\s+/);
    expect(cls).not.toContain("inline-block");
    expect(cls).not.toContain("relative");
  });
});
