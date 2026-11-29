/** 可重入恢复扫描:先按业务行锁定,状态切换与重新派发同事务。 */
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { cAssets, cExportJobs, cGenerationExecutions } from '@actiwave/db';
import { dispatchGeneration, ensureGenerationExecutions, GENERATION_IN_FLIGHT, queueTransaction, syncGenerationAsset,
  DISPATCH_GRACE_MS, RECOVERY_INTERVAL_MS, type GenerationExecution } from '@actiwave/db/jobs';
import { markReservation } from '@actiwave/db/budget';
import { assetGenerateJob, assetVideoJob, exportMacAppJob, type JobSpec, type QueueAdapter, type QueueTransaction } from '@actiwave/queue';
import type { ExecutionDeps } from './execution';
import { log } from '../log';

/**
 * 这次派发的任务是否还在队列里(P-114)。排队等 worker(created/retry)算;已被 worker 取走(active)
 * 而本执行还没被领取也算,图组槽位多于并发数时就在进程里排着。执行自己的租约已过期时,
 * active 的那条多半在崩溃的进程手里,不算,照旧补投。没有记录 job id 的执行按丢失处理。
 */
async function dispatchPending(queue: QueueAdapter, spec: JobSpec<object>, run: GenerationExecution, db: QueueTransaction): Promise<boolean> {
  if (!run.queueJobId) return false;
  const state = await queue.jobState(spec, run.queueJobId, db);
  return state === 'created' || state === 'retry' || (state === 'active' && !run.leaseExpiresAt);
}

export async function recoverJobs(deps: Pick<ExecutionDeps, 'db' | 'queue'>): Promise<void> {
  const { db, queue } = deps;
  // 旧 pending 可受理;旧 generating 无渠道身份不能据此再次扣费。
  const legacy = await db.select({ id: cAssets.id }).from(cAssets).where(and(
    inArray(cAssets.status, ['pending', 'generating']), eq(cAssets.source, 'ai'),
    sql`not exists (select 1 from ${cGenerationExecutions} where ${cGenerationExecutions.assetId} = ${cAssets.id})`,
  )).limit(100);
  for (const { id } of legacy) await db.transaction(async tx => {
    const [asset] = await tx.select().from(cAssets).where(eq(cAssets.id, id)).for('update');
    if (asset && ['pending', 'generating'].includes(asset.status)) await ensureGenerationExecutions(tx, asset);
  });
  const due = await db.select().from(cGenerationExecutions).where(and(
    inArray(cGenerationExecutions.status, [...GENERATION_IN_FLIGHT]),
    or(sql`${cGenerationExecutions.leaseExpiresAt} <= now()`,
      and(isNull(cGenerationExecutions.leaseExpiresAt), sql`${cGenerationExecutions.nextDispatchAt} <= now()`)),
  )).limit(100);
  for (const candidate of due) await db.transaction(async tx => {
    if (candidate.assetId) await tx.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.id, candidate.assetId)).for('update');
    const [run] = await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, candidate.id)).for('update');
    if (!run || !(GENERATION_IN_FLIGHT as readonly string[]).includes(run.status)) return;
    if (run.leaseExpiresAt && run.leaseExpiresAt.getTime() > Date.now()) return;
    if (!run.leaseExpiresAt && run.nextDispatchAt.getTime() > Date.now()) return;
    const uncalledChat = !run.assetId && run.status === 'running';
    const uncertain = !run.assetId && !uncalledChat || (run.status === 'calling' && !run.vendorTaskId && !run.result);
    const status = uncalledChat ? 'failed' : uncertain ? 'needs_reconciliation' : run.result ? 'materializing' : run.vendorTaskId ? 'submitted' : 'queued';
    const [asset] = run.assetId && !uncertain ? await tx.select({ kind: cAssets.kind }).from(cAssets).where(eq(cAssets.id, run.assetId)) : [];
    const spec = asset?.kind === 'video' ? assetVideoJob : assetGenerateJob;
    const pending = asset ? await dispatchPending(queue, spec, run, queueTransaction(tx)) : false;
    if (pending && !run.leaseExpiresAt) {
      // 正常排队,只是还没轮到:续期,不补投(P-114)
      await tx.update(cGenerationExecutions).set({ nextDispatchAt: new Date(Date.now() + DISPATCH_GRACE_MS) })
        .where(eq(cGenerationExecutions.id, run.id));
      return;
    }
    await tx.update(cGenerationExecutions).set({ status, leaseToken: null, leaseExpiresAt: null,
      nextDispatchAt: new Date(Date.now() + DISPATCH_GRACE_MS), updatedAt: new Date(),
      error: uncertain ? '进程中断后无法确认渠道是否受理,请核对结果和费用,不会自动重提' : run.error,
    }).where(eq(cGenerationExecutions.id, run.id));
    if (uncalledChat) await markReservation(tx, run.id, 'released', '进程在渠道调用前中断,确认未发生费用');
    if (uncertain) await markReservation(tx, run.id, 'needs_reconciliation', '进程中断,调用结果和费用待核对');
    if (run.assetId) await syncGenerationAsset(tx, run.assetId);
    // 租约过期的执行已回到可领取状态;队列里还有待处理的任务就交给它,不再多投
    if (!asset || pending) return;
    const job = await dispatchGeneration(tx, queue, spec, run.assetId!);
    if (!job) throw new Error('恢复派发失败,状态回滚等待下次扫描');
    log.info('恢复扫描补投生成任务', { assetId: run.assetId, operationId: run.id, status, previousJob: run.queueJobId, job });
  });
  const exports = await db.select({ id: cExportJobs.id }).from(cExportJobs).where(or(
    and(eq(cExportJobs.status, 'running'), sql`${cExportJobs.leaseExpiresAt} <= now()`),
    and(eq(cExportJobs.status, 'pending'), sql`${cExportJobs.updatedAt} < now() - interval '30 seconds'`),
  )).limit(100);
  for (const { id } of exports) await db.transaction(async tx => {
    const [job] = await tx.select().from(cExportJobs).where(eq(cExportJobs.id, id)).for('update', { skipLocked: true });
    if (!job || !['pending', 'running'].includes(job.status)) return;
    if (job.status === 'running' && (!job.leaseExpiresAt || job.leaseExpiresAt.getTime() > Date.now())) return;
    if (job.status === 'pending' && job.updatedAt.getTime() > Date.now() - 30_000) return;
    const queueDb = queueTransaction(tx);
    if (job.status === 'pending') {
      // 旧任务未保存queueJobId时,首次投递的队列ID即业务ID。
      const state = await queue.jobState(exportMacAppJob, job.queueJobId ?? job.id, queueDb);
      if (state === 'created' || state === 'retry' || state === 'active') return;
    }
    const sent = await queue.send(exportMacAppJob, { jobId: id }, { db: queueDb });
    if (!sent) throw new Error('导出恢复派发失败');
    await tx.update(cExportJobs).set({ status: 'pending', leaseToken: null, leaseExpiresAt: null,
      queueJobId: sent, updatedAt: new Date(), error: null }).where(eq(cExportJobs.id, id));
  });
}

export function startRecovery(deps: Pick<ExecutionDeps, 'db' | 'queue'>): () => Promise<void> {
  let running: Promise<void> | undefined;
  let stopped = false;
  const tick = () => {
    if (stopped || running) return;
    running = recoverJobs(deps).catch(error => log.error('任务恢复扫描失败', { error: String(error) })).finally(() => { running = undefined; });
  };
  const timer = setInterval(tick, RECOVERY_INTERVAL_MS);
  tick();
  return async () => { stopped = true; clearInterval(timer); await running; };
}
