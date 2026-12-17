import {
  buildCommentReply,
  buildLinkMessage,
  buildStopConfirmation,
  collectTasks,
  detectKeyword,
  GRAPH_API_VERSION,
  hashRecipient,
  isStopRequest,
  isWithinSendWindow,
  readInstagramEnv,
  type InstagramEnv,
} from "@/lib/server/instagramWebhook";
import { getInstagramReplyStore, type ReplyStore } from "@/lib/server/instagramReplyStore";

/**
 * Instagram 자동 안내 처리기 — 웹훅 본문을 받아 "정확히 한 번" 답한다.
 * 등록: 2026-12-17 피클 지시. 근거: dossier §2.2(동작 흐름) §2.4(권한↔기능).
 *
 * Graph API 호출부를 GraphClient 로 분리해 두어, 단위 테스트에서 네트워크 없이
 * "무엇을 어떤 순서로 보냈는지"를 볼 수 있다.
 */

export type SendResult = { ok: true; id?: string } | { ok: false; error: string };

export type GraphClient = {
  /** 댓글 → 비공개 답장(DM). Meta private reply: 댓글 1개당 1회·7일 이내. */
  sendPrivateReply(input: { igUserId: string; commentId: string; text: string }): Promise<SendResult>;
  /** 인바운드 DM 에 대한 답장(24시간 표준 창 안에서만 온다). */
  sendDirectMessage(input: { igUserId: string; recipientId: string; text: string }): Promise<SendResult>;
  /** 댓글에 남기는 공개 답글. */
  replyToComment(input: { commentId: string; text: string }): Promise<SendResult>;
};

const GRAPH_BASE = "https://graph.instagram.com";

async function postGraph(
  fetchImpl: typeof fetch,
  token: string,
  path: string,
  body: Record<string, unknown>,
): Promise<SendResult> {
  try {
    const response = await fetchImpl(`${GRAPH_BASE}/${GRAPH_API_VERSION}/${path}`, {
      method: "POST",
      headers: {
        // 토큰은 헤더로만 보낸다 — URL 쿼리에 실으면 로그·오류 메시지에 남는다.
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const raw = await response.text();
    let parsed: unknown;
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = undefined;
    }
    const record = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
    if (!response.ok) {
      const message =
        (record?.error as { message?: unknown } | undefined)?.message ?? `HTTP ${response.status}`;
      return { ok: false, error: String(message).slice(0, 300) };
    }
    const id = typeof record?.id === "string" ? record.id : undefined;
    return { ok: true, id };
  } catch (err) {
    return { ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
  }
}

export function createGraphClient(token: string, fetchImpl: typeof fetch = fetch): GraphClient {
  return {
    sendPrivateReply: ({ igUserId, commentId, text }) =>
      postGraph(fetchImpl, token, `${igUserId}/messages`, {
        recipient: { comment_id: commentId },
        message: { text },
      }),
    sendDirectMessage: ({ igUserId, recipientId, text }) =>
      postGraph(fetchImpl, token, `${igUserId}/messages`, {
        recipient: { id: recipientId },
        message: { text },
      }),
    replyToComment: ({ commentId, text }) =>
      postGraph(fetchImpl, token, `${commentId}/replies`, { message: text }),
  };
}

export type ProcessDeps = {
  store: ReplyStore;
  /** 토큰이 없으면 null — 그때는 로그만 남기고 발송하지 않는다. */
  graph: GraphClient | null;
  env: InstagramEnv;
  now?: () => Date;
  log?: (message: string, detail?: Record<string, unknown>) => void;
};

export type ProcessSummary = { received: number; skipped: number; sent: number; failed: number };

export async function processInstagramWebhook(body: unknown, deps: ProcessDeps): Promise<ProcessSummary> {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((message, detail) => console.log(`[instagram] ${message}`, detail ?? ""));
  const summary: ProcessSummary = { received: 0, skipped: 0, sent: 0, failed: 0 };

  for (const task of collectTasks(body)) {
    summary.received += 1;

    if (task.isOwn) {
      summary.skipped += 1;
      log("건너뜀: 우리 계정이 쓴 내용", { event: task.eventKey });
      continue;
    }

    const recipientId = task.kind === "comment" ? task.fromId : task.senderId;
    if (!recipientId) {
      summary.skipped += 1;
      log("건너뜀: 보낸 사람 ID 없음", { event: task.eventKey });
      continue;
    }
    const recipientHash = hashRecipient(recipientId);
    // 수신거부는 발송 관문보다 먼저 판정한다 — 링크 DM 을 받은 직후에 오는 "그만"이
    // 24시간 쿨다운에 막혀 기록되지 않으면 그 사람에게 계속 DM 이 간다.
    const isStop = task.kind === "message" && isStopRequest(task.text);

    // 발송 전 관문 — 같은 이벤트 재처리 / 같은 사람 24시간 내 재발송 / 수신거부를 여기서 막는다.
    const claim = await deps.store.claim({
      eventKey: task.eventKey,
      kind: task.kind,
      recipientHash,
      now: now(),
      bypassCooldown: isStop,
    });
    if (claim !== "claimed") {
      summary.skipped += 1;
      log(`건너뜀: ${claim}`, { event: task.eventKey });
      continue;
    }

    const fail = async (detail: string) => {
      summary.skipped += 1;
      await deps.store.mark(task.eventKey, "skipped", detail);
      log(`건너뜀: ${detail}`, { event: task.eventKey });
    };

    // 수신거부는 토큰·시간대와 무관하게 기록한다(요청 자체는 언제나 존중).
    if (isStop) {
      await deps.store.optOut(recipientHash);
      if (!deps.graph) {
        await fail("INSTAGRAM_SYSTEM_USER_TOKEN 미설정 — 수신거부만 기록");
        continue;
      }
      const confirmation = await deps.graph.sendDirectMessage({
        igUserId: task.igUserId,
        recipientId,
        text: buildStopConfirmation(),
      });
      if (!confirmation.ok) {
        summary.failed += 1;
        await deps.store.mark(task.eventKey, "failed", confirmation.error);
        log("수신거부 확인 발송 실패", { event: task.eventKey, error: confirmation.error });
        continue;
      }
      summary.sent += 1;
      await deps.store.mark(task.eventKey, "sent", "stop_confirmation");
      log("수신거부 처리", { event: task.eventKey });
      continue;
    }

    if (!deps.env.linkHubUrl) {
      await fail("LINK_HUB_URL 미설정");
      continue;
    }
    if (!deps.graph) {
      await fail("INSTAGRAM_SYSTEM_USER_TOKEN 미설정");
      continue;
    }
    if (!isWithinSendWindow(now())) {
      // dossier §5.5 — 21:00~08:00(KST)에는 광고성 정보를 보내지 않는다. 다음 댓글·DM 때 다시 안내된다.
      await fail("발송 시간대(08:00~21:00 KST) 아님");
      continue;
    }
    const keyword = detectKeyword(task.text, deps.env.keywords);
    if (!keyword) {
      await fail("트리거 키워드 없음");
      continue;
    }

    if (task.kind === "comment") {
      // 1) 링크는 DM(비공개 답장)으로 보낸다 — 공개 댓글에는 홍보 링크를 달지 않는다.
      const dm = await deps.graph.sendPrivateReply({
        igUserId: task.igUserId,
        commentId: task.commentId,
        text: buildLinkMessage(deps.env.linkHubUrl),
      });
      if (!dm.ok) {
        // DM 이 실패했으면 "DM 보냈다"는 공개 답글도 남기지 않는다.
        summary.failed += 1;
        await deps.store.mark(task.eventKey, "failed", dm.error);
        log("비공개 답장 실패", { event: task.eventKey, error: dm.error });
        continue;
      }
      summary.sent += 1;
      await deps.store.mark(task.eventKey, "sent", `private_reply:${keyword}`);
      log("비공개 답장 발송", { event: task.eventKey, keyword });

      // 2) 공개 답글은 사용자가 요청이 처리됐음을 알 수 있게 남긴다. 실패해도 DM 은 이미 갔다.
      const publicReply = await deps.graph.replyToComment({
        commentId: task.commentId,
        text: buildCommentReply(task.username),
      });
      if (!publicReply.ok) log("공개 답글 실패(비공개 답장은 발송됨)", { event: task.eventKey, error: publicReply.error });
      continue;
    }

    const dm = await deps.graph.sendDirectMessage({
      igUserId: task.igUserId,
      recipientId,
      text: buildLinkMessage(deps.env.linkHubUrl),
    });
    if (!dm.ok) {
      summary.failed += 1;
      await deps.store.mark(task.eventKey, "failed", dm.error);
      log("DM 답장 실패", { event: task.eventKey, error: dm.error });
      continue;
    }
    summary.sent += 1;
    await deps.store.mark(task.eventKey, "sent", `dm:${keyword}`);
    log("DM 답장 발송", { event: task.eventKey, keyword });
  }

  return summary;
}

/** 라우트에서 쓰는 기본 의존성 — 환경변수에서 토큰·링크를 읽고 저장소를 고른다. */
export function createProcessDeps(env: NodeJS.ProcessEnv = process.env): ProcessDeps {
  const instagramEnv = readInstagramEnv(env);
  return {
    store: getInstagramReplyStore(),
    graph: instagramEnv.token ? createGraphClient(instagramEnv.token) : null,
    env: instagramEnv,
  };
}
