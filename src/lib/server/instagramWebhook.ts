import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Meta Instagram 자동 안내 웹훅 — 순수 로직만 모은 모듈 (I/O 없음).
 * 등록: 2026-12-17 피클 지시. 근거 문서: work/meta-app-review/tradule-app-review-dossier.md
 *   §2.2(동작 흐름·반드시 지키는 선) §2.4(권한↔기능) §5.5(국내 광고성 정보 규제).
 *
 * 이 파일은 서명 검증·이벤트 정규화·키워드 판정·문구 생성만 한다.
 * Graph API 호출은 instagramReply.ts, 중복·수신거부 기록은 instagramReplyStore.ts.
 */

/** Instagram Graph API 버전 — 올릴 때는 Meta 변경 로그의 만료일을 함께 확인한다. */
export const GRAPH_API_VERSION = "v23.0";

/**
 * 답장 트리거 키워드 기본값. 배포 없이 바꿀 수 있게 INSTAGRAM_TRIGGER_KEYWORDS
 * (쉼표 구분)로 덮어쓸 수 있다 — "좋은 정보 감사해요" 같은 비요청 댓글이
 * "정보"로 걸리는 게 부담스러우면 그 환경변수에서 "정보"를 빼면 된다.
 */
export const DEFAULT_TRIGGER_KEYWORDS = ["레시피", "정보", "링크"] as const;

/** 자동 발송 허용 시간대(KST). dossier §5.5 — 광고성 정보의 야간(21~08시) 발송 금지. */
export const SEND_WINDOW_START_HOUR_KST = 8;
export const SEND_WINDOW_END_HOUR_KST = 21;

export type NormalizedTask =
  | {
      kind: "comment";
      /** 중복 판정 키 — 댓글 ID 1개당 1회만 답한다(Meta private reply 1회 제한과 같은 선). */
      eventKey: string;
      /** 웹훅 entry.id = 우리 전문 계정의 Instagram ID. Graph API 경로에 그대로 쓴다. */
      igUserId: string;
      commentId: string;
      fromId: string;
      username?: string;
      text: string;
      mediaId?: string;
      /** 우리 계정이 단 댓글(대댓글 포함)이면 true — 응답하지 않는다(무한 루프 방지). */
      isOwn: boolean;
    }
  | {
      kind: "message";
      eventKey: string;
      igUserId: string;
      senderId: string;
      text: string;
      isOwn: boolean;
    };

export type InstagramEnv = {
  token?: string;
  linkHubUrl?: string;
  keywords: string[];
};

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

/** 길이가 다른 두 문자열도 타이밍 정보를 흘리지 않고 비교한다. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * X-Hub-Signature-256 검증. 앱 시크릿이 없으면(설정 누락) 검증할 수 없으므로
 * false — 호출측이 401/403 으로 막는다. 시크릿이 없는데 통과시키면 아무나
 * DM 발송을 트리거할 수 있다.
 */
export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  appSecret: string | undefined,
): boolean {
  if (!appSecret || !signatureHeader) return false;
  const matched = /^sha256=([0-9a-f]{64})$/i.exec(signatureHeader.trim());
  if (!matched) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return timingSafeEqualString(matched[1].toLowerCase(), expected);
}

export function signWebhookBody(rawBody: string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
}

/**
 * Instagram 스코프 사용자 ID(IGSID)는 숫자 문자열 그대로 두면 개인 식별 정보에
 * 가까워서, 기록에는 해시 앞 32자만 남긴다(dossier §2.3 "IGSID 해시").
 */
export function hashRecipient(igsid: string): string {
  return createHash("sha256").update(igsid, "utf8").digest("hex").slice(0, 32);
}

export function parseTriggerKeywords(raw: string | undefined): string[] {
  if (!raw) return [...DEFAULT_TRIGGER_KEYWORDS];
  const parsed = raw
    .split(",")
    .map((keyword) => keyword.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : [...DEFAULT_TRIGGER_KEYWORDS];
}

/**
 * 웹훅 본문을 처리 단위로 편다. Meta 는 댓글을 `changes[field=comments]`,
 * DM 을 `messaging[]` 로 보낸다. 읽을 수 없는 항목은 조용히 버린다 —
 * 형식이 조금 달라도 500 으로 재시도를 유발하지 않는 쪽이 안전하다.
 */
export function collectTasks(body: unknown): NormalizedTask[] {
  const root = asRecord(body);
  if (!root) return [];
  // object 가 다른 값이면 우리 앱 이벤트가 아니다. 없으면(테스트·수동 호출) 그대로 읽는다.
  if (root.object !== undefined && root.object !== "instagram") return [];

  const tasks: NormalizedTask[] = [];
  for (const entryRaw of asArray(root.entry)) {
    const entry = asRecord(entryRaw);
    if (!entry) continue;
    const igUserId = asString(entry.id);
    if (!igUserId) continue;

    for (const changeRaw of asArray(entry.changes)) {
      const change = asRecord(changeRaw);
      if (!change || change.field !== "comments") continue;
      const value = asRecord(change.value);
      if (!value) continue;
      const commentId = asString(value.id);
      if (!commentId) continue;
      const from = asRecord(value.from);
      const fromId = asString(from?.id) ?? "";
      const media = asRecord(value.media);
      tasks.push({
        kind: "comment",
        eventKey: commentId,
        igUserId,
        commentId,
        fromId,
        username: asString(from?.username),
        text: asString(value.text) ?? "",
        mediaId: asString(media?.id),
        isOwn: fromId !== "" && fromId === igUserId,
      });
    }

    for (const messagingRaw of asArray(entry.messaging)) {
      const messaging = asRecord(messagingRaw);
      if (!messaging) continue;
      const message = asRecord(messaging.message);
      if (!message) continue;
      // is_echo = 우리가 보낸 메시지가 되돌아온 것. 여기에 답하면 무한 루프가 된다.
      if (message.is_echo === true) continue;
      const mid = asString(message.mid);
      const senderId = asString(asRecord(messaging.sender)?.id);
      if (!mid || !senderId) continue;
      tasks.push({
        kind: "message",
        eventKey: mid,
        igUserId,
        senderId,
        text: asString(message.text) ?? "",
        isOwn: senderId === igUserId,
      });
    }
  }
  return tasks;
}

/** 댓글·DM 본문에서 트리거 키워드를 찾는다. 없으면 undefined. */
export function detectKeyword(text: string | undefined, keywords: string[]): string | undefined {
  if (!text) return undefined;
  const haystack = text.toLowerCase();
  return keywords.find((keyword) => haystack.includes(keyword.toLowerCase()));
}

/**
 * 수신거부 요청. Meta 정책·국내 광고성 정보 규제 모두 "그만" 한마디로 즉시
 * 중단을 요구한다 — 문장 안에 섞여 있어도 잡는다.
 */
export function isStopRequest(text: string | undefined): boolean {
  if (!text) return false;
  const normalized = text.trim().toLowerCase();
  if (normalized.includes("그만") || normalized.includes("수신거부") || normalized.includes("수신 거부")) return true;
  // 영어 "stop" 은 문장 전체가 요청일 때만 — "stop by Busan" 같은 말에 수신거부를 걸지 않는다.
  return /^(?:please\s+)?stop(?:\s+please)?[.!]*$/.test(normalized);
}

/** KST 08:00 이상 21:00 미만만 발송한다(dossier §5.5 — 야간 광고성 정보 금지). */
export function isWithinSendWindow(at: Date): boolean {
  const kstHour = (at.getUTCHours() + 9) % 24;
  return kstHour >= SEND_WINDOW_START_HOUR_KST && kstHour < SEND_WINDOW_END_HOUR_KST;
}

/** DM 본문 — 첫 줄에 자동 안내 고지, 끝에 수신거부·제휴 고지(Meta Messaging 문서 + dossier §5.5). */
export function buildLinkMessage(linkHubUrl: string): string {
  return [
    "자동 안내로 답장드려요. 요청하신 링크예요.",
    linkHubUrl,
    "",
    '그만 받으시려면 "그만"이라고 답장해 주세요. 링크에는 제휴 수수료가 포함될 수 있어요.',
  ].join("\n");
}

/** 댓글에 남기는 공개 답글 — 링크는 DM 으로만 보낸다(공개 댓글에 홍보 링크를 붙이지 않는다). */
export function buildCommentReply(username: string | undefined): string {
  const who = username ? `@${username}님, ` : "";
  return `${who}요청하신 링크를 DM으로 보내드렸어요.`;
}

/** 수신거부 확인 — 한 번만 보내고 이후로는 아무것도 보내지 않는다. */
export function buildStopConfirmation(): string {
  // 예전 문구는 "필요하실 때 다시 댓글이나 DM 주시면 안내드릴게요" 였지만, opt-out 은
  // 영구라 다시 요청해도 답이 가지 않는다 — 실제 동작과 맞게 고쳤다(Cowork 검토 2026-12-17).
  return "자동 안내를 멈췄어요. 이후로는 다시 안내드리지 않아요.";
}

export function readInstagramEnv(env: NodeJS.ProcessEnv = process.env): InstagramEnv {
  return {
    token: env.INSTAGRAM_SYSTEM_USER_TOKEN?.trim() || undefined,
    linkHubUrl: env.LINK_HUB_URL?.trim() || undefined,
    keywords: parseTriggerKeywords(env.INSTAGRAM_TRIGGER_KEYWORDS),
  };
}
