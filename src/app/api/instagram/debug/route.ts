import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/server/db";
import { timingSafeEqualString } from "@/lib/server/instagramWebhook";

/** 임시 진단용(2026-12-20) — 웹훅 원문 표본·최근 발송 기록 조회. 확인 후 제거한다. */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get("key") ?? "";
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN ?? "";
  if (!expected || !timingSafeEqualString(key, expected)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const samples = await pool.query(
    "select id, received_at, body from instagram_webhook_samples order by id desc limit 15",
  );
  const replies = await pool.query(
    "select event_key, kind, status, detail, recipient_hash, created_at from instagram_auto_replies order by created_at desc limit 25",
  );
  return NextResponse.json({ samples: samples.rows, replies: replies.rows });
}
