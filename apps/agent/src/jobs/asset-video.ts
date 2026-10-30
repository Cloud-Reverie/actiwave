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
 * - submit 前过标准降级引擎(ADR-030):参数级差异(时长档/超长等)按模型能力自动适配并记入
 *   provenance.degradations;语义级缺失(如 Hailuo 不收主体参考)fail-fast,替代旧 /s2v/i 正则守卫。
 * 失败自管同图片 worker:handler 不抛错,资产状态自己落。
 */
import { log } from "../log";
import { recordPerCallUsage } from "./usage";
import { and, eq } from "drizzle-orm";
import { cAssets, cLlmModels, cLlmProviders, cLlmRoutes } from "@actiwave/db";
import type { ActiwaveDb } from "@actiwave/db/node";
import { decryptSecret } from "@actiwave/llm";
import { createVideoGenerator, degradeVideoRequest, type VideoDegradation, type VideoGenerator } from "@actiwave/generation";
import type { StorageAdapter } from "@actiwave/storage";
import { assetVideoJob, type QueueAdapter } from "@actiwave/queue";
import { loadImageDataUrl } from "./asset-ref";

/** 视频任务的 provenance 形态(server 创建 + 本 worker 回写 vendorTaskId/model/degradations) */
interface VideoProvenance {
  prompt: string;
  skill: string;
  durationSec: 6 | 10;
  /** I2V 首帧(与 subjectRefAssetId 至少其一) */
  firstFrameAssetId?: string;
  /** 人物主体参考(ADR-029:S2V-01 锁人脸) */
  subjectRefAssetId?: string;
  shotId?: string;
  beatId?: string;
  /** 渠道任务 ID(submit 后回写;retry 见其存在则只续轮询不重提交) */
  vendorTaskId?: string;
  /** 提交时刻(worker 回写,轮询超时判定用) */
  submittedAt?: string;
  /** 本轮续查起点;缺失时兼容使用 submittedAt。 */
  pollStartedAt?: string;
  model?: string;
  /** 提交时按模型能力做的参数级适配记录(ADR-030;语义级缺失不落此,直接 failed) */
  degradations?: VideoDegradation[];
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

/** skill → 视频生成器(路由 join;密钥 AES 解密;工厂按 provider type 装配;无 video 路由时任务直接 failed 并指明配置入口) */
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
  const generator = createVideoGenerator(row.provider.type, { apiKey, baseUrl: row.provider.baseUrl, model: row.model.model });
  return { generator, model: row.model.model };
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
    log.error(`视频 asset ${assetId} failed: ${message}`);
    await db
      .update(cAssets)
      .set({ status: "failed", meta: { error: message }, updatedAt: new Date() })
      .where(eq(cAssets.id, assetId));
  };

  // ---------- submit 阶段 ----------
  if (asset.status === "pending") {
    if (!prov.prompt) return fail(`provenance 缺 prompt`);
    if (!prov.firstFrameAssetId && !prov.subjectRefAssetId) return fail(`provenance 缺 firstFrameAssetId/subjectRefAssetId(至少其一)`);
    const firstFrameDataUrl = prov.firstFrameAssetId
      ? await loadImageDataUrl(db, storage, asset.projectId, prov.firstFrameAssetId)
      : undefined;
    if (prov.firstFrameAssetId && !firstFrameDataUrl) return fail(`首帧资产不可用(已删除或尚无产物)`);
    const subjectRefDataUrl = prov.subjectRefAssetId
      ? await loadImageDataUrl(db, storage, asset.projectId, prov.subjectRefAssetId)
      : undefined;
    if (prov.subjectRefAssetId && !subjectRefDataUrl) return fail(`人物主体参考图不可用(已删除或尚无产物)`);
    await db.update(cAssets).set({ status: "generating", updatedAt: new Date() }).where(eq(cAssets.id, assetId));
    try {
      const { generator, model } = await resolveVideoGenerator(db, appSecret, prov.skill);
      // 能力降级(ADR-030):参数级差异(时长档位等)自动适配并记录;
      // 语义级缺失(模型不收主体参考/参考与首尾帧互斥)fail-fast,给可操作的失败原因而不是渠道 400
      const degraded = degradeVideoRequest(
        {
          prompt: prov.prompt,
          firstFrameDataUrl: firstFrameDataUrl ?? undefined,
          refDataUrls: subjectRefDataUrl ? [subjectRefDataUrl] : undefined,
          durationSec: prov.durationSec,
        },
        generator.capabilities(),
        { model },
      );
      if (degraded.fatal) return fail(degraded.fatal);
      if (degraded.degradations.length) {
        log.warn(`视频 asset ${assetId} 按 ${model} 能力降级: ${degraded.degradations.map((d) => `${d.field} ${d.from}→${d.to}`).join("; ")}`);
      }
      const { taskId } = await generator.submit(degraded.request);
      await db
        .update(cAssets)
        .set({
          provenance: {
            ...prov,
            vendorTaskId: taskId,
            submittedAt: new Date().toISOString(),
            pollStartedAt: new Date().toISOString(),
            model,
            ...(degraded.degradations.length ? { degradations: degraded.degradations } : {}),
          },
          updatedAt: new Date(),
        })
        .where(eq(cAssets.id, assetId));
      await queue.send(assetVideoJob, { assetId }, { delaySec: pollDelaySec });
      log.info(`视频 asset ${assetId} submitted → ${taskId}(${model})`);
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
  const pollStart = prov.pollStartedAt ?? prov.submittedAt ?? asset.updatedAt.toISOString();
  const startedAt = Date.parse(pollStart);
  if (!Number.isFinite(startedAt) || Date.now() - startedAt > timeoutMs) {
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
    // ADR-041:视频按次计费(1 次/条),记流水
    await recordPerCallUsage(db, { projectId: asset.projectId, skill: prov.skill, model, units: 1, kind: "call" });
    log.info(`视频 asset ${assetId} ready → ${key}(${model})`);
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
