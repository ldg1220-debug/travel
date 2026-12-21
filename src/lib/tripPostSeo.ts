/**
 * 작업지시서 2026-11-28 "공개 후기 페이지 서버 본문 렌더 + canonical" — 공개 후기(/trip/{id})의
 * 서버 렌더·canonical·JSON-LD 에 쓰는 순수 로직(DB 의존 없음, 단위 테스트 대상).
 * 입력은 반드시 visibility='public' 확인을 마친 데이터여야 한다(postMetadata.ts 가 보장).
 */
import type { Metadata } from "next";
import type { ItineraryItem } from "@/lib/types";
import { INDEXED_COURSES } from "@/lib/indexedCourses";
import { courseCanonicalPath } from "@/lib/coursePages";
import type { CourseDays } from "@/lib/server/courseBrief";

export const SITE_ORIGIN = "https://www.tradule.co.kr";

/** 서버 HTML 에 싣는 본문 최대 글자 수(전체 텍스트는 클라이언트가 붙은 뒤 보여준다). */
export const SSR_CONTENT_MAX = 1500;

export interface PublicTripPostArticle {
  id: number;
  title: string;
  content: string;
  images: string[];
  authorName: string;
  region: string | null;
  tripTitle: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** 코스 스냅샷의 일자별 장소 이름(없으면 빈 배열) */
  days: { date: string; names: string[] }[];
}

export function tripPostCanonical(id: number): string {
  return `${SITE_ORIGIN}/trip/${id}`;
}

export function clipContent(text: string, max = SSR_CONTENT_MAX): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** 스냅샷 항목을 날짜별 장소 이름으로 묶는다(입력 순서 유지). */
export function summarizeDays(items: ItineraryItem[] | null | undefined): { date: string; names: string[] }[] {
  if (!Array.isArray(items)) return [];
  const byDate = new Map<string, string[]>();
  for (const it of items) {
    if (!it || typeof it.name !== "string") continue;
    const list = byDate.get(it.date) ?? [];
    list.push(it.name);
    byDate.set(it.date, list);
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, names]) => ({ date, names }));
}

/**
 * 공유·검색 설명문 정리 — 줄바꿈·연속 공백은 공백 하나로, 낱말 앞 태그 기호 `#` 만 지우고(글자는 남김),
 * 코드포인트 단위로 max 자까지만 남긴다(이모지가 반으로 깨지지 않게). 결과가 비면 빈 문자열.
 */
export function cleanDescription(text: string | null | undefined, max = 100): string {
  const flat = (text ?? "")
    .replace(/(?<![\p{L}\p{N}_])#+(?=[\p{L}\p{N}_])/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(flat);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : flat;
}

/**
 * 사진 주소를 SITE_ORIGIN 기준 절대 주소로. 이미 http(s) 면 그대로, 상대 주소는 한 번만 인코딩
 * (이미 %20 인 부분은 다시 인코딩되지 않는다). 해석 불가·http(s) 아님·다른 호스트로 새는 값은 null.
 */
export function absoluteImageUrl(src: string | null | undefined): string | null {
  const raw = (src ?? "").trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("//")) return null;
  try {
    const u = new URL(raw, SITE_ORIGIN);
    if (u.origin !== SITE_ORIGIN) return null;
    return u.toString();
  } catch {
    return null;
  }
}

const DEFAULT_SHARE_IMAGE = { url: "/opengraph-image", width: 1200, height: 630, alt: "Tradule 트레쥴" };

/** 공개 글의 openGraph + twitter — 두 카드가 같은 사진(없으면 사이트 기본 그림)을 쓰게 한다. */
export function buildPostShareMeta(
  meta: { title: string; description: string; image: string | null },
  url: string,
): Pick<Metadata, "openGraph" | "twitter"> {
  const abs = absoluteImageUrl(meta.image);
  return {
    openGraph: {
      title: meta.title,
      description: meta.description,
      url,
      type: "article",
      siteName: "Tradule 트레쥴",
      locale: "ko_KR",
      images: abs ? [abs] : [DEFAULT_SHARE_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: meta.title,
      description: meta.description,
      images: [abs ?? DEFAULT_SHARE_IMAGE.url],
    },
  };
}

/** Article JSON-LD — headline·날짜·이미지·작성자만. 평점·수치는 넣지 않는다. */
export function buildTripPostJsonLd(p: PublicTripPostArticle): Record<string, unknown> {
  const imageAbs = absoluteImageUrl(p.images[0]);
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: p.title.slice(0, 110),
    datePublished: p.createdAt.toISOString(),
    dateModified: p.updatedAt.toISOString(),
    mainEntityOfPage: tripPostCanonical(p.id),
    author: { "@type": "Person", name: p.authorName },
    ...(imageAbs ? { image: [imageAbs] } : {}),
  };
}

/** <script type="application/ld+json"> 안에 안전하게 넣기 위해 `<` 를 이스케이프한다. */
export function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** 지역 코드값(domestic/international/overseas) → 한글 표기. 알 수 없는 값은 빈 문자열(표시하지 않는다). */
export function regionLabel(region: string | null | undefined): string {
  switch ((region ?? "").trim().toLowerCase()) {
    case "domestic":
      return "국내";
    case "international":
    case "overseas":
      return "해외";
    default:
      return "";
  }
}

/** 후기 제목에 색인 코스 여행지(홈 "인기 여행 코스"와 같은 INDEXED_COURSES) 이름이 있으면 그 코스 링크. 여러 곳이면 제목에서 먼저 나오는 곳. */
export function matchIndexedCourseLink(title: string | null | undefined): { region: string; href: string } | null {
  if (!title) return null;
  let best: { region: string; days: number; index: number } | null = null;
  for (const c of INDEXED_COURSES) {
    const index = title.indexOf(c.region);
    if (index !== -1 && (best == null || index < best.index)) best = { ...c, index };
  }
  return best ? { region: best.region, href: courseCanonicalPath(best.region, best.days as CourseDays) } : null;
}
