import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { pool } from "@/lib/server/db";
import { withApiErrorHandling } from "@/lib/server/apiHandler";
import { isRootAdmin } from "@/lib/server/rootAdmin";
import { kstDayKey } from "@/lib/adminMetrics";
import { buildUserPlansResponse, type PlanFacts } from "@/lib/adminUserPlans";

export type { UserPlansResponse } from "@/lib/adminUserPlans";

/**
 * 읽기 전용 SQL — 사용자별 계획 현황(루트 관리자만). 회원번호·숫자만 내보낸다:
 * 닉네임·이메일·계획 제목·장소 이름은 SELECT 하지도 않는다(개인정보처리방침상 목적 밖).
 * 집계 대상: isDraft=false 이고 origin 이 'content' 가 아닌 계획.
 */
export const USER_PLANS_SQL = `
select i."userId", u."createdAt" as "joinedAt",
       i.origin, i."sourceReviewId", i."sourceItineraryId",
       coalesce(src.origin = 'content', false) as "sourceIsContent",
       exists (select 1 from trip_posts t where t."itineraryId" = i.id) as "hasLinkedReview",
       i.region, i.created_at as "createdAt", i.updated_at as "updatedAt",
       s."placeCount", s."datedCount", s."dayNumberCount", s."distinctDates", s."maxDayNumber", s."lastDate"
from itineraries i
join users u on u.id = i."userId"
left join itineraries src on src.id = i."sourceItineraryId"
cross join lateral (
  select count(*)::int as "placeCount",
         (count(*) filter (where e->>'date' ~ '^\\d{4}-\\d{2}-\\d{2}$'))::int as "datedCount",
         (count(*) filter (where e->>'dayNumber' ~ '^\\d+$'))::int as "dayNumberCount",
         (count(distinct e->>'date') filter (where e->>'date' ~ '^\\d{4}-\\d{2}-\\d{2}$'))::int as "distinctDates",
         coalesce(max((e->>'dayNumber')::int) filter (where e->>'dayNumber' ~ '^\\d{1,4}$'), 0)::int as "maxDayNumber",
         max(e->>'date') filter (where e->>'date' ~ '^\\d{4}-\\d{2}-\\d{2}$') as "lastDate"
  from jsonb_array_elements(case when jsonb_typeof(i."placesData") = 'array' then i."placesData" else '[]'::jsonb end) e
) s
where i."isDraft" = false and i.origin is distinct from 'content'
`;

interface Row {
  userId: number;
  joinedAt: Date | string;
  origin: string | null;
  sourceReviewId: number | null;
  sourceItineraryId: number | null;
  sourceIsContent: boolean;
  hasLinkedReview: boolean;
  region: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  placeCount: number;
  datedCount: number;
  dayNumberCount: number;
  distinctDates: number;
  maxDayNumber: number;
  lastDate: string | null;
}

const iso = (v: Date | string) => new Date(v).toISOString();

export const GET = withApiErrorHandling(async () => {
  const session = await auth();
  if (!isRootAdmin(session?.user?.email)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const [plans, total] = await Promise.all([
    pool.query<Row>(USER_PLANS_SQL),
    pool.query<{ n: number }>(`select count(*)::int as n from users`),
  ]);
  const rows = plans.rows.map((r) => {
    const plan: PlanFacts = {
      origin: r.origin,
      sourceReviewId: r.sourceReviewId,
      sourceItineraryId: r.sourceItineraryId,
      sourceIsContent: r.sourceIsContent,
      hasLinkedReview: r.hasLinkedReview,
      region: r.region,
      placeCount: r.placeCount,
      datedCount: r.datedCount,
      dayNumberCount: r.dayNumberCount,
      distinctDates: r.distinctDates,
      maxDayNumber: r.maxDayNumber,
      lastDate: r.lastDate,
      createdAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
    };
    return { userId: r.userId, joinedAt: iso(r.joinedAt), plan };
  });
  const now = new Date();
  return NextResponse.json(buildUserPlansResponse(rows, total.rows[0]?.n ?? 0, kstDayKey(now), now));
});
