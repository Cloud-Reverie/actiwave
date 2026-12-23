import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { UsersRepository } from "../src/modules/users/users.repository";
import { creatorJoinMode } from "../src/modules/users/creator-join";
import { UsersService } from "../src/modules/users/users.service";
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
    expect(res.json()).toMatchObject({ ok: true, service: "actiwave-server" });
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

  it("对外用户视图是白名单:用户行里多出来的列不会发出去(ADR-066)", async () => {
    // 模拟以后给 users 表加了一列内部字段:仓储返回的行多一个 internalNote,对外响应里不能有它
    const repo = app.get(UsersRepository);
    const findById = repo.findById.bind(repo);
    const spy = vi.spyOn(repo, "findById").mockImplementation(async (id) => {
      const row = await findById(id);
      return row && ({ ...row, internalNote: "仅服务端" } as typeof row);
    });
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/users/me",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(200);
      expect(spy).toHaveBeenCalled();
      expect(Object.keys(res.json()).sort()).toEqual(
        ["avatarUrl", "gender", "id", "lockedUntil", "loginFailures", "nickname", "roles", "status", "username"],
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("can 自查(ADR-012):普通用户 /admin=false;授予 admin 后经继承=true", async () => {
    const auth = { authorization: `Bearer ${token}` };
    // 无 token → 401(can 需要身份)
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/users/can?path=${encodeURIComponent("/admin")}`,
        })
      ).statusCode,
    ).toBe(401);

    // 普通用户:页面规则未覆盖 → false;自查端点本身(种子 user 规则)→ true
    const denied = await app.inject({
      method: "GET",
      url: `/api/users/can?path=${encodeURIComponent("/admin/roles")}`,
      headers: auth,
    });
    expect(denied.statusCode).toBe(200);
    expect(denied.json()).toEqual({ allowed: false });

    const self = await app.inject({
      method: "GET",
      url: `/api/users/can?path=${encodeURIComponent("/api/users/can")}`,
      headers: auth,
    });
    expect(self.json()).toEqual({ allowed: true });

    // 授予 admin(直写仓库需手动 reload)→ 经层级继承,页面与 API 同源放行
    await app.get(UsersRepository).grantRole(userId, "admin");
    await app.get(CasbinService).reload();
    const pageAllowed = await app.inject({
      method: "GET",
      url: `/api/users/can?path=${encodeURIComponent("/admin/roles")}`,
      headers: auth,
    });
    expect(pageAllowed.json()).toEqual({ allowed: true });
    const apiAllowed = await app.inject({
      method: "GET",
      url: `/api/users/can?path=${encodeURIComponent("/api/admin/users")}`,
      headers: auth,
    });
    expect(apiAllowed.json()).toEqual({ allowed: true });

    // 回收 admin,避免污染后续用例的角色断言
    await app.get(UsersRepository).setRoles(userId, ["user"]);
    await app.get(CasbinService).reload();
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
    expect(first.json().roles.sort()).toEqual(["creator", "user"]);
    const again = await call();
    expect(again.statusCode).toBe(201);
    expect(again.json().roles.sort()).toEqual(["creator", "user"]);
  });

  it("开通页:说得出要不要邀请码;没填和填错各有各的话,已开通的不再校验(ADR-094)", async () => {
    const join = await app.inject({ method: "GET", url: "/api/users/me/become-creator", headers: { authorization: `Bearer ${token}` } });
    expect(join.json()).toEqual({ mode: "open" }); // 测试环境没有配置邀请码
    const users = app.get(UsersService);
    expect(creatorJoinMode(["ABCD"])).toBe("code");
    expect(creatorJoinMode([])).toBe("closed");
    const reader = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: "reader_join", password: "password123" } });
    const readerId = reader.json().user.id as string;
    await expect(users.becomeCreator(readerId, undefined, ["ABCD"])).rejects.toThrow("先填上邀请码");
    await expect(users.becomeCreator(readerId, "WXYZ", ["ABCD"])).rejects.toThrow("检查一下有没有输错");
    expect((await users.becomeCreator(readerId, "ABCD", ["ABCD"])).roles).toContain("creator");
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
