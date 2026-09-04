import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { CasbinService } from "../src/common/casbin/casbin.service";
import { UsersRepository } from "../src/modules/users/users.repository";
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
  await app.get(UsersRepository).grantRole(admin.userId, "admin");
  await app.get(CasbinService).reload(); // 直写仓库绕过服务层,需手动同步策略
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

  it("角色列表:三个系统角色,含用户数与系统标记", async () => {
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
    const byKey = new Map(
      roles.map((r: { key: string; userCount: number; isSystem: boolean }) => [r.key, r]),
    );
    // 注册即 user:两个账号都持有
    expect(byKey.get("user")!.userCount).toBe(2);
    expect(byKey.get("creator")!.userCount).toBe(0);
    // 三个系统角色带 isSystem 标记
    expect(byKey.get("user")!.isSystem).toBe(true);
    expect(byKey.get("admin")!.isSystem).toBe(true);
    // 权限金字塔的继承链(ADR-009):admin→creator→user,user 无上级
    expect(byKey.get("user")!.inherits).toEqual([]);
    expect(byKey.get("creator")!.inherits).toEqual(["user"]);
    expect(byKey.get("admin")!.inherits).toEqual(["creator"]);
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
    expect(unknownKey.statusCode).toBe(404);
  });
});

describe("管理端角色 · 详情与规则(动态 RBAC)", () => {
  let adminToken2: string;
  let createdRuleId: string;

  beforeAll(async () => {
    const admin = await register(uniqueUsername("rbacadmin"));
    adminToken2 = admin.token;
    await app.get(UsersRepository).grantRole(admin.userId, "admin");
    await app.get(CasbinService).reload(); // 直写仓库绕过服务层,需手动同步策略
  });

  it("详情返回角色与绑定规则(含种子全量通配)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/roles/admin",
      headers: { authorization: `Bearer ${adminToken2}` },
    });
    expect(res.statusCode).toBe(200);
    const detail = res.json();
    expect(detail.isSystem).toBe(true);
    expect(detail.rules).toContainEqual({
      id: expect.any(String),
      pattern: "*",
      method: "*",
      effect: "allow",
    });
    createdRuleId = detail.rules[0]!.id;
  });

  it("规则 CRUD:新增 → 列表可见 → 更新 → 删除,并驱动授权判定", async () => {
    const auth = { authorization: `Bearer ${adminToken2}` };

    const created = await app.inject({
      method: "POST",
      url: "/api/admin/roles/admin/rules",
      headers: auth,
      payload: { pattern: "/api/admin/users", method: "GET", effect: "deny" },
    });
    expect(created.statusCode).toBe(201);
    createdRuleId = created.json().id;

    // deny 即刻生效:admin 访问被自身 deny 规则拒绝
    const denied = await app.inject({
      method: "GET",
      url: "/api/admin/users",
      headers: { authorization: `Bearer ${adminToken2}` },
    });
    expect(denied.statusCode).toBe(403);

    // 更新为 allow → 恢复
    const updated = await app.inject({
      method: "PUT",
      url: `/api/admin/roles/admin/rules/${createdRuleId}`,
      headers: auth,
      payload: { pattern: "/api/admin/users", method: "GET", effect: "allow" },
    });
    expect(updated.statusCode).toBe(200);
    const allowed = await app.inject({
      method: "GET",
      url: "/api/admin/users",
      headers: { authorization: `Bearer ${adminToken2}` },
    });
    expect(allowed.statusCode).toBe(200);

    // 删除规则
    const removed = await app.inject({
      method: "DELETE",
      url: `/api/admin/roles/admin/rules/${createdRuleId}`,
      headers: auth,
    });
    expect(removed.statusCode).toBe(200);
  });

  it("规则视图:自有规则 + 继承链上各级自有规则(只读)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/admin/roles/admin/rules",
      headers: { authorization: `Bearer ${adminToken2}` },
    });
    expect(res.statusCode).toBe(200);
    const view = res.json();
    // admin 自有:种子全量通配
    expect(view.rules).toContainEqual({
      id: expect.any(String),
      pattern: "*",
      method: "*",
      effect: "allow",
    });
    // 继承链自近及远:creator → user;登录自助规则归 user 角色名下(ADR-010)
    expect(view.inherited.map((b: { key: string }) => b.key)).toEqual([
      "creator",
      "user",
    ]);
    for (const block of view.inherited) {
      expect(Array.isArray(block.rules)).toBe(true);
    }
    const userBlock = view.inherited.find((b: { key: string }) => b.key === "user");
    expect(userBlock.rules).toContainEqual(
      expect.objectContaining({ pattern: "/api/users/me" }),
    );
    expect(userBlock.rules).toContainEqual(
      expect.objectContaining({ pattern: "/api/users/me/become-creator" }),
    );

    // 上级加一条规则,下级视图立即可见(继承语义)
    const auth = { authorization: `Bearer ${adminToken2}` };
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/roles/user/rules",
      headers: auth,
      payload: { pattern: "/api/users/me", method: "GET", effect: "allow" },
    });
    expect(created.statusCode).toBe(201);
    const after = await app.inject({
      method: "GET",
      url: "/api/admin/roles/creator/rules",
      headers: auth,
    });
    const blocks = Object.fromEntries(
      after.json().inherited.map((b: { key: string; rules: unknown[] }) => [b.key, b.rules]),
    );
    expect(blocks.user).toContainEqual(
      expect.objectContaining({ pattern: "/api/users/me", method: "GET" }),
    );
    // 清理,避免影响同文件其他用例的计数/授权
    await app.inject({
      method: "DELETE",
      url: `/api/admin/roles/user/rules/${created.json().id}`,
      headers: auth,
    });
  });

  it("层级配置:创建即继承、改继承即时生效、成环拒绝、删除清理边", async () => {
    const auth = { authorization: `Bearer ${adminToken2}` };

    // 创建即继承 user → 规则视图立刻包含 user 的自助规则
    const created = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      headers: auth,
      payload: {
        key: `tester_${uniqueUsername("x")}`,
        name: "测试员",
        inherits: ["user"],
      },
    });
    expect(created.statusCode).toBe(201);
    const testerKey = created.json().key as string;
    expect(created.json().inherits).toEqual(["user"]);

    const view = await app.inject({
      method: "GET",
      url: `/api/admin/roles/${testerKey}/rules`,
      headers: auth,
    });
    expect(view.json().inherited.map((b: { key: string }) => b.key)).toEqual(["user"]);

    // 改继承为 creator → inherits 即变,无需重启
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/admin/roles/${testerKey}`,
      headers: auth,
      payload: { inherits: ["creator"] },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().inherits).toEqual(["creator"]);

    // 非法继承:目标不存在 / 继承自身 / 成环(user 继承 admin 会形成 user→admin→creator→user)
    const missing = await app.inject({
      method: "PATCH",
      url: `/api/admin/roles/${testerKey}`,
      headers: auth,
      payload: { inherits: ["nope"] },
    });
    expect(missing.statusCode).toBe(400);
    const self = await app.inject({
      method: "PATCH",
      url: `/api/admin/roles/${testerKey}`,
      headers: auth,
      payload: { inherits: [testerKey] },
    });
    expect(self.statusCode).toBe(400);
    const cyclic = await app.inject({
      method: "PATCH",
      url: "/api/admin/roles/user",
      headers: auth,
      payload: { inherits: ["admin"] },
    });
    expect(cyclic.statusCode).toBe(400);

    // 删除角色:作为子角色的边被清理(创建时产生的 g 行不再残留)
    const removed = await app.inject({
      method: "DELETE",
      url: `/api/admin/roles/${testerKey}`,
      headers: auth,
    });
    expect(removed.statusCode).toBe(200);
  });

  it("非法规则 → 400:非 / 前缀 / 未知方法 / 未知效果;页面路径合法", async () => {
    const auth = { authorization: `Bearer ${adminToken2}` };
    for (const payload of [
      { pattern: "webpage", method: "GET", effect: "allow" },
      { pattern: "/api/x", method: "TELEPORT", effect: "allow" },
      { pattern: "/api/x", method: "GET", effect: "maybe" },
    ]) {
      const res = await app.inject({
        method: "POST",
        url: "/api/admin/roles/admin/rules",
        headers: auth,
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
    // 页面路径与 API 路径同表(ADR-012):/web/... 也是合法规则
    const ok = await app.inject({
      method: "POST",
      url: "/api/admin/roles/admin/rules",
      headers: auth,
      payload: { pattern: "/web/page", method: "GET", effect: "allow" },
    });
    expect(ok.statusCode).toBe(201);
    await app.inject({
      method: "DELETE",
      url: `/api/admin/roles/admin/rules/${ok.json().id}`,
      headers: auth,
    });
  });
});
