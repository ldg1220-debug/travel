import { maxDaysForRegion } from "@/lib/regionTypicalDays";
import { randomUUID } from "node:crypto";
import { classifyVisit } from "@/lib/botUserAgent";
import { NextRequest, NextResponse } from "next/server";
import { withApiErrorHandling } from "@/lib/server/apiHandler";
import { pool } from "@/lib/server/db";
import { COURSE_ALGO_VERSION, courseBuilderUrlFor, getCourseBrief, isLiveGooglePlaceId, parseDays, peekBrief, resolveScope, TransientApiFailureError, UnsupportedRegionError, type CourseBriefSpot } from "@/lib/server/courseBrief";
import { isIndexedCourse } from "@/lib/indexedCourses";
import { recordCourseVisit } from "@/lib/server/courseVisits";
import { applyDisplayNamesReadOnly } from "@/lib/server/placeDisplayNames";
import { DEFAULT_DURATION_MINUTES, formatTime, shiftISODate, todayISODate } from "@/lib/timeline";
import type { ItineraryItem, Region } from "@/lib/types";

/**
 * 블로그 CTA("이 코스 그대로 가져가기") 진입점. 작업지시서 2026-09-05
 * "AutoPipeline 통합" §D-3/§B-2 — course-brief가 만든 코스를 실제
 * 트레쥴 계획(itineraries 행)으로 저장하고, 이미 있는 공유 페이지
 * (/planner/{shareToken})로 바로 들여보낸다. 새 페이지·새 공유 방식을
 * 만들지 않는다 — 사용자 확인(2026-09-06, "시스템 계정 + 기존 공유
 * URL")에 따른 선택이다.
 *
 * itineraries."userId"는 NOT NULL FK라 소유자가 있어야 하는데, 이건
 * 로그인한 사람이 아니라 콘텐츠 파이프라인이 만든 계획이다. 그래서
 * schema.sql에 심어둔 고정 시스템 계정(CONTENT_OWNER_EMAIL)이 소유자
 * 역할만 한다 — 로그인은 못 하는 계정이고(연결된 OAuth 계정 없음),
 * FK를 만족시키는 표식일 뿐이다.
 *
 * (region, days, 알고리즘 버전) 조합당 itineraries 행 하나로 멱등하다 —
 * 작업지시서 2026-09-06 "승격 후 실측" §2: 처음엔 호출마다 새 행을
 * 만들었는데, 이 라우트가 인증 없는 GET이라 크롤러·새로고침·SNS
 * 미리보기 봇이 그대로 새 레코드 증식 경로가 됐다(194편 블로그에 CTA로
 * 걸리면 그 자체가 문제). "contentKey" 위의 부분(partial) UNIQUE 인덱스
 * (origin='content'인 행에만 적용 — schema.sql
 * itineraries_content_key_content_only_idx, 작업지시서 2026-09-14
 * "course-open이 저장된 계획을 덮어씁니다" §2 참고)에 대한 INSERT …
 * ON CONFLICT DO UPDATE … RETURNING으로, 이미 있으면 그
 * shareToken을 그대로 돌려주고 새 행을 만들지 않는다. 그래서 클릭한
 * 사람은 shareToken을 아는 사람 누구나 보고 고칠 수 있는 기존
 * capability-URL 모델 그대로 "그 지역+일수의" 공용 사본을 보게 된다
 * (기존의 "클릭마다 자기만의 사본" 설계에서 "지역+일수당 하나의 공용
 * 사본"으로 바뀐 것 — 콘텐츠 CTA의 의도상 이쪽이 맞다).
 *
 * ⚠️ contentKey에 COURSE_ALGO_VERSION을 포함한다 — 작업지시서 2026-09-08
 * "블로그에서 넘어온 코스가 비어 있습니다" §2: 알고리즘이 바뀌어도
 * (course-brief 캐시는 briefCacheKey에 버전이 있어 자연히 무효화되지만)
 * 이미 저장된 itineraries 행은 계속 그대로 열렸다. 버전을 키에 넣으면
 * 알고리즘이 바뀔 때 새 조합으로 취급돼 새 행이 만들어진다 — 예전
 * shareToken은 그 시점 스냅샷 그대로 남는다(옛 URL이 깨지진 않지만,
 * 이후 이 라우트로 다시 들어오는 트래픽은 새 shareToken을 받는다).
 *
 * ⚠️ ON CONFLICT DO UPDATE가 placesData를 무조건 유지하지 않는다 —
 * 기존 행의 placesData가 비어 있으면(예: 이 버전 이전에 만들어진, 스팟
 * 0곳짜리 행이 하필 같은 키로 다시 걸린 경우) 방금 새로 만든 placesData로
 * 덮어쓴다. 지금은 스팟이 0곳이면 애초에 INSERT까지 가지 않지만(아래
 * "스팟이 하나도 없으면" 가드), 그 가드가 생기기 전에 만들어진 빈 행이
 * 남아 있으면 그 뒤로 알고리즘이 몇 번을 고쳐져도 영원히 재사용됐다
 * (실측: 경주 days=1 — course-brief는 스팟 4곳을 정상 반환하는데
 * course-open은 예전에 만들어진 빈 계획을 계속 돌려줌). 비어 있지
 * 않은 정상 행은 그대로 둔다(멱등성 유지 — 이미 스팟이 있으면 그
 * shareToken의 사본을 계속 같은 내용으로 보여준다).
 *
 * ★★★ ON CONFLICT의 대상은 "contentKey" 단순 유니크가 아니라
 * origin='content'로 좁힌 부분(partial) 유니크 인덱스다(schema.sql
 * itineraries_content_key_content_only_idx) — 작업지시서 2026-09-14
 * "course-open이 저장된 계획을 덮어씁니다" §1/§2: 실제 프로덕션에서
 * 사용자가 직접 만든 계획이 이 라우트의 재호출로 경주 코스 내용으로
 * 덮어써진 사고가 있었다. 이 INSERT가 만드는 행은 항상 origin='content'로
 * 표시하고, ON CONFLICT도 그 값을 가진 행만 대상으로 삼도록 인덱스
 * 자체를 좁혀서 — 일반 사용자 계획(origin이 NULL)이나 "담아가기"로
 * 복사된 계획(origin='copy')은 이 INSERT가 절대 건드릴 방법이 없다
 * (SQL 인덱스 정의로 막은 것이라, 이 라우트의 조건문이 나중에
 * 실수로 넓어져도 이 차단 자체는 깨지지 않는다).
 *
 * `?preview=1`을 주면 아무것도 저장/변경하지 않고 결과만 JSON으로
 * 돌려준다(작업지시서 §4) — 검증·테스트 목적으로 이 라우트를 여러 번
 * 호출해야 할 때, 그 호출 자체가 실제 계획 행에 손대지 않게 한다.
 */

const CONTENT_OWNER_EMAIL = "content@tradule.co.kr";
const START_HOUR = 9; // 하루 일정 시작 시각 — courseRecommend.ts의 기존 관례(9시 시작)와 맞춤

/** 앱 화면(계획·지도)이 여는 요청 — 브라우저 UA + Accept-Language 면 사람(user), 로봇·내부·그 밖은 해당 출처(작업지시서 2026-10-27). */
function visitSource(request: Request): "user" | "bot" | "internal" | "api" {
  const v = classifyVisit(request.headers.get("user-agent"), request.headers.get("accept-language"), "page");
  return v === "human" ? "user" : v;
}

export const dynamic = "force-dynamic";
export const maxDuration = 60; // course-brief와 동일(2026-09-06 §4-2로 60초 상향) — 캐시 미스 시 코스 생성부터 해야 할 수 있다.

/**
 * 스팟 배열을 날짜별로 나눈다 — course-brief 응답의 `day` 필드(courseRecommend
 * 계약, courseBrief.ts assembleDaySpots가 채움)를 그대로 쓴다.
 *
 * ⚠️ 예전엔 "이 계약엔 날짜 구분 필드가 없다"(2026-08-27 스펙 기준)는
 * 전제로 toNextMinutes(null이면 그 날짜의 마지막 스팟)를 거꾸로 읽어
 * 날짜 경계를 추론했는데, `day` 필드가 2026-09-06 "승격 후 실측" §3에서
 * 추가된 뒤로 이 주석과 구현이 낡은 채 남아 있었다 — 작업지시서
 * 2026-09-08 "블로그에서 넘어온 코스가 비어 있습니다" §3. day 필드를
 * 직접 쓰면 "이 스팟이 몇 일차인가"를 재추론할 필요가 아예 없다.
 */
export function splitByDay(spots: CourseBriefSpot[]): CourseBriefSpot[][] {
  const byDay = new Map<number, CourseBriefSpot[]>();
  for (const spot of spots) {
    if (!byDay.has(spot.day)) byDay.set(spot.day, []);
    byDay.get(spot.day)!.push(spot);
  }
  return [...byDay.keys()].sort((a, b) => a - b).map((day) => byDay.get(day)!);
}

/** course-open 일정 스키마 버전 — 2: placeId·category·좌표 + 5분 단위 시각(#326). 올리면 기존 공유 일정이 다음 방문 때 교체 대상이 된다. */
export const PLAN_SCHEMA_VERSION = 2;
/** 공유 일정 재사용 기간 — 코스 브리프 26시간 캐시와 맞춘다(좌표 30일 보관 약관도 자연히 충족). */
export const PLAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * 이미 만들어진 공유 일정을 그대로 재사용해도 되는지의 반대 — 아래 중 하나면 교체 대상이다.
 * 스키마 버전이 없거나 낮음 · 항목에 placeId/좌표가 없음 · 생성 후 24시간 경과(generatedAt 없음 포함).
 */
export function isStaleContentPlan(items: unknown, now: number = Date.now()): boolean {
  if (!Array.isArray(items) || items.length === 0) return true;
  for (const raw of items) {
    const it = raw as Partial<ItineraryItem> | null;
    if (!it || typeof it !== "object") return true;
    if ((it.planSchemaVersion ?? 0) < PLAN_SCHEMA_VERSION) return true;
    if (!it.placeId) return true;
    const c = it.coordinates;
    if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng) || (c.lat === 0 && c.lng === 0)) return true;
    const at = it.generatedAt ? Date.parse(it.generatedAt) : NaN;
    if (!Number.isFinite(at) || now - at > PLAN_MAX_AGE_MS) return true;
  }
  return false;
}

/** 시작 시각을 5분 단위로 올림 — 이동시간을 분 단위로 그대로 더하면 10:17·11:13 처럼 사람이 짜지 않는 시각이 나온다(작업지시서 2026-10-16 §2-④). */
export function roundUpTo5(minutes: number): number {
  return Math.ceil(minutes / 5) * 5;
}

/** 종일 시설(테마파크 등) 스팟의 머무름 시간(분) — 09:00 시작 시 17:00 종료. 시설 날의 동반 스팟(저녁 식당 등)은 이 뒤로 이어진다. */
export const FACILITY_DAY_DURATION_MINUTES = 480;

/** 하루치 스팟을 09:00부터 순서대로 배치한 ItineraryItem[]로 변환한다. */
export function scheduleDay(spots: CourseBriefSpot[], date: string, idPrefix: string, generatedAt: string = new Date().toISOString()): ItineraryItem[] {
  let clock = START_HOUR * 60;
  return spots.map((spot, i) => {
    const duration = spot.facilityDay ? FACILITY_DAY_DURATION_MINUTES : DEFAULT_DURATION_MINUTES;
    const hour = Math.floor(clock / 60) % 24;
    const minute = clock % 60;
    const item: ItineraryItem = {
      // id 는 이 계획 안에서만 쓰는 합성 값이다. placeId 는 brief 스팟이 실제
      // Google place id 를 갖고 있으면 그것을 쓴다(상세 시트가 런타임에 사진·
      // 평점·주소를 조회하는 열쇠 — 작업지시서 2026-10-16 §2-①). 없으면(옛 캐시·
      // 국내) 합성 id 로 두고, 상세 라우트가 이름+좌표로 한 번 풀어 준다(§2-⑤).
      // PlannerBoard 는 로컬 places 카탈로그에 없는 placeId 를 만나면
      // item.coordinates 로 마커를 다시 합성하므로 어느 쪽이든 지도는 동작한다.
      id: `${idPrefix}-${i}`,
      placeId: isLiveGooglePlaceId(spot.placeId) ? spot.placeId : `${idPrefix}-${i}`,
      name: spot.name,
      ...(spot.originalName ? { originalName: spot.originalName } : {}),
      date,
      time: formatTime(hour, minute),
      durationMinutes: duration,
      coordinates: { lat: spot.lat, lng: spot.lng },
      ...(spot.category ? { category: spot.category } : {}),
      planSchemaVersion: PLAN_SCHEMA_VERSION,
      generatedAt,
    };
    clock = roundUpTo5(clock + duration + (spot.toNextMinutes ?? 0));
    return item;
  });
}

export const GET = withApiErrorHandling(async (request: NextRequest) => {
  const region = (request.nextUrl.searchParams.get("region") ?? "").trim().slice(0, 40);
  if (!region) return NextResponse.json({ error: "missing region" }, { status: 400 });
  // 작업지시서 2026-09-23 "자동 코스 일수 확장(도시형 5일·휴양형 7일)" §1·§6 —
  // course-brief/route.ts와 같은 스타일별 상한 검사(styleForRegion 주석 참고).
  const days = parseDays(request.nextUrl.searchParams.get("days"));
  if (days == null) return NextResponse.json({ error: "days must be an integer from 1 to 7" }, { status: 400 });
  const maxDays = maxDaysForRegion(region);
  if (days > maxDays) {
    return NextResponse.json({ error: "days exceeds this region's style limit", maxDays }, { status: 400 });
  }

  // 작업지시서 2026-10-16 "#326 검증" §3 — 이미 만든 공유 일정이 있으면 먼저 본다. 신선하면 브리프 조회(Places 호출 가능성) 없이 그대로 재사용하고,
  // 오래됐으면(스키마 버전 없음·placeId/좌표 없음·24시간 경과) 캐시된 브리프로만 새 일정을 만들어 교체한다. 캐시된 브리프가 없으면 기존 일정을 유지한다
  // (추가 Places 호출 없음). 교체는 옛 행의 contentKey 를 비워 URL 은 살려 두고(그 링크를 가진 사람은 그대로 본다) 새 행을 만든다. "담아가기" 복사본
  // (origin='copy')과 사용자 계획은 이 조회/UPDATE 의 대상이 아니다(origin='content' 로만 좁힘).
  // 작업지시서 2026-12-13 warm-diet-user-search §1-1 — 사람이 course-open 으로 연 코스도 방문으로 남긴다(워밍 크론이 해외 색인 코스를 고르는 기준). 봇·내부·API 호출은 남기지 않는다.
  if (visitSource(request) === "user" && isIndexedCourse(region, days)) recordCourseVisit(region, days);
  const contentKey = `${resolveScope(region)}:${region.trim().toLowerCase()}:${days}:v${COURSE_ALGO_VERSION}`;
  const isPreview = request.nextUrl.searchParams.get("preview") === "1";
  let retireId: number | null = null;
  let reuseBrief: Awaited<ReturnType<typeof getCourseBrief>> | null = null;
  if (!isPreview) {
    const existing = await pool.query<{ id: number; shareToken: string; placesData: unknown }>(
      `select id, "shareToken", "placesData" from itineraries where "contentKey" = $1 and origin = 'content'`,
      [contentKey],
    );
    const row = existing.rows[0];
    if (row) {
      if (!isStaleContentPlan(row.placesData)) {
        return NextResponse.redirect(`https://www.tradule.co.kr/planner/${row.shareToken}`, 302);
      }
      const cachedBrief = await peekBrief(region, days).catch(() => null);
      if (!cachedBrief || cachedBrief.spots.length === 0) {
        console.log(`[course-open] stale plan kept (no cached brief) key=${contentKey}`);
        return NextResponse.redirect(`https://www.tradule.co.kr/planner/${row.shareToken}`, 302);
      }
      retireId = row.id;
      reuseBrief = cachedBrief;
      console.log(`[course-open] replacing stale plan id=${row.id} key=${contentKey}`);
    }
  }

  let brief;
  try {
    console.log(`[courseBrief] route=course-open region=${region} days=${days}`);
    brief = reuseBrief ?? (await getCourseBrief(region, days, undefined, { requestSource: visitSource(request), humanEntry: "course-open" }));
  } catch (err) {
    // 작업지시서 2026-09-14 §3 — 이 라우트는 blog CTA가 그대로 리다이렉트로
    // 여는 인증 없는 GET이라, course-brief처럼 raw JSON을 주는 대신 기존
    // "빈 코스" 처리(아래)와 같은 관례로 코스 만들기 화면으로 보낸다 —
    // 미지원 지역 이름으로 엉뚱한 코스가 계획으로 저장되는 걸 막는다.
    if (err instanceof UnsupportedRegionError) {
      return NextResponse.redirect(courseBuilderUrlFor(region), 302);
    }
    // 작업지시서 2026-09-27 A-6 — 이 라우트도 raw JSON이 아니라 코스
    // 만들기 화면으로 보내는 관례를 따른다(위 UnsupportedRegionError와
    // 같은 이유) — 일시적 실패도 사용자에게는 "지금 이 코스를 못 연다"는
    // 점에서 같은 처리가 맞다.
    if (err instanceof TransientApiFailureError) {
      return NextResponse.redirect(courseBuilderUrlFor(region), 302);
    }
    throw err;
  }
  if (brief.spots.length === 0) {
    // 스팟이 하나도 없으면 계획을 만들 수 없다 — 코스 만들기 화면으로
    // 보내 직접 시작하게 한다(빈 계획을 만들어 혼란을 주는 것보다 낫다).
    // brief.appUrl은 이제 이 라우트 자신을 가리키므로(courseBrief.ts
    // appUrlFor 참고) 여기로 리다이렉트하면 무한 루프가 된다 — 별도
    // 목적지(courseBuilderUrlFor)를 쓴다.
    return NextResponse.redirect(courseBuilderUrlFor(region), 302);
  }

  const owner = await pool.query<{ id: number }>(`select id from users where email = $1`, [CONTENT_OWNER_EMAIL]);
  if (owner.rowCount === 0) {
    // schema.sql의 시스템 계정 시드가 아직 반영 안 된 배포(마이그레이션
    // 실행 전)이거나 계정이 지워진 상태 — 가짜 소유자로 우회하지 않고
    // 정직하게 실패시킨다.
    console.error("[content/course-open] system owner user not found — has the schema migration run?");
    return NextResponse.json({ error: "course import is not configured yet" }, { status: 503 });
  }
  const ownerId = owner.rows[0].id;

  // 코스 페이지와 같은 표시 이름 — 저장된 한글 표기만 읽는다(생성·LLM·Google 호출 없음). 실패하면 원문 그대로.
  const displayBrief = await applyDisplayNamesReadOnly(brief).catch(() => brief);
  const dayGroups = splitByDay(displayBrief.spots);
  const startDate = todayISODate();
  // 합성 id 는 계획마다 유일해야 한다 — 예전엔 `content-0-0` 이 모든 코스에서 같아서, 기기 카탈로그에 남은 다른 도시 코스의 같은 id 와 충돌했다.
  const planTag = randomUUID().slice(0, 8);
  const generatedAt = new Date().toISOString();
  const placesData: ItineraryItem[] = dayGroups.flatMap((dayStops, dayIndex) =>
    scheduleDay(dayStops, shiftISODate(startDate, dayIndex), `content-${planTag}-${dayIndex}`, generatedAt),
  );

  const regionValue: Region = resolveScope(region) === "overseas" ? "international" : "domestic";
  const title = `${region} 여행 코스`;

  // 작업지시서 2026-09-14 "course-open이 저장된 계획을 덮어씁니다" §4 —
  // 검증·테스트 목적의 호출이 실제 계획 행에 손대지 않도록, 아무것도
  // 저장하지 않고 결과만 돌려주는 경로를 둔다. 소유자 조회(위)까지는
  // 이미 끝났지만 그건 읽기 전용이라 문제 없다 — INSERT 직전에서 끊는다.
  if (isPreview) {
    return NextResponse.json({ region: regionValue, days: brief.days, title, placesData });
  }

  // (region, days, 알고리즘 버전) 조합당 하나로 멱등 — 파일 상단 주석
  // 참고. contentKey는 courseBrief.ts의 briefCacheKey/candidateCacheKey와
  // 같은 정규화 관례(trim+lowercase)를 따르고, 그쪽과 마찬가지로
  // COURSE_ALGO_VERSION을 포함한다. shareToken은 매번 새로 만들지만,
  // 충돌 시(이미 있는 조합) UPDATE 절이 기존 placesData가 이미 채워져
  // 있으면 그걸 그대로 두고 shareToken도 건드리지 않으므로 RETURNING은
  // 그 경우 "최초 생성 시점의" shareToken을 돌려준다 — 같은 URL이 계속
  // 유지된다. 기존 행이 비어 있던 경우에만(파일 상단 주석 참고)
  // placesData/title/region을 이번 결과로 갱신한다 — shareToken은 그
  // 경우에도 기존 값을 유지한다(빈 화면을 보고 있던 그 URL이 그대로
  // 고쳐지는 게, 새 URL을 새로 발급하는 것보다 낫다).
  //
  // ON CONFLICT 대상은 "contentKey" 단순 유니크가 아니라 origin='content'로
  // 좁힌 부분 유니크 인덱스다(schema.sql itineraries_content_key_content_only_idx,
  // 작업지시서 2026-09-14 §2) — 파일 상단 주석 참고. 이 INSERT가 만드는
  // 행은 항상 origin='content'로 표시해, 일반 사용자 계획(origin NULL)이나
  // "담아가기" 복사 계획(origin='copy')은 이 INSERT가 절대 대상으로
  // 고를 수 없다.
  const shareToken = randomUUID();
  if (retireId != null) {
    await pool.query(`update itineraries set "contentKey" = null where id = $1 and origin = 'content'`, [retireId]);
  }
  const result = await pool.query<{ shareToken: string }>(
    `insert into itineraries ("userId", title, region, "placesData", "shareToken", "isDraft", "contentKey", origin)
     values ($1, $2, $3, $4, $5, false, $6, 'content')
     on conflict ("contentKey") where origin = 'content' do update set
       title = case when jsonb_array_length(itineraries."placesData") = 0 then excluded.title else itineraries.title end,
       region = case when jsonb_array_length(itineraries."placesData") = 0 then excluded.region else itineraries.region end,
       "placesData" = case when jsonb_array_length(itineraries."placesData") = 0 then excluded."placesData" else itineraries."placesData" end,
       updated_at = now()
     returning "shareToken"`,
    [ownerId, title, regionValue, JSON.stringify(placesData), shareToken, contentKey],
  );

  return NextResponse.redirect(`https://www.tradule.co.kr/planner/${result.rows[0].shareToken}`, 302);
});
