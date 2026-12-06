import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FUNNEL_UNION_SQL, shortErrorMessage } from "./adminCoreMetrics";

const SRC = readFileSync(join(__dirname, "adminCoreMetrics.ts"), "utf8");
const SCHEMA = readFileSync(join(__dirname, "../../server/db/schema.sql"), "utf8");

describe("adminCoreMetrics SQL", () => {
  it("feature_events 의 사용자 컬럼은 \"userId\" — user_id 는 없다(#614: 방문자 조회 실패 → 핵심 지표 칸 사라짐)", () => {
    const table = SCHEMA.slice(SCHEMA.indexOf("CREATE TABLE IF NOT EXISTS feature_events"), SCHEMA.indexOf("ENABLE ROW LEVEL SECURITY", SCHEMA.indexOf("CREATE TABLE IF NOT EXISTS feature_events")));
    expect(table).toContain('"userId"');
    expect(table).not.toMatch(/\buser_id\b/);
    expect(SRC).not.toMatch(/\buser_id\b/);
  });

  it("퍼널 union all 의 step 은 text 로 명시", () => {
    expect(FUNNEL_UNION_SQL).toContain("::text as step");
    expect(FUNNEL_UNION_SQL.split("union all")).toHaveLength(5);
  });

  it("오류 메시지는 첫 줄만·연결 문자열 가림·120자 이내", () => {
    const m = shortErrorMessage(new Error("boom postgres://u:p@h/db\nselect secret " + "x".repeat(300)));
    expect(m).not.toContain("select secret");
    expect(m).not.toContain("u:p@h");
    expect(m.length).toBeLessThanOrEqual(120);
  });
});
