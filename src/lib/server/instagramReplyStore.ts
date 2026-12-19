import { pool } from "@/lib/server/db";

/**
 * Instagram 자동 안내의 중복·쿨다운·수신거부 기록.
 * 등록: 2026-12-17 피클 지시(dossier §2.2 "반드시 지키는 선").
 *
 * 원칙: 한 댓글에 한 번, 한 사람에게 하루 한 번. 같은 사람에게 짧은 시간에
 * 여러 번 DM 이 가면 스팸으로 신고돼 계정이 제재받는다 — 그래서 발송 전에
 * 반드시 claim() 을 통과시키고, 기록을 못 남기는 상황(DB 없음·오류)에서는
 * "보내지 않는" 쪽(fail closed)으로 떨어진다.
 */

export type ClaimInput = {
  /** 댓글 ID 또는 메시지 mid — 이것으로 1회성을 판정한다. */
  eventKey: string;
  kind: "comment" | "message" | "postback";
  /** IGSID 해시(instagramWebhook.hashRecipient). 원본 ID 는 저장하지 않는다. */
  recipientHash: string;
  now: Date;
  /**
   * 수신거부("그만") 요청은 24시간 쿨다운을 건너뛴다. 링크 DM 을 받은 직후
   * "그만"이라고 답하는 가장 흔한 흐름이 쿨다운에 걸려 수신거부가 기록되지
   * 않던 문제(Cowork 검토 2026-12-17)를 막는다. 이벤트 1회성·수신거부 기록은
   * 그대로 적용된다 — 쿨다운만 건너뛴다.
   */
  bypassCooldown?: boolean;
};

export type ClaimResult = "claimed" | "duplicate" | "cooldown" | "opted_out" | "unavailable";

export type ReplyStatus = "sent" | "failed" | "skipped";

export type ReplyStore = {
  claim(input: ClaimInput): Promise<ClaimResult>;
  mark(eventKey: string, status: ReplyStatus, detail?: string): Promise<void>;
  optOut(recipientHash: string): Promise<void>;
};

/** 같은 사람에게 자동 DM 을 다시 보내기까지의 최소 간격. */
export const RECIPIENT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/** 이벤트·발송 기록 보관 기간(dossier §2.3 — 30일). */
export const REPLY_LOG_RETENTION_DAYS = 30;

type Queryable = Pick<typeof pool, "query">;

export function createDbReplyStore(db: Queryable = pool): ReplyStore {
  return {
    async claim({ eventKey, kind, recipientHash, now, bypassCooldown }) {
      try {
        // 1) 이벤트 1회성: 기본 키 충돌이면 Meta 재시도이거나 중복 이벤트다.
        const inserted = await db.query<{ event_key: string }>(
          `insert into instagram_auto_replies (event_key, kind, recipient_hash, created_at)
           values ($1, $2, $3, $4)
           on conflict (event_key) do nothing
           returning event_key`,
          [eventKey, kind, recipientHash, now],
        );
        if (inserted.rows.length === 0) return "duplicate";

        // 2) 수신거부는 영구다 — "그만" 한 번이면 이후 모든 이벤트를 버린다.
        const optedOut = await db.query(
          "select 1 from instagram_opt_outs where recipient_hash = $1 limit 1",
          [recipientHash],
        );
        if (optedOut.rows.length > 0) {
          await this.mark(eventKey, "skipped", "opted_out");
          return "opted_out";
        }

        // 3) 같은 사람에게 하루 한 번만. 실패·스킵은 세지 않는다(보내지 못한 건 제한할 이유가 없다).
        //    수신거부 요청(bypassCooldown)은 여기를 건너뛴다 — 쿨다운 때문에 "그만"을
        //    놓치면 그 사람에게 계속 DM 이 가고, 그게 가장 큰 정책 위반이다.
        if (!bypassCooldown) {
          const recent = await db.query(
            `select 1 from instagram_auto_replies
              where recipient_hash = $1 and event_key <> $2 and status = 'sent' and created_at > $3
              limit 1`,
            [recipientHash, eventKey, new Date(now.getTime() - RECIPIENT_COOLDOWN_MS)],
          );
          if (recent.rows.length > 0) {
            await this.mark(eventKey, "skipped", "cooldown");
            return "cooldown";
          }
        }

        return "claimed";
      } catch (err) {
        console.error("[instagram] 중복 확인 실패 — 발송하지 않습니다", err);
        return "unavailable";
      }
    },

    async mark(eventKey, status, detail) {
      try {
        await db.query("update instagram_auto_replies set status = $2, detail = $3 where event_key = $1", [
          eventKey,
          status,
          detail?.slice(0, 300) ?? null,
        ]);
      } catch (err) {
        console.error("[instagram] 발송 결과 기록 실패", err);
      }
    },

    async optOut(recipientHash) {
      try {
        await db.query(
          `insert into instagram_opt_outs (recipient_hash) values ($1)
           on conflict (recipient_hash) do nothing`,
          [recipientHash],
        );
      } catch (err) {
        console.error("[instagram] 수신거부 기록 실패", err);
      }
    },
  };
}

/**
 * DB 없이 도는 자리(로컬 개발, 테스트)용. 서버리스 인스턴스마다 하나뿐이라
 * 완전한 1회성을 보장하지 못한다 — 운영은 반드시 DATABASE_URL 을 채운다.
 */
export function createMemoryReplyStore(): ReplyStore {
  const events = new Map<string, { status: ReplyStatus; createdAt: number; recipientHash: string }>();
  const optOuts = new Set<string>();
  return {
    async claim({ eventKey, recipientHash, now, bypassCooldown }) {
      if (events.has(eventKey)) return "duplicate";
      events.set(eventKey, { status: "skipped", createdAt: now.getTime(), recipientHash });
      if (optOuts.has(recipientHash)) {
        events.set(eventKey, { status: "skipped", createdAt: now.getTime(), recipientHash });
        return "opted_out";
      }
      if (!bypassCooldown) {
        for (const [key, event] of events) {
          if (key === eventKey || event.status !== "sent" || event.recipientHash !== recipientHash) continue;
          if (event.createdAt > now.getTime() - RECIPIENT_COOLDOWN_MS) return "cooldown";
        }
      }
      events.set(eventKey, { status: "skipped", createdAt: now.getTime(), recipientHash });
      return "claimed";
    },
    async mark(eventKey, status) {
      const event = events.get(eventKey);
      if (event) event.status = status;
    },
    async optOut(recipientHash) {
      optOuts.add(recipientHash);
    },
  };
}

let cachedStore: ReplyStore | undefined;

export function getInstagramReplyStore(): ReplyStore {
  if (!cachedStore) {
    cachedStore = process.env.DATABASE_URL ? createDbReplyStore() : createMemoryReplyStore();
    if (!process.env.DATABASE_URL) {
      console.warn("[instagram] DATABASE_URL 이 없어 메모리 기록으로 동작합니다 — 중복 방지가 인스턴스 안에서만 보장됩니다");
    }
  }
  return cachedStore;
}

/** 30일 지난 이벤트 기록 정리 — /api/cron/purge-deleted-accounts 가 매일 부른다. */
export async function purgeOldInstagramReplyLogs(now: Date = new Date(), db: Queryable = pool): Promise<number> {
  try {
    const cutoff = new Date(now.getTime() - REPLY_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const result = await db.query("delete from instagram_auto_replies where created_at < $1", [cutoff]);
    return result.rowCount ?? 0;
  } catch (err) {
    console.error("[instagram] 오래된 기록 정리 실패", err);
    return 0;
  }
}
