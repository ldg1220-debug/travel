import { describe, expect, it } from "vitest";
import { kstDateString, resolveHomeFeature, type HomeFeatureConfig } from "./homeFeature";
import type { ConfirmedCoursePage } from "@/lib/server/coursePageIndex";
import defaultConfig from "@/data/homeFeature.json";

const confirmed: ConfirmedCoursePage[] = [{ region: "오사카", days: 3, lastModified: new Date("2026-12-01T00:00:00Z") }];
const on: HomeFeatureConfig = { enabled: true, label: "겨울 추천", title: "", subtitle: "", region: "오사카", days: 3, startsAt: "2026-12-10", endsAt: "2026-12-20" };
const at = (iso: string) => new Date(iso);

describe("homeFeature (시안 B 조건)", () => {
  it("기본 설정 파일은 enabled:false — 시안 A", () => {
    expect(defaultConfig.enabled).toBe(false);
    expect(resolveHomeFeature(defaultConfig, confirmed, at("2026-12-15T00:00:00Z"))).toBeNull();
  });
  it("세 조건이 모두 맞으면 대표 코스를 돌려준다", () => {
    expect(resolveHomeFeature(on, confirmed, at("2026-12-15T03:00:00Z"))?.region).toBe("오사카");
  });
  it("enabled:false 면 null", () => {
    expect(resolveHomeFeature({ ...on, enabled: false }, confirmed, at("2026-12-15T03:00:00Z"))).toBeNull();
  });
  it("날짜 범위: KST 기준, 양끝 포함, 밖이면 null", () => {
    expect(resolveHomeFeature(on, confirmed, at("2026-12-09T14:59:00Z"))).toBeNull(); // KST 12-09 23:59
    expect(resolveHomeFeature(on, confirmed, at("2026-12-09T15:00:00Z"))).not.toBeNull(); // KST 12-10 00:00
    expect(resolveHomeFeature(on, confirmed, at("2026-12-20T14:59:00Z"))).not.toBeNull(); // KST 12-20 23:59
    expect(resolveHomeFeature(on, confirmed, at("2026-12-20T15:00:00Z"))).toBeNull(); // KST 12-21
    expect(resolveHomeFeature({ ...on, startsAt: "", endsAt: "" }, confirmed, at("2026-12-15T03:00:00Z"))).toBeNull();
  });
  it("확인되지 않은 코스(지역·일수 불일치)면 null", () => {
    expect(resolveHomeFeature({ ...on, region: "도쿄" }, confirmed, at("2026-12-15T03:00:00Z"))).toBeNull();
    expect(resolveHomeFeature({ ...on, days: 2 }, confirmed, at("2026-12-15T03:00:00Z"))).toBeNull();
    expect(resolveHomeFeature(on, [], at("2026-12-15T03:00:00Z"))).toBeNull();
  });
  it("kstDateString", () => {
    expect(kstDateString(at("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
  });
});
