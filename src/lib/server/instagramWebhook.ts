import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Meta Instagram 자동 안내 웹훅 — 순수 로직만 모은 모듈 (I/O 없음).
 * 등록: 2026-12-17 피클 지시. 근거 문서: work/meta-app-review/tradule-app-review-dossier.md
 *   §2.2(동작 흐름·반드시 지키는 선) §2.4(권한↔기능) §5.5(국내 광고성 정보 규제).
 *
 * 2026-12-18 확장(피클 지시): 인포크링크식 2단계 팔로우 유도 DM + 다중 계정 분기.
 *   - 계정(@k.secret.sauce / @tradule.official)별 키워드·링크·토큰·모드 설정
 *   - 1단계: 키워드 댓글 → 팔로우 여부를 확인하는 버튼 템플릿 카드
 *   - 2단계: 버튼 클릭(postback / quick_reply 웹훅) → 링크 버튼 카드 + 대가성 안내
 * 2026-12-20 개편(피클 지시): Quick Reply 칩 대신 Meta Instagram Messaging API의
 *   버튼 템플릿(attachment.type="template", template_type="button") 카드로 보낸다.
 *   - 1단계 버튼: postback "팔로우 확인" → payload "ig_follow_v1:<키워드>"
 *   - 2단계·instant 버튼: web_url "{topic} 바로가기" → linkHubUrl
 *   버튼 템플릿은 모바일 인스타 앱에서만 렌더된다(웹 버전 미지원 — Meta 문서).
 *
 * 이 파일은 서명 검증·이벤트 정규화·키워드 판정·계정 설정 파싱·문구 생성만 한다.
 * Graph API 호출은 instagramReply.ts, 중복·수신거부 기록은 instagramReplyStore.ts.
 */

/** 환경변수 읽기용 — process.env 와 테스트용 평범한 객체를 모두 받는다. */
export type EnvRecord = Record<string, string | undefined>;

/**
 * Instagram Graph API 버전 — 올릴 때는 Meta 변경 로그의 만료일을 함께 확인한다.
 * 2026-12-20: Tradule Auto DM 앱이 Meta "Instagram API with Unified Login" 방식으로
 * 동작하며(호스트 graph.facebook.com, 문서 예시 v27.0) v27.0 로 맞췄다.
 */
export const GRAPH_API_VERSION = "v27.0";

/**
 * 답장 트리거 키워드 기본값. 배포 없이 바꿀 수 있게 INSTAGRAM_TRIGGER_KEYWORDS
 * (쉼표 구분)로 덮어쓸 수 있다 — "좋은 정보 감사해요" 같은 비요청 댓글이
 * "정보"로 걸리는 게 부담스러우면 그 환경변수에서 "정보"를 빼면 된다.
 */
export const DEFAULT_TRIGGER_KEYWORDS = ["레시피", "정보", "링크"] as const;

/** 자동 발송 허용 시간대(KST). dossier §5.5 — 광고성 정보의 야간(21~08시) 발송 금지. */
export const SEND_WINDOW_START_HOUR_KST = 8;
export const SEND_WINDOW_END_HOUR_KST = 21;

/** 2단계 팔로우 게이트 버튼 기본 문구와 버튼 payload 접두어. */
export const DEFAULT_FOLLOW_BUTTON_LABEL = "팔로우 확인";
export const DEFAULT_FOLLOW_TOPIC = "레시피·재료";
export const FOLLOW_GATE_PAYLOAD_PREFIX = "ig_follow_v1:";

/** 버튼 템플릿(template_type="button") 제약 — Meta Instagram Messaging 문서 기준. */
export const BUTTON_TITLE_MAX_LENGTH = 20;
export const BUTTON_TEMPLATE_TEXT_MAX_LENGTH = 640;
export const BUTTON_TEMPLATE_MAX_BUTTONS = 3;
export const POSTBACK_PAYLOAD_MAX_LENGTH = 1000;
/** 계정에 topic 이 없을 때 링크 버튼 제목에 쓸 기본 주제. */
export const DEFAULT_LINK_BUTTON_TOPIC = "링크";
/**
 * 대가성 안내 기본 문구 — 제휴(affiliate) 링크일 때만 붙인다.
 * 쿠팡 파트너스 권장 문구(공정위 추천·보증 등에 관한 표시·광고 심사지침)를 그대로 쓴다.
 * "포함될 수 있어요" 같은 조건부·불확정 표현은 명확한 표시로 보지 않으므로 쓰지 않는다
 * (2026-12-19 Cowork 검토 반영 — 문구는 쿠팡 파트너스 안내 페이지 기준 확인).
 */
export const DEFAULT_AFFILIATE_DISCLOSURE =
  "이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.";

/** 링크를 즉시 보낼지(instant), 2단계 팔로우 버튼을 거칠지(follow_gate). */
export type ReplyMode = "instant" | "follow_gate";

/** 키워드별 링크. affiliate=true 면 최종 DM 에 대가성 안내를 붙인다. */
export type KeywordLink = { url: string; affiliate?: boolean };

/** 버튼 템플릿 버튼 — Instagram 은 postback 과 web_url 만 지원한다. */
export type TemplateButton =
  | { type: "postback"; title: string; payload: string }
  | { type: "web_url"; title: string; url: string };

/** message.attachment.payload — template_type="button" 카드. */
export type ButtonTemplatePayload = {
  template_type: "button";
  text: string;
  buttons: TemplateButton[];
};

/** 인스타그램 계정(전문 계정) 1개의 설정. 웹훅 entry.id = igUserId 로 찾는다. */
export type InstagramAccountConfig = {
  /** 내부 식별자 — 로그·이벤트 키·계정별 토큰 선택에 쓴다. */
  key: string;
  /** 이 계정의 Instagram 전문 계정 ID(웹훅 entry.id). legacy 단일 설정이면 비어 있고 모든 entry.id 를 받는다. */
  igUserId?: string;
  username?: string;
  /** 이 계정 전용 액세스 토큰. 없으면 기본 INSTAGRAM_SYSTEM_USER_TOKEN 을 쓴다. */
  token?: string;
  /** 기본 링크 허브 주소. 키워드별 링크(keywordLinks)가 있으면 그쪽이 우선. */
  linkHubUrl?: string;
  keywords: string[];
  replyMode: ReplyMode;
  /** 키워드별 모드 덮어쓰기(예: { "레시피": "follow_gate" }). */
  keywordModes?: Record<string, ReplyMode>;
  /** 팔로우 안내 문구에 들어가는 주제(예: "레시피·재료"). */
  topic?: string;
  /** 버튼 문구. 없으면 DEFAULT_FOLLOW_BUTTON_LABEL. */
  followButtonLabel?: string;
  /** 키워드별 링크 — 에피소드/주제별로 다른 주소를 보낼 때. */
  keywordLinks?: Record<string, KeywordLink>;
  /** 계정 기본 제휴 여부. keywordLinks[].affiliate 가 있으면 그쪽이 우선. */
  affiliate?: boolean;
  affiliateDisclosure?: string;
};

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
      /** Quick Reply 버튼을 눌러서 온 메시지면 그 payload. */
      quickReplyPayload?: string;
      isOwn: boolean;
    }
  | {
      kind: "postback";
      eventKey: string;
      igUserId: string;
      senderId: string;
      /** 버튼(postback)에서 온 payload. 2단계 버튼 클릭이 여기로 온다. */
      payload: string;
      isOwn: boolean;
    };

export type InstagramEnv = {
  /** 기본 토큰(legacy). 계정별 token 이 없을 때 쓴다. */
  token?: string;
  /** legacy 단일 설정 값 — 하위 호환·디버그용으로 남긴다. */
  linkHubUrl?: string;
  keywords: string[];
  /** 실제 처리에 쓰는 계정 목록. 계정별 설정이 없으면 legacy 단일 설정 1개로 채운다. */
  accounts: InstagramAccountConfig[];
};

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

const trimmed = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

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

const parseReplyMode = (value: unknown, fallback: ReplyMode): ReplyMode =>
  value === "instant" || value === "follow_gate" ? value : fallback;

function parseKeywordModes(value: unknown): Record<string, ReplyMode> | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const modes: Record<string, ReplyMode> = {};
  for (const [keyword, rawMode] of Object.entries(record)) {
    const key = keyword.trim();
    if (!key) continue;
    if (rawMode === "instant" || rawMode === "follow_gate") modes[key] = rawMode;
  }
  return Object.keys(modes).length > 0 ? modes : undefined;
}

function parseKeywordLinks(value: unknown): Record<string, KeywordLink> | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const links: Record<string, KeywordLink> = {};
  for (const [keyword, rawLink] of Object.entries(record)) {
    const key = keyword.trim();
    if (!key) continue;
    const directUrl = trimmed(rawLink);
    if (directUrl) {
      links[key] = { url: directUrl };
      continue;
    }
    const obj = asRecord(rawLink);
    const url = trimmed(obj?.url);
    if (!url) continue;
    links[key] = { url, ...(typeof obj?.affiliate === "boolean" ? { affiliate: obj.affiliate } : {}) };
  }
  return Object.keys(links).length > 0 ? links : undefined;
}

/**
 * 계정별 설정 JSON(INSTAGRAM_ACCOUNTS_JSON)을 읽는다.
 * 배열 또는 { accounts: [...] }. 잘못된 항목·잘못된 JSON 은 발송하지 않는 쪽으로
 * 떨어진다(엉뚱한 계정·링크로 DM 이 나가는 것보다 안전).
 */
function parseAccountsJson(raw: string, env: EnvRecord, defaultToken?: string): InstagramAccountConfig[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    console.error("[instagram] INSTAGRAM_ACCOUNTS_JSON 파싱 실패 — 계정 설정 없이 동작합니다", err);
    return [];
  }
  const list = Array.isArray(parsed) ? parsed : asArray(asRecord(parsed)?.accounts);
  const accounts: InstagramAccountConfig[] = [];

  list.forEach((item, index) => {
    const record = asRecord(item);
    if (!record) return;
    const username = trimmed(record.username);
    const igUserId = trimmed(record.igUserId) ?? trimmed(record.ig_user_id);
    if (!igUserId) {
      console.warn(`[instagram] INSTAGRAM_ACCOUNTS_JSON ${index + 1}번 항목에 igUserId 가 없어 건너뜁니다`);
      return;
    }
    const key = trimmed(record.key) ?? username ?? `account_${index + 1}`;
    const tokenEnvName = trimmed(record.tokenEnv);
    // tokenEnv 를 지정했으면 그 변수만 본다 — 비어 있을 때 다른 계정의 기본 토큰으로
    // 폴백하면 엉뚱한 계정 토큰으로 보내게 되므로 폴백하지 않는다.
    const token = tokenEnvName ? trimmed(env[tokenEnvName]) : (trimmed(record.token) ?? defaultToken);
    const keywordsRaw = Array.isArray(record.keywords)
      ? record.keywords
          .filter((keyword): keyword is string => typeof keyword === "string")
          .map((keyword) => keyword.trim())
          .filter(Boolean)
      : parseTriggerKeywords(trimmed(record.keywords) ?? env.INSTAGRAM_TRIGGER_KEYWORDS);

    accounts.push({
      key,
      igUserId,
      username,
      token,
      linkHubUrl: trimmed(record.linkHubUrl) ?? trimmed(record.link_hub_url),
      keywords: keywordsRaw.length > 0 ? keywordsRaw : [...DEFAULT_TRIGGER_KEYWORDS],
      replyMode: parseReplyMode(record.replyMode, "instant"),
      keywordModes: parseKeywordModes(record.keywordModes),
      topic: trimmed(record.topic),
      followButtonLabel: trimmed(record.followButtonLabel) ?? DEFAULT_FOLLOW_BUTTON_LABEL,
      keywordLinks: parseKeywordLinks(record.keywordLinks),
      affiliate: typeof record.affiliate === "boolean" ? record.affiliate : undefined,
      affiliateDisclosure: trimmed(record.affiliateDisclosure),
    });
  });

  return accounts;
}

export function findAccountForIgUser(env: InstagramEnv, igUserId: string): InstagramAccountConfig | undefined {
  // 정확히 일치하는 계정이 우선. igUserId 가 비어 있는 항목은 legacy 단일 설정(모든 ID 허용).
  return env.accounts.find((account) => account.igUserId === igUserId) ?? env.accounts.find((account) => !account.igUserId);
}

export function resolveReplyMode(account: InstagramAccountConfig, keyword: string): ReplyMode {
  if (account.keywordModes) {
    const exact = account.keywordModes[keyword];
    if (exact) return exact;
    const matchedKey = Object.keys(account.keywordModes).find(
      (key) => key.toLowerCase() === keyword.toLowerCase(),
    );
    if (matchedKey) return account.keywordModes[matchedKey];
  }
  return account.replyMode;
}

/** 키워드별 링크 → 계정 기본 링크 순서로 최종 링크와 제휴 여부를 고른다. */
export function resolveAccountLink(
  account: InstagramAccountConfig,
  keyword?: string,
): { url: string; affiliate: boolean } | undefined {
  if (keyword && account.keywordLinks) {
    const matchedKey = Object.keys(account.keywordLinks).find(
      (key) => key.toLowerCase() === keyword.toLowerCase(),
    );
    if (matchedKey) {
      const entry = account.keywordLinks[matchedKey];
      return { url: entry.url, affiliate: entry.affiliate ?? account.affiliate ?? false };
    }
  }
  if (account.linkHubUrl) return { url: account.linkHubUrl, affiliate: account.affiliate ?? false };
  return undefined;
}

/** 버튼 payload — "ig_follow_v1:<키워드>". 버튼 클릭 웹훅에서 어느 키워드인지 복원한다. */
export function buildFollowGatePayload(keyword: string): string {
  return `${FOLLOW_GATE_PAYLOAD_PREFIX}${encodeURIComponent(keyword)}`;
}

export function parseFollowGatePayload(payload: string | undefined): string | undefined {
  if (!payload) return undefined;
  const value = payload.trim();
  if (!value.startsWith(FOLLOW_GATE_PAYLOAD_PREFIX)) return undefined;
  const encoded = value.slice(FOLLOW_GATE_PAYLOAD_PREFIX.length);
  if (!encoded) return undefined;
  try {
    const decoded = decodeURIComponent(encoded);
    return decoded.trim() || undefined;
  } catch {
    return undefined;
  }
}

/** postback 웹훅에 mid 가 없을 때 쓰는 결정적 이벤트 키(Meta 재시도 시 같은 값). */
export function buildPostbackEventKey(
  igUserId: string,
  senderId: string,
  timestamp: string | undefined,
  payload: string,
): string {
  const digest = createHash("sha256")
    .update([igUserId, senderId, timestamp ?? "", payload].join("|"), "utf8")
    .digest("hex")
    .slice(0, 32);
  return `pb:${digest}`;
}

/** KST 기준 날짜 키(YYYY-MM-DD). */
export function kstDateKey(at: Date): string {
  return new Date(at.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 2단계 버튼 클릭의 이벤트 키 — 같은 사람이 같은 날 같은 키워드 버튼을 여러 번
 * 눌러도 링크 DM 은 한 번만 가게 한다(버튼 연타로 스팸이 되는 걸 막는다).
 * 날짜가 바뀌면 새 키가 되어 다음 날 다시 요청하는 건 정상 처리된다.
 */
export function buildFollowGateCompleteEventKey(
  accountKey: string,
  recipientHash: string,
  keyword: string,
  at: Date,
): string {
  return `fg:${accountKey}:${recipientHash}:${encodeURIComponent(keyword.toLowerCase())}:${kstDateKey(at)}`;
}

/**
 * 웹훅 본문을 처리 단위로 편다. Meta 는 댓글을 `changes[field=comments]`,
 * DM·버튼 클릭을 `messaging[]` 로 보내거나(Instagram Login),
 * Unified Login(Facebook Login for Business)은 모든 필드를 `changes[field=...]`
 * (`messages`·`messaging_postbacks`)로 보낸다(2026-12-20 실측 — 버튼 클릭이
 * `changes[field=messaging_postbacks]` 로 오는데 `messaging[]` 만 읽고 있어 놓쳤다).
 * 두 모양을 모두 읽는다. 읽을 수 없는 항목은 조용히 버린다 — 형식이 조금 달라도
 * 500 으로 재시도를 유발하지 않는 쪽이 안전하다.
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

    // messaging[] 항목 · changes[field=messages|messaging_postbacks].value 둘 다 같은 모양이다.
    const parseMessagingItem = (item: Record<string, unknown>): NormalizedTask | undefined => {
      const senderId = asString(asRecord(item.sender)?.id);

      // 버튼(postback) 클릭 — 2단계 · 팔로우 확인 버튼이 이 이벤트로 온다.
      const postback = asRecord(item.postback);
      if (postback) {
        const payload = asString(postback.payload);
        if (!senderId || !payload) return undefined;
        const mid = asString(postback.mid);
        const timestamp =
          typeof item.timestamp === "number" || typeof item.timestamp === "string"
            ? String(item.timestamp)
            : undefined;
        return {
          kind: "postback",
          eventKey: mid ?? buildPostbackEventKey(igUserId, senderId, timestamp, payload),
          igUserId,
          senderId,
          payload,
          isOwn: senderId === igUserId,
        };
      }

      const message = asRecord(item.message);
      if (!message) return undefined;
      // is_echo = 우리가 보낸 메시지가 되돌아온 것. 여기에 답하면 무한 루프가 된다.
      if (message.is_echo === true) return undefined;
      const mid = asString(message.mid);
      if (!mid || !senderId) return undefined;
      const quickReply = asRecord(message.quick_reply);
      const quickReplyPayload = asString(quickReply?.payload);
      return {
        kind: "message",
        eventKey: mid,
        igUserId,
        senderId,
        text: asString(message.text) ?? "",
        ...(quickReplyPayload ? { quickReplyPayload } : {}),
        isOwn: senderId === igUserId,
      };
    };

    for (const changeRaw of asArray(entry.changes)) {
      const change = asRecord(changeRaw);
      if (!change) continue;
      if (change.field === "comments") {
        const value = asRecord(change.value);
        if (!value) continue;
        // Unified Login(구 Facebook Login for Business) 웹훅은 댓글 ID 를 `comment_id` 로 보낸다.
        // 구 Instagram Login 방식은 `id` — 둘 다 읽어 어느 쪽이 와도 처리한다.
        const commentId = asString(value.comment_id) ?? asString(value.id);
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
        continue;
      }
      if (change.field === "messages" || change.field === "messaging_postbacks") {
        const value = change.value;
        for (const itemRaw of Array.isArray(value) ? value : [value]) {
          const item = asRecord(itemRaw);
          const task = item ? parseMessagingItem(item) : undefined;
          if (task) tasks.push(task);
        }
      }
    }

    for (const messagingRaw of asArray(entry.messaging)) {
      const messaging = asRecord(messagingRaw);
      if (!messaging) continue;
      const task = parseMessagingItem(messaging);
      if (task) tasks.push(task);
    }
  }
  return tasks;
}

/**
 * 팔로우 확인 버튼을 누를 때 생기는 메시지 제목인지 — 버튼 템플릿의 postback 클릭이
 * 일부 클라이언트(2026-12-20 실측: 인스타그램 웹)에서 payload 없이 버튼 제목만 담은
 * 일반 메시지로 오기도 해서, 그 제목을 2단계 버튼 클릭으로 이어 준다.
 */
export function isFollowGateButtonText(text: string | undefined, account: InstagramAccountConfig): boolean {
  if (!text) return false;
  const label = trimmed(account.followButtonLabel) ?? DEFAULT_FOLLOW_BUTTON_LABEL;
  return text.trim().toLowerCase() === label.trim().toLowerCase();
}

/** payload 없는 버튼 클릭 메시지에 쓸 기본 키워드 — 계정에서 follow_gate 인 첫 키워드. */
export function defaultFollowGateKeyword(account: InstagramAccountConfig): string | undefined {
  return account.keywords.find((keyword) => resolveReplyMode(account, keyword) === "follow_gate");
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

export type LinkMessageOptions = {
  /** 제휴 링크면 true — 최종 DM 에 대가성 안내 문구를 붙인다. */
  affiliate?: boolean;
  affiliateDisclosure?: string;
};

/**
 * 최종 링크 버튼 카드의 본문 — 첫 줄 자동 안내 고지, (제휴 시) 대가성 안내,
 * 버튼 안내, 끝에 수신거부 안내. 링크 주소는 본문이 아니라 web_url 버튼이 연다.
 */
export function buildLinkMessage(options: LinkMessageOptions = {}): string {
  const lines = ["자동 안내로 답장드려요. 요청하신 링크예요."];
  if (options.affiliate) {
    // 공정위 심사지침은 대가성 안내를 "제목 또는 첫 부분"에 표시하라고 한다 —
    // 버튼(링크)보다 위, 본문 첫 부분에 온다.
    lines.push(trimmed(options.affiliateDisclosure) ?? DEFAULT_AFFILIATE_DISCLOSURE);
  }
  lines.push("아래 버튼을 눌러 링크를 확인해 주세요.", "", '그만 받으시려면 "그만"이라고 답장해 주세요.');
  return lines.join("\n");
}

/**
 * 1단계 팔로우 확인 버튼 카드의 본문 — 링크는 아직 넣지 않는다(버튼을 눌러야 링크가 간다).
 * 버튼(postback)은 buildFollowGateButtonTemplate 이 붙인다.
 */
export function buildFollowGatePrompt(): string {
  return [
    "아래 버튼을 눌러 팔로우 여부를 확인해주세요. 확인 후 요청하신 정보를 보내드릴게요.",
    "",
    '그만 받으시려면 "그만"이라고 답장해 주세요.',
  ].join("\n");
}

const clampText = (value: string, max: number): string => (value.length > max ? value.slice(0, max) : value);

/** 링크 버튼 제목 — "{topic} 바로가기"(20자 제한). topic 이 없으면 계정 이름으로 고른다. */
export function buildLinkButtonTitle(
  account: Pick<InstagramAccountConfig, "topic" | "key" | "username">,
): string {
  let subject = trimmed(account.topic);
  if (!subject) {
    const hint = `${account.key} ${account.username ?? ""}`.toLowerCase();
    // @tradule.official 설정에는 topic 이 없다 — 브랜드명으로 "트레쥴 바로가기".
    subject = hint.includes("tradule") ? "트레쥴" : DEFAULT_LINK_BUTTON_TOPIC;
  }
  const suffix = " 바로가기";
  return `${clampText(subject, BUTTON_TITLE_MAX_LENGTH - suffix.length)}${suffix}`;
}

/** 버튼 템플릿 payload — 제목 20자·본문 640자·버튼 3개 제한을 지켜 만든다. */
export function buildButtonTemplate(text: string, buttons: TemplateButton[]): ButtonTemplatePayload {
  return {
    template_type: "button",
    text: clampText(text, BUTTON_TEMPLATE_TEXT_MAX_LENGTH),
    buttons: buttons.slice(0, BUTTON_TEMPLATE_MAX_BUTTONS).map((button) =>
      button.type === "web_url"
        ? { type: "web_url", title: clampText(button.title, BUTTON_TITLE_MAX_LENGTH), url: button.url }
        : {
            type: "postback",
            title: clampText(button.title, BUTTON_TITLE_MAX_LENGTH),
            payload: clampText(button.payload, POSTBACK_PAYLOAD_MAX_LENGTH),
          },
    ),
  };
}

/** 1단계 팔로우 확인 버튼 카드 — 버튼 하나(postback), payload 에 키워드를 싣는다. */
export function buildFollowGateButtonTemplate(
  keyword: string,
  buttonLabel?: string,
): ButtonTemplatePayload {
  const label = trimmed(buttonLabel) ?? DEFAULT_FOLLOW_BUTTON_LABEL;
  return buildButtonTemplate(buildFollowGatePrompt(), [
    { type: "postback", title: label, payload: buildFollowGatePayload(keyword) },
  ]);
}

export type LinkButtonTemplateOptions = LinkMessageOptions & {
  /** 버튼 제목. 없으면 계정 topic 없이 기본 "링크 바로가기" 로 만든다. */
  buttonTitle?: string;
};

/** 2단계(또는 instant) 링크 버튼 카드 — 본문 아래 web_url 버튼이 링크를 연다. */
export function buildLinkButtonTemplate(
  linkHubUrl: string,
  options: LinkButtonTemplateOptions = {},
): ButtonTemplatePayload {
  const title = trimmed(options.buttonTitle) ?? `${DEFAULT_LINK_BUTTON_TOPIC} 바로가기`;
  return buildButtonTemplate(buildLinkMessage(options), [{ type: "web_url", title, url: linkHubUrl }]);
}

/** 댓글에 남기는 공개 답글 — 링크는 DM 으로만 보낸다(공개 댓글에 홍보 링크를 붙이지 않는다). */
export function buildCommentReply(username: string | undefined, mode: ReplyMode = "instant"): string {
  const who = username ? `@${username}님, ` : "";
  if (mode === "follow_gate") {
    return `${who}요청하신 내용을 DM으로 보내드렸어요. DM에서 버튼을 눌러 링크를 받아 주세요.`;
  }
  return `${who}요청하신 링크를 DM으로 보내드렸어요.`;
}

/** 수신거부 확인 — 한 번만 보내고 이후로는 아무것도 보내지 않는다. */
export function buildStopConfirmation(): string {
  // 예전 문구는 "필요하실 때 다시 댓글이나 DM 주시면 안내드릴게요" 였지만, opt-out 은
  // 영구라 다시 요청해도 답이 가지 않는다 — 실제 동작과 맞게 고쳤다(Cowork 검토 2026-12-17).
  return "자동 안내를 멈췄어요. 이후로는 다시 안내드리지 않아요.";
}

export function readInstagramEnv(env: EnvRecord = process.env): InstagramEnv {
  const token = env.INSTAGRAM_SYSTEM_USER_TOKEN?.trim() || undefined;
  const keywords = parseTriggerKeywords(env.INSTAGRAM_TRIGGER_KEYWORDS);
  const linkHubUrl = env.LINK_HUB_URL?.trim() || undefined;

  const accountsJson = env.INSTAGRAM_ACCOUNTS_JSON?.trim();
  if (accountsJson) {
    const accounts = parseAccountsJson(accountsJson, env, token);
    if (accounts.length === 0) {
      console.warn("[instagram] INSTAGRAM_ACCOUNTS_JSON 에 유효한 계정이 없어 모든 이벤트를 건너뜁니다");
    }
    return { token, linkHubUrl, keywords, accounts };
  }

  // legacy 단일 설정 — 기존 환경변수만으로 동작하고, igUserId 가 없어 모든 entry.id 를 받는다.
  const legacyAccount: InstagramAccountConfig = {
    key: "default",
    token,
    linkHubUrl,
    keywords,
    replyMode: parseReplyMode(env.INSTAGRAM_REPLY_MODE?.trim(), "instant"),
    topic: env.INSTAGRAM_FOLLOW_TOPIC?.trim() || DEFAULT_FOLLOW_TOPIC,
    followButtonLabel: env.INSTAGRAM_FOLLOW_BUTTON_LABEL?.trim() || DEFAULT_FOLLOW_BUTTON_LABEL,
    affiliate: true,
    affiliateDisclosure: env.INSTAGRAM_AFFILIATE_DISCLOSURE?.trim() || DEFAULT_AFFILIATE_DISCLOSURE,
  };
  return { token, linkHubUrl, keywords, accounts: [legacyAccount] };
}
