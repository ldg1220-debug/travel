import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { checkRateLimit } from "@/lib/server/rateLimit";
import { withApiErrorHandling } from "@/lib/server/apiHandler";
import { logFeatureEvent } from "@/lib/server/featureEvents";
import { recordFeatureEventSkip } from "@/lib/server/featureEventWrites";
import { isRobotVisit } from "@/lib/robotVisit";
import { classifyVisit } from "@/lib/botUserAgent";
import { isVisitLanding, isVisitSource } from "@/lib/visitSource";
import { sanitizeVisitorId } from "@/lib/visitorId";
import { sanitizeWebVitalProps } from "@/lib/webVitals";
import { sanitizePlanViewProps } from "@/lib/planViewVia";
import { FEATURE_EVENT_NAMES, FEATURE_EVENT_SURFACES } from "@/lib/featureEvents";

// 임의 문자열이 그대로 컬럼에 들어가므로(event/surface는 자유 텍스트가
// 아니라 코드에서 정해둔 값이어야 집계가 의미 있다), 클라이언트가 뭘
// 보내든 서버가 이 목록으로 한 번 걸러낸다.
const ALLOWED_EVENTS = new Set<string>(FEATURE_EVENT_NAMES);
const ALLOWED_SURFACES = new Set<string>(FEATURE_EVENT_SURFACES);

const PROPS_MAX_BYTES = 2000;

interface FeatureEventBody {
  event: string;
  sessionId: string;
  surface?: string;
  props?: Record<string, unknown>;
}

// 작업지시서 2026-12-19 — 저장을 건너뛴 사유를 오늘 건수로 센다(숫자만, 기록 실패는 응답에 영향 없음).
async function invalid(error: string) {
  await recordFeatureEventSkip("invalid");
  return NextResponse.json({ error }, { status: 400 });
}

export const POST = withApiErrorHandling(async (request: NextRequest) => {
  let body: Partial<FeatureEventBody>;
  try {
    body = (await request.json()) as Partial<FeatureEventBody>;
  } catch (err) {
    // 본문이 JSON 이 아니면 기존처럼 500(withApiErrorHandling)이 되지만, 건너뜀은 센다.
    await recordFeatureEventSkip("invalid");
    throw err;
  }
  if (!body.event || !ALLOWED_EVENTS.has(body.event)) return invalid("invalid event");
  if (!body.sessionId || typeof body.sessionId !== "string") return invalid("missing sessionId");
  if (body.surface != null && !ALLOWED_SURFACES.has(body.surface)) return invalid("invalid surface");
  // props는 자유 형식이라 크기만 제한 — 실수로(혹은 악의적으로) 큰
  // 페이로드를 계속 적재하는 걸 막는다.
  const propsJson = JSON.stringify(body.props ?? {});
  if (propsJson.length > PROPS_MAX_BYTES) {
    return invalid("props too large");
  }

  // 로봇·Cowork 점검(internal)은 저장하지 않는다 — 클라이언트에는 정상 응답. (api = UA/Accept-Language 없는 직접 호출은 기존처럼 저장)
  const source = classifyVisit(request.headers.get("user-agent"), request.headers.get("accept-language"), "page");
  if (source === "bot" || source === "internal") {
    await recordFeatureEventSkip(source);
    return NextResponse.json({ ok: true });
  }

  // site_visit — 사람 방문만: 로봇 판정(단일 함수) + 브라우저 UA·Accept-Language 가 있는 요청만. props 는 분류값만 남긴다(자유 입력 저장 금지).
  let props: Record<string, unknown> = body.props ?? {};
  if (body.event === "site_visit") {
    const ua = request.headers.get("user-agent");
    if (isRobotVisit(ua) || classifyVisit(ua, request.headers.get("accept-language"), "page") !== "human") {
      await recordFeatureEventSkip("bot");
      return NextResponse.json({ ok: true });
    }
    const vid = sanitizeVisitorId(props.vid);
    props = {
      source: isVisitSource(props.source) ? props.source : "other",
      landing: isVisitLanding(props.landing) ? props.landing : "other",
      ...(vid ? { vid } : {}),
    };
  }

  // web_vital — 사람 방문만(site_visit 과 같은 판정), 코스 화면에서 온 것만, props 는 {metric, value} 로 정제(자유 입력 저장 금지).
  if (body.event === "web_vital") {
    const ua = request.headers.get("user-agent");
    if (isRobotVisit(ua) || classifyVisit(ua, request.headers.get("accept-language"), "page") !== "human") {
      await recordFeatureEventSkip("bot");
      return NextResponse.json({ ok: true });
    }
    const clean = sanitizeWebVitalProps(props);
    if (!clean || body.surface !== "course") {
      await recordFeatureEventSkip("webVitalNotCourse");
      return NextResponse.json({ ok: true });
    }
    props = clean;
  }

  // course_plan_view — via 는 고정 4개 값만 통과(자유 입력 저장 금지), 나머지 props 는 그대로.
  if (body.event === "course_plan_view") props = sanitizePlanViewProps(props);

  const session = await auth();
  const userId = session?.user?.id != null ? Number(session.user.id) : null;

  // lodging-cta와 같은 이유의 최소한의 오남용 방지 — 세션당이라
  // 여러 기기/탭에서 동시 사용하는 정상 사용자를 과하게 막지 않는다.
  // web_vital 은 페이지 로드당 최대 6건이라 다른 이벤트와 한도를 나눠 속도 표본이 한도에 밀려 버려지지 않게 한다.
  const limitKey = body.event === "web_vital" ? `web-vital:${body.sessionId}` : `feature-event:${body.sessionId}`;
  if (!(await checkRateLimit(limitKey, body.event === "web_vital" ? 180 : 60, 3600))) {
    await recordFeatureEventSkip("rateLimited");
    return NextResponse.json({ ok: true });
  }

  await logFeatureEvent({
    userId,
    sessionId: body.sessionId.slice(0, 64),
    event: body.event,
    surface: body.surface ?? null,
    props,
  });
  return NextResponse.json({ ok: true });
});
