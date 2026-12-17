import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TravelGearLinks } from "./TravelGearLinks";
import { parseGearLinks, resetGearWarnForTest } from "@/lib/coupangPartners";

const sample = JSON.stringify([{ label: "여행용 멀티 어댑터", url: "https://link.coupang.com/a/x", kind: "adapter" }]);

describe("여행 준비물 제휴 블록", () => {
  beforeEach(() => resetGearWarnForTest());

  it("env 없음 → 렌더 0", () => {
    expect(renderToStaticMarkup(<TravelGearLinks region="도쿄" links={parseGearLinks(undefined)} />)).toBe("");
    expect(renderToStaticMarkup(<TravelGearLinks region="도쿄" links={parseGearLinks("  ")} />)).toBe("");
  });

  it("env 있음 → 링크·고지·rel", () => {
    const html = renderToStaticMarkup(<TravelGearLinks region="도쿄" links={parseGearLinks(sample)} />);
    expect(html).toContain("여행 준비물");
    expect(html).toContain("여행용 멀티 어댑터");
    expect(html).toContain('href="https://link.coupang.com/a/x"');
    expect(html).toContain('rel="sponsored nofollow noopener"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain("수수료가 지급될 수 있어요");
  });

  it("깨진 JSON → 빈 배열 + 경고 1회", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseGearLinks("{oops")).toEqual([]);
    expect(parseGearLinks("{oops")).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("http·빈 라벨 항목은 버린다", () => {
    expect(parseGearLinks(JSON.stringify([{ label: "a", url: "http://x" }, { label: "", url: "https://x" }]))).toEqual([]);
  });
});
