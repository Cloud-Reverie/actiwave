import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";

let app: NestFastifyApplication;

/** 注册快捷方式 */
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
let memberToken: string;

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();

  const admin = await register(uniqueUsername("admin"));
  adminToken = admin.token;
  await app.get(
    (await import("../src/modules/users/users.repository")).UsersRepository,
  ).grantRole(admin.userId, "admin");
  const member = await register(uniqueUsername("member"));
  memberToken = member.token;
});

afterAll(async () => {
  await app.close();
});

describe("管理端角色管理(e2e)", () => {
  it("非管理员访问角色列表 → 403", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/roles",
      headers: { authorization: `Bearer ${memberToken}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("角色列表:三个系统角色,含用户数与权限点", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/roles",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    const roles = res.json();
    expect(roles.map((r: { key: string }) => r.key)).toEqual([
      "user",
      "creator",
      "admin",
    ]);
    const byKey = new Map(roles.map((r: { key: string; userCount: number; rules: unknown[] }) => [r.key, r]));
    // 注册即 user:两个账号都持有
    expect(byKey.get("user")!.userCount).toBe(2);
    expect(byKey.get("creator")!.userCount).toBe(0);
    // 路径规则来自 Casbin 策略:admin 域一条通配规则覆盖全部管理接口
    expect(byKey.get("admin")!.rules).toContainEqual({
      pattern: "/api/admin/*",
      method: "*",
      effect: "allow",
    });
  });

  it("改名:显示名更新,key 与规则不变;非法输入 → 400", async () => {
    const newName = `普通用户_${uniqueUsername("n")}`;
    const ok = await app.inject({
      method: "PATCH",
      url: "/api/admin/roles/user",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: newName },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ key: "user", name: newName });

    // 列表反映新名
    const list = await app.inject({
      method: "GET",
      url: "/api/admin/roles",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(list.json().find((r: { key: string }) => r.key === "user").name).toBe(newName);

    // 空名 → 400;未知 key → 400(白名单枚举)
    const empty = await app.inject({
      method: "PATCH",
      url: "/api/admin/roles/user",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: "" },
    });
    expect(empty.statusCode).toBe(400);

    const unknownKey = await app.inject({
      method: "PATCH",
      url: "/api/admin/roles/superadmin",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: "x" },
    });
    expect(unknownKey.statusCode).toBe(400);
  });
});
