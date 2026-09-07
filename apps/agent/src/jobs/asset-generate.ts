/**
 * 资产生成 worker(docs/agents.md §2 任务链):消费 asset.generate →
 * 路由解析 → 生成适配器 → 下载转存(tmp 前缀)→ 状态回写 assets 表。
 * 业务输入(prompt/skill/尺寸)从 DB 的 provenance 读,不随 job 传——DB 单源,
 * 重放/排障时 job 只需 assetId。
 * 失败自管:MVP 无队列重试,handler 不抛错(抛了也只标记 pg-boss 侧 failed),资产状态自己落。
 */
import { and, eq } from "drizzle-orm";
import { cAssets, cLlmModels, cLlmProviders, cLlmRoutes } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";
import { decryptSecret } from "@actiwave/llm";
import { MiniMaxImageGenerator, MockImageGenerator, type ImageGenerator } from "@actiwave/generation";
import type { StorageAdapter } from "@actiwave/storage";
import { assetGenerateJob, type QueueAdapter } from "@actiwave/queue";

interface AssetGenerateInput {
  prompt: string;
  skill: string;
  width?: number;
  height?: number;
}

/** skill → 图片生成器(路由 join 查询;密钥 AES 解密,APP_SECRET 在进程 env) */
async function resolveImageGenerator(db: ActiwaveDb, appSecret: string, skill: string): Promise<{ generator: ImageGenerator; model: string }> {
  const rows = await db
    .select({ route: cLlmRoutes, model: cLlmModels, provider: cLlmProviders })
    .from(cLlmRoutes)
    .innerJoin(cLlmModels, eq(cLlmRoutes.modelId, cLlmModels.id))
    .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
    .where(and(eq(cLlmRoutes.skill, skill), eq(cLlmProviders.enabled, true), eq(cLlmModels.enabled, true)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error(`skill "${skill}" 未配置模型路由(admin /admin/llm)`);
  const apiKey = decryptSecret(row.provider.apiKeyEnc, appSecret);
  const generator =
    row.provider.type === "minimax"
      ? new MiniMaxImageGenerator({ apiKey, baseUrl: row.provider.baseUrl })
      : new MockImageGenerator();
  return { generator, model: row.model.model };
}

export async function registerAssetGenerate(deps: {
  db: ActiwaveDb;
  queue: QueueAdapter;
  appSecret: string;
  storage: StorageAdapter;
}): Promise<void> {
  const { db, queue, appSecret, storage } = deps;
  await queue.ensure(assetGenerateJob); // v10:未声明的队列 send/消费都不生效,worker 自持声明
  return queue.on(assetGenerateJob, async ({ assetId }) => {
    const asset = (await db.select().from(cAssets).where(eq(cAssets.id, assetId)).limit(1))[0];
    // 幂等:记录不存在或已处理过(重复投递/重放)直接完成,不动状态
    if (!asset || asset.status !== "pending") return;
    const input = (asset.provenance ?? {}) as Partial<AssetGenerateInput>;
    if (!input.prompt || !input.skill) throw new Error(`asset ${assetId} provenance 缺 prompt/skill`);

    await db.update(cAssets).set({ status: "generating", updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    try {
      const { generator, model } = await resolveImageGenerator(db, appSecret, input.skill);
      const { images } = await generator.generate({
        prompt: input.prompt,
        width: input.width,
        height: input.height,
      });
      if (images.length === 0) throw new Error("生成服务未返回图片");
      // 厂商 URL 是临时签名(spike 已证会过期):立即下载转存 tmp 前缀
      const res = await fetch(images[0]!.url);
      if (!res.ok) throw new Error(`产物下载失败 ${res.status}`);
      const body = new Uint8Array(await res.arrayBuffer());
      const ext = res.headers.get("content-type")?.includes("png") ? "png" : "jpg";
      const key = `${asset.projectId}/tmp/${assetId}.${ext}`;
      await storage.put(key, body);
      await db
        .update(cAssets)
        .set({ status: "ready", storageKey: key, provenance: { ...input, model }, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      console.log(`[agent] asset ${assetId} ready → ${key}(${model})`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "生成失败";
      console.error(`[agent] asset ${assetId} failed: ${message}`);
      await db
        .update(cAssets)
        .set({ status: "failed", meta: { error: message }, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
    }
  });
}
