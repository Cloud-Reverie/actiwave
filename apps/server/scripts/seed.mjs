/**
 * 幂等 seed:三个 RBAC 角色 + 管理员(生产用 SEED_ADMIN_* 环境变量)
 * + 演示作品《雾都疑云》(首个管理员名下,结构完整的最小可玩剧本,线上调试用)。
 * 导入编译产物 dist/(生产镜像无 tsx),本地跑前先 pnpm --filter @actiwave/server build。
 * 只写角色、用户和演示作品;演示作品要等内容迁移完成之后才建(见 seedDemoProject)。
 */
import { hash } from "@node-rs/argon2";
import { and, eq } from "drizzle-orm";
import dbModule from "../dist/infra/db/client.js";
import * as schema from "@actiwave/db";
import { describeContentGate, readContentGate } from "@actiwave/db/content-gate";
import { joinNewUserPlan } from "@actiwave/db/credits";
import { DEMO_PROJECT } from "./demo-project.mjs";

const { db, postgresClient } = dbModule;
const { roles, userRoles, users, cProjects, cCodexEntities, cShots, cStoryboardMaps } = schema;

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
    await joinPlan(existing[0].id);
    await seedDemoProject(existing[0].id);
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
  await joinPlan(admin.id);
  await seedDemoProject(admin.id);
  await postgresClient.end();
}

/** 管理员也是创作者:还没有套餐就加入新用户默认套餐(ADR-085;已有套餐的不动) */
async function joinPlan(userId) {
  const plan = await db.transaction((tx) => joinNewUserPlan(tx, userId, { how: "初始化管理员时授予创作者" }));
  if (plan) console.log(`[seed] 管理员加入新用户默认套餐「${plan.name}」`);
}

/**
 * 演示作品《雾都疑云》:不存在才建(幂等,不回写用户的修改);三层内容一次入库。
 * 有内容迁移还没跑时不建(ADR-079):生产上 seed 在停服之前跑,那时分镜表还是旧结构,
 * 按新结构写进去会失败、拦下整次部署;迁移完成后的下一次 seed 再建。
 */
async function seedDemoProject(ownerId) {
  const gate = await readContentGate(postgresClient);
  if (gate.state === "pending" || gate.state === "unknown") {
    console.log(`[seed] 先不建演示作品:${describeContentGate(gate)}`);
    return;
  }
  const existing = await db
    .select({ id: cProjects.id })
    .from(cProjects)
    .where(and(eq(cProjects.ownerId, ownerId), eq(cProjects.title, DEMO_PROJECT.meta.title)))
    .limit(1);
  if (existing.length > 0) {
    console.log(`[seed] 演示作品「${DEMO_PROJECT.meta.title}」已存在,跳过`);
    return;
  }

  const [project] = await db
    .insert(cProjects)
    .values({
      ownerId,
      title: DEMO_PROJECT.meta.title,
      synopsis: DEMO_PROJECT.meta.synopsis ?? null,
      premise: DEMO_PROJECT.premise,
      stylePrompt: DEMO_PROJECT.style.prompt,
      variables: DEMO_PROJECT.variables,
      visibility: "public",
    })
    .returning();

  await db.insert(cCodexEntities).values(
    DEMO_PROJECT.codex.map((card) => ({
      projectId: project.id,
      type: card.type,
      slug: card.id,
      name: card.name,
      doc: card,
    })),
  );
  await db.insert(cStoryboardMaps).values(
    DEMO_PROJECT.storylines.map((line) => ({
      projectId: project.id,
      storylineSlug: line.id,
      title: line.title ?? "主线",
      doc: line.graph,
    })),
  );
  if (DEMO_PROJECT.selection) {
    await db.update(cProjects).set({ selection: DEMO_PROJECT.selection }).where(eq(cProjects.id, project.id));
  }
  await db.insert(cShots).values(
    DEMO_PROJECT.shots.map((shot) => ({
      projectId: project.id,
      slug: shot.id,
      title: shot.title ?? null,
      doc: shot,
    })),
  );

  console.log(
    `[seed] 演示作品「${DEMO_PROJECT.meta.title}」已注入(${DEMO_PROJECT.codex.length} 实体卡 / ${DEMO_PROJECT.shots.length} 分镜 / ${DEMO_PROJECT.storylines.length} 剧情线 / 选角卡 ${DEMO_PROJECT.selection ? DEMO_PROJECT.selection.candidates.length + " 候选" : "无"})`,
  );
}

main().catch((err) => {
  console.error("[seed] 失败:", err);
  process.exitCode = 1;
  void postgresClient.end();
});
