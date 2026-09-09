/**
 * 完整剧本《雨停之前》入库脚本:幂等(同 owner 同名作品已存在则跳过,不回写用户修改)。
 * 独立于 db:seed——不建角色/管理员、不碰 demo 作品。
 * owner 取 SEED_OWNER_USERNAME(缺省 admin),找不到则退到库内首个用户;
 * 线上以创作者身份生成资产时,用 -e SEED_OWNER_USERNAME=<创作者用户名> 注入。
 * 本地跑前先 pnpm --filter @actiwave/server build(依赖 dist 的 db client 与 dsl 编译产物)。
 */
import { and, eq } from "drizzle-orm";
import dbModule from "../dist/infra/db/client.js";
import * as schema from "@actiwave/db";
import { RAINSTOP_PROJECT } from "./rainstop-project.mjs";

const { db, postgresClient } = dbModule;
const { users, cProjects, cCodexEntities, cShots, cStoryboardMaps } = schema;

async function main() {
  const username = process.env.SEED_OWNER_USERNAME ?? "admin";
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
    .where(and(eq(cProjects.ownerId, owner.id), eq(cProjects.title, RAINSTOP_PROJECT.meta.title)))
    .limit(1);
  if (existing.length > 0) {
    console.log(`[seed-rainstop] 「${RAINSTOP_PROJECT.meta.title}」已存在,跳过(不回写)`);
    await postgresClient.end();
    return;
  }

  const [project] = await db
    .insert(cProjects)
    .values({
      ownerId: owner.id,
      title: RAINSTOP_PROJECT.meta.title,
      synopsis: RAINSTOP_PROJECT.meta.synopsis ?? null,
      premise: RAINSTOP_PROJECT.premise,
      stylePrompt: RAINSTOP_PROJECT.style.prompt,
      variables: RAINSTOP_PROJECT.variables,
      visibility: "public",
    })
    .returning();

  await db.insert(cCodexEntities).values(
    RAINSTOP_PROJECT.codex.map((card) => ({
      projectId: project.id,
      type: card.type,
      slug: card.id,
      name: card.name,
      doc: card,
    })),
  );
  await db.insert(cStoryboardMaps).values(
    RAINSTOP_PROJECT.storylines.map((line) => ({
      projectId: project.id,
      storylineSlug: line.id,
      title: line.title ?? "主线",
      doc: line.graph,
    })),
  );
  if (RAINSTOP_PROJECT.selection) {
    await db.update(cProjects).set({ selection: RAINSTOP_PROJECT.selection }).where(eq(cProjects.id, project.id));
  }
  await db.insert(cShots).values(
    RAINSTOP_PROJECT.shots.map((shot) => ({
      projectId: project.id,
      slug: shot.id,
      title: shot.title ?? null,
      doc: shot,
    })),
  );

  console.log(
    `[seed-rainstop] 「${RAINSTOP_PROJECT.meta.title}」已注入(${RAINSTOP_PROJECT.codex.length} 实体卡 / ${RAINSTOP_PROJECT.shots.length} 分镜 / ${RAINSTOP_PROJECT.storylines.length} 剧情线 / 选角卡 ${RAINSTOP_PROJECT.selection ? RAINSTOP_PROJECT.selection.candidates.length + " 候选" : "无"})`,
  );
  await postgresClient.end();
}

main().catch((err) => {
  console.error("[seed-rainstop] 失败:", err);
  process.exitCode = 1;
  void postgresClient.end();
});
