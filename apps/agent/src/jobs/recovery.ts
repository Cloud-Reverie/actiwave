/** 可重入恢复扫描:先按业务行锁定,状态切换与重新派发同事务。 */
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { cAssets, cExportJobs, cGenerationExecutions } from '@actiwave/db';
import { ensureGenerationExecutions, queueTransaction, syncGenerationAsset, RECOVERY_INTERVAL_MS } from '@actiwave/db/jobs';
import { markReservation } from '@actiwave/db/budget';
import { assetGenerateJob, assetVideoJob, exportMacAppJob } from '@actiwave/queue';
import type { ExecutionDeps } from './execution';
import { log } from '../log';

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
    inArray(cGenerationExecutions.status, ['queued', 'running', 'calling', 'submitted', 'materializing']),
    or(sql`${cGenerationExecutions.leaseExpiresAt} <= now()`,
      and(isNull(cGenerationExecutions.leaseExpiresAt), sql`${cGenerationExecutions.nextDispatchAt} <= now()`)),
  )).limit(100);
  for (const candidate of due) await db.transaction(async tx => {
    if (candidate.assetId) await tx.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.id, candidate.assetId)).for('update');
    const [run] = await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, candidate.id)).for('update');
    if (!run || !['queued', 'running', 'calling', 'submitted', 'materializing'].includes(run.status)) return;
    if (run.leaseExpiresAt && run.leaseExpiresAt.getTime() > Date.now()) return;
    if (!run.leaseExpiresAt && run.nextDispatchAt.getTime() > Date.now()) return;
    const uncalledChat = !run.assetId && run.status === 'running';
    const uncertain = !run.assetId && !uncalledChat || (run.status === 'calling' && !run.vendorTaskId && !run.result);
    const status = uncalledChat ? 'failed' : uncertain ? 'needs_reconciliation' : run.result ? 'materializing' : run.vendorTaskId ? 'submitted' : 'queued';
    await tx.update(cGenerationExecutions).set({ status, leaseToken: null, leaseExpiresAt: null,
      nextDispatchAt: new Date(Date.now() + 30_000), updatedAt: new Date(),
      error: uncertain ? '进程中断后无法确认渠道是否受理,请核对结果和费用,不会自动重提' : run.error,
    }).where(eq(cGenerationExecutions.id, run.id));
    if (uncalledChat) await markReservation(tx, run.id, 'released', '进程在渠道调用前中断,确认未发生费用');
    if (uncertain) await markReservation(tx, run.id, 'needs_reconciliation', '进程中断,调用结果和费用待核对');
    if (run.assetId) await syncGenerationAsset(tx, run.assetId);
    if (uncertain || !run.assetId) return;
    const [asset] = await tx.select({ kind: cAssets.kind }).from(cAssets).where(eq(cAssets.id, run.assetId));
    if (!asset) return;
    const job = await queue.send(asset.kind === 'video' ? assetVideoJob : assetGenerateJob, { assetId: run.assetId }, { db: queueTransaction(tx) });
    if (!job) throw new Error('恢复派发失败,状态回滚等待下次扫描');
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
