import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import DataDeletionPage from "./page";
import { PrivacyBody } from "../privacy/PrivacyBody";
import { TermsBody } from "../terms/TermsBody";

/**
 * 2026-12-15 — Meta 앱 「Tradule Auto DM」(App ID 1035461175630177) 게시 요건 가드.
 * Meta는 ① 개인정보처리방침에 인스타그램 데이터 처리·삭제 절차가 있고 ② "사용자
 * 데이터 삭제" URL이 404가 아니어야 게시를 허용한다. 이 문구들이 나중에 다른
 * 개편에서 조용히 빠지면 게시가 막히므로, 여기서 최소 요건만 잠근다.
 */
describe("Meta 게시 요건 — 법정 문서", () => {
  it("/data-deletion은 국문·영문 삭제 안내와 처리 기한(10일)·문의처를 담는다", () => {
    const html = renderToStaticMarkup(createElement(DataDeletionPage));
    expect(html).toContain("데이터 삭제 안내");
    expect(html).toContain("Data Deletion Instructions");
    expect(html).toContain("10일 이내");
    expect(html).toContain("ldg1220@naver.com");
    expect(html).toContain("@tradule.official");
    expect(html).toContain("@k.secret.sauce");
  });

  it("개인정보처리방침에 인스타그램 조항(제11~13항)과 영문 요약, 삭제 안내 링크가 있다", () => {
    const html = renderToStaticMarkup(createElement(PrivacyBody));
    expect(html).toContain("11. 인스타그램 연동");
    expect(html).toContain("12. 자동화된 처리에 관한 안내");
    expect(html).toContain("13. 인스타그램 데이터 삭제 요청 방법");
    expect(html).toContain("English Summary");
    expect(html).toContain("Meta Platforms, Inc.");
    expect(html).toContain('href="/data-deletion"');
    expect(html).toContain("2026년 12월 22일"); // 시행일 + 개정 공지
  });

  it("이용약관에 제2조의2가 제2조와 제3조 사이에 있고 삭제 안내로 연결된다", () => {
    const html = renderToStaticMarkup(createElement(TermsBody));
    const art2 = html.indexOf("제2조 (서비스의 내용)");
    const art2a = html.indexOf("제2조의2 (인스타그램 자동 안내)");
    const art3 = html.indexOf("제3조 (계정)");
    expect(art2).toBeGreaterThan(-1);
    expect(art2a).toBeGreaterThan(art2);
    expect(art3).toBeGreaterThan(art2a);
    expect(html).toContain('href="/data-deletion"');
  });
});
