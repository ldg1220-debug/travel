import { after, NextRequest, NextResponse } from "next/server";
import { withApiErrorHandling } from "@/lib/server/apiHandler";
import { pool } from "@/lib/server/db";
import { createProcessDeps, processInstagramWebhook } from "@/lib/server/instagramReply";
import { timingSafeEqualString, verifyWebhookSignature } from "@/lib/server/instagramWebhook";

/**
 * Meta Instagram 자동 DM·댓글 웹훅.
 * 등록: 2026-12-17 피클 지시. 앱: Tradule Auto DM(App ID 1035461175630177).
 * 근거: work/meta-app-review/tradule-app-review-dossier.md §2.2 · §5.2 · §5.3.
 *
 * GET  — Meta 가 웹훅을 등록할 때 부르는 검증(hub.mode=subscribe → hub.challenge 평문).
 * POST — 이벤트 수신. 서명을 먼저 검증하고, 200 을 먼저 돌려준 뒤(after) 처리한다.
 *        Meta 는 3초 안에 200 이 없으면 같은 이벤트를 다시 보내고, 그러면 같은 사람에게
 *        DM 이 두 번 갈 수 있다 — 발송은 응답 뒤로 미루고, 1회성은 DB 로 보장한다.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;
export const runtime = "nodejs";

export const GET = withApiErrorHandling(async (request: NextRequest) => {
  const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN;
  if (!expectedToken) {
    // 설정 누락은 "검증 실패"가 아니라 우리 쪽 오류다 — 대시보드에서 원인이 보이게 500.
    return NextResponse.json({ error: "META_WEBHOOK_VERIFY_TOKEN이 설정되지 않았어요" }, { status: 500 });
  }

  const params = request.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token") ?? "";
  if (mode !== "subscribe" || !timingSafeEqualString(token, expectedToken)) {
    return NextResponse.json({ error: "verify token 이 일치하지 않아요" }, { status: 403 });
  }

  // challenge 는 숫자 문자열이지만 그대로(평문) 돌려줘야 Meta 가 등록을 완료한다.
  const challenge = params.get("hub.challenge") ?? "";
  return new NextResponse(challenge, {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
});

export const POST = withApiErrorHandling(async (request: NextRequest) => {
  // 서명은 원문 바이트 그대로 계산해야 한다 — request.json() 으로 먼저 읽으면 안 된다.
  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");
  if (!signature) {
    return NextResponse.json({ error: "X-Hub-Signature-256 헤더가 없어요" }, { status: 401 });
  }
  if (!verifyWebhookSignature(rawBody, signature, process.env.META_APP_SECRET)) {
    return NextResponse.json({ error: "서명이 올바르지 않아요" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "본문이 JSON 이 아니에요" }, { status: 400 });
  }

  const deps = createProcessDeps();
  after(async () => {
    // 임시 진단(2026-12-20): 웹훅 원문 표본 저장 — 원인 확인 후 제거.
    if (process.env.DATABASE_URL) {
      try {
        await pool.query("insert into instagram_webhook_samples (body) values ($1)", [rawBody.slice(0, 20000)]);
        await pool.query(
          "delete from instagram_webhook_samples where id < (select coalesce(max(id), 0) from instagram_webhook_samples) - 100",
        );
      } catch (err) {
        console.error("[instagram] 웹훅 원문 기록 실패", err);
      }
    }
    try {
      const summary = await processInstagramWebhook(body, deps);
      if (summary.received > 0) console.log("[instagram] 웹훅 처리", summary);
    } catch (err) {
      // 응답은 이미 나갔다. 여기서 던져 봐야 Meta 는 모르고, 로그만 남긴다.
      console.error("[instagram] 웹훅 처리 실패", err);
    }
  });

  return NextResponse.json({ received: true }, { status: 200, headers: { "cache-control": "no-store" } });
});
