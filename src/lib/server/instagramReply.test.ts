import { describe, expect, it } from "vitest";
import { createMemoryReplyStore } from "./instagramReplyStore";
import {
  createGraphClient,
  processInstagramWebhook,
  type GraphClient,
  type SendResult,
} from "./instagramReply";
import {
  buildFollowGateCompleteEventKey,
  buildFollowGatePayload,
  hashRecipient,
  type ButtonTemplatePayload,
  type InstagramAccountConfig,
  type InstagramEnv,
} from "./instagramWebhook";

// 2026-12-17 피클 지시 "Meta 자동 DM 웹훅" — 발송 흐름 검증.
// 2026-12-18 확장: 다중 계정 분기 + 2단계 팔로우 유도 DM(댓글 → 버튼 안내 → 클릭 → 링크).
// 2026-12-20 개편: Quick Reply → 버튼 템플릿 카드(postback "팔로우 확인", web_url "… 바로가기").
// 실제 계정에 DM 이 나가는 코드라, "보내야 할 때 한 번만 보내고 / 보내면 안 될 때는
// 아무것도 보내지 않는다"를 네트워크 없이 확인한다(GraphClient 를 가짜로 갈아찍움).

type OutgoingTemplate = ButtonTemplatePayload;
const templateOf = (input: Record<string, unknown>): OutgoingTemplate => {
  const template = input.template as OutgoingTemplate | undefined;
  if (!template) throw new Error("버튼 템플릿이 없습니다");
  return template;
};

const IG_ID = "17841400000000000";
const TRA_IG_ID = "17841400000000001";
const NOON_KST = new Date("2026-12-17T03:00:00Z"); // 12:00 KST — 발송 시간대 안

type Call = { method: keyof GraphClient; input: Record<string, unknown> };

function fakeGraph(result: SendResult = { ok: true, id: "m-1" }) {
  const calls: Call[] = [];
  const record =
    (method: keyof GraphClient) =>
    async (input: Record<string, unknown>): Promise<SendResult> => {
      calls.push({ method, input });
      return result;
    };
  const client: GraphClient = {
    sendPrivateReply: record("sendPrivateReply") as GraphClient["sendPrivateReply"],
    sendDirectMessage: record("sendDirectMessage") as GraphClient["sendDirectMessage"],
    replyToComment: record("replyToComment") as GraphClient["replyToComment"],
  };
  return { client, calls };
}

const INSTANT_ACCOUNT: InstagramAccountConfig = {
  key: "k_secret_sauce",
  igUserId: IG_ID,
  username: "k.secret.sauce",
  linkHubUrl: "https://k-secret-sauce.pages.dev/",
  keywords: ["레시피", "정보", "링크"],
  replyMode: "instant",
  topic: "레시피·재료",
  followButtonLabel: "팔로우 완료! 링크 받기",
  affiliate: true,
  affiliateDisclosure: "이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.",
};

const FOLLOW_GATE_ACCOUNT: InstagramAccountConfig = {
  ...INSTANT_ACCOUNT,
  replyMode: "follow_gate",
};

const TRA_ACCOUNT: InstagramAccountConfig = {
  key: "tradule_official",
  igUserId: TRA_IG_ID,
  username: "tradule.official",
  linkHubUrl: "https://www.tradule.co.kr/",
  keywords: ["정보", "링크"],
  replyMode: "instant",
  affiliate: false,
};

const commentBody = (over: Record<string, unknown> = {}, igId = IG_ID) => ({
  object: "instagram",
  entry: [
    {
      id: igId,
      changes: [
        {
          field: "comments",
          value: {
            id: "comment-1",
            text: "레시피 알려주세요!",
            from: { id: "999", username: "foodlover" },
            media: { id: "media-1" },
            ...over,
          },
        },
      ],
    },
  ],
});

const dmBody = (mid: string, text: string, isEcho = false, igId = IG_ID) => ({
  object: "instagram",
  entry: [
    {
      id: igId,
      messaging: [
        {
          sender: { id: "999" },
          recipient: { id: igId },
          timestamp: NOON_KST.getTime(),
          message: { mid, text, ...(isEcho ? { is_echo: true } : {}) },
        },
      ],
    },
  ],
});

const quickReplyBody = (mid: string, payload: string, igId = IG_ID) => ({
  object: "instagram",
  entry: [
    {
      id: igId,
      messaging: [
        {
          sender: { id: "999" },
          recipient: { id: igId },
          timestamp: NOON_KST.getTime(),
          message: { mid, text: "팔로우 완료! 링크 받기", quick_reply: { payload } },
        },
      ],
    },
  ],
});

const postbackBody = (
  payload: string,
  opts: { igId?: string; timestamp?: number; mid?: string } = {},
) => ({
  object: "instagram",
  entry: [
    {
      id: opts.igId ?? IG_ID,
      messaging: [
        {
          sender: { id: "999" },
          recipient: { id: opts.igId ?? IG_ID },
          timestamp: opts.timestamp ?? NOON_KST.getTime(),
          postback: {
            title: "팔로우 완료! 링크 받기",
            payload,
            ...(opts.mid ? { mid: opts.mid } : {}),
          },
        },
      ],
    },
  ],
});

const baseEnv = (account: InstagramAccountConfig = INSTANT_ACCOUNT): InstagramEnv => ({
  token: "token",
  linkHubUrl: account.linkHubUrl,
  keywords: account.keywords,
  accounts: [account],
});

const deps = (
  graph: GraphClient | null,
  over: Partial<Parameters<typeof processInstagramWebhook>[1]> = {},
) => ({
  store: createMemoryReplyStore(),
  graph,
  env: baseEnv(),
  now: () => NOON_KST,
  log: () => {},
  ...over,
});

describe("댓글 → 비공개 답장 + 공개 답글 (즉시 모드)", () => {
  it("키워드 댓글이면 DM 으로 링크를 보내고, 공개 답글에는 링크를 넣지 않는다", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(commentBody(), deps(client));

    expect(summary).toMatchObject({ received: 1, sent: 1, failed: 0, skipped: 0 });
    expect(calls.map((call) => call.method)).toEqual(["sendPrivateReply", "replyToComment"]);
    expect(calls[0].input).toMatchObject({ igUserId: IG_ID, commentId: "comment-1" });
    // 버튼 템플릿 카드 — 본문에는 링크 주소 없이 버튼(web_url)이 링크를 연다.
    const card = templateOf(calls[0].input);
    expect(card.template_type).toBe("button");
    expect(card.text).toContain("자동");
    expect(card.text).toContain("아래 버튼을 눌러");
    expect(card.text).not.toContain("http");
    expect(card.buttons).toEqual([
      { type: "web_url", title: "레시피·재료 바로가기", url: "https://k-secret-sauce.pages.dev/" },
    ]);
    expect(calls[1].input.text).not.toContain("http");
    expect(calls[1].input.text).toContain("@foodlover");
  });

  it("같은 댓글이 다시 오면(재시도) 아무것도 보내지 않는다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    await processInstagramWebhook(commentBody(), deps(client, { store }));
    const summary = await processInstagramWebhook(commentBody(), deps(client, { store }));

    expect(calls).toHaveLength(2); // 첫 처리분만
    expect(summary.skipped).toBe(1);
    expect(summary.sent).toBe(0);
  });

  it("같은 사람이 24시간 안에 다른 댓글로 또 요청하면 DM 을 두 번 보내지 않는다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    await processInstagramWebhook(commentBody(), deps(client, { store }));
    const summary = await processInstagramWebhook(commentBody({ id: "comment-2" }), deps(client, { store }));

    expect(calls).toHaveLength(2);
    expect(summary.skipped).toBe(1);
  });

  it("우리 계정이 단 댓글에는 답하지 않는다(무한 루프 방지)", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(
      commentBody({ from: { id: IG_ID, username: "tradule.official" } }),
      deps(client),
    );
    expect(calls).toHaveLength(0);
    expect(summary.skipped).toBe(1);
  });

  it("키워드가 없는 댓글은 건너뛴다", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(commentBody({ text: "맛있어 보여요" }), deps(client));
    expect(calls).toHaveLength(0);
    expect(summary.skipped).toBe(1);
  });

  it("비공개 답장이 실패하면 'DM 보냈다'는 공개 답글도 남기지 않는다", async () => {
    const { client, calls } = fakeGraph({ ok: false, error: "(#200) 접근 불가" });
    const summary = await processInstagramWebhook(commentBody(), deps(client));
    expect(calls.map((call) => call.method)).toEqual(["sendPrivateReply"]);
    expect(summary.failed).toBe(1);
  });

  it("공개 답글만 실패해도 DM 은 이미 갔으므로 sent 로 남는다", async () => {
    const calls: string[] = [];
    const client: GraphClient = {
      sendPrivateReply: async () => ({ ok: true, id: "m-1" }),
      sendDirectMessage: async () => ({ ok: true, id: "m-2" }),
      replyToComment: async () => {
        calls.push("reply");
        return { ok: false, error: "HTTP 500" };
      },
    };
    const summary = await processInstagramWebhook(commentBody(), deps(client));
    expect(calls).toEqual(["reply"]);
    expect(summary.sent).toBe(1);
    expect(summary.failed).toBe(0);
  });
});

describe("인바운드 DM → 링크 답장", () => {
  it("키워드 DM 에 한 번 답한다", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(dmBody("mid-1", "링크 주세요"), deps(client));
    expect(summary.sent).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("sendDirectMessage");
    expect(calls[0].input).toMatchObject({ igUserId: IG_ID, recipientId: "999" });
    const card = templateOf(calls[0].input);
    expect(card.buttons).toEqual([
      { type: "web_url", title: "레시피·재료 바로가기", url: "https://k-secret-sauce.pages.dev/" },
    ]);
    expect(card.text).toContain("쿠팡 파트너스");
  });

  it("우리가 보낸 메시지(is_echo)는 무시한다", async () => {
    const { client, calls } = fakeGraph();
    await processInstagramWebhook(dmBody("mid-9", "레시피", true), deps(client));
    expect(calls).toHaveLength(0);
  });

  it("'그만' DM 이면 수신거부를 기록하고 확인 한 번만 보낸다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    await processInstagramWebhook(dmBody("mid-stop", "그만"), deps(client, { store }));
    expect(calls).toHaveLength(1);
    expect(calls[0].input.text).toContain("멈췄");

    // 이후 같은 사람이 키워드를 다시 보내도 응답하지 않는다.
    const after = await processInstagramWebhook(dmBody("mid-2", "레시피 주세요"), deps(client, { store }));
    expect(calls).toHaveLength(1);
    expect(after.sent).toBe(0);
    expect(after.skipped).toBe(1);
  });

  it("링크 DM 을 받은 직후 '그만' → 24시간 쿨다운에 막히지 않고 수신거부가 기록된다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();

    // 1) 링크 요청 → DM 발송(같은 사람에게 status='sent' 기록이 생긴다).
    const first = await processInstagramWebhook(dmBody("mid-link", "링크 주세요"), deps(client, { store }));
    expect(first.sent).toBe(1);
    expect(calls).toHaveLength(1);

    // 2) 같은 날 바로 "그만" — 쿨다운에 걸려 스킵되면 이 사람은 이후로도 DM 을 계속 받는다.
    const stop = await processInstagramWebhook(dmBody("mid-stop", "그만"), deps(client, { store }));
    expect(stop.sent).toBe(1);
    expect(stop.skipped).toBe(0);
    expect(calls.map((call) => call.method)).toEqual(["sendDirectMessage", "sendDirectMessage"]);
    expect(calls[1].input.text).toContain("멈췄");

    // 3) 다음 날 다시 요청해도(쿨다운이 지나도) 아무것도 보내지 않는다.
    const nextDay = new Date(NOON_KST.getTime() + 25 * 60 * 60 * 1000);
    const again = await processInstagramWebhook(
      dmBody("mid-link-2", "링크 주세요"),
      deps(client, { store, now: () => nextDay }),
    );
    expect(again.sent).toBe(0);
    expect(again.skipped).toBe(1);
    expect(calls).toHaveLength(2);
  });

  it("쿨다운 중이어도 수신거부는 기록되고, 같은 사람의 댓글 요청도 이후 전부 스킵된다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();

    await processInstagramWebhook(commentBody(), deps(client, { store })); // 댓글 → 쿨다운 시작
    const stop = await processInstagramWebhook(dmBody("mid-stop", "그만"), deps(client, { store }));
    expect(stop.sent).toBe(1);

    const later = new Date(NOON_KST.getTime() + 48 * 60 * 60 * 1000);
    const comment = await processInstagramWebhook(
      commentBody({ id: "comment-9" }),
      deps(client, { store, now: () => later }),
    );
    expect(comment.sent).toBe(0);
    expect(comment.skipped).toBe(1);
    // 댓글 DM + 수신거부 확인, 그뒤로는 아무것도 안 나간다.
    expect(calls.map((call) => call.method)).toEqual(["sendPrivateReply", "replyToComment", "sendDirectMessage"]);
  });
});

describe("2단계 팔로우 유도 DM — 댓글 트리거 → 버튼 클릭 → 링크", () => {
  const fgDeps = (
    graph: GraphClient | null,
    over: Partial<Parameters<typeof processInstagramWebhook>[1]> = {},
  ) => deps(graph, { env: baseEnv(FOLLOW_GATE_ACCOUNT), ...over });

  it("1단계: 키워드 댓글 → 링크 없이 팔로우 확인 버튼 템플릿 카드(postback)", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(commentBody(), fgDeps(client));

    expect(summary).toMatchObject({ received: 1, sent: 1, failed: 0, skipped: 0 });
    expect(calls.map((call) => call.method)).toEqual(["sendPrivateReply", "replyToComment"]);
    expect(calls[0].input).toMatchObject({ igUserId: IG_ID, commentId: "comment-1" });
    const card = templateOf(calls[0].input);
    expect(card.template_type).toBe("button");
    expect(card.text).toContain(
      "아래 버튼을 눌러 팔로우 여부를 확인해주세요. 확인 후 요청하신 정보를 보내드릴게요.",
    );
    expect(card.text).not.toContain("http"); // 1단계에서는 링크를 주지 않는다
    expect(card.text).not.toContain("k-secret-sauce.pages.dev");
    expect(card.buttons).toEqual([
      { type: "postback", title: "팔로우 완료! 링크 받기", payload: buildFollowGatePayload("레시피") },
    ]);
    expect(calls[0].input.quickReplies).toBeUndefined();
    expect(calls[1].input.text).toContain("@foodlover");
    expect(calls[1].input.text).toContain("버튼");
    expect(calls[1].input.text).not.toContain("http");
  });

  it("2단계: postback 버튼 클릭 → 실제 링크 + 대가성 안내 DM (24시간 쿨다운에 막히지 않는다)", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    const payload = buildFollowGatePayload("레시피");

    // 1단계 — 댓글 → 버튼 안내 DM
    await processInstagramWebhook(commentBody(), fgDeps(client, { store }));
    expect(calls).toHaveLength(2);

    // 2단계 — 같은 사람이 바로 버튼 클릭(1단계 'sent' 기록이 있어도 통과해야 한다)
    const summary = await processInstagramWebhook(postbackBody(payload), fgDeps(client, { store }));
    expect(summary).toMatchObject({ received: 1, sent: 1, failed: 0, skipped: 0 });
    expect(calls).toHaveLength(3);
    expect(calls[2].method).toBe("sendDirectMessage");
    expect(calls[2].input).toMatchObject({ igUserId: IG_ID, recipientId: "999" });
    const card = templateOf(calls[2].input);
    expect(card.buttons).toEqual([
      { type: "web_url", title: "레시피·재료 바로가기", url: "https://k-secret-sauce.pages.dev/" },
    ]);
    expect(card.text).toContain("자동");
    expect(card.text).toContain("요청하신 링크예요");
    expect(card.text).not.toContain("https://"); // 링크 주소는 버튼이 연다
    expect(card.text).toContain("쿠팡 파트너스"); // 대가성 안내
    expect(card.text).toContain("이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.");
    expect(card.text).not.toContain("포함될 수 있어요");
    expect(card.text.indexOf("제공받습니다")).toBeLessThan(card.text.indexOf("아래 버튼을 눌러"));
    expect(card.text).toContain("그만");
  });

  it("2단계: Quick Reply 클릭(message.quick_reply)도 같은 최종 링크 DM 을 보낸다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    const payload = buildFollowGatePayload("레시피");

    await processInstagramWebhook(commentBody(), fgDeps(client, { store }));
    const summary = await processInstagramWebhook(quickReplyBody("mid-qr-1", payload), fgDeps(client, { store }));

    expect(summary.sent).toBe(1);
    expect(calls).toHaveLength(3);
    expect(calls[2].method).toBe("sendDirectMessage");
    const card = templateOf(calls[2].input);
    expect(card.buttons).toEqual([
      { type: "web_url", title: "레시피·재료 바로가기", url: "https://k-secret-sauce.pages.dev/" },
    ]);
    expect(card.text).toContain("쿠팡 파트너스");
  });

  it("버튼을 여러 번 눌러도 같은 날에는 링크 DM 을 한 번만 보낸다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    const payload = buildFollowGatePayload("레시피");

    await processInstagramWebhook(commentBody(), fgDeps(client, { store }));
    const first = await processInstagramWebhook(
      postbackBody(payload, { timestamp: NOON_KST.getTime(), mid: "pb-1" }),
      fgDeps(client, { store }),
    );
    const second = await processInstagramWebhook(
      postbackBody(payload, { timestamp: NOON_KST.getTime() + 1000, mid: "pb-2" }),
      fgDeps(client, { store }),
    );
    const third = await processInstagramWebhook(
      quickReplyBody("mid-qr-2", payload),
      fgDeps(client, { store }),
    );

    expect(first.sent).toBe(1);
    expect(second.sent).toBe(0);
    expect(second.skipped).toBe(1);
    expect(third.sent).toBe(0);
    expect(calls.filter((call) => call.method === "sendDirectMessage")).toHaveLength(1);
  });

  it("다음 날 다시 댓글 → 버튼을 누르면 다시 한 번 링크를 보낸다(날짜가 바뀌면 새 이벤트)", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    const payload = buildFollowGatePayload("레시피");
    const nextDay = new Date(NOON_KST.getTime() + 25 * 60 * 60 * 1000);

    await processInstagramWebhook(commentBody(), fgDeps(client, { store }));
    await processInstagramWebhook(postbackBody(payload), fgDeps(client, { store }));

    const nextComment = await processInstagramWebhook(
      commentBody({ id: "comment-next-day" }),
      fgDeps(client, { store, now: () => nextDay }),
    );
    const nextClick = await processInstagramWebhook(
      postbackBody(payload, { timestamp: nextDay.getTime() }),
      fgDeps(client, { store, now: () => nextDay }),
    );

    expect(nextComment.sent).toBe(1);
    expect(nextClick.sent).toBe(1);
    expect(calls.filter((call) => call.method === "sendDirectMessage")).toHaveLength(2);
    expect(buildFollowGateCompleteEventKey("k_secret_sauce", hashRecipient("999"), "레시피", nextDay)).not.toBe(
      buildFollowGateCompleteEventKey("k_secret_sauce", hashRecipient("999"), "레시피", NOON_KST),
    );
  });

  it("수신거부한 사람이 버튼을 눌러도 링크를 보내지 않는다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    await processInstagramWebhook(dmBody("mid-stop", "그만"), fgDeps(client, { store }));
    const before = calls.length;

    const summary = await processInstagramWebhook(
      postbackBody(buildFollowGatePayload("레시피")),
      fgDeps(client, { store }),
    );
    expect(summary.sent).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(calls).toHaveLength(before);
  });

  it("follow_gate 계정에 키워드 DM 을 보내면 같은 1단계 버튼 카드를 DM 으로 보낸다", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(dmBody("mid-dm-keyword", "레시피 주세요"), fgDeps(client));
    expect(summary.sent).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("sendDirectMessage");
    const card = templateOf(calls[0].input);
    expect(card.text).toContain("아래 버튼을 눌러 팔로우 여부를 확인해주세요");
    expect(card.buttons).toEqual([
      { type: "postback", title: "팔로우 완료! 링크 받기", payload: buildFollowGatePayload("레시피") },
    ]);
  });

  it("Unified Login 형식 — changes[field=messaging_postbacks] 웹훅으로도 2단계 링크 버튼 카드를 보낸다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    await processInstagramWebhook(commentBody(), fgDeps(client, { store }));

    const changesPostback = {
      object: "instagram",
      entry: [
        {
          id: IG_ID,
          changes: [
            {
              field: "messaging_postbacks",
              value: {
                sender: { id: "999" },
                recipient: { id: IG_ID },
                timestamp: NOON_KST.getTime(),
                postback: { mid: "pb-changes-1", title: "팔로우 완료! 링크 받기", payload: buildFollowGatePayload("레시피") },
              },
            },
          ],
        },
      ],
    };
    const summary = await processInstagramWebhook(changesPostback, fgDeps(client, { store }));
    expect(summary).toMatchObject({ received: 1, sent: 1, failed: 0, skipped: 0 });
    expect(calls).toHaveLength(3);
    const card = templateOf(calls[2].input);
    expect(card.buttons).toEqual([
      { type: "web_url", title: "레시피·재료 바로가기", url: "https://k-secret-sauce.pages.dev/" },
    ]);
  });

  it("버튼 클릭이 payload 없이 버튼 제목 메시지로 와도 2단계 링크 버튼 카드를 보낸다 (인스타그램 웹)", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    const account: InstagramAccountConfig = { ...FOLLOW_GATE_ACCOUNT, followButtonLabel: "팔로우 확인" };
    await processInstagramWebhook(commentBody(), deps(client, { store, env: baseEnv(account) }));

    const summary = await processInstagramWebhook(
      dmBody("mid-fg-button-text", "팔로우 확인"),
      deps(client, { store, env: baseEnv(account) }),
    );
    expect(summary).toMatchObject({ received: 1, sent: 1, failed: 0, skipped: 0 });
    expect(calls).toHaveLength(3);
    expect(calls[2].method).toBe("sendDirectMessage");
    const card = templateOf(calls[2].input);
    expect(card.buttons).toEqual([
      { type: "web_url", title: "레시피·재료 바로가기", url: "https://k-secret-sauce.pages.dev/" },
    ]);
  });

  it("처리할 수 없는 postback payload 는 무시한다", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(postbackBody("unknown:payload"), fgDeps(client));
    expect(summary.sent).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(calls).toHaveLength(0);
  });
});

describe("다중 계정 분기 (@k.secret.sauce / @tradule.official)", () => {
  const multiEnv: InstagramEnv = {
    token: "default-token",
    linkHubUrl: "https://k-secret-sauce.pages.dev/",
    keywords: ["레시피", "정보", "링크"],
    accounts: [
      { ...FOLLOW_GATE_ACCOUNT, keywordLinks: { 레시피: { url: "https://k-secret-sauce.pages.dev/ep3", affiliate: true } } },
      TRA_ACCOUNT,
    ],
  };

  it("entry.id 로 계정을 갈라 각 계정의 링크·키워드·모드를 쓴다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();

    // @k.secret.sauce — follow_gate → 1단계 버튼 안내 카드(postback)
    const k = await processInstagramWebhook(
      commentBody({ text: "레시피 주세요" }, IG_ID),
      deps(client, { store, env: multiEnv }),
    );
    expect(k.sent).toBe(1);
    const kCard = templateOf(calls[0].input);
    expect(kCard.text).toContain("아래 버튼을 눌러 팔로우 여부를 확인해주세요");
    expect(kCard.buttons.map((button) => button.type)).toEqual(["postback"]);
    expect(kCard.text).not.toContain("ep3");

    // @tradule.official — instant, 다른 사람/댓글 → 바로 tradule 링크 버튼 카드
    const tra = await processInstagramWebhook(
      {
        object: "instagram",
        entry: [
          {
            id: TRA_IG_ID,
            changes: [
              {
                field: "comments",
                value: { id: "tra-comment-1", text: "정보 주세요", from: { id: "888", username: "traveler" } },
              },
            ],
          },
        ],
      },
      deps(client, { store, env: multiEnv }),
    );
    expect(tra.sent).toBe(1);
    expect(calls[2].input).toMatchObject({ igUserId: TRA_IG_ID, commentId: "tra-comment-1" });
    const traCard = templateOf(calls[2].input);
    expect(traCard.buttons).toEqual([
      { type: "web_url", title: "트레쥴 바로가기", url: "https://www.tradule.co.kr/" },
    ]);
    expect(traCard.text).not.toContain("k-secret-sauce");
    expect(traCard.text).not.toContain("수수료"); // affiliate=false
  });

  it("@k.secret.sauce 버튼 클릭은 키워드별 링크(ep3)와 대가성 안내를 보낸다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    await processInstagramWebhook(commentBody({ text: "레시피 주세요" }, IG_ID), deps(client, { store, env: multiEnv }));
    const summary = await processInstagramWebhook(
      postbackBody(buildFollowGatePayload("레시피")),
      deps(client, { store, env: multiEnv }),
    );
    expect(summary.sent).toBe(1);
    expect(calls).toHaveLength(3);
    expect(calls[2].method).toBe("sendDirectMessage");
    const card = templateOf(calls[2].input);
    expect(card.buttons).toEqual([
      { type: "web_url", title: "레시피·재료 바로가기", url: "https://k-secret-sauce.pages.dev/ep3" },
    ]);
    expect(card.text).toContain("쿠팡 파트너스");
  });

  it("@tradule.official 은 레시피 키워드에 반응하지 않는다(계정별 키워드)", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(
      commentBody({ text: "레시피 알려줘" }, TRA_IG_ID),
      deps(client, { env: multiEnv }),
    );
    expect(summary.sent).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("설정에 없는 IG 계정의 이벤트는 건너뛴다", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(
      commentBody({ text: "레시피" }, "17841499999999999"),
      deps(client, { env: multiEnv }),
    );
    expect(summary.received).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(calls).toHaveLength(0);
  });

  it("계정별 토큰이 다르면 accountGraphs 의 해당 계정 클라이언트로 보낸다", async () => {
    const store = createMemoryReplyStore();
    const kGraph = fakeGraph();
    const traGraph = fakeGraph();

    const multiDeps = deps(kGraph.client, {
      store,
      env: multiEnv,
      accountGraphs: { k_secret_sauce: kGraph.client, tradule_official: traGraph.client },
    });

    await processInstagramWebhook(commentBody({ text: "레시피" }, IG_ID), multiDeps);
    expect(kGraph.calls).toHaveLength(2);
    expect(traGraph.calls).toHaveLength(0);

    await processInstagramWebhook(
      {
        object: "instagram",
        entry: [
          {
            id: TRA_IG_ID,
            changes: [
              {
                field: "comments",
                value: { id: "tra-comment-2", text: "링크 주세요", from: { id: "777", username: "trip" } },
              },
            ],
          },
        ],
      },
      multiDeps,
    );
    expect(traGraph.calls).toHaveLength(2);
    expect(traGraph.calls[0].input.igUserId).toBe(TRA_IG_ID);
  });

  it("키워드별 모드(keywordModes)로 같은 계정에서도 즉시/2단계를 고를 수 있다", async () => {
    const account: InstagramAccountConfig = {
      ...INSTANT_ACCOUNT,
      keywordModes: { 레시피: "follow_gate" },
    };
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();

    // 레시피 → 1단계 postback 카드(링크 없음)
    await processInstagramWebhook(commentBody({ text: "레시피 주세요" }), deps(client, { store, env: baseEnv(account) }));
    const promptCard = templateOf(calls[0].input);
    expect(promptCard.text).not.toContain("https://");
    expect(promptCard.buttons.map((button) => button.type)).toEqual(["postback"]);

    // 같은 사람이지만 다른 사람 ID 로 정보 요청 → 즉시 링크 버튼 카드
    const second = await processInstagramWebhook(
      commentBody({ id: "c-2", text: "정보 주세요", from: { id: "777", username: "other" } }),
      deps(client, { store, env: baseEnv(account) }),
    );
    expect(second.sent).toBe(1);
    const linkCard = templateOf(calls[2].input);
    expect(linkCard.buttons).toEqual([
      { type: "web_url", title: "레시피·재료 바로가기", url: "https://k-secret-sauce.pages.dev/" },
    ]);
  });
});

describe("Graph API 발송 본문 — 버튼 템플릿 카드", () => {
  const capturingFetch = () => {
    const requests: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(url),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      return new Response(JSON.stringify({ message_id: "m-1", recipient_id: "999" }), { status: 200 });
    }) as unknown as typeof fetch;
    return { fetchImpl, requests };
  };

  it("graph.facebook.com/v27.0/<ig>/messages 로 attachment.type=template, template_type=button 을 보낸다", async () => {
    const { fetchImpl, requests } = capturingFetch();
    const graph = createGraphClient("token-1", fetchImpl);

    const result = await graph.sendPrivateReply({
      igUserId: IG_ID,
      commentId: "comment-1",
      template: {
        template_type: "button",
        text: "아래 버튼을 눌러 팔로우 여부를 확인해주세요.",
        buttons: [{ type: "postback", title: "팔로우 확인", payload: buildFollowGatePayload("레시피") }],
      },
    });
    expect(result).toEqual({ ok: true, id: undefined });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toContain(`https://graph.facebook.com/v27.0/${IG_ID}/messages`);
    expect(requests[0].body).toEqual({
      recipient: { comment_id: "comment-1" },
      message: {
        attachment: {
          type: "template",
          payload: {
            template_type: "button",
            text: "아래 버튼을 눌러 팔로우 여부를 확인해주세요.",
            buttons: [{ type: "postback", title: "팔로우 확인", payload: buildFollowGatePayload("레시피") }],
          },
        },
      },
    });
    expect(JSON.stringify(requests[0].body)).not.toContain("quick_replies");
  });

  it("web_url 버튼 카드와 일반 텍스트를 각각 알맞게 보낸다", async () => {
    const { fetchImpl, requests } = capturingFetch();
    const graph = createGraphClient("token-1", fetchImpl);

    await graph.sendDirectMessage({
      igUserId: IG_ID,
      recipientId: "999",
      template: {
        template_type: "button",
        text: "자동 안내로 답장드려요. 요청하신 링크예요.",
        buttons: [{ type: "web_url", title: "특가 바로가기", url: "https://zoop-deal.pages.dev/" }],
      },
    });
    await graph.sendDirectMessage({ igUserId: IG_ID, recipientId: "999", text: "자동 안내를 멈췄어요." });

    expect(requests[0].body).toEqual({
      recipient: { id: "999" },
      message: {
        attachment: {
          type: "template",
          payload: {
            template_type: "button",
            text: "자동 안내로 답장드려요. 요청하신 링크예요.",
            buttons: [{ type: "web_url", title: "특가 바로가기", url: "https://zoop-deal.pages.dev/" }],
          },
        },
      },
    });
    expect(requests[1].body).toEqual({ recipient: { id: "999" }, message: { text: "자동 안내를 멈췄어요." } });
  });
});

describe("환경변수·정책 미충족 시 안전한 스킵", () => {
  it("토큰이 없으면 크래시 없이 스킵(200 응답은 라우트가 이미 함)", async () => {
    const summary = await processInstagramWebhook(commentBody(), deps(null));
    expect(summary).toMatchObject({ received: 1, sent: 0, skipped: 1, failed: 0 });
  });

  it("LINK_HUB_URL 이 없으면 링크 없는 답장을 보내지 않고 스킵", async () => {
    const { client, calls } = fakeGraph();
    const noLinkAccount: InstagramAccountConfig = { ...INSTANT_ACCOUNT, linkHubUrl: undefined };
    const summary = await processInstagramWebhook(
      commentBody(),
      deps(client, { env: baseEnv(noLinkAccount) }),
    );
    expect(calls).toHaveLength(0);
    expect(summary.skipped).toBe(1);
  });

  it("21시~08시(KST)에는 발송하지 않는다", async () => {
    const night = new Date("2026-12-17T13:30:00Z"); // 22:30 KST
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(commentBody(), deps(client, { now: () => night }));
    expect(calls).toHaveLength(0);
    expect(summary.skipped).toBe(1);
  });

  it("2단계 버튼 클릭도 21시~08시(KST)에는 링크를 보내지 않는다", async () => {
    const store = createMemoryReplyStore();
    const { client, calls } = fakeGraph();
    const fgAccount = FOLLOW_GATE_ACCOUNT;
    await processInstagramWebhook(commentBody(), deps(client, { store, env: baseEnv(fgAccount) }));
    const night = new Date("2026-12-17T13:30:00Z"); // 22:30 KST
    const summary = await processInstagramWebhook(
      postbackBody(buildFollowGatePayload("레시피")),
      deps(client, { store, env: baseEnv(fgAccount), now: () => night }),
    );
    expect(summary.sent).toBe(0);
    expect(summary.skipped).toBe(1);
    expect(calls.filter((call) => call.method === "sendDirectMessage")).toHaveLength(0);
  });

  it("이벤트가 없는 본문(검증용 POST 등)은 아무 일도 하지 않는다", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook({ object: "instagram", entry: [] }, deps(client));
    expect(calls).toHaveLength(0);
    expect(summary.received).toBe(0);
  });
});
