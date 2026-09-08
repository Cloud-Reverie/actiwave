/**
 * 资产生成 worker(docs/agents.md §2 任务链):消费 asset.generate →
 * 路由解析 → 生成适配器 → 下载转存(tmp 前缀)→ 状态回写 assets 表。
 * 业务输入(prompt/skill/尺寸)从 DB 的 provenance 读,不随 job 传——DB 单源,
 * 重放/排障时 job 只需 assetId。
 * 两种任务形态(ADR-022):
 * - 旧单张:provenance 顶层 prompt/width/height,产物 key=`{projectId}/tmp/{assetId}.{ext}`;
 * - 图组:provenance.items[] 每槽位 prompt/尺寸,产物 key=`{projectId}/tmp/{assetId}/{slot}.{ext}`,
 *   **按槽位标注失败**(items[].error;已成功槽位保留 ext),任一失败整任务 failed;
 *   重试(server /retry 置回 pending 再入队)只补没有 ext 的槽位,已生成的直接跳过。
 * 失败自管:MVP 无队列重试,handler 不抛错(抛了也只标记 pg-boss 侧 failed),资产状态自己落。
 */
import { and, eq } from "drizzle-orm";
import { cAssets, cLlmModels, cLlmProviders, cLlmRoutes } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";
import { decryptSecret } from "@actiwave/llm";
import { MiniMaxImageGenerator, MockImageGenerator, type ImageGenerator } from "@actiwave/generation";
import type { StorageAdapter } from "@actiwave/storage";
import { assetGenerateJob, type QueueAdapter } from "@actiwave/queue";
import { loadImageDataUrl } from "./asset-ref";

/** 旧单张任务的 provenance 形态 */
interface AssetGenerateInput {
  prompt: string;
  skill: string;
  width?: number;
  height?: number;
  /** 人物主体参考图资产(ADR-029:定妆照 → MiniMax subject_reference) */
  referenceAssetId?: string;
}

/** 图组任务的 provenance 形态(items 每槽位自带 prompt/尺寸;ext=已成功,error=失败原因,由本 worker 回写) */
interface ImagesetItem {
  slot: string;
  prompt: string;
  width?: number;
  height?: number;
  ext?: string;
  error?: string;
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
  subjectRefDataUrl?: string,
): Promise<string> {
  const { images } = await generator.generate({ prompt, width, height, subjectRefDataUrl });
  if (images.length === 0) throw new Error("生成服务未返回图片");
  // 产物下载同样不能无限挂:签名 URL 过期前要完成转存
  const res = await fetch(images[0]!.url, { signal: AbortSignal.timeout(120_000) });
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
        // 图组:逐槽位生成,失败记 items[].error 不中断其他槽位;storageKey 为目录前缀,逐槽位文件 {slot}.{ext}。
        // 每槽位落一次库:进程被杀/超时后重试只补缺 ext 的槽位,已成功的产物不重生成。
        const dir = `${asset.projectId}/tmp/${assetId}`;
        let failed = 0;
        for (const it of items) {
          if (it.ext) continue; // 重试:已成功槽位直接跳过
          delete it.error;
          try {
            it.ext = await generateOne(generator, storage, `${dir}/${it.slot}`, it.prompt, it.width, it.height);
            console.log(`[agent] asset ${assetId} slot=${it.slot} done (${model})`);
          } catch (err) {
            failed++;
            it.error = err instanceof Error ? err.message : "生成失败";
            console.error(`[agent] asset ${assetId} slot=${it.slot} failed: ${it.error}`);
          }
          await db
            .update(cAssets)
            .set({ provenance: { ...input, items, model }, updatedAt: new Date() })
            .where(eq(cAssets.id, assetId));
        }
        if (failed > 0) {
          const summary = `图组 ${failed}/${items.length} 个槽位失败:` +
            items.filter((it) => it.error).map((it) => `${it.slot}(${it.error})`).join("; ");
          await db
            .update(cAssets)
            .set({ status: "failed", meta: { error: summary }, updatedAt: new Date() })
            .where(eq(cAssets.id, assetId));
          console.error(`[agent] asset ${assetId} imageset failed: ${summary}`);
          return;
        }
        await db
          .update(cAssets)
          .set({ status: "ready", storageKey: dir, provenance: { ...input, items, model }, meta: null, updatedAt: new Date() })
          .where(eq(cAssets.id, assetId));
        console.log(`[agent] asset ${assetId} imageset ready → ${dir} ×${items.length}(${model})`);
        return;
      }

      // 旧单张
      if (!input.prompt) throw new Error(`asset ${assetId} provenance 缺 prompt`);
      // 人物主体参考(ADR-029):定妆照资产 → data URL → 渠道 subject_reference
      const subjectRefDataUrl = input.referenceAssetId
        ? await loadImageDataUrl(db, storage, asset.projectId, input.referenceAssetId)
        : undefined;
      if (input.referenceAssetId && !subjectRefDataUrl) {
        throw new Error("人物参考图资产不可用(已删除或尚无产物)");
      }
      const ext = await generateOne(generator, storage, `${asset.projectId}/tmp/${assetId}`, input.prompt, input.width, input.height, subjectRefDataUrl ?? undefined);
      const key = `${asset.projectId}/tmp/${assetId}.${ext}`;
      await db
        .update(cAssets)
        .set({ status: "ready", storageKey: key, provenance: { ...input, model }, meta: null, updatedAt: new Date() })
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
