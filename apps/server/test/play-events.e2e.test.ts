import { freshEditRequest, truncateUsers, uniqueUsername } from "./helpers";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { purgePlayEvents, rollupPlayEvents } from "@actiwave/db/telemetry";
import { createTestApp } from "./app";
import { PLAY_EVENTS_RATE_PER_MIN, PlayEventsService } from "../src/modules/publishing/play-events.service";

/**
 * 游玩埋点(ADR-062):匿名上报 → 只收已发布作品与版本 → 体积与限频 → 按天聚合与清理。
 */
let app: NestFastifyApplication;
let pg: postgres.Sql;
const drizzleDb = createDb(process.env.DATABASE_URL!, 2);
let token: string;
let publishedId: string;
let draftId: string;
const as = () => ({ authorization: `Bearer ${token}` });
const session = "s_test_session_01";
const batch = (extra: Record<string, unknown> = {}) => ({
  version: 1,
  session,
  platform: "web",
  events: [{ type: "start", key: "new" }, { type: "shot", key: "s1" }, { type: "choice", key: "o1", ms: 4200 }],
  ...extra,
});
const post = (id: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: `/api/works/${id}/events`, payload: payload as Record<string, unknown>, headers: { "x-real-ip": "203.0.113.7", ...headers } });

async function createProject(title: string, publish: boolean): Promise<string> {
  const created = await app.inject({ method: "POST", url: "/api/creator/projects", headers: as(), payload: { title, synopsis: "e2e" } });
  const id = created.json().id as string;
  if (!publish) return id;
  const mkShot = async (description: string) => {
    const res = await app.inject({ method: "POST", url: `/api/creator/projects/${id}/shots`, headers: as(), payload: { title: description.slice(0, 8) } });
    const slug = res.json().id as string;
    await app.inject(await freshEditRequest(app, {
      method: "PATCH", url: `/api/creator/projects/${id}/shots/${slug}`, headers: as(),
      payload: { beats: [{ id: `b_${slug}`, durationMs: 2000, description }] },
    }));
    return slug;
  };
  const sOpen = await mkShot("雨夜。");
  const sEnd = await mkShot("天亮。");
  await app.inject(await freshEditRequest(app, {
    method: "PUT", url: `/api/creator/projects/${id}/graph`, headers: as(),
    payload: {
      graph: {
        nodes: [{ id: "n_start", kind: "start" }, { id: "n_open", kind: "shot", shot: sOpen }, { id: "n_end", kind: "ending", shot: sEnd }],
        edges: [{ from: "n_start", to: "n_open" }, { from: "n_open", to: "n_end" }],
      },
      baseVersion: 0,
    },
  }));
  await app.inject(await freshEditRequest(app, { method: "PATCH", url: `/api/creator/projects/${id}`, headers: as(), payload: { visibility: "public" } }));
  const pub = await app.inject(await freshEditRequest(app, { method: "POST", url: `/api/creator/projects/${id}/publish`, headers: as(), payload: {} }));
  expect(pub.statusCode).toBe(201);
  return id;
}

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  pg = postgres(process.env.DATABASE_URL!, { max: 1 });
  const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("tel"), password: "password123" } });
  token = res.json().accessToken as string;
  await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers: as() });
  publishedId = await createProject("埋点作品", true);
  draftId = await createProject("草稿作品", false);
});

beforeEach(async () => {
  app.get(PlayEventsService).resetForTest();
  await pg`delete from c_play_events`;
  await pg`delete from c_play_daily`;
});

afterAll(async () => {
  await app.close();
  await pg.end();
});

describe("游玩埋点上报(e2e,ADR-062)", () => {
  it("已发布作品:匿名上报写入,只存作品、版本、类型、参数、时长、端、语言与会话", async () => {
    const r = await post(publishedId, batch());
    expect(r.statusCode).toBe(204);
    const rows = await pg`select * from c_play_events where project_id = ${publishedId} order by id`;
    expect(rows.map((x) => [x.type, x.key, x.ms])).toEqual([["start", "new", null], ["shot", "s1", null], ["choice", "o1", 4200]]);
    expect(rows[0]).toMatchObject({ version: 1, platform: "web", session, lang: "" });
    expect(Object.keys(rows[0]!).sort()).toEqual(["created_at", "id", "key", "lang", "ms", "platform", "project_id", "session", "type", "version"]);
  });

  it("事件带当时的内容语言就记下(ADR-074 第 5 期);语言代码不合法 400", async () => {
    const r = await post(publishedId, batch({ events: [{ type: "start", key: "new", lang: "en" }, { type: "shot", key: "s1", lang: "en-US" }, { type: "load", ms: 900 }] }));
    expect(r.statusCode).toBe(204);
    const rows = await pg`select type, lang from c_play_events where project_id = ${publishedId} order by id`;
    expect(rows.map((x) => [x.type, x.lang])).toEqual([["start", "en"], ["shot", "en-US"], ["load", ""]]);
    expect((await post(publishedId, batch({ events: [{ type: "shot", key: "s1", lang: "English" }] }))).statusCode).toBe(400);
  });

  it("带登录令牌也不记账号(表里没有账号列)", async () => {
    expect((await post(publishedId, batch(), as())).statusCode).toBe(204);
    expect((await pg`select count(*)::int as n from c_play_events`)[0]!.n).toBe(3);
  });

  it("未发布作品、未发布的版本、不存在的作品:静默丢弃", async () => {
    expect((await post(draftId, batch())).statusCode).toBe(204);
    expect((await post(publishedId, batch({ version: 2 }))).statusCode).toBe(204);
    expect((await post("00000000-0000-4000-8000-000000000000", batch())).statusCode).toBe(204);
    expect((await pg`select count(*)::int as n from c_play_events`)[0]!.n).toBe(0);
  });

  it("非法内容 400:未知类型、超量、会话格式、参数过长", async () => {
    expect((await post(publishedId, batch({ events: [{ type: "click" }] }))).statusCode).toBe(400);
    expect((await post(publishedId, batch({ events: Array.from({ length: 21 }, () => ({ type: "shot", key: "s" })) }))).statusCode).toBe(400);
    expect((await post(publishedId, batch({ session: "x" }))).statusCode).toBe(400);
    expect((await post(publishedId, batch({ events: [{ type: "shot", key: "k".repeat(81) }] }))).statusCode).toBe(400);
    expect((await post(publishedId, batch({ platform: "ios" }))).statusCode).toBe(400);
  });

  it("体积超限 413;同一来源超过每分钟上限 429,其他来源不受影响", async () => {
    const big = await app.inject({
      method: "POST", url: `/api/works/${publishedId}/events`,
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ ...batch(), pad: "x".repeat(9000) }),
    });
    expect(big.statusCode).toBe(413);
    const svc = app.get(PlayEventsService);
    for (let i = 0; i < PLAY_EVENTS_RATE_PER_MIN; i++) svc.allow("198.51.100.9");
    expect((await post(publishedId, batch(), { "x-real-ip": "198.51.100.9" })).statusCode).toBe(429);
    expect((await post(publishedId, batch(), { "x-real-ip": "198.51.100.10" })).statusCode).toBe(204);
  });
});

describe("埋点聚合与清理(ADR-062)", () => {
  const at = (iso: string) => new Date(iso);
  async function seed(createdAt: string, type: string, key: string, sessionId: string, ms: number | null = null, lang = "") {
    await pg`insert into c_play_events (project_id, version, type, key, ms, platform, lang, session, created_at)
             values (${publishedId}, 1, ${type}, ${key}, ${ms}, 'web', ${lang}, ${sessionId}, ${createdAt})`;
  }

  it("按 UTC 天聚合事件数、去重会话、时长;当天不算;重复执行结果相同", async () => {
    await seed("2026-11-25T01:00:00Z", "start", "new", "sa");
    await seed("2026-11-25T02:00:00Z", "start", "new", "sb");
    await seed("2026-11-25T03:00:00Z", "start", "new", "sa");
    await seed("2026-11-25T04:00:00Z", "choice", "o1", "sa", 3000);
    await seed("2026-11-25T05:00:00Z", "choice", "o1", "sb", 5000);
    await seed("2026-11-26T23:59:59Z", "ending", "e1", "sa");
    await seed("2026-11-27T00:10:00Z", "ending", "e1", "sc"); // 当天,不聚合
    const now = at("2026-11-27T08:00:00Z");
    await rollupPlayEvents(drizzleDb, { now });
    await rollupPlayEvents(drizzleDb, { now });
    const rows = await pg`select day::text, type, key, events, sessions, ms_sum::int as ms_sum, ms_count from c_play_daily order by day, type`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { day: "2026-11-25", type: "choice", key: "o1", events: 2, sessions: 2, ms_sum: 8000, ms_count: 2 },
      { day: "2026-11-25", type: "start", key: "new", events: 3, sessions: 2, ms_sum: 0, ms_count: 0 },
      { day: "2026-11-26", type: "ending", key: "e1", events: 1, sessions: 1, ms_sum: 0, ms_count: 0 },
    ]);
  });

  it("按内容语言分开聚合(ADR-074 第 5 期)", async () => {
    await seed("2026-11-25T01:00:00Z", "start", "new", "sa", null, "zh");
    await seed("2026-11-25T02:00:00Z", "start", "new", "sb", null, "en");
    await seed("2026-11-25T03:00:00Z", "start", "new", "sc", null, "en");
    await rollupPlayEvents(drizzleDb, { now: at("2026-11-27T08:00:00Z") });
    const rows = await pg`select lang, events, sessions from c_play_daily order by lang`;
    expect(rows.map((r) => ({ ...r }))).toEqual([{ lang: "en", events: 2, sessions: 2 }, { lang: "zh", events: 1, sessions: 1 }]);
  });

  it("超过保留期的原始事件被删除,聚合保留", async () => {
    await seed("2026-10-01T00:00:00Z", "start", "new", "old");
    await seed("2026-11-20T00:00:00Z", "start", "new", "new");
    await rollupPlayEvents(drizzleDb, { now: at("2026-10-03T00:00:00Z") });
    const removed = await purgePlayEvents(drizzleDb, { now: at("2026-11-27T00:00:00Z") });
    expect(removed).toBe(1);
    expect((await pg`select session from c_play_events`).map((r) => r.session)).toEqual(["new"]);
    expect((await pg`select count(*)::int as n from c_play_daily`)[0]!.n).toBe(1);
  });
});
