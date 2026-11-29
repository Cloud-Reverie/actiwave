import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDb } from "@actiwave/db/node";
import { cAssets, cGenerationExecutions } from "@actiwave/db";
import { ensureGenerationExecutions, syncGenerationAsset } from "@actiwave/db/jobs";
import { createStorage } from "@actiwave/storage";
import { AssetInfoSchema } from "@actiwave/api";
import { createTestApp } from "./app";
import { truncateUsers, uniqueUsername } from "./helpers";

/**
 * 图组部分采纳(整改计划 2.1):一组里有槽位失败时,放弃失败槽位、只采纳成功的几张。
 * 不经过 agent:直接落执行记录与文件,验证状态汇总、回填和各种拒绝。
 */
const db = createDb(process.env.DATABASE_URL!, 2);
const storage = createStorage();
let app: NestFastifyApplication;
let headers: Record<string, string>;
let projectId: string;
let entitySlug: string;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

beforeAll(async () => {
  await truncateUsers();
  app = await createTestApp();
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { username: uniqueUsername("partial"), password: "password123" } });
  headers = { authorization: `Bearer ${r.json().accessToken}` };
  await app.inject({ method: "POST", url: "/api/users/me/become-creator", headers });
  projectId = (await app.inject({ method: "POST", url: "/api/creator/projects", headers, payload: { title: "部分采纳" } })).json().id;
  const entity = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/codex`, headers, payload: { type: "character", name: "阿罗纳克斯" } });
  expect(entity.statusCode).toBe(201);
  entitySlug = entity.json().slug;
});

afterAll(async () => {
  await app.close();
  await db.$client.end();
});

/** 落一个图组:outcome 按槽位给出执行结果,succeeded 的槽位写文件 */
async function imageset(outcome: Record<string, "succeeded" | "failed" | "running">) {
  const id = randomUUID();
  const key = `${projectId}/tmp/${id}`;
  const slots = Object.keys(outcome);
  await db.transaction(async (tx) => {
    const [row] = await tx.insert(cAssets).values({
      id, projectId, kind: "image", source: "ai", storageKey: key,
      provenance: { skill: "test.imageset", entitySlug, items: slots.map((slot) => ({ slot, prompt: "p" })) },
    }).returning();
    await ensureGenerationExecutions(tx, row!);
  });
  for (const [slot, status] of Object.entries(outcome)) {
    if (status === "succeeded") await storage.put(`${key}/${slot}.png`, PNG);
    await db.update(cGenerationExecutions)
      .set({ status, error: status === "failed" ? "渠道拒绝:内容审核" : null })
      .where(eq(cGenerationExecutions.id, (await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, id))).find((r) => r.slot === slot)!.id));
  }
  // 槽位落盘后写 ext(与 agent 逐槽位落盘一致)
  const [row] = await db.select().from(cAssets).where(eq(cAssets.id, id));
  const items = (row!.provenance as { items: Array<{ slot: string }> }).items.map((i) => outcome[i.slot] === "succeeded" ? { ...i, ext: "png" } : i);
  await db.update(cAssets).set({ provenance: { ...(row!.provenance as object), items } }).where(eq(cAssets.id, id));
  await db.transaction((tx) => syncGenerationAsset(tx, id));
  return id;
}

const partial = (assetId: string) => app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${assetId}/adopt-partial`, headers });
const readAsset = async (id: string) => (await db.select().from(cAssets).where(eq(cAssets.id, id)))[0]!;

describe("图组部分采纳 e2e(整改计划 2.1)", () => {
  it("一个槽位失败 → 整组 failed,普通采纳被拒;部分采纳只回填成功的两张", async () => {
    const id = await imageset({ full_front: "succeeded", full_back: "failed", full_left: "succeeded" });
    expect((await readAsset(id)).status).toBe("failed");
    const plain = await app.inject({ method: "POST", url: `/api/creator/projects/${projectId}/assets/${id}/adopt`, headers });
    expect(plain.statusCode).toBeGreaterThanOrEqual(400);

    const res = await partial(id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, dropped: ["full_back"] });

    const asset = await readAsset(id);
    expect(asset).toMatchObject({ status: "ready", adopted: true });
    expect((asset.provenance as { items: Array<{ slot: string }> }).items.map((i) => i.slot)).toEqual(["full_front", "full_left"]);
    expect(asset.provenance).toMatchObject({ droppedSlots: ["full_back"] });
    // 被放弃槽位的执行记录保留,供费用核对
    const runs = await db.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, id));
    expect(runs.find((r) => r.slot === "full_back")?.status).toBe("failed");

    const codex = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/codex`, headers });
    const card = codex.json().entities.find((e: { slug: string }) => e.slug === entitySlug);
    const filled = card.media.slots.filter((s: { url: string | null }) => s.url).map((s: { slot: string }) => s.slot).sort();
    expect(filled).toEqual(["full_front", "full_left"]);
  });

  it("还有槽位在生成 → 409;一张都没成功 → 400", async () => {
    const busy = await imageset({ full_front: "succeeded", full_back: "failed", full_left: "running" });
    // running 时整组不是 failed,先强制成 failed 以命中「仍在生成」的检查
    await db.update(cAssets).set({ status: "failed" }).where(eq(cAssets.id, busy));
    expect((await partial(busy)).statusCode).toBe(409);

    const none = await imageset({ full_front: "failed", full_back: "failed" });
    const res = await partial(none);
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain("没有成功的图");
  });

  it("不是失败的图组 → 400", async () => {
    const ok = await imageset({ full_front: "succeeded", full_back: "succeeded" });
    expect((await readAsset(ok)).status).toBe("ready");
    expect((await partial(ok)).statusCode).toBe(400);
  });

  it("改编复制来的图组槽位没有 prompt:资产信息补空串,创作端契约照常解析(P-109)", async () => {
    const id = await imageset({ full_front: "succeeded", full_back: "succeeded" });
    // 改编时按源快照重写的形状:只有 slot / ext / storageKey,不带原作者的提示词
    const [row] = await db.select().from(cAssets).where(eq(cAssets.id, id));
    const items = (row!.provenance as { items: Array<{ slot: string }> }).items.map((i) => ({ slot: i.slot, ext: "png", storageKey: `${row!.storageKey}/${i.slot}.png` }));
    await db.update(cAssets).set({ provenance: { items } }).where(eq(cAssets.id, id));
    const res = await app.inject({ method: "GET", url: `/api/creator/projects/${projectId}/assets/${id}`, headers });
    expect(res.statusCode).toBe(200);
    const info = AssetInfoSchema.parse(res.json());
    expect(info.items?.map((i) => [i.slot, i.prompt, Boolean(i.url)])).toEqual([["full_front", "", true], ["full_back", "", true]]);
  });
});
