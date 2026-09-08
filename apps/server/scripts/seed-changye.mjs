/**
 * 完整剧本《长夜烬明》入库脚本:幂等(同名作品已存在则跳过,不回写用户修改)。
 * 独立于 db:seed——不建角色/管理员、不碰《雾都疑云》demo。
 * owner 取 SEED_ADMIN_USERNAME(缺省 admin),找不到则退到库内首个用户。
 * 本地跑前先 pnpm --filter @actiwave/server build(依赖 dist 的 db client 与 dsl 编译产物)。
 */
import { and, eq } from "drizzle-orm";
import dbModule from "../dist/infra/db/client.js";
import * as schema from "@actiwave/db";
import { CHANGYE_PROJECT } from "./changye-project.mjs";

const { db, postgresClient } = dbModule;
const { users, cProjects, cCodexEntities, cShots, cStoryboardMaps } = schema;

async function main() {
  const username = process.env.SEED_ADMIN_USERNAME ?? "admin";
  let [owner] = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
  if (!owner) {
    [owner] = await db.select({ id: users.id }).from(users).limit(1);
  }
  if (!owner) {
    throw new Error("数据库中没有用户,请先 pnpm db:seed 建管理员");
  }

  const existing = await db
    .select({ id: cProjects.id })
    .from(cProjects)
    .where(and(eq(cProjects.ownerId, owner.id), eq(cProjects.title, CHANGYE_PROJECT.meta.title)))
    .limit(1);
  if (existing.length > 0) {
    console.log(`[seed-changye] 「${CHANGYE_PROJECT.meta.title}」已存在,跳过(不回写)`);
    await postgresClient.end();
    return;
  }

  const [project] = await db
    .insert(cProjects)
    .values({
      ownerId: owner.id,
      title: CHANGYE_PROJECT.meta.title,
      synopsis: CHANGYE_PROJECT.meta.synopsis ?? null,
      premise: CHANGYE_PROJECT.premise,
      stylePrompt: CHANGYE_PROJECT.style.prompt,
      variables: CHANGYE_PROJECT.variables,
      visibility: "public",
    })
    .returning();

  await db.insert(cCodexEntities).values(
    CHANGYE_PROJECT.codex.map((card) => ({
      projectId: project.id,
      type: card.type,
      slug: card.id,
      name: card.name,
      doc: card,
    })),
  );
  await db.insert(cStoryboardMaps).values(
    CHANGYE_PROJECT.storylines.map((line) => ({
      projectId: project.id,
      storylineSlug: line.id,
      title: line.title ?? "主线",
      doc: line.graph,
    })),
  );
  if (CHANGYE_PROJECT.selection) {
    await db.update(cProjects).set({ selection: CHANGYE_PROJECT.selection }).where(eq(cProjects.id, project.id));
  }
  await db.insert(cShots).values(
    CHANGYE_PROJECT.shots.map((shot) => ({
      projectId: project.id,
      slug: shot.id,
      title: shot.title ?? null,
      doc: shot,
    })),
  );

  console.log(
    `[seed-changye] 「${CHANGYE_PROJECT.meta.title}」已注入(${CHANGYE_PROJECT.codex.length} 实体卡 / ${CHANGYE_PROJECT.shots.length} 分镜 / ${CHANGYE_PROJECT.storylines.length} 剧情线 / 选角卡 ${CHANGYE_PROJECT.selection ? CHANGYE_PROJECT.selection.candidates.length + " 候选" : "无"})`,
  );
  await postgresClient.end();
}

main().catch((err) => {
  console.error("[seed-changye] 失败:", err);
  process.exitCode = 1;
  void postgresClient.end();
});
