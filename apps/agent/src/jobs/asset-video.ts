/**
 * 视频生成 worker(ADR-027):两段式状态机,同一个 asset.video topic 自我再投递轮询。
 *
 * 状态流转(c_assets.status):
 *   pending → [submit:读首帧→base64→渠道提交]→ generating(vendorTaskId 落库)
 *   generating → [poll:processing→delaySec 后再投递;succeeded→下载转存→ready;failed→落 meta]
 * 与图片 worker 的差异:
 * - 渠道任务是分钟级异步,worker 不占死等——轮询间隔靠 queue.send(delaySec) 自我再投递,
 *   消费方一次只做一件事(提交 or 查一次),进程被杀后用 server /retry 续传;
 * - 轮询超时(submittedAt+timeoutMs 仍 generating)→ failed,重试走 query 续传不重复扣费;
 * - prompt 上限 2000 字符是渠道约束(server 入口已限,worker 信任 DB 单源不重复校验)。
 * 失败自管同图片 worker:handler 不抛错,资产状态自己落。
 */
import { and, eq } from "drizzle-orm";
import { cAssets, cLlmModels, cLlmProviders, cLlmRoutes } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";
import { decryptSecret } from "@actiwave/llm";
import { MiniMaxVideoGenerator, MockVideoGenerator, type VideoGenerator } from "@actiwave/generation";
import type { StorageAdapter } from "@actiwave/storage";
import { assetVideoJob, type QueueAdapter } from "@actiwave/queue";

/** 视频任务的 provenance 形态(server 创建 + 本 worker 回写 vendorTaskId/model) */
interface VideoProvenance {
  prompt: string;
  skill: string;
  durationSec: 6 | 10;
  firstFrameAssetId: string;
  shotId?: string;
  beatId?: string;
  /** 渠道任务 ID(submit 后回写;retry 见其存在则只续轮询不重提交) */
  vendorTaskId?: string;
  /** 提交时刻(worker 回写,轮询超时判定用) */
  submittedAt?: string;
  model?: string;
}

export interface AssetVideoDeps {
  db: ActiwaveDb;
  queue: QueueAdapter;
  appSecret: string;
  storage: StorageAdapter;
  /** 轮询间隔(测试可调小);生产 10s */
  pollDelaySec?: number;
  /** 渠道任务最长等待(测试可调小);生产 15 分钟 */
  timeoutMs?: number;
}

/** skill → 视频生成器(路由 join;密钥 AES 解密;无 video 路由时任务直接 failed 并指明配置入口) */
async function resolveVideoGenerator(db: ActiwaveDb, appSecret: string, skill: string): Promise<{ generator: VideoGenerator; model: string }> {
  const rows = await db
    .select({ route: cLlmRoutes, model: cLlmModels, provider: cLlmProviders })
    .from(cLlmRoutes)
    .innerJoin(cLlmModels, eq(cLlmRoutes.modelId, cLlmModels.id))
    .innerJoin(cLlmProviders, eq(cLlmModels.providerId, cLlmProviders.id))
    .where(and(eq(cLlmRoutes.skill, skill), eq(cLlmProviders.enabled, true), eq(cLlmModels.enabled, true)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error(`skill "${skill}" 未配置视频模型路由(admin /admin/llm 配 modality=video 的模型与 route)`);
  const apiKey = decryptSecret(row.provider.apiKeyEnc, appSecret);
  const generator =
    row.provider.type === "minimax"
      ? new MiniMaxVideoGenerator({ apiKey, baseUrl: row.provider.baseUrl, model: row.model.model })
      : new MockVideoGenerator();
  return { generator, model: row.model.model };
}

/** 首帧 storage key(与 server 校验同构):单张=完整 key;图组=首槽位文件 */
function firstFrameKeyOf(frame: { storageKey: string | null; provenance: unknown }): string | null {
  if (!frame.storageKey) return null;
  const items = (frame.provenance as { items?: { slot: string; ext?: string }[] } | null)?.items;
  if (Array.isArray(items) && items.length > 0) {
    const first = items.find((it) => it.ext);
    return first ? `${frame.storageKey}/${first.slot}.${first.ext}` : null;
  }
  return frame.storageKey;
}

/** 一次状态机推进:读 asset → 按 status 做一件事(submit 或 query)→ 落库/再投递 */
export async function processVideoJob(assetId: string, deps: AssetVideoDeps): Promise<void> {
  const { db, queue, appSecret, storage } = deps;
  const pollDelaySec = deps.pollDelaySec ?? 10;
  const timeoutMs = deps.timeoutMs ?? 15 * 60_000;

  const asset = (await db.select().from(cAssets).where(eq(cAssets.id, assetId)).limit(1))[0];
  // 幂等:记录不存在/已终态/非视频任务 → 直接完成(重复投递/重放不动状态)
  if (!asset || asset.kind !== "video") return;
  if (asset.status !== "pending" && asset.status !== "generating") return;
  const prov = (asset.provenance ?? {}) as VideoProvenance;
  const fail = async (message: string) => {
    console.error(`[agent] 视频 asset ${assetId} failed: ${message}`);
    await db
      .update(cAssets)
      .set({ status: "failed", meta: { error: message }, updatedAt: new Date() })
      .where(eq(cAssets.id, assetId));
  };

  // ---------- submit 阶段 ----------
  if (asset.status === "pending") {
    if (!prov.prompt) return fail(`provenance 缺 prompt`);
    if (!prov.firstFrameAssetId) return fail(`provenance 缺 firstFrameAssetId`);
    const frame = (
      await db
        .select()
        .from(cAssets)
        .where(and(eq(cAssets.id, prov.firstFrameAssetId), eq(cAssets.projectId, asset.projectId)))
        .limit(1)
    )[0];
    const frameKey = frame ? firstFrameKeyOf(frame) : null;
    if (!frameKey) return fail(`首帧资产不可用(已删除或尚无产物)`);
    await db.update(cAssets).set({ status: "generating", updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    try {
      const { generator, model } = await resolveVideoGenerator(db, appSecret, prov.skill);
      const imageBytes = await storage.get(frameKey);
      const contentType = frameKey.endsWith(".png") ? "image/png" : frameKey.endsWith(".webp") ? "image/webp" : "image/jpeg";
      const { taskId } = await generator.submit({
        prompt: prov.prompt,
        firstFrameDataUrl: `data:${contentType};base64,${Buffer.from(imageBytes).toString("base64")}`,
        durationSec: prov.durationSec,
      });
      await db
        .update(cAssets)
        .set({ provenance: { ...prov, vendorTaskId: taskId, submittedAt: new Date().toISOString(), model }, updatedAt: new Date() })
        .where(eq(cAssets.id, assetId));
      await queue.send(assetVideoJob, { assetId }, { delaySec: pollDelaySec });
      console.log(`[agent] 视频 asset ${assetId} submitted → ${taskId}(${model})`);
    } catch (err) {
      await fail(err instanceof Error ? err.message : "视频任务提交失败");
    }
    return;
  }

  // ---------- poll 阶段(generating) ----------
  if (!prov.vendorTaskId) {
    // 已置 generating 但还没渠道任务(上次 job 在 submit 落库前被杀)→ 回 pending 重走提交
    await db.update(cAssets).set({ status: "pending", updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    await queue.send(assetVideoJob, { assetId });
    return;
  }
  // 轮询超时:渠道侧任务仍在,但不再等;重试走 query 续传不重复扣费
  const submittedAt = prov.submittedAt ? Date.parse(prov.submittedAt) : NaN;
  if (Number.isFinite(submittedAt) && Date.now() - submittedAt > timeoutMs) {
    return fail(`视频生成超时(${Math.round(timeoutMs / 60000)} 分钟),可点重试继续等待`);
  }
  try {
    const { generator, model } = await resolveVideoGenerator(db, appSecret, prov.skill);
    const st = await generator.query(prov.vendorTaskId);
    if (st.status === "processing") {
      await queue.send(assetVideoJob, { assetId }, { delaySec: pollDelaySec });
      return;
    }
    if (st.status === "failed") return fail(st.error ?? "渠道任务失败");
    if (!st.videoUrl) return fail("渠道任务成功但无产物地址");
    // 下载转存(tmp 前缀;厂方签名 URL 约 9h 过期,必须立即转存)
    const res = await fetch(st.videoUrl, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) return fail(`产物下载失败 ${res.status}`);
    const body = new Uint8Array(await res.arrayBuffer());
    const key = `${asset.projectId}/tmp/${assetId}.mp4`;
    await storage.put(key, body, "video/mp4");
    await db
      .update(cAssets)
      .set({ status: "ready", storageKey: key, provenance: { ...prov, model }, meta: null, updatedAt: new Date() })
      .where(eq(cAssets.id, assetId));
    console.log(`[agent] 视频 asset ${assetId} ready → ${key}(${model})`);
  } catch (err) {
    await fail(err instanceof Error ? err.message : "视频任务查询失败");
  }
}

export async function registerAssetVideo(deps: AssetVideoDeps): Promise<void> {
  const { queue } = deps;
  await queue.ensure(assetVideoJob); // v10:未声明的队列 send/消费都不生效,worker 自持声明
  return queue.on(assetVideoJob, async ({ assetId }) => {
    await processVideoJob(assetId, deps);
  });
}
