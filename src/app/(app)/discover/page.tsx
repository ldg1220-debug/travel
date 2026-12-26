import type { Metadata } from "next";
import { DiscoverPage } from "./DiscoverClient";
import { TravelpayoutsDriveScript } from "@/components/TravelpayoutsDriveScript";
import { PopularCoursesSection } from "@/components/PopularCoursesSection";

// 작업지시서(2026-08-26, "네이버 소유확인 코드 + 메타 태그 보완") 4항.
export const metadata: Metadata = {
  title: "여행지 탐색 - 트레쥴",
  description: "인기 스팟과 실시간 맛집·명소를 검색하고, AI 추천 코스로 다음 여행지를 찾아보세요.",
  alternates: { canonical: "/discover" },
  // openGraph 를 정의하면 layout 의 openGraph(이미지 포함)가 교체되므로 images 도 함께 명시한다.
  openGraph: {
    title: "여행지 탐색 - 트레쥴",
    description: "인기 스팟과 실시간 맛집·명소를 검색하고, AI 추천 코스로 다음 여행지를 찾아보세요.",
    url: "/discover",
    siteName: "Tradule 트레쥴",
    locale: "ko_KR",
    type: "website",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Tradule 트레쥴" }],
  },
};

export const dynamic = "force-dynamic"; // 인기 코스 섹션이 DB를 읽는다(홈 page.tsx 주석 참고)

export default function Page() {
  return (
    <>
      {/* 숙소 등 제휴 링크가 항상 있는 페이지 — 작업지시서 2026-09-11
          "계획 탭 동선을 실제 경로로" §4, travelpayoutsDrive.ts 참고. */}
      <TravelpayoutsDriveScript />
      <DiscoverPage />
      {/* 작업지시서 2026-10-12 "코스 페이지가 고아입니다" §2③ — 서버 렌더 정적 링크(크롤러용).
          C1(2026-12-26): /discover 에서만 휴대폰(md 미만) 가로 스냅 한 줄 캐러셀 — 링크 13개는 HTML 에 그대로. */}
      <PopularCoursesSection mobileCarousel />
    </>
  );
}
