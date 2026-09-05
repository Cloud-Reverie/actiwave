/**
 * 幂等 seed:两个 RBAC 角色 + 管理员(生产用 SEED_ADMIN_* 环境变量)。
 * 导入编译产物 dist/(生产镜像无 tsx),本地跑前先 pnpm --filter @actiwave/server build。
 */
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import dbModule from "../dist/infra/db/client.js";
import * as schema from "@actiwave/db";

const { db, postgresClient } = dbModule;
const { roles, userRoles, users } = schema;

const ROLE_DEFS = [
  { key: "user", name: "普通用户", isSystem: true },
  { key: "creator", name: "创作者", isSystem: true },
  { key: "admin", name: "管理员", isSystem: true },
];

async function main() {
  for (const def of ROLE_DEFS) {
    await db
      .insert(roles)
      .values(def)
      .onConflictDoNothing(); // 已存在者保持现名:显示名允许 UI 修改,不回写
  }
  console.log("[seed] 角色就绪(已存在者保持现名):", ROLE_DEFS.map((r) => r.key).join(", "));

  const username = process.env.SEED_ADMIN_USERNAME ?? "admin";
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .limit(1);
  if (existing.length > 0) {
    // 已存在:幂等补齐全三角色(正交模型下 admin 不隐含其他角色)
    const roleRows = await db.select({ id: roles.id, key: roles.key }).from(roles);
    for (const r of roleRows) {
      await db
        .insert(userRoles)
        .values({ userId: existing[0].id, roleId: r.id })
        .onConflictDoNothing();
    }
    console.log(`[seed] 管理员 "${username}" 已存在,角色已补齐(${roleRows.map((r) => r.key).join(",")})`);
    await postgresClient.end();
    return;
  }

  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password) {
    console.log("[seed] 未设置 SEED_ADMIN_PASSWORD,跳过管理员创建");
    await postgresClient.end();
    return;
  }

  const [admin] = await db
    .insert(users)
    .values({
      username,
      passwordHash: await hash(password),
      nickname: "管理员",
    })
    .returning();
  // 正交角色:管理员持有全部三个身份
  const roleRows = await db.select({ id: roles.id }).from(roles);
  await db
    .insert(userRoles)
    .values(roleRows.map((r) => ({ userId: admin.id, roleId: r.id })));

  console.log(`[seed] 已创建管理员 ${username}(user+creator+admin 三角色)`);
  await postgresClient.end();
}

main().catch((err) => {
  console.error("[seed] 失败:", err);
  process.exitCode = 1;
  void postgresClient.end();
});
