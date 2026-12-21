import { courseSitemapPriority } from "@/lib/regionTypicalDays";
import type { MetadataRoute } from "next";
import { pool } from "@/lib/server/db";
import { COURSE_HUB_PATH, courseCanonicalPath, courseRegionHubPath } from "@/lib/coursePages";
import { fetchConfirmedCoursePages } from "@/lib/server/coursePageIndex";

/**
 * 작업지시서(2026-08-24, "아고다 반려 진단 + 제휴 심사 공통 요건") 2항 —
 * `/sitemap.xml`이 404였다. 로그인 없이 실제로 열리는 7개 라우트만
 * 우선 등록한다(작업지시서가 실측으로 확인한 목록 그대로) — 존재하지
 * 않거나 로그인 뒤에서만 의미 있는 URL을 지어내 넣지 않는다.
 *
 * 작업지시서 2026-09-18 "트레쥴이 구글에 7페이지만 올라가 있습니다" §3/§4/§6:
 * 실측 — sitemap에 7개뿐이라 구글이 색인할 페이지 자체가 없었다. 두 종류를
 * 추가한다.
 *  · 전체공개 후기(/trip/{id}) — 이미 SSR 메타(fetchPublicTripPostMeta)가
 *    있는데 sitemap에 없어서 안 올라가고 있었다("색인만 안 되고 있다").
 *    lastmod = updated_at, 비공개/친구공개/특정인공개는 애초에 쿼리에서
 *    제외한다.
 *  · 공개된 코스 페이지(/course/{지역}/{일수}) — 1단계 허용목록
 *    (coursePages.ts) 그대로. 이 파일이 매 요청/재생성 시점에 그 목록을
 *    그대로 반영하므로, 별도의 "sitemap 재생성" 크론 없이 §6의 "sitemap
 *    재생성" 요구를 충족한다 — 목록을 넓히는 2·3단계도 이 배열만 늘리면
 *    자동으로 sitemap에 반영된다. lastmod는 "지금"으로 둔다 — course-brief
 *    자체 캐시 TTL(약 26시간)이 있어 실제 변경 시점을 별도로 추적하는
 *    장치까진 이번엔 만들지 않았다.
 *
 * 후기 목록은 DB를 매번 조회해야 의미가 있다(§3 "후기가 늘어날 때
 * 자동으로 들어가게 하세요") — 이 파일이 async가 됐다고 자동으로
 * 매 요청 실행되는 건 아니라, 명시적으로 강제하지 않으면 Next.js가
 * 빌드 시점 스냅샷으로 정적 캐싱한다(새 후기가 다음 배포 전까지
 * sitemap에 안 잡힘).
 *
 * 작업지시서 2026-09-22 "24개 전부 아직 404입니다" §5/§9-1: 코스 페이지가
 * 두 라운드 연속으로 프로덕션에서 404를 낸 전례가 있어(§2 원인 수정 →
 * PR #262가 다른 방식으로 또 24개 전부 404), 이번 코스 생성 경로 수정
 * (courseBrief.ts의 dedupeInFlight)이 실제로 200을 내는지 Cowork가
 * 프로덕션에서 확인하기 전까지는 sitemap에서 코스 URL을 뺀다 —
 * "고쳤다고 믿고 다시 24개를 제출"보다 "확인 후 넣기"가 안전하다.
 * COURSE_PAGES_IN_SITEMAP만 true로 바꾸면 즉시 재등록된다(URL 생성
 * 로직 자체는 그대로 두었다).
 */
export const dynamic = "force-dynamic";

// 작업지시서 2026-10-08 "코스 페이지가 전부 404입니다" §2 — 9월부터 false였던 코스 페이지 등록을 켠다.
// 허용목록(ENABLED_COURSE_PAGES) 대신 "크론이 200 확인한 조합"(최종 브리프 캐시에 있고 페이지 기준을 통과한
// 것)만 싣는다 — coursePageIndex.ts 참고. 422 조합은 캐시에 없어 제외되고, lastmod는 브리프 생성 시각이다.
const COURSE_PAGES_IN_SITEMAP = true;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = "https://www.tradule.co.kr";
  // 작업지시서 2026-11-28 — 고정 페이지 lastModified 가 요청 시각(now)으로 나가던 것을 없앤다. 실제 바뀐 시점을
  // 추적하지 않는 페이지는 lastModified 를 생략하고, privacy·terms 는 고정 날짜(내용 개정 시 이 값을 갱신).
  // 2026-12-15 — 인스타그램 자동 안내 조항(privacy 제11~13항·terms 제2조의2)과 /data-deletion 신설에 맞춰 12-22로 갱신.
  const PRIVACY_LAST_MODIFIED = new Date("2026-12-22T00:00:00+09:00"); // PrivacyBody 시행일자
  const TERMS_LAST_MODIFIED = new Date("2026-12-22T00:00:00+09:00"); // TermsBody 시행일자
  const routes: {
    path: string;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    priority: number;
    lastModified?: Date;
  }[] = [
    { path: "/", changeFrequency: "daily", priority: 1 },
    { path: "/discover", changeFrequency: "daily", priority: 0.9 },
    { path: "/course", changeFrequency: "weekly", priority: 0.8 },
    // 작업지시서 2026-12-22 feed-ssr-links — 후기 피드(서버 렌더 + 공개 후기 링크). /scrapbook(로그인 화면)은 뺐다.
    { path: "/feed", changeFrequency: "daily", priority: 0.7 },
    { path: "/community", changeFrequency: "daily", priority: 0.7 },
    // 2026-12-14 — 운영자·문의·광고/제휴 고지(애드센스 심사·E-E-A-T).
    { path: "/about", changeFrequency: "yearly", priority: 0.4 },
    { path: "/privacy", changeFrequency: "yearly", priority: 0.2, lastModified: PRIVACY_LAST_MODIFIED },
    { path: "/terms", changeFrequency: "yearly", priority: 0.2, lastModified: TERMS_LAST_MODIFIED },
    // 2026-12-15 — Meta 앱의 "사용자 데이터 삭제" URL. 로그인 없이 열리는 법정 안내 페이지라 privacy·terms와 같이 올린다.
    { path: "/data-deletion", changeFrequency: "yearly", priority: 0.2, lastModified: PRIVACY_LAST_MODIFIED },
  ];
  const staticEntries: MetadataRoute.Sitemap = routes.map((r) => ({
    url: `${base}${r.path}`,
    ...(r.lastModified ? { lastModified: r.lastModified } : {}),
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));

  const confirmedCourses = COURSE_PAGES_IN_SITEMAP ? await fetchConfirmedCoursePages() : [];
  const coursePageEntries: MetadataRoute.Sitemap = confirmedCourses.map(({ region, days, lastModified }) => ({
    url: `${base}${courseCanonicalPath(region, days)}`,
    lastModified,
    changeFrequency: "weekly" as const,
    priority: courseSitemapPriority(region, days), // 대표 일수 0.8 · 휴양형 1~2일 0.3 · 그 외 0.7 (작업지시서 2026-10-13)
  }));
  // 작업지시서 2026-10-12 "코스 페이지가 고아입니다" §2⑤ — 코스 허브(/course/all)와 지역 허브(/course/{지역})를 사이트맵에 올린다
  // (허브 priority 0.8). 허브는 확인된 코스가 하나라도 있을 때만 의미가 있다. lastmod는 그 안의 가장 최근 브리프 시각.
  const latest = (items: { lastModified: Date }[]) => new Date(Math.max(...items.map((i) => i.lastModified.getTime())));
  const regions = [...new Set(confirmedCourses.map((c) => c.region))];
  const hubEntries: MetadataRoute.Sitemap =
    confirmedCourses.length === 0
      ? []
      : [
          { url: `${base}${COURSE_HUB_PATH}`, lastModified: latest(confirmedCourses), changeFrequency: "daily" as const, priority: 0.8 },
          ...regions.map((region) => ({
            url: `${base}${courseRegionHubPath(region)}`,
            lastModified: latest(confirmedCourses.filter((c) => c.region === region)),
            changeFrequency: "weekly" as const,
            priority: 0.8,
          })),
        ];

  let tripPostEntries: MetadataRoute.Sitemap = [];
  try {
    const result = await pool.query<{ id: number; updatedAt: Date }>(
      `select id, updated_at as "updatedAt" from trip_posts where visibility = 'public' order by updated_at desc`,
    );
    tripPostEntries = result.rows.map((row) => ({
      url: `${base}/trip/${row.id}`,
      lastModified: row.updatedAt,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    }));
  } catch (err) {
    // sitemap 전체가 죽는 것보다, 후기 부분만 빠지고 나머지(정적 라우트+
    // 코스 페이지)라도 나가는 게 낫다 — DB 순간 장애가 sitemap 자체를
    // 지워버리면 이미 색인된 페이지들의 재크롤 신호까지 끊긴다.
    console.error("[sitemap] failed to load public trip posts:", err);
  }

  return [...staticEntries, ...hubEntries, ...coursePageEntries, ...tripPostEntries];
}
