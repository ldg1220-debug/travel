import type { Metadata } from "next";
import { FeedPage } from "./FeedClient";
import { fetchInitialPublicFeed } from "@/lib/server/feedInitial";

const TITLE = "여행 후기 피드 - 트레쥴";
const DESCRIPTION = "다른 여행자들이 남긴 생생한 여행 후기와 사진을 둘러보세요.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/feed" },
  // openGraph 를 정의하면 layout 의 openGraph(이미지 포함)가 교체되므로 images 도 함께 명시한다(/discover 와 같은 형식).
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/feed",
    siteName: "Tradule 트레쥴",
    locale: "ko_KR",
    type: "website",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Tradule 트레쥴" }],
  },
};

// 비공개로 바꾼 글이 캐시에 남지 않게 매 요청 서버에서 읽는다.
export const dynamic = "force-dynamic";

export default async function Page() {
  const initialPosts = await fetchInitialPublicFeed();
  return <FeedPage initialPosts={initialPosts} />;
}
