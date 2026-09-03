/**
 * 幂等 seed:两个 RBAC 角色 + 管理员(生产用 SEED_ADMIN_* 环境变量)。
 * 导入编译产物 dist/(生产镜像无 tsx),本地跑前先 pnpm --filter @qianmu/server build。
 */
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import dbModule from "../dist/infra/db/client.js";
import schemaModule from "../dist/infra/db/schema.js";

const { db, postgresClient } = dbModule;
const { roles, userRoles, users } = schemaModule;

const ROLE_DEFS = [
  { key: "user", name: "普通用户" },
  { key: "admin", name: "管理员" },
];

async function main() {
  for (const def of ROLE_DEFS) {
    await db
      .insert(roles)
      .values(def)
      .onConflictDoUpdate({ target: roles.key, set: { name: def.name } });
  }
  console.log("[seed] 角色就绪:", ROLE_DEFS.map((r) => r.key).join(", "));

  const username = process.env.SEED_ADMIN_USERNAME ?? "admin";
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password) {
    console.log("[seed] 未设置 SEED_ADMIN_PASSWORD,跳过管理员创建");
    await postgresClient.end();
    return;
  }

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .limit(1);
  if (existing.length > 0) {
    console.log(`[seed] 管理员 "${username}" 已存在,跳过`);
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
  const [adminRole] = await db
    .select()
    .from(roles)
    .where(eq(roles.key, "admin"))
    .limit(1);
  await db
    .insert(userRoles)
    .values({ userId: admin.id, roleId: adminRole.id });

  console.log(`[seed] 已创建管理员 ${username}(密码来自 SEED_ADMIN_PASSWORD)`);
  await postgresClient.end();
}

main().catch((err) => {
  console.error("[seed] 失败:", err);
  process.exitCode = 1;
  void postgresClient.end();
});
