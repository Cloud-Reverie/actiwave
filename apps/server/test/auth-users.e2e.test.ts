import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";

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

describe("注册 / 登录 / me 全流程(e2e)", () => {
  const username = uniqueUsername("e2e");
  const password = "password123";
  let token: string;
  let userId: string;

  it("health 是公开路由", async () => {
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, service: "qianmu-server" });
  });

  it("注册成功:返回用户(默认 user 角色)+ token", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { username, password },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.user).toMatchObject({
      username,
      gender: "undisclosed",
      status: "active",
      roles: ["user"],
    });
    expect(body.user).not.toHaveProperty("passwordHash");
    expect(typeof body.accessToken).toBe("string");
    token = body.accessToken;
    userId = body.user.id;
  });

  it("用户名重复 → 409", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { username, password },
    });
    expect(res.statusCode).toBe(409);
  });

  it("参数不合法(密码过短)→ 400 且带 issues", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { username: uniqueUsername("bad"), password: "123" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues.length).toBeGreaterThan(0);
  });

  it("密码错误登录 → 401,不区分用户名/密码错", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username, password: "wrong-password" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("正确密码登录 → 200 + token", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username, password },
    });
    expect(res.statusCode).toBe(200);
    expect(typeof res.json().accessToken).toBe("string");
  });

  it("无 token 访问 /users/me → 401;坏 token → 401", async () => {
    expect(
      (await app.inject({ method: "GET", url: "/api/users/me" })).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/users/me",
          headers: { authorization: "Bearer garbage" },
        })
      ).statusCode,
    ).toBe(401);
  });

  it("带 token 访问 /users/me → 200 返回资料", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/users/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: userId, username, roles: ["user"] });
  });

  it("PATCH /users/me 改昵称/性别 → 200;空 body → 400", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: { authorization: `Bearer ${token}` },
      payload: { nickname: "新昵称", gender: "female" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ nickname: "新昵称", gender: "female" });

    const empty = await app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(empty.statusCode).toBe(400);
  });

  it("自助开通创作者:roles 变为 [user, creator],重复调用幂等", async () => {
    const call = () =>
      app.inject({
        method: "POST",
        url: "/api/users/me/become-creator",
        headers: { authorization: `Bearer ${token}` },
      });
    const first = await call();
    expect(first.statusCode).toBe(201);
    expect(first.json().roles).toEqual(["user", "creator"]);
    const again = await call();
    expect(again.statusCode).toBe(201);
    expect(again.json().roles).toEqual(["user", "creator"]);
  });

  it("被封禁用户访问 → 403", async () => {
    await pg`UPDATE users SET status = 'banned' WHERE id = ${userId}`;
    const res = await app.inject({
      method: "GET",
      url: "/api/users/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(403);
  });
});
