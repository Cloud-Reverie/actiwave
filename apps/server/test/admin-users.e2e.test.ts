import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { UsersRepository } from "../src/modules/users/users.repository";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";

let app: NestFastifyApplication;
let pg: postgres.Sql;

/** 注册快捷方式:返回 { userId, token } */
async function register(username: string, password = "password123") {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { username, password },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json();
  return { userId: body.user.id as string, token: body.accessToken as string };
}

let adminToken: string;
let adminId: string;
let memberToken: string;
let memberId: string;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  pg = postgres(process.env.DATABASE_URL!, { max: 1 });

  // 管理员 = 普通注册 + 授予 admin 角色(与 seed 补齐逻辑等价)
  const admin = await register(uniqueUsername("admin"));
  adminToken = admin.token;
  adminId = admin.userId;
  await app.get(UsersRepository).grantRole(admin.userId, "admin");
  await app.get(CasbinService).reload(); // 直写仓库绕过服务层,需手动同步策略
  // 普通用户(用于 403 与删除目标)
  const member = await register(uniqueUsername("member"));
  memberToken = member.token;
  memberId = member.userId;
});

afterAll(async () => {
  await app.close();
  await pg.end();
});

describe("管理端用户管理(e2e)", () => {
  it("非管理员访问列表 → 403", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/users",
      headers: { authorization: `Bearer ${memberToken}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("未登录访问列表 → 401", async () => {
    const res = await app.inject({ method: "GET", url: "/api/admin/users" });
    expect(res.statusCode).toBe(401);
  });

  it("管理员列表:分页字段完整,含角色", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/users?page=1&pageSize=10",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(10);
    expect(body.total).toBeGreaterThanOrEqual(2);
    expect(body.items.length).toBeGreaterThanOrEqual(2);
    for (const item of body.items) {
      expect(Array.isArray(item.roles)).toBe(true);
      expect(item).not.toHaveProperty("passwordHash");
    }
  });

  it("分页:pageSize=1 翻页,总数恒定,不重复", async () => {
    const auth = { authorization: `Bearer ${adminToken}` };
    const page1 = await app.inject({
      method: "GET",
      url: "/api/admin/users?page=1&pageSize=1",
      headers: auth,
    });
    const page2 = await app.inject({
      method: "GET",
      url: "/api/admin/users?page=2&pageSize=1",
      headers: auth,
    });
    const b1 = page1.json();
    const b2 = page2.json();
    expect(b1.items).toHaveLength(1);
    expect(b2.items).toHaveLength(1);
    expect(b1.total).toBe(b2.total);
    expect(b1.items[0].id).not.toBe(b2.items[0].id);
  });

  it("建号:带角色与状态;重名 → 409;非法角色 → 400", async () => {
    const auth = { authorization: `Bearer ${adminToken}` };
    const username = uniqueUsername("created");

    const ok = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: auth,
      payload: {
        username,
        password: "password123",
        nickname: "被建号",
        roles: ["user", "creator"],
      },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({
      username,
      nickname: "被建号",
      roles: ["user", "creator"],
      status: "active",
    });

    const dup = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: auth,
      payload: { username, password: "password123" },
    });
    expect(dup.statusCode).toBe(409);

    const badRole = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: auth,
      payload: { username: uniqueUsername("x"), password: "password123", roles: ["root"] },
    });
    expect(badRole.statusCode).toBe(400);
  });

  it("改档:角色整体替换(非追加),状态可封禁", async () => {
    const auth = { authorization: `Bearer ${adminToken}` };
    const username = uniqueUsername("patched");
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: auth,
      payload: { username, password: "password123", roles: ["user", "creator"] },
    });
    const id: string = created.json().id;

    const patched = await app.inject({
      method: "PATCH",
      url: `/api/admin/users/${id}`,
      headers: auth,
      payload: { nickname: "改过", status: "banned", roles: ["user"] },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({
      nickname: "改过",
      status: "banned",
      roles: ["user"], // creator 被移除 = 替换而非追加
    });

    const empty = await app.inject({
      method: "PATCH",
      url: `/api/admin/users/${id}`,
      headers: auth,
      payload: {},
    });
    expect(empty.statusCode).toBe(400);
  });

  it("改密:旧密码失效,新密码可登录", async () => {
    const auth = { authorization: `Bearer ${adminToken}` };
    const username = uniqueUsername("pwd");
    const password = "password123";
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: auth,
      payload: { username, password },
    });
    const id: string = created.json().id;

    const newPassword = "newpassword456";
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/admin/users/${id}`,
      headers: auth,
      payload: { password: newPassword },
    });
    expect(patched.statusCode).toBe(200);

    const oldLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username, password },
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username, password: newPassword },
    });
    expect(newLogin.statusCode).toBe(200);
  });

  it("删除:自删 → 400;删他人 → 确实消失;删除不存在的 id → 404;非法 uuid → 400", async () => {
    const auth = { authorization: `Bearer ${adminToken}` };

    const selfDelete = await app.inject({
      method: "DELETE",
      url: `/api/admin/users/${adminId}`,
      headers: auth,
    });
    expect(selfDelete.statusCode).toBe(400);

    const victim = await app.inject({
      method: "DELETE",
      url: `/api/admin/users/${memberId}`,
      headers: auth,
    });
    expect(victim.statusCode).toBe(200);
    const gone = await app.inject({
      method: "GET",
      url: `/api/admin/users/${memberId}`,
      headers: auth,
    });
    expect(gone.statusCode).toBe(404);

    const missing = await app.inject({
      method: "DELETE",
      url: `/api/admin/users/00000000-0000-7000-8000-000000000000`,
      headers: auth,
    });
    expect(missing.statusCode).toBe(404);

    const badId = await app.inject({
      method: "GET",
      url: `/api/admin/users/not-a-uuid`,
      headers: auth,
    });
    expect(badId.statusCode).toBe(400);
  });

  it("被删用户持有旧 token 访问 me → 401(角色已不存在)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/users/me",
      headers: { authorization: `Bearer ${memberToken}` },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("管理端用户列表 · 过滤模板(e2e)", () => {
  const auth = () => ({ authorization: `Bearer ${adminToken}` });
  const prefix = uniqueUsername("flt");

  beforeAll(async () => {
    // 三个特征用户:同一用户名前缀,状态不同
    for (const [suffix, status] of [
      ["one", "active"],
      ["two", "banned"],
      ["three", "active"],
    ] as const) {
      const res = await app.inject({
        method: "POST",
        url: "/api/admin/users",
        headers: auth(),
        payload: { username: `${prefix}${suffix}`, password: "password123", status },
      });
      expect(res.statusCode).toBe(201);
    }
  });

  it("like:按用户名前缀模糊匹配", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/admin/users?filters=${encodeURIComponent(
        JSON.stringify([{ field: "username", op: "like", value: prefix }]),
      )}`,
      headers: auth(),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(3);
    for (const item of body.items) {
      expect(item.username.startsWith(prefix)).toBe(true);
    }
  });

  it("eq + 组合:like 与 status 两条条件 AND", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/admin/users?filters=${encodeURIComponent(
        JSON.stringify([
          { field: "username", op: "like", value: prefix },
          { field: "status", op: "eq", value: "banned" },
        ]),
      )}`,
      headers: auth(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().total).toBe(1);
    expect(res.json().items[0].status).toBe("banned");
  });

  it("ne:排除指定状态", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/admin/users?filters=${encodeURIComponent(
        JSON.stringify([
          { field: "username", op: "like", value: prefix },
          { field: "status", op: "ne", value: "banned" },
        ]),
      )}`,
      headers: auth(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().total).toBe(2);
  });

  it("in:状态多值命中", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/admin/users?filters=${encodeURIComponent(
        JSON.stringify([
          { field: "username", op: "like", value: prefix },
          { field: "status", op: "in", value: ["banned", "active"] },
        ]),
      )}`,
      headers: auth(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().total).toBe(3);
  });

  it("过滤与分页叠加:total 反映过滤后的总数,响应回显 appliedFilters", async () => {
    const filters = [{ field: "username", op: "like", value: prefix }];
    const res = await app.inject({
      method: "GET",
      url: `/api/admin/users?page=1&pageSize=2&filters=${encodeURIComponent(
        JSON.stringify(filters),
      )}`,
      headers: auth(),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.items).toHaveLength(2);
    expect(body.total).toBe(3);
    // Filtered 模板:响应自带过滤元数据,调用方可对照/展示已选条件
    expect(body.availableFilters.username.ops).toEqual(["eq", "like"]);
    expect(body.appliedFilters).toEqual(filters);
  });

  it("不带过滤时 appliedFilters 为空数组,availableFilters 恒在", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/users?page=1&pageSize=1",
      headers: auth(),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.appliedFilters).toEqual([]);
    expect(Object.keys(body.availableFilters)).toEqual(
      expect.arrayContaining(["username", "nickname", "status", "gender"]),
    );
    expect(body.availableFilters.status.ops).toEqual(["eq", "ne", "in"]);
  });

  it("非法输入 → 400:未知字段 / 未授权操作符 / 值类型错 / JSON 坏", async () => {
    const cases: Array<[unknown, string]> = [
      [{ field: "passwordHash", op: "eq", value: "x" }, "未知字段"],
      [{ field: "username", op: "gt", value: "x" }, "不支持操作符"],
      [{ field: "status", op: "eq", value: "not-a-status" }, "值不合法"],
      [{ field: "status", op: "in", value: "banned" }, "值不合法"],
    ];
    for (const [filters] of cases) {
      const res = await app.inject({
        method: "GET",
        url: `/api/admin/users?filters=${encodeURIComponent(JSON.stringify([filters]))}`,
        headers: auth(),
      });
      expect(res.statusCode).toBe(400);
    }
    const badJson = await app.inject({
      method: "GET",
      url: `/api/admin/users?filters=${encodeURIComponent("{oops")}`,
      headers: auth(),
    });
    expect(badJson.statusCode).toBe(400);
  });
});
