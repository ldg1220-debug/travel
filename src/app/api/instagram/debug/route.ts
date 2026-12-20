import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/server/db";
import { timingSafeEqualString } from "@/lib/server/instagramWebhook";

/** 임시 진단용(2026-12-20) — 웹훅 원문 표본·최근 발송 기록 조회. 확인 후 제거한다. */
export const dynamic = "force-dynamic";

/** 오늘 테스트로 생긴 기록만 지우기 위한 수신자 해시(테스트 계정 4개). */
const TEST_RECIPIENT_HASHES = [
  "adb10a614d063f05330ddbb1d553e058", // dongguri.da (IGSID 1233897209307921)
  "5ac3aa1790640d054a8661f40a59cd56", // tradule.official (IGSID 1178433524544218)
  "4c965dc203d1098f0333bd7408bc7059", // k.secret.sauce (IGSID 2666114193904495)
  "4f4e9473216067d619d7883ca793a6fa", // zoop.deal (IGSID 1862230954985781)
];

export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get("key") ?? "";
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN ?? "";
  if (!expected || !timingSafeEqualString(key, expected)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let cleared: { replies: number; optOuts: number } | undefined;
  if (request.nextUrl.searchParams.get("action") === "clear-test-recipients") {
    const deletedReplies = await pool.query(
      "delete from instagram_auto_replies where recipient_hash = any($1::text[])",
      [TEST_RECIPIENT_HASHES],
    );
    const deletedOptOuts = await pool.query(
      "delete from instagram_opt_outs where recipient_hash = any($1::text[])",
      [TEST_RECIPIENT_HASHES],
    );
    cleared = { replies: deletedReplies.rowCount ?? 0, optOuts: deletedOptOuts.rowCount ?? 0 };
  }

  const samples = await pool.query(
    "select id, received_at, body from instagram_webhook_samples order by id desc limit 15",
  );
  const replies = await pool.query(
    "select event_key, kind, status, detail, recipient_hash, created_at from instagram_auto_replies order by created_at desc limit 25",
  );
  const optOuts = await pool.query("select recipient_hash, created_at from instagram_opt_outs order by created_at desc limit 20");
  return NextResponse.json({ cleared, samples: samples.rows, replies: replies.rows, optOuts: optOuts.rows });
}
