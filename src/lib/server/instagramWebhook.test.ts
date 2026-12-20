import { describe, expect, it } from "vitest";
import {
  buildButtonTemplate,
  buildCommentReply,
  buildFollowGateButtonTemplate,
  buildFollowGateCompleteEventKey,
  buildFollowGatePayload,
  buildFollowGatePrompt,
  buildLinkButtonTemplate,
  buildLinkButtonTitle,
  buildLinkMessage,
  buildPostbackEventKey,
  buildStopConfirmation,
  BUTTON_TEMPLATE_MAX_BUTTONS,
  BUTTON_TITLE_MAX_LENGTH,
  collectTasks,
  DEFAULT_AFFILIATE_DISCLOSURE,
  DEFAULT_FOLLOW_BUTTON_LABEL,
  defaultFollowGateKeyword,
  detectKeyword,
  findAccountForIgUser,
  hashRecipient,
  isFollowGateButtonText,
  isStopRequest,
  isWithinSendWindow,
  parseFollowGatePayload,
  parseTriggerKeywords,
  readInstagramEnv,
  resolveAccountLink,
  resolveReplyMode,
  signWebhookBody,
  timingSafeEqualString,
  verifyWebhookSignature,
} from "./instagramWebhook";

// 2026-12-17 피클 지시 "Meta 자동 DM 웹훅" — 웹훅 순수 로직 검증.
// 서명·키워드·1회성 판정의 입력이 되는 이벤트 정규화가 틀리면 실제 계정에서
// 엉뚱한 사람에게 DM 이 가거나 아예 답이 안 가므로, 여기서 먼저 고정한다.

const SECRET = "app-secret-for-test";
const raw = (body: unknown) => JSON.stringify(body);

const commentEvent = (over: Record<string, unknown> = {}) => ({
  object: "instagram",
  entry: [
    {
      id: "17841400000000000",
      time: 1766000000000,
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

const dmEvent = (message: Record<string, unknown> = {}) => ({
  object: "instagram",
  entry: [
    {
      id: "17841400000000000",
      time: 1766000000000,
      messaging: [
        {
          sender: { id: "999" },
          recipient: { id: "17841400000000000" },
          timestamp: 1766000000000,
          message: { mid: "mid-1", text: "링크 주세요", ...message },
        },
      ],
    },
  ],
});

describe("X-Hub-Signature-256 검증", () => {
  it("같은 본문·시크릿으로 만든 서명은 통과한다", () => {
    const body = raw(commentEvent());
    expect(verifyWebhookSignature(body, signWebhookBody(body, SECRET), SECRET)).toBe(true);
  });
  it("본문이 1바이트라도 바뀌면 막는다", () => {
    const body = raw(commentEvent());
    const signature = signWebhookBody(body, SECRET);
    expect(verifyWebhookSignature(`${body} `, signature, SECRET)).toBe(false);
  });
  it("시크릿이 다르거나 비어 있으면 막는다", () => {
    const body = raw(commentEvent());
    expect(verifyWebhookSignature(body, signWebhookBody(body, SECRET), "other")).toBe(false);
    expect(verifyWebhookSignature(body, signWebhookBody(body, SECRET), undefined)).toBe(false);
  });
  it("헤더가 없거나 sha256= 형식이 아니면 막는다", () => {
    const body = raw(commentEvent());
    expect(verifyWebhookSignature(body, null, SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, "sha1=abcd", SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, "sha256=zz", SECRET)).toBe(false);
  });
});

describe("verify token 비교", () => {
  it("같은 값만 true, 길이가 달라도 예외 없이 false", () => {
    expect(timingSafeEqualString("abc123", "abc123")).toBe(true);
    expect(timingSafeEqualString("abc123", "abc124")).toBe(false);
    expect(timingSafeEqualString("abc", "abc123")).toBe(false);
  });
});

describe("웹훅 본문 정규화", () => {
  it("댓글 이벤트에서 댓글 ID·작성자·본문·미디어를 꺼낸다", () => {
    const [task] = collectTasks(commentEvent());
    expect(task).toEqual({
      kind: "comment",
      eventKey: "comment-1",
      igUserId: "17841400000000000",
      commentId: "comment-1",
      fromId: "999",
      username: "foodlover",
      text: "레시피 알려주세요!",
      mediaId: "media-1",
      isOwn: false,
    });
  });
  it("Unified Login 댓글 이벤트는 comment_id 를 댓글 ID 로 쓴다", () => {
    const body = {
      object: "instagram",
      entry: [
        {
          id: "17841400000000000",
          changes: [
            {
              field: "comments",
              value: {
                comment_id: "comment-9",
                from: { id: "999", username: "foodlover" },
                text: "링크 주세요",
                media: { id: "media-9", media_product_type: "REELS" },
              },
            },
          ],
        },
      ],
    };
    const [task] = collectTasks(body);
    expect(task).toMatchObject({
      kind: "comment",
      eventKey: "comment-9",
      commentId: "comment-9",
      fromId: "999",
      username: "foodlover",
      text: "링크 주세요",
      mediaId: "media-9",
    });
  });
  it("comment_id 와 id 가 모두 있으면 comment_id 를 쓴다", () => {
    const [task] = collectTasks(commentEvent({ id: "old-id", comment_id: "new-id" }));
    expect(task).toMatchObject({ eventKey: "new-id", commentId: "new-id" });
  });
  it("우리 계정이 쓴 댓글은 isOwn 으로 표시한다", () => {
    const [task] = collectTasks(commentEvent({ from: { id: "17841400000000000", username: "tradule.official" } }));
    expect(task.kind).toBe("comment");
    expect(task.isOwn).toBe(true);
  });
  it("DM 이벤트에서 mid·보낸 사람·본문을 꺼낸다", () => {
    const [task] = collectTasks(dmEvent());
    expect(task).toEqual({
      kind: "message",
      eventKey: "mid-1",
      igUserId: "17841400000000000",
      senderId: "999",
      text: "링크 주세요",
      isOwn: false,
    });
  });
  it("우리가 보낸 메시지(is_echo)·읽음·전달 이벤트는 처리 대상이 아니다", () => {
    expect(collectTasks(dmEvent({ is_echo: true }))).toHaveLength(0);
    expect(
      collectTasks({
        object: "instagram",
        entry: [{ id: "17841400000000000", messaging: [{ sender: { id: "999" }, read: { mid: "m" } }] }],
      }),
    ).toHaveLength(0);
  });
  it("instagram 이 아닌 object, 깨진 본문은 빈 배열", () => {
    expect(collectTasks({ object: "page", entry: [{}] })).toHaveLength(0);
    expect(collectTasks(null)).toHaveLength(0);
    expect(collectTasks("nope")).toHaveLength(0);
  });
  it("댓글과 DM 이 한 entry 에 섞여 와도 둘 다 꺼낸다", () => {
    const body = {
      object: "instagram",
      entry: [
        {
          id: "17841400000000000",
          changes: [{ field: "comments", value: { id: "c1", text: "레시피", from: { id: "1" } } }],
          messaging: [{ sender: { id: "2" }, message: { mid: "m1", text: "정보" } }],
        },
      ],
    };
    const tasks = collectTasks(body);
    expect(tasks.map((task) => task.kind)).toEqual(["comment", "message"]);
  });
  it("comments 가 아닌 field(예: mentions)는 무시한다", () => {
    const body = { object: "instagram", entry: [{ id: "1", changes: [{ field: "mentions", value: { id: "c1" } }] }] };
    expect(collectTasks(body)).toHaveLength(0);
  });
});

describe("버튼 클릭이 제목 메시지로 오는 경우(웹)", () => {
  const account = {
    key: "zoop_deal",
    keywords: ["특가", "정보", "링크"],
    replyMode: "follow_gate" as const,
  };
  it("버튼 문구와 같은 메시지만 2단계 트리거로 본다(공백·대소문자 무시)", () => {
    expect(isFollowGateButtonText("팔로우 확인", account)).toBe(true);
    expect(isFollowGateButtonText("  팔로우 확인  ", account)).toBe(true);
    expect(isFollowGateButtonText("팔로우 확인 했어요", account)).toBe(false);
    expect(isFollowGateButtonText("특가", account)).toBe(false);
    expect(isFollowGateButtonText(undefined, account)).toBe(false);
  });
  it("계정 버튼 문구(followButtonLabel)를 따르고, follow_gate 키워드가 없으면 기본 키워드도 없다", () => {
    expect(isFollowGateButtonText("링크 받기", { ...account, followButtonLabel: "링크 받기" })).toBe(true);
    expect(defaultFollowGateKeyword(account)).toBe("특가");
    expect(defaultFollowGateKeyword({ ...account, replyMode: "instant" })).toBeUndefined();
    expect(
      defaultFollowGateKeyword({ ...account, replyMode: "instant", keywordModes: { 정보: "follow_gate" } }),
    ).toBe("정보");
  });
});

describe("키워드 판정", () => {
  it("기본 키워드(레시피·정보·링크)를 포함하면 잡는다", () => {
    const keywords = parseTriggerKeywords(undefined);
    expect(detectKeyword("레시피 알려주세요", keywords)).toBe("레시피");
    expect(detectKeyword("정보 부탁드려요", keywords)).toBe("정보");
    expect(detectKeyword("링크 주실 수 있나요?", keywords)).toBe("링크");
    expect(detectKeyword("🙏 레시피", keywords)).toBe("레시피");
  });
  it("요청이 아닌 댓글은 잡지 않는다", () => {
    const keywords = parseTriggerKeywords(undefined);
    expect(detectKeyword("맛있어 보여요", keywords)).toBeUndefined();
    expect(detectKeyword("", keywords)).toBeUndefined();
    expect(detectKeyword(undefined, keywords)).toBeUndefined();
  });
  it("환경변수로 키워드를 덮어쓸 수 있다(콤마·공백 정리)", () => {
    expect(parseTriggerKeywords(" 레시피 , 링크 ")).toEqual(["레시피", "링크"]);
    expect(parseTriggerKeywords("")).toEqual(["레시피", "정보", "링크"]);
  });
});

describe("수신거부 판정", () => {
  it("그만·수신거부·stop 을 잡는다", () => {
    expect(isStopRequest("그만")).toBe(true);
    expect(isStopRequest("이제 그만 보내주세요")).toBe(true);
    expect(isStopRequest("수신거부")).toBe(true);
    expect(isStopRequest("수신 거부할게요")).toBe(true);
    expect(isStopRequest("STOP")).toBe(true);
  });
  it("영어 stop 은 문장 전체가 요청일 때만 잡는다", () => {
    expect(isStopRequest("stop")).toBe(true);
    expect(isStopRequest("Stop!")).toBe(true);
    expect(isStopRequest("please stop")).toBe(true);
    expect(isStopRequest("stop by later")).toBe(false);
    expect(isStopRequest("레시피 주세요")).toBe(false);
    expect(isStopRequest(undefined)).toBe(false);
  });
});

describe("발송 시간대(08:00~21:00 KST)", () => {
  it("KST 09시·20시59분은 허용, 21시·07시59분·새벽은 막는다", () => {
    expect(isWithinSendWindow(new Date("2026-12-17T00:00:00Z"))).toBe(true); // 09:00 KST
    expect(isWithinSendWindow(new Date("2026-12-17T11:59:00Z"))).toBe(true); // 20:59 KST
    expect(isWithinSendWindow(new Date("2026-12-17T12:00:00Z"))).toBe(false); // 21:00 KST
    expect(isWithinSendWindow(new Date("2026-12-16T23:00:00Z"))).toBe(true); // 08:00 KST — 경계 포함
    expect(isWithinSendWindow(new Date("2026-12-16T22:59:00Z"))).toBe(false); // 07:59 KST
  });
});

describe("발송 문구", () => {
  it("링크 카드 본문에 자동 안내 고지·버튼 안내·수신거부 안내가 들어가고 링크 주소는 없다", () => {
    const text = buildLinkMessage();
    expect(text.split("\n")[0]).toContain("자동");
    expect(text).toContain("아래 버튼을 눌러 링크를 확인해 주세요.");
    expect(text).toContain("그만");
    expect(text).not.toContain("http"); // 링크 주소는 web_url 버튼이 연다
  });
  it("공개 답글은 링크를 담지 않고 사용자 이름을 붙인다", () => {
    expect(buildCommentReply("foodlover")).toBe("@foodlover님, 요청하신 링크를 DM으로 보내드렸어요.");
    expect(buildCommentReply(undefined)).toBe("요청하신 링크를 DM으로 보내드렸어요.");
    expect(buildCommentReply("foodlover")).not.toContain("http");
  });
  it("수신거부 확인 문구는 실제 동작(영구 중단)과 맞는다", () => {
    const text = buildStopConfirmation();
    expect(text).toContain("멈췄");
    // opt-out 은 영구라 다시 요청해도 답이 가지 않는다 — "다시 주시면 안내드릴게요" 같은 약속을 넣지 않는다.
    expect(text).toContain("다시 안내드리지 않아요");
    expect(text).not.toContain("주시면");
    expect(text).not.toContain("안내드릴게요");
  });
});

describe("수신자 해시", () => {
  it("같은 ID 는 같은 해시, 다른 ID 는 다른 해시, 원본은 남지 않는다", () => {
    expect(hashRecipient("17841400000000000")).toBe(hashRecipient("17841400000000000"));
    expect(hashRecipient("17841400000000000")).not.toBe(hashRecipient("17841400000000001"));
    expect(hashRecipient("17841400000000000")).not.toContain("178414");
    expect(hashRecipient("17841400000000000")).toHaveLength(32);
  });
});

describe("2단계 버튼 클릭 웹훅 정규화", () => {
  it("postback 버튼 클릭을 꺼낸다 — mid 가 없으면 결정적 이벤트 키를 만든다", () => {
    const body = {
      object: "instagram",
      entry: [
        {
          id: "17841400000000000",
          messaging: [
            {
              sender: { id: "999" },
              recipient: { id: "17841400000000000" },
              timestamp: 1766000000000,
              postback: { title: "팔로우 완료! 링크 받기", payload: buildFollowGatePayload("레시피") },
            },
          ],
        },
      ],
    };
    const [task] = collectTasks(body);
    expect(task).toMatchObject({
      kind: "postback",
      igUserId: "17841400000000000",
      senderId: "999",
      payload: buildFollowGatePayload("레시피"),
      isOwn: false,
    });
    expect(task.eventKey).toBe(buildPostbackEventKey("17841400000000000", "999", "1766000000000", buildFollowGatePayload("레시피")));
    // 같은 본문이 다시 와도(재시도) 같은 이벤트 키 → 중복으로 막힌다.
    expect(collectTasks(body)[0].eventKey).toBe(task.eventKey);
  });

  it("postback 에 mid 가 있으면 그 mid 를 이벤트 키로 쓴다", () => {
    const body = {
      object: "instagram",
      entry: [
        {
          id: "17841400000000000",
          messaging: [
            {
              sender: { id: "999" },
              postback: { title: "버튼", payload: buildFollowGatePayload("정보"), mid: "pb-mid-1" },
            },
          ],
        },
      ],
    };
    expect(collectTasks(body)[0]).toMatchObject({ kind: "postback", eventKey: "pb-mid-1" });
  });

  it("Quick Reply 버튼 클릭(message.quick_reply.payload)을 꺼낸다", () => {
    const payload = buildFollowGatePayload("레시피");
    const body = {
      object: "instagram",
      entry: [
        {
          id: "17841400000000000",
          messaging: [
            {
              sender: { id: "999" },
              message: { mid: "mid-qr-1", text: "팔로우 완료! 링크 받기", quick_reply: { payload } },
            },
          ],
        },
      ],
    };
    const [task] = collectTasks(body);
    expect(task).toMatchObject({ kind: "message", eventKey: "mid-qr-1", quickReplyPayload: payload, isOwn: false });
  });

  it("Unified Login 형식 — changes[field=messaging_postbacks].value 의 postback 을 꺼낸다", () => {
    const payload = buildFollowGatePayload("특가");
    const body = {
      object: "instagram",
      entry: [
        {
          id: "17841441415635452",
          time: 1766200000000,
          changes: [
            {
              field: "messaging_postbacks",
              value: {
                sender: { id: "1178433524544218" },
                recipient: { id: "17841441415635452" },
                timestamp: 1766200000000,
                postback: { mid: "pb-mid-changes-1", title: "팔로우 확인", payload },
              },
            },
          ],
        },
      ],
    };
    const [task] = collectTasks(body);
    expect(task).toMatchObject({
      kind: "postback",
      eventKey: "pb-mid-changes-1",
      igUserId: "17841441415635452",
      senderId: "1178433524544218",
      payload,
      isOwn: false,
    });
  });

  it("Unified Login 형식 — changes[field=messages].value 의 DM · Quick Reply 를 꺼내고 echo 는 버린다", () => {
    const payload = buildFollowGatePayload("레시피");
    const body = {
      object: "instagram",
      entry: [
        {
          id: "17841400000000000",
          changes: [
            {
              field: "messages",
              value: {
                sender: { id: "999" },
                recipient: { id: "17841400000000000" },
                timestamp: 1766200000000,
                message: { mid: "mid-changes-1", text: "레시피", quick_reply: { payload } },
              },
            },
            {
              field: "messages",
              value: {
                sender: { id: "17841400000000000" },
                recipient: { id: "999" },
                timestamp: 1766200000001,
                message: { mid: "mid-changes-echo", text: "자동 안내", is_echo: true },
              },
            },
          ],
        },
      ],
    };
    const tasks = collectTasks(body);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      kind: "message",
      eventKey: "mid-changes-1",
      senderId: "999",
      text: "레시피",
      quickReplyPayload: payload,
    });
  });
});

describe("팔로우 게이트 payload", () => {
  it("키워드를 실어 보내고(한글 포함) 그대로 복원한다", () => {
    const payload = buildFollowGatePayload("레시피");
    expect(payload.startsWith("ig_follow_v1:")).toBe(true);
    expect(payload).not.toContain("레시피"); // URL 인코딩
    expect(parseFollowGatePayload(payload)).toBe("레시피");
    expect(parseFollowGatePayload(buildFollowGatePayload("travel link"))).toBe("travel link");
  });
  it("접두어가 다르거나 비어 있으면 undefined", () => {
    expect(parseFollowGatePayload(undefined)).toBeUndefined();
    expect(parseFollowGatePayload("")).toBeUndefined();
    expect(parseFollowGatePayload("other:payload")).toBeUndefined();
    expect(parseFollowGatePayload("ig_follow_v1:")).toBeUndefined();
    expect(parseFollowGatePayload("ig_follow_v1:%E0%A4%A")).toBeUndefined();
  });
});

describe("1단계 팔로우 안내 문구", () => {
  it("요청한 문구 그대로이고 링크 주소는 들어가지 않는다", () => {
    const text = buildFollowGatePrompt();
    expect(text).toContain(
      "아래 버튼을 눌러 팔로우 여부를 확인해주세요. 확인 후 요청하신 정보를 보내드릴게요.",
    );
    expect(text).toContain("그만");
    expect(text).not.toContain("http");
  });
  it("공개 답글은 모드에 따라 버튼을 안내한다(링크는 여전히 없다)", () => {
    const reply = buildCommentReply("foodlover", "follow_gate");
    expect(reply).toContain("@foodlover");
    expect(reply).toContain("버튼");
    expect(reply).not.toContain("http");
  });
});

describe("버튼 템플릿 카드(template_type=button)", () => {
  it("1단계: 기본 버튼은 postback '팔로우 확인' + ig_follow_v1:<키워드>", () => {
    expect(DEFAULT_FOLLOW_BUTTON_LABEL).toBe("팔로우 확인");
    const template = buildFollowGateButtonTemplate("레시피");
    expect(template.template_type).toBe("button");
    expect(template.text).toContain(
      "아래 버튼을 눌러 팔로우 여부를 확인해주세요. 확인 후 요청하신 정보를 보내드릴게요.",
    );
    expect(template.text).not.toContain("http");
    expect(template.buttons).toEqual([
      { type: "postback", title: "팔로우 확인", payload: buildFollowGatePayload("레시피") },
    ]);
    expect(parseFollowGatePayload((template.buttons[0] as { payload: string }).payload)).toBe("레시피");
  });
  it("1단계: 계정 버튼 문구(followButtonLabel)가 있으면 그걸 쓰고 20자로 자른다", () => {
    const template = buildFollowGateButtonTemplate("특가", "이것은 스무 글자가 넘는 아주 긴 팔로우 확인 버튼 문구입니다");
    const button = template.buttons[0] as { type: string; title: string };
    expect(button.type).toBe("postback");
    expect(button.title.length).toBeLessThanOrEqual(BUTTON_TITLE_MAX_LENGTH);
  });
  it("2단계·instant: web_url 버튼은 '{topic} 바로가기' 와 linkHubUrl", () => {
    const template = buildLinkButtonTemplate("https://zoop-deal.pages.dev/", {
      affiliate: true,
      affiliateDisclosure: DEFAULT_AFFILIATE_DISCLOSURE,
      buttonTitle: buildLinkButtonTitle({ key: "zoop_deal", topic: "특가" }),
    });
    expect(template.template_type).toBe("button");
    expect(template.buttons).toEqual([
      { type: "web_url", title: "특가 바로가기", url: "https://zoop-deal.pages.dev/" },
    ]);
    expect(template.text).toContain(DEFAULT_AFFILIATE_DISCLOSURE);
    expect(template.text.indexOf(DEFAULT_AFFILIATE_DISCLOSURE)).toBeLessThan(template.text.indexOf("아래 버튼을 눌러"));
    expect(template.text).not.toContain("https://");
  });
  it("링크 버튼 제목 — topic 예시(특가·레시피·재료·트레쥴)와 20자 제한", () => {
    expect(buildLinkButtonTitle({ key: "zoop_deal", topic: "특가" })).toBe("특가 바로가기");
    expect(buildLinkButtonTitle({ key: "k_secret_sauce", topic: "레시피·재료" })).toBe("레시피·재료 바로가기");
    expect(buildLinkButtonTitle({ key: "tradule_official", username: "tradule.official" })).toBe("트레쥴 바로가기");
    expect(buildLinkButtonTitle({ key: "unknown" })).toBe("링크 바로가기");
    const longTitle = buildLinkButtonTitle({ key: "x", topic: "아주아주아주아주아주아주 긴 주제 이름입니다" });
    expect(longTitle.length).toBeLessThanOrEqual(BUTTON_TITLE_MAX_LENGTH);
    expect(longTitle.endsWith(" 바로가기")).toBe(true);
  });
  it("버튼 템플릿 제한 — 본문 640자, 제목 20자, 버튼 3개", () => {
    const template = buildButtonTemplate("가".repeat(700), Array.from({ length: 5 }, (_, index) => ({
      type: "postback" as const,
      title: `버튼 제목 ${index} `.repeat(5),
      payload: "p".repeat(1500),
    })));
    expect(template.text.length).toBe(640);
    expect(template.buttons).toHaveLength(BUTTON_TEMPLATE_MAX_BUTTONS);
    for (const button of template.buttons) {
      expect(button.title.length).toBeLessThanOrEqual(BUTTON_TITLE_MAX_LENGTH);
      if (button.type === "postback") expect(button.payload.length).toBeLessThanOrEqual(1000);
    }
  });
});

describe("대가성 안내(제휴 링크)", () => {
  it("기본 문구는 쿠팡 파트너스 권장 문장 그대로다", () => {
    // 공정위 추천·보증 심사지침 — "받을 수 있다" 같은 조건부 표현을 쓰지 않는다.
    expect(DEFAULT_AFFILIATE_DISCLOSURE).toBe(
      "이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.",
    );
  });
  it("제휴 링크면 기본 안내 문구가 버튼 안내보다 먼저 붙고, 아니면 붙지 않는다", () => {
    const affiliateText = buildLinkMessage({ affiliate: true });
    expect(affiliateText).toContain("쿠팡 파트너스");
    expect(affiliateText).toContain("일정액의 수수료를 제공받습니다");
    expect(affiliateText).not.toContain("포함될 수 있어요");
    // 공정위 심사지침 — 대가성 안내는 링크(버튼)보다 앞(첫 부분)에 와야 한다.
    expect(affiliateText.indexOf(DEFAULT_AFFILIATE_DISCLOSURE)).toBeLessThan(
      affiliateText.indexOf("아래 버튼을 눌러"),
    );
    const customText = buildLinkMessage({
      affiliate: true,
      affiliateDisclosure: "이 링크는 제휴 링크예요.",
    });
    expect(customText).toContain("이 링크는 제휴 링크예요.");
    expect(customText.indexOf("이 링크는 제휴 링크예요.")).toBeLessThan(customText.indexOf("아래 버튼을 눌러"));
    const plainText = buildLinkMessage({ affiliate: false });
    expect(plainText).not.toContain("수수료");
    expect(plainText).toContain("그만");
  });
});

describe("계정별 설정(INSTAGRAM_ACCOUNTS_JSON)", () => {
  const accountsJson = JSON.stringify([
    {
      key: "k_secret_sauce",
      igUserId: "111",
      username: "k.secret.sauce",
      tokenEnv: "INSTAGRAM_TOKEN_K_SECRET_SAUCE",
      linkHubUrl: "https://k-secret-sauce.pages.dev/",
      keywords: ["레시피", "정보", "링크"],
      replyMode: "follow_gate",
      topic: "레시피·재료",
      affiliate: true,
      affiliateDisclosure: "이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.",
      keywordLinks: {
        레시피: { url: "https://k-secret-sauce.pages.dev/ep3", affiliate: true },
        정보: "https://k-secret-sauce.pages.dev/info",
      },
      keywordModes: { 정보: "instant" },
    },
    {
      key: "tradule_official",
      igUserId: "222",
      username: "tradule.official",
      linkHubUrl: "https://www.tradule.co.kr/",
      keywords: ["정보", "링크"],
      replyMode: "instant",
    },
  ]);

  it("계정별 igUserId·키워드·링크·모드·토큰을 읽는다", () => {
    const env = readInstagramEnv({
      INSTAGRAM_SYSTEM_USER_TOKEN: "default-token",
      INSTAGRAM_ACCOUNTS_JSON: accountsJson,
      INSTAGRAM_TOKEN_K_SECRET_SAUCE: "k-token",
    } );
    expect(env.accounts).toHaveLength(2);
    const k = findAccountForIgUser(env, "111");
    expect(k?.key).toBe("k_secret_sauce");
    expect(k?.token).toBe("k-token");
    expect(k?.linkHubUrl).toBe("https://k-secret-sauce.pages.dev/");
    expect(k?.replyMode).toBe("follow_gate");
    expect(k?.keywords).toEqual(["레시피", "정보", "링크"]);
    expect(k?.keywordLinks?.레시피).toEqual({ url: "https://k-secret-sauce.pages.dev/ep3", affiliate: true });
    expect(k?.keywordLinks?.정보).toEqual({ url: "https://k-secret-sauce.pages.dev/info" });

    const tra = findAccountForIgUser(env, "222");
    expect(tra?.key).toBe("tradule_official");
    expect(tra?.token).toBe("default-token"); // 계정 토큰이 없으면 기본 토큰
    expect(tra?.linkHubUrl).toBe("https://www.tradule.co.kr/");
    expect(tra?.replyMode).toBe("instant");
    expect(tra?.keywords).toEqual(["정보", "링크"]);
  });

  it("tokenEnv 를 지정했는데 그 변수가 비어 있으면 기본 토큰으로 폴백하지 않는다", () => {
    const env = readInstagramEnv({
      INSTAGRAM_SYSTEM_USER_TOKEN: "default-token",
      INSTAGRAM_ACCOUNTS_JSON: accountsJson,
    } );
    expect(findAccountForIgUser(env, "111")?.token).toBeUndefined();
  });

  it("설정에 없는 igUserId 는 undefined — 엉뚱한 계정으로 발송하지 않는다", () => {
    const env = readInstagramEnv({ INSTAGRAM_ACCOUNTS_JSON: accountsJson } );
    expect(findAccountForIgUser(env, "999999")).toBeUndefined();
  });

  it("깨진 JSON 이면 계정 목록이 비어 모든 이벤트를 건너뛴다(legacy 로 폴백하지 않음)", () => {
    const env = readInstagramEnv({
      INSTAGRAM_SYSTEM_USER_TOKEN: "default-token",
      LINK_HUB_URL: "https://k-secret-sauce.pages.dev/",
      INSTAGRAM_ACCOUNTS_JSON: "{not-json",
    } );
    expect(env.accounts).toEqual([]);
    expect(findAccountForIgUser(env, "111")).toBeUndefined();
  });

  it("계정 항목에 igUserId 가 없으면 버린다", () => {
    const env = readInstagramEnv({
      INSTAGRAM_ACCOUNTS_JSON: JSON.stringify([{ key: "no-id", linkHubUrl: "https://x.test/" }]),
    } );
    expect(env.accounts).toEqual([]);
  });

  it("키워드별 모드·링크를 고른다(없으면 계정 기본값)", () => {
    const env = readInstagramEnv({ INSTAGRAM_ACCOUNTS_JSON: accountsJson } );
    const k = findAccountForIgUser(env, "111")!;
    expect(resolveReplyMode(k, "레시피")).toBe("follow_gate");
    expect(resolveReplyMode(k, "정보")).toBe("instant"); // keywordModes 덮어쓰기
    expect(resolveAccountLink(k, "레시피")).toEqual({ url: "https://k-secret-sauce.pages.dev/ep3", affiliate: true });
    expect(resolveAccountLink(k, "정보")).toEqual({ url: "https://k-secret-sauce.pages.dev/info", affiliate: true }); // 계정 affiliate 상속
    expect(resolveAccountLink(k, "링크")).toEqual({ url: "https://k-secret-sauce.pages.dev/", affiliate: true });
    const tra = findAccountForIgUser(env, "222")!;
    expect(resolveAccountLink(tra, "정보")).toEqual({ url: "https://www.tradule.co.kr/", affiliate: false });
  });

  it("INSTAGRAM_ACCOUNTS_JSON 이 없으면 기존 환경변수로 단일 계정을 만든다", () => {
    const env = readInstagramEnv({
      INSTAGRAM_SYSTEM_USER_TOKEN: "t",
      LINK_HUB_URL: "https://k-secret-sauce.pages.dev/",
      INSTAGRAM_TRIGGER_KEYWORDS: "레시피,링크",
    } );
    expect(env.accounts).toHaveLength(1);
    const account = findAccountForIgUser(env, "anything")!;
    expect(account.replyMode).toBe("instant");
    expect(account.keywords).toEqual(["레시피", "링크"]);
    expect(account.linkHubUrl).toBe("https://k-secret-sauce.pages.dev/");
    expect(account.affiliate).toBe(true);
    expect(account.affiliateDisclosure).toBe(DEFAULT_AFFILIATE_DISCLOSURE);
    expect(resolveAccountLink(account, "레시피")).toEqual({ url: "https://k-secret-sauce.pages.dev/", affiliate: true });
  });

  it("legacy 단일 설정도 INSTAGRAM_REPLY_MODE=follow_gate 로 2단계 모드를 켤 수 있다", () => {
    const env = readInstagramEnv({
      LINK_HUB_URL: "https://k-secret-sauce.pages.dev/",
      INSTAGRAM_REPLY_MODE: "follow_gate",
      INSTAGRAM_FOLLOW_TOPIC: "레시피·재료",
    } );
    expect(env.accounts[0].replyMode).toBe("follow_gate");
    expect(env.accounts[0].topic).toBe("레시피·재료");
  });
});

describe("2단계 버튼 클릭 이벤트 키", () => {
  it("같은 사람·같은 키워드·같은 날은 같은 키, 날짜가 바뀌면 다른 키", () => {
    const hash = hashRecipient("999");
    const day1 = new Date("2026-12-18T03:00:00Z"); // 12:00 KST
    const day1Later = new Date("2026-12-18T09:00:00Z"); // 18:00 KST
    const day2 = new Date("2026-12-19T03:00:00Z");
    const a = buildFollowGateCompleteEventKey("k_secret_sauce", hash, "레시피", day1);
    const b = buildFollowGateCompleteEventKey("k_secret_sauce", hash, "레시피", day1Later);
    const c = buildFollowGateCompleteEventKey("k_secret_sauce", hash, "레시피", day2);
    const otherKeyword = buildFollowGateCompleteEventKey("k_secret_sauce", hash, "정보", day1);
    const otherAccount = buildFollowGateCompleteEventKey("tradule_official", hash, "레시피", day1);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(otherKeyword);
    expect(a).not.toBe(otherAccount);
    expect(a).not.toContain("999");
  });
});
