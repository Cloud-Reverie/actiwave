/** 生成执行协议:一次计费调用一个 execution,所有回写受租约保护。 */
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { cAiChannels, cAiModels, cAssets, cGenerationExecutions } from '@actiwave/db';
import { isNotAccepted, loadSkillPlan, recordChannelFailure, recordChannelSuccess } from '@actiwave/db/ai';
import type { ActiwaveDb } from '@actiwave/db/node';
import { claimExecution, ensureGenerationExecutions, heartbeatExecution, JOB_HEARTBEAT_MS,
  latestExecutions, updateExecution, type GenerationExecution } from '@actiwave/db/jobs';
import { CREATOR_LOCAL_PROTOCOL, freezeModel, reserveGeneration, switchGenerationModel, type GenerationKind } from '@actiwave/db/budget';
import { decryptSecret } from '@actiwave/llm';
import { createImageGenerator, createSpeechGenerator, createVideoGenerator, degradeImageRequest, degradeVideoRequest, parseVoiceRef,
  supportsRequest, VideoSubmitRejectedError } from '@actiwave/generation';
import type { StorageAdapter } from '@actiwave/storage';
import { assetGenerateJob, assetVideoJob, type QueueAdapter } from '@actiwave/queue';
import { downloadArtifact } from './artifact-download';
import { loadImageDataUrl, loadImagePublicUrl } from './asset-ref';
import { advanceLocal } from './local-image';
import { log } from '../log';

const strOf = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/**
 * 视频请求带的参考图(第 2A 期起可以多张,按画布板上接的顺序):新任务记在 refAssets;
 * 旧任务只有一张人物主体参考(subjectRefAssetId),照旧取。
 */
function refAssetsOf(input: Record<string, unknown>): Array<{ assetId: string; variant?: string }> {
  if (Array.isArray(input.refAssets)) {
    return input.refAssets.flatMap((r) => {
      const ref = r as { assetId?: unknown; variant?: unknown };
      const assetId = strOf(ref?.assetId);
      return assetId ? [{ assetId, variant: strOf(ref.variant) }] : [];
    });
  }
  const one = strOf(input.subjectRefAssetId);
  return one ? [{ assetId: one, variant: strOf(input.subjectRefVariant) }] : [];
}

export interface ExecutionDeps {
  db: ActiwaveDb; queue: QueueAdapter; appSecret: string; storage: StorageAdapter;
  pollDelaySec?: number; timeoutMs?: number;
  /** 站点公网域名(如 https://actiwave.ai):只收公网图片链接的渠道用它拼 /api/files 地址(ADR-078) */
  publicOrigin?: string;
  /** 同一图组内并发执行的槽位数(整改计划 2.1);缺省 3。视频每个资产只有一个执行,不受影响 */
  slotConcurrency?: number;
  imageFactory?: typeof createImageGenerator;
  /** 本机出图(ADR-092)隔多久看一次结果(秒);缺省 15 */
  localPollSec?: number;
  speechFactory?: typeof createSpeechGenerator;
  videoFactory?: typeof createVideoGenerator;
}

/**
 * 旧任务(执行表之前就提交到渠道的)没有冻结的上下文:只按上游模型名唯一匹配回填,不拿技能当前的模型猜历史渠道;
 * mock 渠道的任务例外(测试、本地),用技能调用顺序里的第一个模型。
 */
async function legacyFreeze(run: GenerationExecution, kind: GenerationKind, deps: ExecutionDeps): Promise<GenerationExecution> {
  if (run.context || !run.vendorTaskId) return run;
  const pick = { model: cAiModels, channel: cAiChannels };
  const candidates = typeof run.input.model === 'string'
    ? await deps.db.select(pick).from(cAiModels).innerJoin(cAiChannels, eq(cAiChannels.id, cAiModels.channelId))
      .where(and(eq(cAiModels.upstream, run.input.model), eq(cAiModels.modality, kind)))
    : [];
  let row = candidates.length === 1 ? candidates[0] : undefined;
  if (!row && run.vendorTaskId.startsWith('mock-')) {
    const first = (await loadSkillPlan(deps.db, String(run.input.skill), kind)).order[0];
    if (first?.channel.protocol === 'mock') row = first;
  }
  if (!row) throw new Error('历史渠道身份缺失或不唯一,需核对原渠道和模型后续查');
  const frozen = await updateExecution(deps.db, run.id, run.leaseToken!, { channelId: row.channel.id, modelKey: row.model.key, context: freezeModel(row.model, row.channel) });
  if (!frozen) throw new Error('执行租约已失效');
  return frozen;
}

/**
 * 取这次调用的渠道密钥(ADR-082)。渠道和模型在受理时已经冻结在执行记录上(reserveGeneration);
 * 密钥和接口地址按渠道当前的读,后台就地换密钥、改地址后,在途的视频任务也用新的续查。
 */
async function channelOf(run: GenerationExecution, deps: ExecutionDeps) {
  if (!run.context || !run.channelId) throw new Error('调用缺少受理时冻结的渠道和模型,需核对任务');
  const [channel] = await deps.db.select().from(cAiChannels).where(eq(cAiChannels.id, run.channelId));
  if (!channel) throw new Error('原提交渠道不存在,请核对任务');
  if (!run.vendorTaskId && !run.result && !channel.enabled) throw new Error('渠道已停用,未提交生成');
  return { apiKey: decryptSecret(channel.apiKeyEnc, deps.appSecret), baseUrl: channel.baseUrl };
}

/** 渠道健康(ADR-082):渠道答上来记一次成功,连不上、超时、429、5xx 记一次失败;记不上不影响任务 */
function channelHealth(deps: ExecutionDeps, channelId: string, signal: AbortSignal) {
  return async <T>(call: () => Promise<T>): Promise<T> => {
    let out: T;
    try {
      out = await call();
    } catch (error) {
      if (!signal.aborted) void recordChannelFailure(deps.db, channelId, error).catch(e => log.warn('渠道健康记录失败', { channelId, error: String(e) }));
      throw error;
    }
    void recordChannelSuccess(deps.db, channelId).catch(e => log.warn('渠道健康记录失败', { channelId, error: String(e) }));
    return out;
  };
}

class ExpiredArtifactError extends Error {}

async function materialize(run: GenerationExecution, asset: typeof cAssets.$inferSelect, deps: ExecutionDeps, signal: AbortSignal) {
  if (!run.result?.url) throw new Error('已完成调用缺少产物地址,需核对渠道');
  // 文件写入与数据库终态之间崩溃时,用事先保存的摘要验证已有文件,不依赖临时 URL 仍有效。
  if (run.result.storageKey && run.result.sha256 && run.result.size != null) {
    let existing: Uint8Array | undefined;
    try { existing = await deps.storage.get(run.result.storageKey); } catch { /* 文件不存在或未写完时重新转存。 */ }
    if (existing && existing.byteLength === run.result.size && createHash('sha256').update(existing).digest('hex') === run.result.sha256) {
      await updateExecution(deps.db, run.id, run.leaseToken!, { status: 'succeeded', error: null, leaseExpiresAt: null });
      return;
    }
  }
  const response = await downloadArtifact(run.result.url, signal);
  if (!response.ok) {
    // 过期的签名链接:MiniMax 回 403/404,AICloud 回 401
    if ([401, 403, 404, 410].includes(response.status)) throw new ExpiredArtifactError(`产物地址已失效（${response.status}）`);
    throw new Error(`产物下载失败 ${response.status},可继续转存,不会重新生成`);
  }
  const { body, mime } = response;
  const imageExt: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };
  const ext = asset.kind === 'video' ? 'mp4' : asset.kind === 'audio' ? 'mp3' : imageExt[mime] ?? 'jpg';
  const key = run.result.storageKey ?? `blobs/${randomUUID()}.${ext}`;
  if (!await heartbeatExecution(deps.db, run.id, run.leaseToken!)) return;
  const result = { ...run.result, storageKey: key, ext, size: body.byteLength, sha256: createHash('sha256').update(body).digest('hex') };
  const intent = await updateExecution(deps.db, run.id, run.leaseToken!, { result });
  if (!intent) return;
  await deps.storage.put(key, body, asset.kind === 'video' ? 'video/mp4' : asset.kind === 'audio' ? 'audio/mpeg' : mime || `image/${ext}`);
  // 语音的产物地址是 data URL(整段音频):文件落盘、终态提交时才清空,执行记录不长期背着音频字节;
  // 之前的中间态保留原地址,转存失败重投还能取回
  const final = asset.kind === 'audio' && result.url.startsWith('data:') ? { ...result, url: '' } : result;
  await updateExecution(deps.db, run.id, run.leaseToken!, {
    status: 'succeeded', result: final, error: null, leaseExpiresAt: null,
  });
}

/**
 * 视频轮询自我再投递。job id 已先随执行记录写入(P-114):入队前进程中断时,恢复扫描查不到这条任务,按丢失补投;
 * 入队成功时,扫描看到它还在排队就只续期,不再另投一条。
 */
async function schedulePoll(deps: ExecutionDeps, assetId: string, id: string) {
  const sent = await deps.queue.send(assetVideoJob, { assetId }, { id, delaySec: deps.pollDelaySec ?? 10 });
  if (!sent) throw new Error('视频轮询任务入队失败,等待恢复扫描补投');
}

/**
 * 渠道确定没收下请求(连不上、429、5xx,没拿到任务号)时换下一个模型(ADR-083):只换跟着技能默认走的调用,
 * 换到技能调用顺序里排在后面、能用、原样支持这次请求的模型,按它重新报价、改预占,执行记录回到待调用。
 * 点名的模型、没有能换的、新报价超出额度,返回 null,调用方照原来的失败处理。
 */
async function switchModel(run: GenerationExecution, asset: typeof cAssets.$inferSelect, deps: ExecutionDeps, error: unknown): Promise<GenerationExecution | null> {
  if (!isNotAccepted(error)) return null;
  const kind = asset.kind as GenerationKind;
  const next = await deps.db.transaction(async tx => {
    await tx.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.id, asset.id)).for('update');
    const [locked] = await tx.select().from(cGenerationExecutions).where(and(eq(cGenerationExecutions.id, run.id),
      eq(cGenerationExecutions.leaseToken, run.leaseToken!), eq(cGenerationExecutions.status, 'calling'),
      sql`${cGenerationExecutions.leaseExpiresAt} > now()`)).for('update');
    if (!locked) return null;
    const switched = await switchGenerationModel(tx, locked, kind, m => supportsRequest(kind, m.channel.protocol, m.model.upstream, locked.input));
    if (!switched) return null;
    const [ready] = await tx.update(cGenerationExecutions).set({ status: 'running', error: null, updatedAt: new Date() })
      .where(eq(cGenerationExecutions.id, run.id)).returning();
    return ready ?? null;
  });
  if (next) log.warn('渠道没收下请求,换下一个模型', { operationId: run.id, from: run.modelKey, to: next.modelKey, error: error instanceof Error ? error.message : String(error) });
  return next;
}

async function advance(run: GenerationExecution, asset: typeof cAssets.$inferSelect, deps: ExecutionDeps): Promise<void> {
  const token = run.leaseToken!;
  const abort = new AbortController();
  const timer = setInterval(() => {
    void heartbeatExecution(deps.db, run.id, token).then(ok => {
      if (!ok) abort.abort(new Error('执行租约已失效'));
    }).catch(err => { log.warn('执行心跳失败', { operationId: run.id, error: String(err) }); abort.abort(err); });
  }, JOB_HEARTBEAT_MS);
  let phase: string = run.status;
  try {
    if (run.status === 'materializing') {
      await materialize(run, asset, deps, abort.signal);
      return;
    }
    run = await deps.db.transaction(async tx => {
      await tx.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.id, asset.id)).for('update');
      return reserveGeneration(tx, run, asset.kind as GenerationKind);
    });
    run = await legacyFreeze(run, asset.kind as GenerationKind, deps);
    // 在创作者自己电脑上出的图(ADR-092 第三期):交给连接器,不调渠道;失败都是确定没花钱的,自己记,不进下面的待核对
    if (run.context?.protocol === CREATOR_LOCAL_PROTOCOL) {
      phase = 'local';
      await advanceLocal(run, asset, deps);
      return;
    }
    const channel = await channelOf(run, deps);
    const context = run.context!;
    const cfg = { apiKey: channel.apiKey, baseUrl: channel.baseUrl, model: context.upstream };
    const tracked = channelHealth(deps, run.channelId!, abort.signal);
    const input = run.input;
    if (run.vendorTaskId) {
      phase = 'submitted';
      const start = run.pollStartedAt ?? run.submittedAt ?? run.createdAt;
      // 长视频(Seedance 最长 30 秒、1080p)渠道可能要排队二十多分钟;到点只停止等待,重试会接着查原任务
      if (Date.now() - start.getTime() > (deps.timeoutMs ?? 30 * 60_000)) {
        await updateExecution(deps.db, run.id, token, { status: 'failed', error: '视频生成超时,可点重试继续等待原渠道任务', leaseExpiresAt: null });
        return;
      }
      const generator = (deps.videoFactory ?? createVideoGenerator)(context.protocol, cfg);
      const vendorTaskId = run.vendorTaskId;
      const status = await tracked(() => generator.query(vendorTaskId));
      if (status.status === 'processing') {
        const poll = randomUUID();
        const updated = await updateExecution(deps.db, run.id, token, { leaseExpiresAt: null, error: null,
          nextDispatchAt: new Date(Date.now() + ((deps.pollDelaySec ?? 10) + 30) * 1000), queueJobId: poll });
        if (updated) await schedulePoll(deps, asset.id, poll);
        return;
      }
      if (status.status === 'failed') {
        await updateExecution(deps.db, run.id, token, { status: 'failed', error: status.error ?? '渠道任务失败', leaseExpiresAt: null });
        return;
      }
      if (!status.videoUrl) throw new Error('渠道成功但没有产物地址,需核对渠道');
      // 渠道回报的用量与产物同一次写入:按 token 计价的模型(Seedance)据此结算
      const applied = (run.input.appliedRequest ?? {}) as Record<string, unknown>;
      const paid = await updateExecution(deps.db, run.id, token, { status: 'materializing', result: { url: status.videoUrl },
        ...(status.usage ? { input: { ...run.input, appliedRequest: { ...applied, usage: status.usage } } } : {}) });
      if (!paid) return;
      phase = 'materializing'; run = paid;
      await materialize(run, asset, deps, abort.signal);
      return;
    }
    if (asset.kind === 'audio') {
      // 对白配音(ADR-058):同步合成,字节转 data URL 走同一条转存路径;计费字符与产物同一次写入,触发结算
      const text = strOf(input.text), voice = parseVoiceRef(strOf(input.voice));
      if (!text || !voice) throw new Error('配音任务缺少台词或音色');
      const generator = (deps.speechFactory ?? createSpeechGenerator)(context.protocol, cfg);
      const calling = await updateExecution(deps.db, run.id, token, { status: 'calling', input: { ...input, appliedRequest: {
        textSha256: createHash('sha256').update(text).digest('hex'), textChars: [...text].length, voice: voice.voiceId,
      } } });
      if (!calling) return;
      phase = 'calling';
      const out = await tracked(() => generator.synthesize({ text, voiceId: voice.voiceId, signal: abort.signal }));
      const paid = await updateExecution(deps.db, run.id, token, {
        status: 'materializing',
        input: { ...calling.input, appliedRequest: { ...(calling.input.appliedRequest as object), characters: out.characters, durationMs: out.durationMs } },
        result: { url: `data:audio/mpeg;base64,${Buffer.from(out.audio).toString('base64')}`, durationMs: out.durationMs },
      });
      if (!paid) return;
      phase = 'materializing'; run = paid;
      await materialize(run, asset, deps, abort.signal);
      return;
    }
    const prompt = typeof input.prompt === 'string' ? input.prompt : '';
    if (!prompt) throw new Error('执行记录缺少 prompt');
    if (asset.kind === 'image') {
      const generator = (deps.imageFactory ?? createImageGenerator)(context.protocol, cfg);
      const ref = typeof input.referenceAssetId === 'string' ? await loadImageDataUrl(deps.db, deps.storage, asset.projectId, input.referenceAssetId, strOf(input.referenceVariant)) : undefined;
      if (input.referenceAssetId && !ref) throw new Error('人物参考图资产不可用');
      const degraded = degradeImageRequest({ prompt, width: input.width as number | undefined, height: input.height as number | undefined,
        subjectRefDataUrl: ref ?? undefined, signal: abort.signal }, generator.capabilities(), { model: context.upstream });
      if (degraded.fatal) throw new Error(degraded.fatal);
      const calling = await updateExecution(deps.db, run.id, token, { status: 'calling', input: { ...input, appliedRequest: {
        promptSha256: createHash('sha256').update(degraded.request.prompt).digest('hex'),
        promptChars: degraded.request.prompt.length, width: degraded.request.width, height: degraded.request.height,
        degradations: degraded.degradations,
      } } });
      if (!calling) return;
      phase = 'calling';
      const output = await tracked(() => generator.generate(degraded.request));
      if (!output.images[0]?.url) throw new Error('渠道响应未包含图片,调用结果需核对');
      const paid = await updateExecution(deps.db, run.id, token, { status: 'materializing', result: { url: output.images[0].url } });
      if (!paid) return;
      phase = 'materializing'; run = paid;
      await materialize(run, asset, deps, abort.signal);
    } else {
      const generator = (deps.videoFactory ?? createVideoGenerator)(context.protocol, cfg);
      const caps = generator.capabilities();
      // 素材图:多数渠道收 data URL;AICloud 只收公网 https 直链(ADR-078)
      const image = async (id: unknown, variant?: unknown) => typeof id !== 'string' ? undefined
        : caps.imageInput === 'publicUrl' ? loadImagePublicUrl(deps.db, deps.storage, asset.projectId, id, strOf(variant), deps.publicOrigin)
        : loadImageDataUrl(deps.db, deps.storage, asset.projectId, id, strOf(variant));
      const first = await image(input.firstFrameAssetId, input.firstFrameVariant), last = await image(input.lastFrameAssetId, input.lastFrameVariant);
      const refSpecs = refAssetsOf(input);
      const refs = await Promise.all(refSpecs.map((r) => image(r.assetId, r.variant)));
      // 一张图都不带的请求(只用提示词生成)是否可行由降级引擎按能力表判断(ADR-078);这里只拦受理时带了、现在取不到的图
      if ((input.firstFrameAssetId && !first) || (input.lastFrameAssetId && !last) || refs.some((r) => !r)) {
        throw new Error('首帧、尾帧或参考图资产不可用');
      }
      const degraded = degradeVideoRequest({ prompt,
        durationSec: typeof input.durationSec === 'number' ? input.durationSec : undefined,
        resolution: strOf(input.resolution), ratio: strOf(input.ratio),
        // 没指明就要声音(ADR-101):模型给不了的不请求
        generateAudio: typeof input.generateAudio === 'boolean' ? input.generateAudio : caps.audio,
        firstFrameImage: first ?? undefined, lastFrameImage: last ?? undefined, refImages: refs.length ? (refs as string[]) : undefined,
        signal: abort.signal }, caps, { model: context.upstream });
      if (degraded.fatal) throw new Error(degraded.fatal);
      const calling = await updateExecution(deps.db, run.id, token, { status: 'calling', input: { ...input, appliedRequest: {
        promptSha256: createHash('sha256').update(degraded.request.prompt).digest('hex'),
        promptChars: degraded.request.prompt.length, durationSec: degraded.request.durationSec,
        resolution: degraded.request.resolution, ratio: degraded.request.ratio, generateAudio: degraded.request.generateAudio ?? false,
        firstFrame: Boolean(degraded.request.firstFrameImage), lastFrame: Boolean(degraded.request.lastFrameImage),
        refImages: degraded.request.refImages?.length ?? 0,
        degradations: degraded.degradations,
      } } });
      if (!calling) return;
      phase = 'calling';
      let taskId: string;
      try {
        ({ taskId } = await tracked(() => generator.submit(degraded.request)));
      } catch (error) {
        // 渠道明确拒绝(4xx、业务错误码):确定没受理、没扣费。429 先换下一个模型(ADR-083),
        // 换不了就直接失败并释放预占,不进人工核对
        if (error instanceof VideoSubmitRejectedError) {
          const next = await switchModel(run, asset, deps, error);
          if (next) { clearInterval(timer); return await advance(next, asset, deps); }
          await updateExecution(deps.db, run.id, token, { status: 'failed', error: error.message, leaseExpiresAt: null }, { notSubmitted: true });
          return;
        }
        throw error;
      }
      if (!taskId) throw new Error('渠道未返回任务 ID,提交结果需核对');
      const poll = randomUUID();
      const submitted = await updateExecution(deps.db, run.id, token, { status: 'submitted', vendorTaskId: taskId,
        submittedAt: new Date(), pollStartedAt: new Date(), leaseExpiresAt: null,
        nextDispatchAt: new Date(Date.now() + ((deps.pollDelaySec ?? 10) + 30) * 1000), queueJobId: poll });
      if (submitted) { phase = 'submitted'; run = submitted; }
      if (submitted) await schedulePoll(deps, asset.id, poll);
    }
  } catch (error) {
    // 调用时渠道确定没收下请求:跟着技能默认走的换下一个模型接着提交(ADR-083)
    if (phase === 'calling') {
      const next = await switchModel(run, asset, deps, error).catch(e => { log.warn('换模型失败', { operationId: run.id, error: String(e) }); return null; });
      if (next) { clearInterval(timer); return await advance(next, asset, deps); }
    }
    const message = error instanceof Error ? error.message : String(error);
    log.error('生成执行失败', { operationId: run.id, assetId: asset.id, phase, error: message });
    if (phase === 'local') {
      // 本机出图出了意外(多半是数据库一时连不上):已交给电脑的过一会儿接着查,还没交出去的算失败(没花钱)
      await updateExecution(deps.db, run.id, token, run.vendorTaskId
        ? { status: 'submitted', error: message, leaseExpiresAt: null, nextDispatchAt: new Date(Date.now() + 30_000) }
        : { status: 'failed', error: message, leaseExpiresAt: null }, { notSubmitted: true });
      return;
    }
    // 已返回的产物只重试下载;已提交视频只 query;可能发出的请求绝不自动重新 submit。
    // 产物地址失效、或者取回重试满 24 小时还没成:按未交付结束(ADR-084:渠道收了费,成本照记,不向创作者收)
    const undelivered = error instanceof ExpiredArtifactError || (phase === 'materializing' && Date.now() - run.createdAt.getTime() > 24 * 60 * 60_000);
    const status = undelivered ? 'failed'
      : phase === 'calling' ? 'needs_reconciliation' : phase === 'materializing' ? 'materializing'
      : phase === 'submitted' && run.context ? 'submitted' : phase === 'submitted' ? 'needs_reconciliation' : 'failed';
    await updateExecution(deps.db, run.id, token, { status, error: undelivered ? `渠道已出结果，平台未能取回产物（${message}），费用已退还` : message,
      leaseExpiresAt: null, nextDispatchAt: new Date(Date.now() + 30_000) }, { undelivered });
  } finally {
    clearInterval(timer);
  }
}

export async function processGenerationJob(assetId: string, deps: ExecutionDeps, kind: GenerationKind | GenerationKind[]): Promise<void> {
  const kinds = Array.isArray(kind) ? kind : [kind];
  const prepared = await deps.db.transaction(async tx => {
    const [asset] = await tx.select().from(cAssets).where(eq(cAssets.id, assetId)).for('update');
    if (!asset || !kinds.includes(asset.kind as GenerationKind) || asset.status === 'ready') return null;
    await ensureGenerationExecutions(tx, asset);
    const runs = await latestExecutions(tx, assetId);
    for (const run of runs) if (run.status === 'succeeded' || run.status === 'needs_reconciliation' || run.vendorTaskId || run.result) await reserveGeneration(tx, run, asset.kind as GenerationKind);
    return { asset, runs };
  });
  if (!prepared) return;
  // 各槽位各自持有租约、各自写执行记录;整组状态由 syncGenerationAsset 在资产行锁内汇总,可以并发推进
  const queue = [...prepared.runs];
  const lanes = Math.max(1, Math.min(deps.slotConcurrency ?? 3, queue.length));
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (let candidate = queue.shift(); candidate; candidate = queue.shift()) {
      const claimed = await claimExecution(deps.db, candidate.id);
      if (claimed) await advance(claimed, prepared.asset, deps);
    }
  }));
}
