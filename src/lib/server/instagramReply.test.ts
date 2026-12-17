import { describe, expect, it } from "vitest";
import { createMemoryReplyStore } from "./instagramReplyStore";
import { processInstagramWebhook, type GraphClient, type SendResult } from "./instagramReply";

// 2026-12-17 피클 지시 "Meta 자동 DM 웹훅" — 발송 흐름 검증.
// 실제 계정에 DM 이 나가는 코드라, "보내야 할 때 한 번만 보내고 / 보내면 안 될 때는
// 아무것도 보내지 않는다"를 네트워크 없이 확인한다(GraphClient 를 가짜로 갈아끼움).

const IG_ID = "17841400000000000";
const NOON_KST = new Date("2026-12-17T03:00:00Z"); // 12:00 KST — 발송 시간대 안

type Call = { method: keyof GraphClient; input: Record<string, string> };

function fakeGraph(result: SendResult = { ok: true, id: "m-1" }) {
  const calls: Call[] = [];
  const record =
    (method: keyof GraphClient) =>
    async (input: Record<string, string>): Promise<SendResult> => {
      calls.push({ method, input });
      return result;
    };
  const client: GraphClient = {
    sendPrivateReply: record("sendPrivateReply"),
    sendDirectMessage: record("sendDirectMessage"),
    replyToComment: record("replyToComment"),
  };
  return { client, calls };
}

const commentBody = (over: Record<string, unknown> = {}) => ({
  object: "instagram",
  entry: [
    {
      id: IG_ID,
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

const dmBody = (mid: string, text: string, isEcho = false) => ({
  object: "instagram",
  entry: [
    {
      id: IG_ID,
      messaging: [
        {
          sender: { id: "999" },
          recipient: { id: IG_ID },
          timestamp: NOON_KST.getTime(),
          message: { mid, text, ...(isEcho ? { is_echo: true } : {}) },
        },
      ],
    },
  ],
});

const deps = (graph: GraphClient | null, over: Partial<Parameters<typeof processInstagramWebhook>[1]> = {}) => ({
  store: createMemoryReplyStore(),
  graph,
  env: { token: graph ? "token" : undefined, linkHubUrl: "https://k-secret-sauce.pages.dev/", keywords: ["레시피", "정보", "링크"] },
  now: () => NOON_KST,
  log: () => {},
  ...over,
});

describe("댓글 → 비공개 답장 + 공개 답글", () => {
  it("키워드 댓글이면 DM 으로 링크를 보내고, 공개 답글에는 링크를 넣지 않는다", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(commentBody(), deps(client));

    expect(summary).toMatchObject({ received: 1, sent: 1, failed: 0, skipped: 0 });
    expect(calls.map((call) => call.method)).toEqual(["sendPrivateReply", "replyToComment"]);
    expect(calls[0].input).toMatchObject({ igUserId: IG_ID, commentId: "comment-1" });
    expect(calls[0].input.text).toContain("https://k-secret-sauce.pages.dev/");
    expect(calls[0].input.text).toContain("자동");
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
    expect(calls[0].input.text).toContain("https://k-secret-sauce.pages.dev/");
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

describe("환경변수·정책 미충족 시 안전한 스킵", () => {
  it("토큰이 없으면 크래시 없이 스킵(200 응답은 라우트가 이미 함)", async () => {
    const summary = await processInstagramWebhook(commentBody(), deps(null));
    expect(summary).toMatchObject({ received: 1, sent: 0, skipped: 1, failed: 0 });
  });

  it("LINK_HUB_URL 이 없으면 링크 없는 답장을 보내지 않고 스킵", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook(
      commentBody(),
      deps(client, { env: { token: "t", linkHubUrl: undefined, keywords: ["레시피"] } }),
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

  it("이벤트가 없는 본문(검증용 POST 등)은 아무 일도 하지 않는다", async () => {
    const { client, calls } = fakeGraph();
    const summary = await processInstagramWebhook({ object: "instagram", entry: [] }, deps(client));
    expect(calls).toHaveLength(0);
    expect(summary.received).toBe(0);
  });
});
