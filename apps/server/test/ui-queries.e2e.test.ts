import { afterAll, beforeAll, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { saveShot, truncateUsers, uniqueUsername } from "./helpers";

let app: NestFastifyApplication;
let pg: postgres.Sql;
let auth: Record<string, string>,
  other: Record<string, string>,
  id: string,
  empty: string;
beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  pg = postgres(process.env.DATABASE_URL!, { max: 1 });
  const make = async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { username: uniqueUsername("ui"), password: "password123" },
    });
    const headers = { authorization: `Bearer ${r.json().accessToken}` };
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/users/me/become-creator",
          headers,
        })
      ).statusCode,
    ).toBe(201);
    return headers;
  };
  auth = await make();
  other = await make();
  for (let i = 0; i < 12; i++) await create(`Alpha ${i}`, auth);
  empty = await create("Beta 空作品", auth);
  await create("Alpha 他人的作品", other);
  id = await create("公开旧标题", auth);
  const shot = (await request("POST", "/shots", { title: "结束镜头" })).json()
    .id;
  expect(
    (
      await saveShot(app, {
        url: `/api/creator/projects/${id}/shots/${shot}`,
        headers: auth,
        payload: {
          beats: [
            { id: "b1", durationMs: 2000, description: "第一拍" },
            { id: "b2", durationMs: 2000, description: "第二拍" },
          ],
        },
      })
    ).statusCode,
  ).toBe(200);
  for (const type of ["character", "character", "scene", "item", "custom"])
    expect(
      (
        await request("POST", "/codex", {
          type,
          name: `设定${randomUUID().slice(0, 8)}`,
          profile: "测试",
        })
      ).statusCode,
    ).toBe(201);
  expect(
    (
      await request("PUT", "/graph", {
        baseVersion: 0,
        graph: {
          nodes: [
            { id: "start", kind: "start" },
            { id: "end", kind: "ending", shot },
          ],
          edges: [{ from: "start", to: "end" }],
        },
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await request("PATCH", "", {
        baseRevision: 1,
        visibility: "public",
        allowRemix: true,
        variables: [{ key: "score", type: "number", initial: 0 }],
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (await request("POST", "/publish", { idempotencyKey: randomUUID() }))
      .statusCode,
  ).toBe(201);
  expect(
    (
      await request("PATCH", "", {
        baseRevision: 2,
        title: "尚未发布的秘密标题",
      })
    ).statusCode,
  ).toBe(200);
});
afterAll(async () => {
  await app.close();
  await pg.end();
});
async function create(title: string, headers: Record<string, string>) {
  const r = await app.inject({
    method: "POST",
    url: "/api/creator/projects",
    headers,
    payload: { title },
  });
  expect(r.statusCode).toBe(201);
  return r.json().id as string;
}
function request(method: any, suffix: string, payload?: any) {
  return app.inject({
    method,
    url: `/api/creator/projects/${id}${suffix}`,
    headers: auth,
    payload,
  });
}
const list = (query: string) =>
  app.inject({
    method: "GET",
    url: `/api/creator/projects?${query}`,
    headers: auth,
  });
it("标题筛选在全库执行，total 与分页条件一致且隔离作者", async () => {
  const a = await list("q=alpha&page=1&pageSize=10"),
    b = await list("q=alpha&page=2&pageSize=10");
  expect(a.statusCode).toBe(200);
  expect(a.json()).toMatchObject({ total: 12, page: 1, pageSize: 10 });
  expect(a.json().items).toHaveLength(10);
  expect(b.json().items).toHaveLength(2);
  expect(
    new Set([...a.json().items, ...b.json().items].map((p) => p.id)).size,
  ).toBe(12);
  expect((await list("q=alpha&visibility=public")).json().total).toBe(0);
  expect(
    (await list("status=published&visibility=public"))
      .json()
      .items.map((p) => p.id),
  ).toEqual([id]);
  expect((await list("q=%25_")).json().total).toBe(0);
});
it("旧列表调用与无匹配查询保持准确语义", async () => {
  expect((await list("")).json().total).toBe(14);
  expect((await list("q=不存在")).json()).toMatchObject({
    items: [],
    total: 0,
  });
  for (const query of ["status=bad", "visibility=bad", `q=${"x".repeat(101)}`])
    expect((await list(query)).statusCode).toBe(400);
});
it("概览统计真实实体、拍、结局与变量，重复读取不写数据", async () => {
  const before =
    await pg`select revision,updated_at from c_projects where id=${id}`;
  for (let i = 0; i < 2; i++) {
    const r = await request("GET", "/overview");
    expect(r.statusCode).toBe(200);
    expect(r.json().stats).toEqual({
      characters: 2,
      scenes: 1,
      items: 1,
      custom: 1,
      shots: 1,
      beats: 2,
      endings: 1,
      storylines: 1,
      variables: 1,
    });
    expect(r.json().project.title).toBe("尚未发布的秘密标题");
  }
  expect(
    await pg`select revision,updated_at from c_projects where id=${id}`,
  ).toEqual(before);
});
it("空概览只有建作品时的那条主线，看概览不会再建；他人和匿名不可读取", async () => {
  const r = await app.inject({
    method: "GET",
    url: `/api/creator/projects/${empty}/overview`,
    headers: auth,
  });
  const { storylines, ...rest } = r.json().stats;
  expect(storylines).toBe(1);
  expect(Object.values(rest)).toEqual(Array(8).fill(0));
  expect(
    (
      await pg`select count(*)::int as n from c_storyboard_maps where project_id=${empty}`
    )[0]!.n,
  ).toBe(1);
  expect(
    (
      await app.inject({
        method: "GET",
        url: `/api/creator/projects/${id}/overview`,
        headers: other,
      })
    ).statusCode,
  ).toBe(404);
  expect(
    (
      await app.inject({
        method: "GET",
        url: `/api/creator/projects/${id}/overview`,
      })
    ).statusCode,
  ).toBe(401);
});
it("公开搜索只读发布快照，草稿标题不会泄露", async () => {
  const search = (q: string) =>
    app.inject({ method: "GET", url: `/api/works?q=${encodeURIComponent(q)}` });
  expect((await search("公开旧")).json().items.map((p) => p.id)).toEqual([id]);
  expect((await search("秘密标题")).json().items).toEqual([]);
  expect((await search("Alpha")).json().items).toEqual([]);
});
it("改编筛选随真实开关更新，关闭后公开列表不再命中", async () => {
  const query = (v: string) =>
    app.inject({ method: "GET", url: `/api/works?remixable=${v}` });
  expect((await query("true")).json().items.map((p) => p.id)).toEqual([id]);
  expect(
    (await request("PATCH", "", { baseRevision: 3, allowRemix: false }))
      .statusCode,
  ).toBe(200);
  expect((await query("true")).json().items).toEqual([]);
  expect((await query("false")).json().items.map((p) => p.id)).toEqual([id]);
  expect((await query("invalid")).statusCode).toBe(400);
});
