/**
 * 幂等 seed:两个 RBAC 角色 + 本地开发管理员。
 * 跑法:pnpm db:seed(默认管理员 admin / admin12345,仅限本地,可用环境变量覆盖)
 */
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { db, postgresClient } from "../src/infra/db/client";
import { roles, userRoles, users } from "../src/infra/db/schema";

const ROLE_DEFS = [
  { key: "user", name: "普通用户" },
  { key: "admin", name: "管理员" },
];

async function main(): Promise<void> {
  for (const def of ROLE_DEFS) {
    await db
      .insert(roles)
      .values(def)
      .onConflictDoUpdate({ target: roles.key, set: { name: def.name } });
  }
  console.log("[seed] 角色就绪:", ROLE_DEFS.map((r) => r.key).join(", "));

  const username = process.env.SEED_ADMIN_USERNAME ?? "admin";
  const password = process.env.SEED_ADMIN_PASSWORD ?? "admin12345";

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .limit(1);
  if (existing.length > 0) {
    console.log(`[seed] 管理员 "${username}" 已存在,跳过`);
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
    .values({ userId: admin!.id, roleId: adminRole!.id });

  console.log(
    `[seed] 已创建管理员 ${username} / ${password}(本地开发用,上线前必须改 SEED_ADMIN_PASSWORD)`,
  );
}

main()
  .catch((err) => {
    console.error("[seed] 失败:", err);
    process.exit(1);
  })
  .finally(() => postgresClient.end());
