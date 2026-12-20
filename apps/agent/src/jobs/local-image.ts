/**
 * 在创作者自己电脑上出图(接入我的 Codex 第三期,ADR-092)。受理时冻结的渠道是「创作者本机」(creator-local)的调用走这里:
 *
 * 1. 还没交出去:排一个出图任务(任务 id 就是执行记录的 id,重复排只排一次),执行记录记成已提交(vendorTaskId = 任务 id),
 *    隔一会儿再来看;
 * 2. 已交出去:看任务的结果。还在排队或在画:再隔一会儿来看(过了期限就让它过期);画好了(连接器已把图交给 server,
 *    server 存好文件、核过格式,记了摘要):核对文件后直接记成功,结算 0 点;没做成:记失败并释放预占,不换平台模型。
 *
 * 不占 agent 的处理位等结果(一张图要几十秒到几分钟,一批要排很久);server 收到结果时也会马上叫醒这里。
 * 失败都是确定没花钱的(在创作者电脑上跑,平台不付费),所以一律释放,不进待核对。
 */
import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { cAiLedger, cAssets, cCodexLinkDevices, cCodexLinkJobs, cProjects } from '@actiwave/db';
import { codexFailureMessage, codexJobFailure, enqueueCodexJob, expireCodexJobs } from '@actiwave/db/codex-link';
import { updateExecution, type GenerationExecution } from '@actiwave/db/jobs';
import { assetGenerateJob } from '@actiwave/queue';
import type { ExecutionDeps } from './execution';
import { log } from '../log';

/** 隔多久再来看一次(秒) */
const LOCAL_POLL_SEC = 15;

const strOf = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const numOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 再来看一次:先把这次的队列任务 id 记到执行记录上(恢复扫描据此判断是不是还在排队),再入队 */
async function later(deps: ExecutionDeps, run: GenerationExecution, token: string, assetId: string, fields: Parameters<typeof updateExecution>[3] = {}) {
  const poll = randomUUID();
  const delay = deps.localPollSec ?? LOCAL_POLL_SEC;
  const updated = await updateExecution(deps.db, run.id, token, { ...fields, leaseExpiresAt: null, error: null,
    nextDispatchAt: new Date(Date.now() + (delay + 30) * 1000), queueJobId: poll });
  if (!updated) return;
  const sent = await deps.queue.send(assetGenerateJob, { assetId }, { id: poll, delaySec: delay });
  if (!sent) log.warn('本机出图的查看任务入队失败,等恢复扫描补投', { operationId: run.id });
}

/** 记失败并释放预占(确定没花钱) */
async function fail(deps: ExecutionDeps, run: GenerationExecution, token: string, message: string) {
  await updateExecution(deps.db, run.id, token, { status: 'failed', error: message, leaseExpiresAt: null }, { notSubmitted: true });
}

export async function advanceLocal(run: GenerationExecution, asset: typeof cAssets.$inferSelect, deps: ExecutionDeps): Promise<void> {
  const token = run.leaseToken!;
  const input = run.input;
  if (!run.vendorTaskId) {
    const prompt = strOf(input.prompt);
    if (!prompt) return fail(deps, run, token, '执行记录缺少 prompt');
    // 交给发起人的电脑(旧资产没记发起人时是作品主人)
    const userId = asset.createdBy ?? (await deps.db.select({ ownerId: cProjects.ownerId }).from(cProjects).where(eq(cProjects.id, asset.projectId)))[0]?.ownerId;
    if (!userId) return fail(deps, run, token, '不知道是谁发起的出图,没法交给电脑');
    const refAssetId = strOf(input.referenceAssetId);
    const refs = refAssetId ? [{ assetId: refAssetId, ...(strOf(input.referenceVariant) ? { variant: strOf(input.referenceVariant) } : {}) }] : [];
    const payload = { prompt, width: numOf(input.width), height: numOf(input.height), refs, assetId: asset.id };
    await enqueueCodexJob(deps.db, { id: run.id, userId, kind: 'image', skill: String(input.skill ?? 'shot.beat.frame'),
      projectId: asset.projectId, model: strOf(input.codexModel) ?? null, effort: strOf(input.codexEffort) ?? null, payload });
    const now = new Date();
    await later(deps, run, token, asset.id, { status: 'submitted', vendorTaskId: run.id, submittedAt: now, pollStartedAt: now,
      input: { ...input, appliedRequest: { promptSha256: createHash('sha256').update(prompt).digest('hex'), promptChars: prompt.length,
        width: payload.width, height: payload.height, refImages: refs.length, local: true, degradations: [] } } });
    return;
  }
  let [job] = await deps.db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, run.vendorTaskId));
  if (!job) return fail(deps, run, token, codexFailureMessage('codex', '交给电脑的任务记录不见了'));
  if ((job.status === 'queued' || job.status === 'running') && job.deadlineAt.getTime() <= Date.now()) {
    await expireCodexJobs(deps.db, [job.id]);
    [job] = await deps.db.select().from(cCodexLinkJobs).where(eq(cCodexLinkJobs.id, job.id));
    if (!job) return fail(deps, run, token, codexFailureMessage('codex', '交给电脑的任务记录不见了'));
  }
  if (job.status === 'queued' || job.status === 'running') return later(deps, run, token, asset.id);
  if (job.status !== 'done') {
    const failure = codexJobFailure(job);
    return fail(deps, run, token, codexFailureMessage(failure.code, failure.detail));
  }
  const r = (job.result ?? {}) as { storageKey?: unknown; sha256?: unknown; size?: unknown; ext?: unknown; width?: unknown; height?: unknown; model?: unknown; effort?: unknown; ms?: unknown };
  const storageKey = strOf(r.storageKey), sha256 = strOf(r.sha256), ext = strOf(r.ext), size = numOf(r.size);
  if (!storageKey || !sha256 || !ext || size === null) return fail(deps, run, token, codexFailureMessage('codex', '电脑交回的结果不完整'));
  // server 收图时存好了文件、记了摘要:核对一遍再写进作品(文件丢了就算没做成,可以重试)
  let bytes: Uint8Array | undefined;
  try { bytes = await deps.storage.get(storageKey); } catch { /* 下面按没存好处理 */ }
  if (!bytes || bytes.byteLength !== size || createHash('sha256').update(bytes).digest('hex') !== sha256) {
    return fail(deps, run, token, codexFailureMessage('codex', '收到的图片没有保存好，请重试'));
  }
  const applied = (input.appliedRequest ?? {}) as Record<string, unknown>;
  const [device] = job.deviceId ? await deps.db.select({ name: cCodexLinkDevices.name, os: cCodexLinkDevices.os, link: cCodexLinkDevices.linkVersion, codex: cCodexLinkDevices.codexVersion })
    .from(cCodexLinkDevices).where(eq(cCodexLinkDevices.id, job.deviceId)) : [];
  const ok = await updateExecution(deps.db, run.id, token, {
    status: 'succeeded', error: null, leaseExpiresAt: null,
    result: { url: '', storageKey, sha256, size, ext },
    input: { ...input, appliedRequest: { ...applied, local: true, device: device?.name ?? null, deviceOs: device?.os ?? null, linkVersion: device?.link ?? null, codexVersion: device?.codex ?? null, codexModel: strOf(r.model) ?? null, codexEffort: strOf(r.effort) ?? null,
      ms: numOf(r.ms), outputWidth: numOf(r.width), outputHeight: numOf(r.height) } },
  });
  // 流水上的上游模型记实际用的 Codex 模型(和本机写文字一样)
  if (ok && strOf(r.model)) await deps.db.update(cAiLedger).set({ upstream: strOf(r.model)! }).where(eq(cAiLedger.callId, run.id));
}
