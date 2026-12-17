import { describe, expect, it } from "vitest";
import { createDbReplyStore, purgeOldInstagramReplyLogs, REPLY_LOG_RETENTION_DAYS, type ReplyStore } from "./instagramReplyStore";

// 2026-12-17 피클 지시 "Meta 자동 DM 웹훅" — DB 기록 계층.
// 여기가 틀리면 같은 댓글에 DM 이 두 번 가거나(스팸 신고 → 계정 제재),
// "그만" 한 사람에게 다시 문자가 간다. 쿼리 결과에 따른 판정만 고정한다.

type QueryResult = { rows: unknown[]; rowCount?: number | null };

function fakeDb(handler: (sql: string, params?: unknown[]) => QueryResult | Promise<QueryResult>) {
  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  const db = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      return handler(sql, params);
    },
  };
  return { db: db as unknown as Parameters<typeof createDbReplyStore>[0], calls };
}

const NOW = new Date("2026-12-17T03:00:00Z");
const claimInput = { eventKey: "comment-1", kind: "comment" as const, recipientHash: "hash-1", now: NOW };

describe("claim — 발송 관문", () => {
  it("처음 보는 이벤트면 claimed (insert 가 1행)", async () => {
    const { db } = fakeDb((sql) =>
      sql.includes("insert into instagram_auto_replies") ? { rows: [{ event_key: "comment-1" }] } : { rows: [] },
    );
    const store: ReplyStore = createDbReplyStore(db);
    await expect(store.claim(claimInput)).resolves.toBe("claimed");
  });

  it("이미 처리한 이벤트면 duplicate (insert 가 0행 = Meta 재시도)", async () => {
    const { db, calls } = fakeDb(() => ({ rows: [] }));
    const store = createDbReplyStore(db);
    await expect(store.claim(claimInput)).resolves.toBe("duplicate");
    expect(calls).toHaveLength(1); // 더 볼 것도 없이 끝난다
  });

  it("수신거부한 사람이면 opted_out 으로 기록하고 버린다", async () => {
    const { db, calls } = fakeDb((sql) =>
      sql.includes("insert into instagram_auto_replies")
        ? { rows: [{ event_key: "comment-1" }] }
        : sql.includes("instagram_opt_outs")
          ? { rows: [{ "?column?": 1 }] }
          : { rows: [] },
    );
    const store = createDbReplyStore(db);
    await expect(store.claim(claimInput)).resolves.toBe("opted_out");
    const mark = calls.find((call) => call.sql.startsWith("update instagram_auto_replies"));
    expect(mark?.params).toEqual(["comment-1", "skipped", "opted_out"]);
  });

  it("같은 사람에게 24시간 안에 이미 보냈으면 cooldown", async () => {
    const { db, calls } = fakeDb((sql) => {
      if (sql.includes("insert into instagram_auto_replies")) return { rows: [{ event_key: "comment-1" }] };
      if (sql.includes("instagram_opt_outs")) return { rows: [] };
      if (sql.includes("status = 'sent'")) return { rows: [{ "?column?": 1 }] };
      return { rows: [] };
    });
    const store = createDbReplyStore(db);
    await expect(store.claim(claimInput)).resolves.toBe("cooldown");
    const cooldownCall = calls.find((call) => call.sql.includes("status = 'sent'"));
    // 24시간 전 시각으로 자른다.
    expect(cooldownCall?.params?.[2]).toEqual(new Date(NOW.getTime() - 24 * 60 * 60 * 1000));
  });

  it("DB 가 실패하면 unavailable — 보내지 않는 쪽으로 떨어진다", async () => {
    const { db } = fakeDb(() => {
      throw new Error("db down");
    });
    const store = createDbReplyStore(db);
    await expect(store.claim(claimInput)).resolves.toBe("unavailable");
  });
});

describe("claim — 수신거부는 쿨다운 검사를 건너뛴다", () => {
  // Cowork 검토 2026-12-17: 링크 DM 직후 "그만" 이 24시간 쿨다운에 막혀 기록되지 않았다.
  it("bypassCooldown 이면 쿨다운 쿼리 없이 claimed", async () => {
    const { db, calls } = fakeDb((sql) => {
      if (sql.includes("insert into instagram_auto_replies")) return { rows: [{ event_key: "mid-1" }] };
      if (sql.includes("instagram_opt_outs")) return { rows: [] };
      if (sql.includes("status = 'sent'")) return { rows: [{ "?column?": 1 }] }; // 쿨다운 중이어도
      return { rows: [] };
    });
    const store = createDbReplyStore(db);
    await expect(
      store.claim({ ...claimInput, eventKey: "mid-1", kind: "message", bypassCooldown: true }),
    ).resolves.toBe("claimed");
    expect(calls.some((call) => call.sql.includes("status = 'sent'"))).toBe(false);
  });

  it("bypassCooldown 이어도 중복 이벤트와 수신거부는 그대로 막는다", async () => {
    const dup = fakeDb(() => ({ rows: [] }));
    await expect(
      createDbReplyStore(dup.db).claim({ ...claimInput, kind: "message", bypassCooldown: true }),
    ).resolves.toBe("duplicate");

    const optedOut = fakeDb((sql) =>
      sql.includes("insert into instagram_auto_replies")
        ? { rows: [{ event_key: "mid-2" }] }
        : sql.includes("instagram_opt_outs")
          ? { rows: [{ "?column?": 1 }] }
          : { rows: [] },
    );
    await expect(
      createDbReplyStore(optedOut.db).claim({
        ...claimInput,
        eventKey: "mid-2",
        kind: "message",
        bypassCooldown: true,
      }),
    ).resolves.toBe("opted_out");
  });
});

describe("mark / optOut", () => {
  it("발송 결과는 detail 을 300자로 잘라 남긴다", async () => {
    const { db, calls } = fakeDb(() => ({ rows: [] }));
    const store = createDbReplyStore(db);
    await store.mark("comment-1", "failed", "x".repeat(500));
    expect(calls[0].sql).toContain("update instagram_auto_replies");
    expect((calls[0].params?.[2] as string).length).toBe(300);
  });

  it("수신거부는 중복이어도 조용히 넘어간다(on conflict do nothing)", async () => {
    const { db, calls } = fakeDb(() => ({ rows: [] }));
    const store = createDbReplyStore(db);
    await store.optOut("hash-1");
    expect(calls[0].sql).toContain("on conflict (recipient_hash) do nothing");
    expect(calls[0].params).toEqual(["hash-1"]);
  });

  it("기록 실패가 발송 흐름을 깨뜨리지 않는다(예외를 삼킨다)", async () => {
    const { db } = fakeDb(() => {
      throw new Error("db down");
    });
    const store = createDbReplyStore(db);
    await expect(store.mark("comment-1", "sent")).resolves.toBeUndefined();
    await expect(store.optOut("hash-1")).resolves.toBeUndefined();
  });
});

describe("30일 보관 정리", () => {
  it("30일 지난 행만 지우고 지운 수를 돌려준다", async () => {
    const { db, calls } = fakeDb(() => ({ rows: [], rowCount: 7 }));
    const deleted = await purgeOldInstagramReplyLogs(NOW, db);
    expect(deleted).toBe(7);
    expect(calls[0].params?.[0]).toEqual(
      new Date(NOW.getTime() - REPLY_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000),
    );
  });

  it("정리 실패는 크론 응답을 깨지 않는다(0)", async () => {
    const { db } = fakeDb(() => {
      throw new Error("db down");
    });
    await expect(purgeOldInstagramReplyLogs(NOW, db)).resolves.toBe(0);
  });
});
