import type { Metadata } from "next";
import { Geist_Mono, Gaegu, Instrument_Serif } from "next/font/google";
import { Providers } from "./providers";
import { SplashScreen } from "@/components/SplashScreen";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";
import "./globals.css";

// 본문 글꼴은 Pretendard(한글·영문) — globals.css 가 자체 서브셋(src/app/fonts)을 @font-face 로 선언한다.
// 2026-12-08 Golden Hour Editorial 리디자인 1단계. 예전 Geist(영문 전용)는 한글을 시스템 글꼴로 대신 그렸다.

// 에디토리얼 강조용 세리프 이탤릭 — 영문 소제목·큰 숫자 전용(본문·버튼엔 쓰지 않음). 영문 글자만 있어 작다.
const instrumentSerif = Instrument_Serif({
  variable: "--font-editorial",
  subsets: ["latin"],
  weight: "400",
  style: ["italic"],
  preload: false,
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// 빈 상태 헤드라인 전용 손글씨 폰트(스크랩북 모티프 작업지시서 B-4 — 본문·
// 라벨·버튼엔 절대 안 씀, EmptyStateCard의 title에서만). 홈은 이미 크리티컬
// 패스에 프리로드 리소스가 여럿(폰트 2개 + 로고 738KB 등) 걸려 있어
// `preload: false`로 빼둔다 — font-display: swap(next/font 기본값)이라
// font-handwriting 클래스가 실제로 화면에 그려지는 순간에만 지연 로드된다.
// subsets는 "latin"뿐이지만(next/font의 Gaegu 메타데이터에 "korean" 서브셋
// 자체가 없음 — Google이 이 폰트를 단일 파일로만 배포), 그 하나뿐인 파일에
// 한글 글리프가 이미 포함돼 있어 실제로 한글이 정상 렌더된다(확인함) —
// 따로 뺄 수 있는 "라틴 전용" 경량판이 없으니 이게 최소 용량이다.
const gaegu = Gaegu({
  variable: "--font-handwriting",
  subsets: ["latin"],
  weight: ["700"],
  preload: false,
});

export const metadata: Metadata = {
  // Lets every page/route's `metadata`/`generateMetadata` resolve relative
  // og:image etc. URLs against the real domain instead of Next's
  // localhost:3000 dev fallback — needed now that individual routes
  // (trip/[id], community/[id], …) set their own per-page metadata.
  metadataBase: new URL("https://www.tradule.co.kr"),
  title: "Tradule 트레쥴",
  description: "지도와 타임라인으로 여행 일정을 계획하세요.",
  applicationName: "Tradule",
  // Enables the iOS "Add to Home Screen" standalone (fullscreen, no Safari chrome) experience.
  appleWebApp: { capable: true, title: "Tradule", statusBarStyle: "default" },
  // Google Search Console 소유권 확인(작업지시서 2026-08-25, "서치콘솔
  // 등록 완료 + 트래블페이아웃 실사 결과") — 이미 확인 완료 상태이니
  // 이 값을 지우면 인증이 풀린다. 네이버 서치어드바이저 소유확인 코드는
  // 작업지시서(2026-08-26, "네이버 소유확인 코드 + 메타 태그 보완")로
  // 발급받아 추가.
  verification: {
    google: "GVL6mMoCWiTOKTMLgGSBt2Edqw7uOAA6_cD1iea8NMg",
    other: { "naver-site-verification": "15e3a9e73653e01ed14ba8d92669dc5580cf46fa" },
  },
  // 작업지시서(2026-08-26) 2항 — /opengraph-image는 이미 정상 배포돼
  // 있었지만 태그가 없었다: 홈이 자기 openGraph를 따로 정의하면서 Next의
  // 메타데이터 병합 규칙(중첩 필드는 얕은 병합 — 자식 세그먼트가 openGraph를
  // 정의하면 부모 openGraph 전체가 통째로 교체됨, 딥 머지 아님)에 따라
  // 여기 있던 값이 있었어도 홈에서는 조용히 사라졌을 것이다. 그래서 이미지는
  // 여기(레이아웃, /privacy·/terms·/discover 등 자기 openGraph가 없는
  // 페이지의 기본값)와 홈 page.tsx 양쪽에 각각 명시한다.
  openGraph: {
    siteName: "Tradule 트레쥴",
    locale: "ko_KR",
    type: "website",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Tradule 트레쥴" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/opengraph-image"],
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  // Matches the manifest theme_color — tints the mobile browser chrome / status bar.
  themeColor: "#FF8A3D",
  // Target API 36(Android 16) 대응(작업지시서 2026-08-23) — edge-to-edge가
  // 강제되면서 env(safe-area-inset-*)로 상태 표시줄/제스처 내비게이션
  // 바 영역을 직접 계산해야 하는데, 이 값 없인 그 함수가 전부 0px만
  // 반환한다. BottomTabBar.tsx/AppBar.tsx의 safe-area 패딩이 이 설정에
  // 의존한다 — 반드시 먼저 있어야 함.
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ko"
      className={`${instrumentSerif.variable} ${geistMono.variable} ${gaegu.variable} h-full antialiased`}
    >
      <head>
        {/* "only light"가 기본 — 폰 OS가 다크 모드여도 삼성 인터넷/크롬의
            "웹사이트 어둡게"(강제 다크) 재채색이 라이트 화면을 뒤집지 않게
            옵트아웃한다. 앱 자체 다크 모드일 땐 아래 스크립트가 'dark'로
            바꿔 단다. */}
        <meta name="color-scheme" content="only light" />
        {/* No-flash theme init: apply the saved theme before paint. 사용자가
            토글로 직접 다크를 켠 적이 있을 때만 다크 — OS 다크 모드를 자동
            추종하지 않는다(폰이 다크라는 이유로 낮에 앱이 밤처럼 떴던 문제). */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{if(localStorage.getItem('theme')==='dark'){document.documentElement.classList.add('dark');var m=document.querySelector('meta[name=color-scheme]');if(m)m.setAttribute('content','dark')}}catch(e){}})()",
          }}
        />
        {/* Travelpayouts Drive 스니펫은 여기서 전체 사이트에 걸어두지
            않는다 — 작업지시서 2026-09-11 "계획 탭 동선을 실제 경로로" §4:
            제휴 링크가 없는 페이지(예: 계획 탭)에서도 매번 로드돼 `/collect`
            503과 공유 토큰 노출(location= 파라미터)만 남겼다. 이제 실제로
            제휴 링크가 있는 페이지에만 넣는다 — travelpayoutsDrive.ts와
            그 사용처(discover/course의 TravelpayoutsDriveScript, planner의
            hasAffiliateLink 조건부 로드) 참고. IIFE 자체(원본 벤더 스니펫을
            그대로, next/script를 거치지 않는 이유 등)의 상세 배경도 그
            파일에 옮겨뒀다. */}
      </head>
      <body className="h-full bg-slate-200 dark:bg-slate-950">
        {/* 로고 preload 는 여기서 넣지 않는다(2026-11-30 course-lcp-priority): 스플래시가 그려질 때만
            BrandLogo 의 <img fetchPriority="high"> 를 React 가 preload 로 끌어올린다. 코스(/course/**)는
            스플래시가 없으므로 로고 요청이 동선 지도(LCP)와 대역폭을 다투지 않는다. */}
        <ServiceWorkerRegister />
        <SplashScreen />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
