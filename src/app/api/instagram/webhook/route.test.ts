import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { signWebhookBody } from "@/lib/server/instagramWebhook";

// 2026-12-17 피클 지시 "Meta 자동 DM 웹훅" — 라우트 계약 검증.
// ① 서명이 틀리면 401/403 으로 막고 처리도 시작하지 않는다.
// ② 서명이 맞으면 200 을 먼저 돌려주고 처리(after)는 응답 뒤에 한다.
// ③ 토큰 미설정 시 크래시 없이 500(설정 누락)이고, 검증 토큰 불일치는 403.

const pending: Array<() => Promise<void>> = [];

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: (callback: () => unknown) => {
      pending.push(async () => {
        await callback();
      });
    },
  };
});

const processMock = vi.fn(async () => ({ received: 0, sent: 0, skipped: 0, failed: 0 }));
const receivedBodies: unknown[] = [];
vi.mock("@/lib/server/instagramReply", () => ({
  createProcessDeps: () => ({ store: {}, graph: null, env: { keywords: [] } }),
  processInstagramWebhook: (body: unknown) => {
    receivedBodies.push(body);
    return processMock();
  },
}));

import { GET, POST } from "./route";

const SECRET = "test-app-secret";
const BODY = JSON.stringify({ object: "instagram", entry: [] });

function postRequest(body: string, signature?: string | null) {
  const headers = new Headers({ "content-type": "application/json" });
  if (signature !== null) headers.set("x-hub-signature-256", signature ?? signWebhookBody(body, SECRET));
  return new NextRequest("https://www.tradule.co.kr/api/instagram/webhook", { method: "POST", body, headers });
}

function getRequest(query: string) {
  return new NextRequest(`https://www.tradule.co.kr/api/instagram/webhook?${query}`);
}

describe("GET /api/instagram/webhook — Meta 등록 검증", () => {
  beforeEach(() => {
    vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "verify-1234");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("토큰이 같으면 challenge 를 평문으로 그대로 돌려준다", async () => {
    const response = await GET(getRequest("hub.mode=subscribe&hub.verify_token=verify-1234&hub.challenge=1158201444"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("1158201444");
    expect(response.headers.get("content-type")).toContain("text/plain");
  });

  it("토큰이 다르면 403", async () => {
    const response = await GET(getRequest("hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1158201444"));
    expect(response.status).toBe(403);
  });

  it("mode 가 subscribe 가 아니면 403", async () => {
    const response = await GET(getRequest("hub.mode=unsubscribe&hub.verify_token=verify-1234&hub.challenge=1"));
    expect(response.status).toBe(403);
  });

  it("검증 토큰 환경변수가 없으면 500(설정 누락) — 통과시키지 않는다", async () => {
    vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "");
    const response = await GET(getRequest("hub.mode=subscribe&hub.verify_token=&hub.challenge=1"));
    expect(response.status).toBe(500);
  });
});

describe("POST /api/instagram/webhook — 이벤트 수신", () => {
  beforeEach(() => {
    pending.length = 0;
    receivedBodies.length = 0;
    processMock.mockClear();
    vi.stubEnv("META_APP_SECRET", SECRET);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("서명이 맞으면 200 을 돌려주고, 처리는 응답 뒤(after)에 한다", async () => {
    const response = await POST(postRequest(BODY));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    // 응답 시점에는 아직 처리 전 — Meta 재시도를 막는 게 목적이다.
    expect(processMock).not.toHaveBeenCalled();

    for (const run of pending) await run();
    expect(processMock).toHaveBeenCalledTimes(1);
    expect(receivedBodies[0]).toEqual({ object: "instagram", entry: [] });
  });

  it("서명 헤더가 없으면 401, 처리하지 않는다", async () => {
    const response = await POST(postRequest(BODY, null));
    expect(response.status).toBe(401);
    expect(pending).toHaveLength(0);
  });

  it("본문이 변조되면(서명 불일치) 403, 처리하지 않는다", async () => {
    const tampered = JSON.stringify({ object: "instagram", entry: [{ id: "1" }] });
    const response = await POST(postRequest(tampered, signWebhookBody(BODY, SECRET)));
    expect(response.status).toBe(403);
    expect(pending).toHaveLength(0);
  });

  it("앱 시크릿이 없으면 403 — 아무나 DM 발송을 트리거할 수 없다", async () => {
    vi.stubEnv("META_APP_SECRET", "");
    const response = await POST(postRequest(BODY));
    expect(response.status).toBe(403);
    expect(pending).toHaveLength(0);
  });

  it("본문이 JSON 이 아니면 400(서명은 맞는 경우)", async () => {
    const response = await POST(postRequest("not-json"));
    expect(response.status).toBe(400);
    expect(pending).toHaveLength(0);
  });

  it("2단계 버튼 클릭(postback) 본문도 서명 검증 후 after 로 처리한다", async () => {
    const postbackBody = JSON.stringify({
      object: "instagram",
      entry: [
        {
          id: "17841400000000000",
          messaging: [
            {
              sender: { id: "999" },
              postback: { title: "팔로우 완료! 링크 받기", payload: "ig_follow_v1:%EB%A0%88%EC%8B%9C%ED%94%BC" },
            },
          ],
        },
      ],
    });
    const response = await POST(postRequest(postbackBody));
    expect(response.status).toBe(200);
    expect(processMock).not.toHaveBeenCalled();
    for (const run of pending) await run();
    expect(processMock).toHaveBeenCalledTimes(1);
    expect(receivedBodies[0]).toEqual(JSON.parse(postbackBody));
  });

  it("2단계 버튼 클릭 본문이라도 서명이 틀리면 403 으로 막는다", async () => {
    const postbackBody = JSON.stringify({
      object: "instagram",
      entry: [{ id: "17841400000000000", messaging: [{ sender: { id: "999" }, postback: { payload: "x" } }] }],
    });
    const response = await POST(postRequest(postbackBody, signWebhookBody(BODY, SECRET)));
    expect(response.status).toBe(403);
    expect(pending).toHaveLength(0);
  });
});
