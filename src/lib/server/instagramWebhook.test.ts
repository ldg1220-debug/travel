import { describe, expect, it } from "vitest";
import {
  buildCommentReply,
  buildLinkMessage,
  buildStopConfirmation,
  collectTasks,
  detectKeyword,
  hashRecipient,
  isStopRequest,
  isWithinSendWindow,
  parseTriggerKeywords,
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
  it("DM 첫 줄에 자동 안내 고지, 링크, 수신거부 안내가 들어간다", () => {
    const text = buildLinkMessage("https://k-secret-sauce.pages.dev/");
    expect(text.split("\n")[0]).toContain("자동");
    expect(text).toContain("https://k-secret-sauce.pages.dev/");
    expect(text).toContain("그만");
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
