import { describe, expect, it } from "vitest";
import { ADMIN_NAV_TAB, NAV_TABS, tabsForUser } from "./navTabs";

describe("관리자 탭", () => {
  it("인증된 관리자에게만 MY 다음에 붙는다", () => {
    const tabs = tabsForUser("authenticated", true);
    expect(tabs.map((t) => t.label)).toEqual(["홈", "탐색", "계획", "커뮤니티", "MY", "관리자"]);
    expect(ADMIN_NAV_TAB.href).toBe("/admin");
  });
  it("일반 사용자·비로그인·세션 로딩 중에는 5탭 그대로", () => {
    expect(tabsForUser("authenticated", false)).toHaveLength(5);
    expect(tabsForUser("unauthenticated", undefined)).toHaveLength(5);
    expect(tabsForUser("loading", true)).toHaveLength(5);
    expect(NAV_TABS).toHaveLength(5);
  });
  it("/admin/reports 에서 관리자 탭 활성, MY 비활성", () => {
    const my = NAV_TABS.find((t) => t.key === "my")!;
    for (const p of ["/admin", "/admin/reports", "/admin/users"]) {
      expect(ADMIN_NAV_TAB.isActive(p)).toBe(true);
      expect(my.isActive(p)).toBe(false);
    }
    expect(ADMIN_NAV_TAB.isActive("/my")).toBe(false);
  });
});
