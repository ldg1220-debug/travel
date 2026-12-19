import { beforeEach, describe, expect, it, vi } from "vitest";

const queries = vi.hoisted(() => ({ list: [] as { sql: string; params: unknown[] }[], rows: [] as { cache_key: string; n: number }[] }));
vi.mock("./db", () => ({
  pool: {
    query: async (sql: string, params: unknown[]) => {
      queries.list.push({ sql, params });
      if (/^\s*select/i.test(sql)) {
        const p = params[0];
        return { rows: queries.rows.filter((r) => (Array.isArray(p) ? p.includes(r.cache_key) : r.cache_key.startsWith(String(p).replace("%", "")))) };
      }
      return { rows: [] };
    },
  },
}));
const afterCbs = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("next/server", () => ({ after: (fn: () => unknown) => afterCbs.push(fn) }));

import { courseMapRenderDayKey, courseMapRenderDeployKey, getCourseMapRenderHealth, recordCourseMapRender, recordCourseMapRenderAfter } from "./courseMapRenderStats";
import { mapsDayKey } from "./mapsBudget";

const NOW = new Date("2026-12-19T07:30:00Z");

describe("courseMapRenderStats", () => {
  beforeEach(() => {
    queries.list.length = 0;
    queries.rows.length = 0;
    afterCbs.length = 0;
    process.env.VERCEL_GIT_COMMIT_SHA = "abcdef1234567";
  });

  it("날짜 기준이 maps.static 일 카운터와 같다(태평양 시간)", () => {
    expect(courseMapRenderDayKey(NOW).split(":")[1]).toBe(mapsDayKey("static", NOW).split(":").pop());
  });

  it("렌더 1회 = 일·배포 카운터 +1 두 번", async () => {
    await recordCourseMapRender(NOW);
    expect(queries.list.map((q) => q.params[0])).toEqual([courseMapRenderDayKey(NOW), courseMapRenderDeployKey("abcdef1", NOW)]);
  });

  it("after() 로 응답 뒤에 쓴다 — 호출 시점엔 쓰지 않는다", async () => {
    await recordCourseMapRenderAfter(NOW);
    expect(queries.list).toHaveLength(0);
    await afterCbs[0]();
    expect(queries.list).toHaveLength(2);
  });

  it("health: 오늘·7일·현재 배포 첫 3시간", async () => {
    const day = (n: number) => courseMapRenderDayKey(new Date(NOW.getTime() - n * 86_400_000));
    queries.rows.push({ cache_key: day(0), n: 13 }, { cache_key: day(2), n: 5 }, { cache_key: day(9), n: 99 });
    queries.rows.push(
      { cache_key: courseMapRenderDeployKey("abcdef1", new Date("2026-12-19T07:10:00Z")), n: 11 },
      { cache_key: courseMapRenderDeployKey("abcdef1", new Date("2026-12-19T09:10:00Z")), n: 2 },
      { cache_key: courseMapRenderDeployKey("abcdef1", new Date("2026-12-19T11:10:00Z")), n: 4 },
    );
    const h = await getCourseMapRenderHealth(NOW);
    expect(h?.todayCount).toBe(13);
    expect(h?.last7Days).toBe(18);
    expect(h?.currentDeploy).toEqual({ id: "abcdef1", firstHourUtc: "2026-12-19T07", firstThreeHours: 13, total: 17 });
  });
});
