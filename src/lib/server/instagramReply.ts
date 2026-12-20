import {
  buildCommentReply,
  buildFollowGateButtonTemplate,
  buildFollowGateCompleteEventKey,
  buildLinkButtonTemplate,
  buildLinkButtonTitle,
  buildStopConfirmation,
  collectTasks,
  defaultFollowGateKeyword,
  detectKeyword,
  findAccountForIgUser,
  GRAPH_API_VERSION,
  hashRecipient,
  isFollowGateButtonText,
  isStopRequest,
  isWithinSendWindow,
  parseFollowGatePayload,
  readInstagramEnv,
  resolveAccountLink,
  resolveReplyMode,
  type ButtonTemplatePayload,
  type EnvRecord,
  type InstagramAccountConfig,
  type InstagramEnv,
  type ReplyMode,
} from "@/lib/server/instagramWebhook";
import { getInstagramReplyStore, type ReplyStore } from "@/lib/server/instagramReplyStore";

/**
 * Instagram 자동 안내 처리기 — 웹훅 본문을 받아 "정확히 한 번" 답한다.
 * 등록: 2026-12-17 피클 지시. 근거: dossier §2.2(동작 흐름) §2.4(권한↔기능).
 * 2026-12-18 확장: 계정별 설정 분기 + 2단계 팔로우 유도 DM(버튼 클릭 후 링크 발송).
 * 2026-12-20 개편: Quick Reply 대신 버튼 템플릿 카드(attachment.type="template")로
 *   1단계 postback "팔로우 확인" · 2단계 web_url "{topic} 바로가기" 를 보낸다.
 *
 * Graph API 호출부를 GraphClient 로 분리해 두어, 단위 테스트에서 네트워크 없이
 * "무엇을 어떤 순서로 보냈는지"를 볼 수 있다.
 */

export type SendResult = { ok: true; id?: string } | { ok: false; error: string };

export type GraphClient = {
  /** 댓글 → 비공개 답장(DM). Meta private reply: 댓글 1개당 1회·7일 이내. */
  sendPrivateReply(input: {
    igUserId: string;
    commentId: string;
    text?: string;
    template?: ButtonTemplatePayload;
  }): Promise<SendResult>;
  /** 인바운드 DM 에 대한 답장(24시간 표준 창 안에서만 온다). */
  sendDirectMessage(input: {
    igUserId: string;
    recipientId: string;
    text?: string;
    template?: ButtonTemplatePayload;
  }): Promise<SendResult>;
  /** 댓글에 남기는 공개 답글. */
  replyToComment(input: { commentId: string; text: string }): Promise<SendResult>;
};

// Tradule Auto DM 앱은 Meta "Instagram API with Unified Login" 방식이다 — API 호스트는
// graph.facebook.com 이고, 토큰은 Business Integration System User Access Token(SUAT).
// 구 Instagram Login(graph.instagram.com / instagram_business_*)은 이 앱에서 쓸 수 없다.
const GRAPH_BASE = "https://graph.facebook.com";

/**
 * Instagram 메시지 본문 — 버튼 템플릿 카드(attachment.type="template", template_type="button")
 * 또는 일반 텍스트. 버튼 템플릿은 모바일 인스타 앱에서만 렌더된다(Meta 문서).
 */
function buildMessagePayload(input: { text?: string; template?: ButtonTemplatePayload }): Record<string, unknown> {
  if (input.template) {
    return {
      attachment: {
        type: "template",
        payload: input.template,
      },
    };
  }
  return { text: input.text ?? "" };
}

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
    sendPrivateReply: ({ igUserId, commentId, text, template }) =>
      postGraph(fetchImpl, token, `${igUserId}/messages`, {
        recipient: { comment_id: commentId },
        message: buildMessagePayload({ text, template }),
      }),
    sendDirectMessage: ({ igUserId, recipientId, text, template }) =>
      postGraph(fetchImpl, token, `${igUserId}/messages`, {
        recipient: { id: recipientId },
        message: buildMessagePayload({ text, template }),
      }),
    replyToComment: ({ commentId, text }) =>
      postGraph(fetchImpl, token, `${commentId}/replies`, { message: text }),
  };
}

export type ProcessDeps = {
  store: ReplyStore;
  /** 기본 GraphClient(기본 토큰). 계정별 토큰이 따로 있으면 accountGraphs 가 우선한다. */
  graph: GraphClient | null;
  /** 계정 key → 그 계정 전용 GraphClient. 없으면 graph 를 쓴다. */
  accountGraphs?: Record<string, GraphClient | null>;
  env: InstagramEnv;
  now?: () => Date;
  log?: (message: string, detail?: Record<string, unknown>) => void;
};

export type ProcessSummary = { received: number; skipped: number; sent: number; failed: number };

function resolveGraph(deps: ProcessDeps, account: InstagramAccountConfig): GraphClient | null {
  if (deps.accountGraphs && Object.prototype.hasOwnProperty.call(deps.accountGraphs, account.key)) {
    return deps.accountGraphs[account.key] ?? null;
  }
  return deps.graph;
}

export async function processInstagramWebhook(body: unknown, deps: ProcessDeps): Promise<ProcessSummary> {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((message, detail) => console.log(`[instagram] ${message}`, detail ?? ""));
  const summary: ProcessSummary = { received: 0, skipped: 0, sent: 0, failed: 0 };

  for (const task of collectTasks(body)) {
    summary.received += 1;

    const skip = (reason: string, extra?: Record<string, unknown>) => {
      summary.skipped += 1;
      log(`건너뜀: ${reason}`, { event: task.eventKey, ...extra });
    };

    if (task.isOwn) {
      skip("우리 계정이 쓴 내용");
      continue;
    }

    // 웹훅 entry.id 로 어느 계정(@k.secret.sauce / @tradule.official)인지 고른다.
    const account = findAccountForIgUser(deps.env, task.igUserId);
    if (!account) {
      skip("설정 없는 Instagram 계정", { igUserId: task.igUserId });
      continue;
    }

    const recipientId = task.kind === "comment" ? task.fromId : task.senderId;
    if (!recipientId) {
      skip("보낸 사람 ID 없음");
      continue;
    }
    const recipientHash = hashRecipient(recipientId);
    const graph = resolveGraph(deps, account);

    // 수신거부는 발송 관문보다 먼저 판정한다 — 링크 DM 을 받은 직후에 오는 "그만"이
    // 24시간 쿨다운에 막혀 기록되지 않으면 그 사람에게 계속 DM 이 간다.
    const isStop = task.kind === "message" && isStopRequest(task.text);
    if (isStop) {
      const claim = await deps.store.claim({
        eventKey: task.eventKey,
        kind: task.kind,
        recipientHash,
        now: now(),
        bypassCooldown: true,
      });
      if (claim !== "claimed") {
        skip(claim);
        continue;
      }
      // 수신거부는 토큰·시간대와 무관하게 기록한다(요청 자체는 언제나 존중).
      await deps.store.optOut(recipientHash);
      if (!graph) {
        summary.skipped += 1;
        await deps.store.mark(task.eventKey, "skipped", "INSTAGRAM_SYSTEM_USER_TOKEN 미설정 — 수신거부만 기록");
        log("건너뜀: 계정 토큰 미설정 — 수신거부만 기록", { event: task.eventKey });
        continue;
      }
      const confirmation = await graph.sendDirectMessage({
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

    // 이번 이벤트가 무엇을 해야 하는지 먼저 정한다.
    // - instant: 키워드 댓글·DM → 바로 링크 DM
    // - follow_gate_prompt: 1단계 — 팔로우 후 버튼을 누르라는 안내 DM + Quick Reply
    // - follow_gate_complete: 2단계 — 버튼 클릭(postback/quick_reply) → 실제 링크 DM
    let intent: "instant" | "follow_gate_prompt" | "follow_gate_complete";
    let keyword: string | undefined;

    if (task.kind === "comment") {
      keyword = detectKeyword(task.text, account.keywords);
      if (!keyword) {
        skip("트리거 키워드 없음");
        continue;
      }
      intent = resolveReplyMode(account, keyword) === "follow_gate" ? "follow_gate_prompt" : "instant";
    } else if (task.kind === "postback") {
      keyword = parseFollowGatePayload(task.payload);
      if (!keyword) {
        skip("처리할 수 없는 포스트백");
        continue;
      }
      intent = "follow_gate_complete";
    } else {
      const fromButton = parseFollowGatePayload(task.quickReplyPayload);
      if (fromButton) {
        keyword = fromButton;
        intent = "follow_gate_complete";
      } else {
        keyword = detectKeyword(task.text, account.keywords);
        if (keyword) {
          intent = resolveReplyMode(account, keyword) === "follow_gate" ? "follow_gate_prompt" : "instant";
        } else {
          // 버튼 템플릿의 postback 클릭이 payload 없이 버튼 제목만 일반 메시지로 오는
          // 경우(인스타그램 웹) — 제목이 계정의 팔로우 확인 버튼 문구와 같으면 2단계로 본다.
          const fallbackKeyword = isFollowGateButtonText(task.text, account)
            ? defaultFollowGateKeyword(account)
            : undefined;
          if (!fallbackKeyword) {
            skip("트리거 키워드 없음");
            continue;
          }
          keyword = fallbackKeyword;
          intent = "follow_gate_complete";
        }
      }
    }

    const mode: ReplyMode = intent === "instant" ? "instant" : "follow_gate";
    const link = resolveAccountLink(account, keyword);
    if (!link) {
      skip(intent === "follow_gate_prompt" ? "LINK_HUB_URL 미설정" : "링크 미설정");
      continue;
    }
    if (!graph) {
      skip("INSTAGRAM_SYSTEM_USER_TOKEN 미설정(또는 계정 토큰 미설정)", { account: account.key });
      continue;
    }
    if (!isWithinSendWindow(now())) {
      // dossier §5.5 — 21:00~08:00(KST)에는 광고성 정보를 보내지 않는다. 다음 요청 때 다시 안내된다.
      skip("발송 시간대(08:00~21:00 KST) 아님");
      continue;
    }

    // 2단계 버튼 클릭은 같은 사람이 같은 날 같은 키워드로 여러 번 눌러도 한 번만 보낸다.
    // 그리고 1단계 안내 DM 이 방금 나가 'sent' 기록이 있어도(24시간 쿨다운) 2단계는 막히면 안 된다.
    const eventKey =
      intent === "follow_gate_complete" && keyword
        ? buildFollowGateCompleteEventKey(account.key, recipientHash, keyword, now())
        : task.eventKey;
    const claim = await deps.store.claim({
      eventKey,
      kind: task.kind,
      recipientHash,
      now: now(),
      bypassCooldown: intent === "follow_gate_complete",
    });
    if (claim !== "claimed") {
      skip(claim);
      continue;
    }

    const markSent = (detail: string) => deps.store.mark(eventKey, "sent", detail);
    const markFailed = async (detail: string) => {
      summary.failed += 1;
      await deps.store.mark(eventKey, "failed", detail);
    };
    const linkTemplate = buildLinkButtonTemplate(link.url, {
      affiliate: link.affiliate,
      affiliateDisclosure: account.affiliateDisclosure,
      buttonTitle: buildLinkButtonTitle(account),
    });

    if (task.kind === "comment") {
      // 1) 댓글 답장은 항상 DM(비공개 답장)으로 — 공개 댓글에는 홍보 링크를 달지 않는다.
      if (intent === "follow_gate_prompt") {
        const dm = await graph.sendPrivateReply({
          igUserId: task.igUserId,
          commentId: task.commentId,
          template: buildFollowGateButtonTemplate(keyword ?? "", account.followButtonLabel),
        });
        if (!dm.ok) {
          // DM 이 실패했으면 "DM 보냈다"는 공개 답글도 남기지 않는다.
          await markFailed(dm.error);
          log("1단계 팔로우 안내 발송 실패", { event: task.eventKey, error: dm.error });
          continue;
        }
        summary.sent += 1;
        await markSent(`follow_gate_prompt:${keyword}`);
        log("1단계 팔로우 안내 발송", { event: task.eventKey, keyword, account: account.key });

        const publicReply = await graph.replyToComment({
          commentId: task.commentId,
          text: buildCommentReply(task.username, "follow_gate"),
        });
        if (!publicReply.ok) log("공개 답글 실패(비공개 답장은 발송됨)", { event: task.eventKey, error: publicReply.error });
        continue;
      }

      const dm = await graph.sendPrivateReply({
        igUserId: task.igUserId,
        commentId: task.commentId,
        template: linkTemplate,
      });
      if (!dm.ok) {
        // DM 이 실패했으면 "DM 보냈다"는 공개 답글도 남기지 않는다.
        await markFailed(dm.error);
        log("비공개 답장 실패", { event: task.eventKey, error: dm.error });
        continue;
      }
      summary.sent += 1;
      await markSent(`private_reply:${keyword}`);
      log("비공개 답장 발송", { event: task.eventKey, keyword, account: account.key });

      // 2) 공개 답글은 사용자가 요청이 처리됐음을 알 수 있게 남긴다. 실패해도 DM 은 이미 갔다.
      const publicReply = await graph.replyToComment({
        commentId: task.commentId,
        text: buildCommentReply(task.username, mode),
      });
      if (!publicReply.ok) log("공개 답글 실패(비공개 답장은 발송됨)", { event: task.eventKey, error: publicReply.error });
      continue;
    }

    if (intent === "follow_gate_prompt") {
      // 인바운드 DM 으로 키워드를 보낸 경우에도 같은 1단계 버튼 안내를 보낸다.
      const dm = await graph.sendDirectMessage({
        igUserId: task.igUserId,
        recipientId,
        template: buildFollowGateButtonTemplate(keyword ?? "", account.followButtonLabel),
      });
      if (!dm.ok) {
        await markFailed(dm.error);
        log("1단계 팔로우 안내 DM 실패", { event: task.eventKey, error: dm.error });
        continue;
      }
      summary.sent += 1;
      await markSent(`follow_gate_prompt:${keyword}`);
      log("1단계 팔로우 안내 DM 발송", { event: task.eventKey, keyword, account: account.key });
      continue;
    }

    if (intent === "follow_gate_complete") {
      // 2단계 — 버튼 클릭에 대한 응답으로 실제 링크 버튼 카드(+ 대가성 안내) DM 발송.
      const dm = await graph.sendDirectMessage({
        igUserId: task.igUserId,
        recipientId,
        template: linkTemplate,
      });
      if (!dm.ok) {
        await markFailed(dm.error);
        log("2단계 링크 DM 실패", { event: task.eventKey, error: dm.error });
        continue;
      }
      summary.sent += 1;
      await markSent(`follow_gate_complete:${keyword}`);
      log("2단계 링크 DM 발송", { event: task.eventKey, keyword, account: account.key });
      continue;
    }

    const dm = await graph.sendDirectMessage({
      igUserId: task.igUserId,
      recipientId,
      template: linkTemplate,
    });
    if (!dm.ok) {
      await markFailed(dm.error);
      log("DM 답장 실패", { event: task.eventKey, error: dm.error });
      continue;
    }
    summary.sent += 1;
    await markSent(`dm:${keyword}`);
    log("DM 답장 발송", { event: task.eventKey, keyword, account: account.key });
  }

  return summary;
}

/** 라우트에서 쓰는 기본 의존성 — 환경변수에서 계정·토큰·링크를 읽고 저장소를 고른다. */
export function createProcessDeps(env: EnvRecord = process.env): ProcessDeps {
  const instagramEnv = readInstagramEnv(env);
  const defaultGraph = instagramEnv.token ? createGraphClient(instagramEnv.token) : null;
  const accountGraphs: Record<string, GraphClient | null> = {};
  for (const account of instagramEnv.accounts) {
    if (!account.token) {
      accountGraphs[account.key] = null;
    } else if (account.token === instagramEnv.token && defaultGraph) {
      accountGraphs[account.key] = defaultGraph;
    } else {
      accountGraphs[account.key] = createGraphClient(account.token);
    }
  }
  return {
    store: getInstagramReplyStore(),
    graph: defaultGraph,
    accountGraphs,
    env: instagramEnv,
  };
}
