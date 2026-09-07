/**
 * 资产生成 worker(docs/agents.md §2 任务链):消费 asset.generate →
 * 路由解析 → 生成适配器 → 下载转存(tmp 前缀)→ 状态回写 assets 表。
 * 业务输入(prompt/skill/尺寸)从 DB 的 provenance 读,不随 job 传——DB 单源,
 * 重放/排障时 job 只需 assetId。
 * 两种任务形态(ADR-022):
 * - 旧单张:provenance 顶层 prompt/width/height,产物 key=`{projectId}/tmp/{assetId}.{ext}`;
 * - 图组:provenance.items[] 每槽位 prompt/尺寸,产物 key=`{projectId}/tmp/{assetId}/{slot}.{ext}`,
 *   **整组 ready/failed**(任一槽位失败整任务失败,已生成的 tmp 留待整组重生成覆盖)。
 * 失败自管:MVP 无队列重试,handler 不抛错(抛了也只标记 pg-boss 侧 failed),资产状态自己落。
 */
import { and, eq } from "drizzle-orm";
import { cAssets, cLlmModels, cLlmProviders, cLlmRoutes } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";
import { decryptSecret } from "@actiwave/llm";
import { MiniMaxImageGenerator, MockImageGenerator, type ImageGenerator } from "@actiwave/generation";
import type { StorageAdapter } from "@actiwave/storage";
import { assetGenerateJob, type QueueAdapter } from "@actiwave/queue";

/** 旧单张任务的 provenance 形态 */
interface AssetGenerateInput {
  prompt: string;
  skill: string;
  width?: number;
  height?: number;
}

/** 图组任务的 provenance 形态(items 每槽位自带 prompt/尺寸;ext 由本 worker 回写) */
interface ImagesetItem {
  slot: string;
  prompt: string;
  width?: number;
  height?: number;
  ext?: string;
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

/** 生成单张并转存 tmp;返回 ext(厂方 URL 是临时签名,spike 已证会过期)。key 不含扩展名 */
async function generateOne(
  generator: ImageGenerator,
  storage: StorageAdapter,
  key: string,
  prompt: string,
  width?: number,
  height?: number,
): Promise<string> {
  const { images } = await generator.generate({ prompt, width, height });
  if (images.length === 0) throw new Error("生成服务未返回图片");
  const res = await fetch(images[0]!.url);
  if (!res.ok) throw new Error(`产物下载失败 ${res.status}`);
  const body = new Uint8Array(await res.arrayBuffer());
  const ext = res.headers.get("content-type")?.includes("png") ? "png" : "jpg";
  await storage.put(`${key}.${ext}`, body);
  return ext;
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
    const input = (asset.provenance ?? {}) as Partial<AssetGenerateInput> & { items?: ImagesetItem[] };
    if (!input.skill) throw new Error(`asset ${assetId} provenance 缺 skill`);

    await db.update(cAssets).set({ status: "generating", updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    try {
      const { generator, model } = await resolveImageGenerator(db, appSecret, input.skill);
      const items = Array.isArray(input.items) ? input.items : [];

      if (items.length > 0) {
        // 图组:循环生成,全部成功才 ready;storageKey 为目录前缀,逐槽位文件 {slot}.{ext}
        const dir = `${asset.projectId}/tmp/${assetId}`;
        for (const it of items) {
          it.ext = await generateOne(generator, storage, `${dir}/${it.slot}`, it.prompt, it.width, it.height);
          console.log(`[agent] asset ${assetId} slot=${it.slot} done (${model})`);
        }
        await db
          .update(cAssets)
          .set({ status: "ready", storageKey: dir, provenance: { ...input, items, model }, updatedAt: new Date() })
          .where(eq(cAssets.id, assetId));
        console.log(`[agent] asset ${assetId} imageset ready → ${dir} ×${items.length}(${model})`);
        return;
      }

      // 旧单张
      if (!input.prompt) throw new Error(`asset ${assetId} provenance 缺 prompt`);
      const ext = await generateOne(generator, storage, `${asset.projectId}/tmp/${assetId}`, input.prompt, input.width, input.height);
      const key = `${asset.projectId}/tmp/${assetId}.${ext}`;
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
