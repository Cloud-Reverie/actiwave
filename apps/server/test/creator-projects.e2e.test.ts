import { freshEditRequest } from './helpers';
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";

/**
 * 创作端 · 我的作品(e2e):CRUD 全流程 + 归属隔离 + 权限金字塔。
 * 策略(迁移 0006):creator 层挂 /api/creator/projects*;admin 经层级继承;user 不继承 → 403。
 */
let app: NestFastifyApplication;
let pg: postgres.Sql;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  pg = postgres(process.env.DATABASE_URL!, { max: 1 });
});

afterAll(async () => {
  await app.close();
  await pg.end();
});

async function register(username: string) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { username, password: "password123" },
  });
  return res.json().accessToken as string;
}

describe("创作端 · 我的作品(e2e)", () => {
  const creatorName = uniqueUsername("maker");
  const otherName = uniqueUsername("other");
  const plainName = uniqueUsername("plain");
  let creatorToken: string;
  let otherToken: string;
  let plainToken: string;
  let projectId: string;

  it("前置:maker 开通创作者", async () => {
    creatorToken = await register(creatorName);
    const res = await app.inject({
      method: "POST",
      url: "/api/users/me/become-creator",
      headers: { authorization: `Bearer ${creatorToken}` },
    });
    expect(res.statusCode).toBe(201);
    otherToken = await register(otherName);
    await app.inject({
      method: "POST",
      url: "/api/users/me/become-creator",
      headers: { authorization: `Bearer ${otherToken}` },
    });
    plainToken = await register(plainName);
  });

  it("user(无 creator)访问 → 403(默认拒绝)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/creator/projects",
      headers: { authorization: `Bearer ${plainToken}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("创建 → 详情 → 列表", async () => {
    const auth = { authorization: `Bearer ${creatorToken}` };
    const created = await app.inject({
      method: "POST",
      url: "/api/creator/projects",
      headers: auth,
      payload: { title: "雾都疑云", synopsis: "民国上海悬疑 AVG" },
    });
    expect(created.statusCode).toBe(201);
    const detail = created.json();
    expect(detail).toMatchObject({ title: "雾都疑云", status: "draft", visibility: "private", publishedVersion: 0 });
    projectId = detail.id;

    const got = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}`,
      headers: auth,
    });
    expect(got.statusCode).toBe(200);
    expect(got.json().premise).toBe("");

    const list = await app.inject({
      method: "GET",
      url: "/api/creator/projects?page=1&pageSize=10",
      headers: auth,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({ total: 1, page: 1, pageSize: 10 });
    expect(list.json().items[0]).toMatchObject({ id: projectId, title: "雾都疑云" });
  });

  it("更新:premise/stylePrompt/variables/visibility", async () => {
    const auth = { authorization: `Bearer ${creatorToken}` };
    const res = await app.inject(await freshEditRequest(app, {
      method: "PATCH",
      url: `/api/creator/projects/${projectId}`,
      headers: auth,
      payload: {
        premise: "民国上海,怪谈频出。",
        stylePrompt: "水彩,暖色",
        visibility: "unlisted",
        variables: [
          { key: "hp", type: "number", initial: 100, min: 0, max: 100 },
          { key: "affinity", type: "number", initial: 0 },
        ],
      },
    }));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ premise: "民国上海,怪谈频出。", visibility: "unlisted" });
    expect(res.json().variables).toHaveLength(2);

    // 变量声明不自洽 → 400
    const bad = await app.inject(await freshEditRequest(app, {
      method: "PATCH",
      url: `/api/creator/projects/${projectId}`,
      headers: auth,
      payload: { variables: [{ key: "dup", type: "number", initial: 1 }, { key: "dup", type: "number", initial: 2 }] },
    }));
    expect(bad.statusCode).toBe(400);
  });

  it("归属隔离:他人视角一律 404", async () => {
    for (const method of ["GET", "PATCH", "DELETE"] as const) {
      const res = await app.inject({
        method,
        url: `/api/creator/projects/${projectId}`,
        headers: { authorization: `Bearer ${otherToken}` },
        payload: method === "PATCH" ? { title: "偷改", baseRevision: 1 } : undefined,
      });
      expect(res.statusCode).toBe(404);
    }
  });

  it("删除 → 列表清空;内容子资源级联(暂无子资源,验证行删除)", async () => {
    const auth = { authorization: `Bearer ${creatorToken}` };
    const del = await app.inject({
      method: "DELETE",
      url: `/api/creator/projects/${projectId}`,
      headers: auth,
    });
    expect(del.statusCode).toBe(200);
    const list = await app.inject({
      method: "GET",
      url: "/api/creator/projects?page=1&pageSize=10",
      headers: auth,
    });
    expect(list.json().total).toBe(0);
    const gone = await app.inject({
      method: "GET",
      url: `/api/creator/projects/${projectId}`,
      headers: auth,
    });
    expect(gone.statusCode).toBe(404);
  });

  it("admin 经层级继承可访问(继承链 creator 规则)", async () => {
    const { UsersRepository } = await import("../src/modules/users/users.repository");
    const { CasbinService } = await import("../src/common/casbin/casbin.service");
    const adminName = uniqueUsername("boss");
    const adminToken = await register(adminName);
    const [row] = await pg`SELECT id FROM users WHERE username = ${adminName}`;
    await app.get(UsersRepository).grantRole(row.id, "admin");
    await app.get(CasbinService).reload();
    const res = await app.inject({
      method: "GET",
      url: "/api/creator/projects?page=1&pageSize=10",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
  });
});