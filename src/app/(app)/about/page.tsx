import type { Metadata } from "next";
import Link from "next/link";

/**
 * /about — 서비스·운영자·문의·광고/제휴 고지. 작업지시서(2026-12-14, "트레쥴
 * 수익화·SEO 점검") 초안.
 *
 * 왜 필요한가:
 *  1) 애드센스 사이트 심사 — "사이트 정보(운영 주체·연락처)·개인정보처리방침"
 *     이 없으면 심사에서 반려되기 쉽다. 트레쥴은 지금 /privacy·/terms 만 있고
 *     운영자·문의가 드러나는 페이지가 없다(/about·/contact 는 2026-12-14 실측 404).
 *  2) 검색 품질(E-E-A-T) — 누가 만들고 어떤 데이터로 코스를 만드는지 밝히면
 *     자동 생성 코스 페이지의 신뢰도에 도움이 된다.
 *
 * ⚠️ 배포 전 반드시 채울 곳: 아래 OPERATOR 의 대표자·사업자등록번호·주소·문의
 * 이메일. 지금은 비어 있어 그 줄이 렌더되지 않는다(추측으로 채우지 않는다).
 * 사업자등록/통신판매업 신고는 제휴 수익이 발생하기 전에 필요하다고
 * docs/PRE_APPSTORE_OWNER_TASKS.md 에 이미 적혀 있다 — 등록 뒤 그 값을 넣는다.
 */
const OPERATOR = {
  name: "트레쥴", // 서비스명
  owner: "", // 대표자명 — 배포 전 입력
  businessNumber: "", // 사업자등록번호 — 배포 전 입력
  address: "", // 사업장 주소 — 배포 전 입력
  email: "", // 문의 메일 — 배포 전 운영자가 정한 주소(가급적 서비스 전용 주소)를 넣는다. 개인 메일을 그대로 공개하지 않는다.
};

export const metadata: Metadata = {
  title: { absolute: "트레쥴 소개 · 운영자 · 광고·제휴 고지 | 트레쥴" },
  description:
    "트레쥴은 지도와 타임라인으로 여행 일정을 짜는 서비스입니다. 코스를 만드는 방법, 데이터 출처, 운영자·문의처, 광고·제휴 고지를 안내합니다.",
  alternates: { canonical: "/about" },
  openGraph: {
    title: "트레쥴 소개 · 운영자 · 광고·제휴 고지",
    description: "지도로 짜는 여행 일정, 트레쥴. 데이터 출처와 광고·제휴 고지를 안내합니다.",
    type: "website",
    url: "/about",
    locale: "ko_KR",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Tradule 트레쥴" }],
  },
};

export default function AboutPage() {
  const operatorLines = [
    OPERATOR.owner && `대표자: ${OPERATOR.owner}`,
    OPERATOR.businessNumber && `사업자등록번호: ${OPERATOR.businessNumber}`,
    OPERATOR.address && `주소: ${OPERATOR.address}`,
  ].filter(Boolean) as string[];

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-6">
      <nav aria-label="breadcrumb" className="text-[12px] text-slate-500">
        <Link href="/" className="hover:underline">
          트레쥴
        </Link>{" "}
        › <span>소개</span>
      </nav>
      <h1 className="mt-3 text-2xl font-bold text-slate-900 dark:text-slate-100">트레쥴 소개</h1>

      <section className="mt-5 space-y-2 text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300">
        <p>
          트레쥴은 여행지와 일수를 고르면 관광지·맛집·카페를 하루 동선으로 묶어 지도와 타임라인으로 보여주는
          서비스입니다. Google Maps·카카오 장소 데이터로 이동 시간과 거리를 계산해 다니기 편한 순서의 일자별
          일정을 만들고, 항공·숙소·eSIM 링크까지 같은 화면에서 이어 드립니다. 마음에 드는 코스는 내 일정으로 담아 날짜별로 고칠 수 있고, 다녀온 여행은 후기로 남길 수
          있어요.
        </p>
        <p>
          웹(<span className="font-semibold">www.tradule.co.kr</span>)과 안드로이드 앱에서 같은 화면을 씁니다.
        </p>
      </section>

      <section className="mt-6">
        <h2 className="text-[15px] font-bold text-slate-900 dark:text-slate-100">코스는 이렇게 만들어요</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
          <li>장소 정보는 Google Maps Platform(Places)과 카카오 로컬 API에서 가져옵니다.</li>
          <li>
            후보 장소를 거리·이동 시간·영업시간·리뷰 수 같은 기준으로 추리고, 일자별 동선은 규칙 기반
            알고리즘이 짭니다(일부 코스는 AI가 문장 다듬기를 돕습니다).
          </li>
          <li>지도·사진·평점은 각 제공처의 것이며, 화면에 출처를 표시합니다.</li>
          <li>코스는 정답이 아니라 출발점입니다. 실제 영업시간·가격은 방문 전에 한 번 더 확인해 주세요.</li>
        </ul>
      </section>

      <section className="mt-6">
        <h2 className="text-[15px] font-bold text-slate-900 dark:text-slate-100">광고·제휴 고지</h2>
        <div className="mt-2 space-y-2 text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
          <p>
            트레쥴의 일부 숙소·항공·입장권·eSIM 링크는 제휴 링크입니다. 그 링크를 거쳐 예약하면 트레쥴에
            수수료가 지급될 수 있고, 이용자가 내는 금액은 달라지지 않습니다. 제휴 링크가 붙은 곳에는
            “제휴” 표기와 안내 문구를 함께 보여드립니다.
          </p>
          <p>
            사이트 일부 화면에는 Google AdSense 광고가 표시될 수 있습니다. 광고는 트레쥴이 아닌 Google이
            게재하며, 광고 내용에 대한 책임은 해당 광고주에게 있습니다.
          </p>
        </div>
      </section>

      <section className="mt-6">
        <h2 className="text-[15px] font-bold text-slate-900 dark:text-slate-100">운영자·문의</h2>
        <div className="mt-2 space-y-1 text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
          <p>서비스명: {OPERATOR.name}</p>
          {operatorLines.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {OPERATOR.email ? (
            <p>
              문의:{" "}
              <a href={`mailto:${OPERATOR.email}`} className="font-semibold text-brand-700 underline dark:text-brand-400">
                {OPERATOR.email}
              </a>
            </p>
          ) : (
            // 2026-12-15 — 전용 문의 메일이 정해지기 전에는 개발용 안내("배포 전에 입력") 대신
            // 이미 운영 중인 문의 경로(MY › 문의하기, 개인정보처리방침의 연락처)를 안내한다.
            <p>
              문의: MY ›{" "}
              <Link href="/my" className="font-semibold text-brand-700 underline dark:text-brand-400">
                문의하기
              </Link>{" "}
              또는{" "}
              <Link href="/privacy" className="font-semibold text-brand-700 underline dark:text-brand-400">
                개인정보처리방침
              </Link>
              에 적힌 연락처
            </p>
          )}
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
            오류 제보·삭제 요청(후기·사진)·제휴 문의 모두 위 경로로 받고, 확인하는 대로 답장드립니다.
          </p>
        </div>
      </section>

      <nav className="mt-8 flex flex-wrap gap-3 border-t border-slate-100 pt-4 text-[12.5px] dark:border-slate-800">
        <Link href="/privacy" className="font-semibold text-brand-700 hover:underline dark:text-brand-400">
          개인정보처리방침
        </Link>
        <Link href="/terms" className="font-semibold text-brand-700 hover:underline dark:text-brand-400">
          이용약관
        </Link>
        {/* 2026-12-15 — Meta 앱의 "사용자 데이터 삭제" URL로 쓰는 공개 안내 페이지. */}
        <Link href="/data-deletion" className="font-semibold text-brand-700 hover:underline dark:text-brand-400">
          데이터 삭제 안내
        </Link>
        <Link href="/course/all" className="font-semibold text-brand-700 hover:underline dark:text-brand-400">
          여행 코스 모음
        </Link>
      </nav>
    </div>
  );
}
