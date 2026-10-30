/** 任务持久化协议(ADR-042/W2)。纯数据库函数,server/agent/builder 共用。 */
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { BudgetError, generationActual, markReservation, reserveGeneration, settle } from './budget';
import type { ActiwaveDb } from './client';
import { cAssets, cExportJobs, cGenerationExecutions, cBudgetReservations } from './schema';

export type JobTransaction = Parameters<Parameters<ActiwaveDb['transaction']>[0]>[0];
export type GenerationExecution = typeof cGenerationExecutions.$inferSelect;
export const GENERATION_LEASE_MS = 180_000;
export const EXPORT_LEASE_MS = 120_000;
export const JOB_HEARTBEAT_MS = 10_000;
export const RECOVERY_INTERVAL_MS = 10_000;
export const DISPATCH_GRACE_MS = 30_000;

/** 仅接受 pg-boss 生成的参数化 SQL。必须绑定 tx,不能切回全局连接池。 */
export function queueTransaction(tx: Pick<ActiwaveDb, 'execute'>) {
  return { async executeSql(text: string, values: unknown[]) {
    const statement = sql.empty();
    let cursor = 0;
    for (const match of text.matchAll(/\$(\d+)\b/g)) {
      const index = Number(match[1]) - 1;
      if (index < 0 || index >= values.length) throw new Error('pg-boss SQL 参数缺失');
      statement.append(sql.raw(text.slice(cursor, match.index)));
      const value = values[index];
      const bound = value == null ? null : typeof value === 'object' && !(value instanceof Date) && !(value instanceof Uint8Array)
        ? JSON.stringify(value) : value;
      statement.append(sql`${bound}`);
      cursor = match.index! + match[0].length;
    }
    statement.append(sql.raw(text.slice(cursor)));
    return { rows: Array.from(await tx.execute(statement)) };
  }};
}

/** 调用身份在受理事务内生成。调用者须先锁资产行(创建新行本身已持有锁)。 */
export async function ensureGenerationExecutions(tx: JobTransaction, asset: typeof cAssets.$inferSelect) {
  const existing = await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, asset.id));
  if (existing.length) return existing;
  const p = (asset.provenance ?? {}) as Record<string, unknown>;
  const group = Array.isArray(p.items) ? p.items as Array<Record<string, unknown>> : [];
  const inputs = group.length ? group.map(i => ({ slot: String(i.slot), input: { ...p, ...i, items: undefined }, ext: typeof i.ext === 'string' ? i.ext : undefined }))
    : [{ slot: '', input: p, ext: undefined }];
  if (!inputs.length) return [];
  const knownTask = asset.kind === 'video' && typeof p.vendorTaskId === 'string';
  const uncertain = asset.status === 'generating' && !knownTask;
  const rows = await tx.insert(cGenerationExecutions).values(inputs.map(({ slot, input, ext }) => ({
    assetId: asset.id, projectId: asset.projectId, slot, input,
    status: ext ? 'succeeded' as const : uncertain ? 'needs_reconciliation' as const : knownTask ? 'submitted' as const : 'queued' as const,
    result: ext ? { url: '', ext, storageKey: `${asset.storageKey ?? `${asset.projectId}/tmp/${asset.id}`}/${slot}.${ext}` } : null,
    vendorTaskId: knownTask ? String(p.vendorTaskId) : null,
    submittedAt: knownTask && typeof p.submittedAt === 'string' ? new Date(p.submittedAt) : null,
    pollStartedAt: knownTask ? new Date(typeof p.pollStartedAt === 'string' ? p.pollStartedAt : typeof p.submittedAt === 'string' ? p.submittedAt : asset.updatedAt) : null,
    error: uncertain && !ext ? '旧任务可能已被渠道受理但未保存响应,请核对费用后重新生成' : null,
    nextDispatchAt: new Date(Date.now() + DISPATCH_GRACE_MS),
  }))).returning();
  if (uncertain || inputs.every(i => i.ext)) await syncGenerationAsset(tx, asset.id);
  return rows;
}

export async function latestExecutions(tx: JobTransaction, assetId: string): Promise<GenerationExecution[]> {
  const rows = await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.assetId, assetId))
    .orderBy(desc(cGenerationExecutions.attempt), asc(cGenerationExecutions.id));
  const latest = new Map<string, GenerationExecution>();
  for (const row of rows) if (!latest.has(row.slot)) latest.set(row.slot, row);
  return [...latest.values()];
}

export async function syncGenerationAsset(tx: JobTransaction, assetId: string): Promise<void> {
  const [asset] = await tx.select().from(cAssets).where(eq(cAssets.id, assetId)).for('update');
  if (!asset) return;
  const runs = await latestExecutions(tx, assetId);
  if (!runs.length) return;
  const p = (asset.provenance ?? {}) as Record<string, unknown>;
  const single = runs.find(r => r.slot === '');
  const context = single?.context ?? runs.find(r => r.context)?.context;
  const applied = runs.map(r => r.input.appliedRequest).filter((value): value is Record<string, unknown> => !!value && typeof value === 'object');
  const degradations = applied.flatMap(value => Array.isArray(value.degradations) ? value.degradations : []);
  const uncertain = runs.some(r => r.status === 'needs_reconciliation');
  const failed = runs.some(r => r.status === 'failed');
  const ready = runs.every(r => r.status === 'succeeded');
  const errors = runs.filter(r => r.error).map(r => `${r.slot || '任务'}: ${r.error}`).join('; ');
  const items = Array.isArray(p.items) ? p.items as Array<Record<string, unknown>> : null;
  const provenance = { ...p,
    ...(context ? { model: context.model } : {}),
    ...(applied.length ? { degradations } : {}),
    ...(single?.vendorTaskId ? { vendorTaskId: single.vendorTaskId, submittedAt: single.submittedAt?.toISOString(), pollStartedAt: single.pollStartedAt?.toISOString() } : {}),
    ...(items ? { items: items.map(item => {
      const run = runs.find(r => r.slot === item.slot);
      return run ? { ...item, ...(run.result?.ext ? { ext: run.result.ext } : {}), error: run.error ?? undefined } : item;
    }) } : {}),
  };
  await tx.update(cAssets).set({
    status: uncertain || failed ? 'failed' : ready ? 'ready' : 'generating',
    provenance,
    ...(ready ? { storageKey: single?.result?.storageKey ?? `${asset.projectId}/tmp/${asset.id}` } : {}),
    meta: uncertain || failed ? { error: errors || '生成失败', requiresReconciliation: uncertain } : errors ? { error: errors, recoveryPending: true } : null,
    updatedAt: new Date(),
  }).where(eq(cAssets.id, assetId));
}

/** 结果与资产投影共用事务,所有路径遵循 asset→execution 的锁顺序。 */
export async function updateExecution(db: ActiwaveDb, id: string, token: string,
  fields: Partial<typeof cGenerationExecutions.$inferInsert>): Promise<GenerationExecution | null> {
  return db.transaction(async tx => {
    const [run] = await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id));
    if (!run) return null;
    const asset = run.assetId ? (await tx.select({ kind: cAssets.kind }).from(cAssets).where(eq(cAssets.id, run.assetId)).for('update'))[0] : null;
    const [updated] = await tx.update(cGenerationExecutions).set({ ...fields, updatedAt: new Date() })
      .where(and(eq(cGenerationExecutions.id, id), eq(cGenerationExecutions.leaseToken, token),
        inArray(cGenerationExecutions.status, ['running', 'calling', 'submitted', 'materializing']),
        sql`${cGenerationExecutions.leaseExpiresAt} > now()`)).returning();
    if (updated?.result?.url && updated.context) {
      await reserveGeneration(tx, updated, asset?.kind === 'video' ? 'video' : 'image');
      const [reservation] = await tx.select().from(cBudgetReservations).where(eq(cBudgetReservations.operationId, updated.id));
      if (reservation?.pricing && reservation.heldMilli !== null) {
        try { await settle(tx, updated.id, generationActual(reservation.pricing, asset?.kind === 'video' ? 'video' : 'image', updated.input)); }
        catch (error) { if (!(error instanceof BudgetError)) throw error; await markReservation(tx, updated.id, 'needs_reconciliation', error.message); }
      }
      else await markReservation(tx, updated.id, 'needs_reconciliation', '旧调用价格缺失,产物可取回但费用需人工核对');
    } else if (updated?.status === 'needs_reconciliation' || updated?.status === 'failed' && (run.status === 'calling' || run.vendorTaskId)) {
      await markReservation(tx, updated.id, 'needs_reconciliation', updated.error ?? '渠道结果和费用待核对');
    } else if (updated?.status === 'failed') {
      await markReservation(tx, updated.id, 'released', '渠道调用前失败,确认未发生费用');
    }
    if (updated?.assetId) await syncGenerationAsset(tx, updated.assetId);
    return updated ?? null;
  });
}

export async function claimExecution(db: ActiwaveDb, id: string): Promise<GenerationExecution | null> {
  return db.transaction(async tx => {
    const [run] = await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id));
    if (!run?.assetId) return null;
    await tx.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.id, run.assetId)).for('update');
    const [claimed] = await tx.update(cGenerationExecutions).set({
      status: run.status === 'queued' ? 'running' : run.status,
      leaseToken: uuidv7(), leaseExpiresAt: sql`now() + ${GENERATION_LEASE_MS} * interval '1 millisecond'`,
      heartbeatAt: new Date(), updatedAt: new Date(),
    }).where(and(eq(cGenerationExecutions.id, id), eq(cGenerationExecutions.status, run.status), inArray(cGenerationExecutions.status, ['queued', 'submitted', 'materializing']),
      or(isNull(cGenerationExecutions.leaseExpiresAt), sql`${cGenerationExecutions.leaseExpiresAt} <= now()`))).returning();
    if (claimed) await syncGenerationAsset(tx, run.assetId);
    return claimed ?? null;
  });
}

export async function heartbeatExecution(db: ActiwaveDb, id: string, token: string): Promise<boolean> {
  const rows = await db.update(cGenerationExecutions).set({ heartbeatAt: new Date(),
    leaseExpiresAt: sql`now() + ${GENERATION_LEASE_MS} * interval '1 millisecond'` })
    .where(and(eq(cGenerationExecutions.id, id), eq(cGenerationExecutions.leaseToken, token),
      inArray(cGenerationExecutions.status, ['running', 'calling', 'submitted', 'materializing']),
      sql`${cGenerationExecutions.leaseExpiresAt} > now()`)).returning({ id: cGenerationExecutions.id });
  return rows.length === 1;
}

export async function claimExport(db: ActiwaveDb, jobId: string, queueJobId?: string) {
  const [row] = await db.update(cExportJobs).set({ status: 'running', leaseToken: uuidv7(),
    leaseExpiresAt: sql`now() + ${EXPORT_LEASE_MS} * interval '1 millisecond'`,
    attempt: sql`${cExportJobs.attempt} + 1`, updatedAt: new Date(), ...(queueJobId ? { queueJobId } : {}),
  }).where(and(eq(cExportJobs.id, jobId), or(eq(cExportJobs.status, 'pending'),
    and(eq(cExportJobs.status, 'running'), sql`${cExportJobs.leaseExpiresAt} <= now()`))))
    .returning();
  return row ?? null;
}
export async function heartbeatExport(db: ActiwaveDb, id: string, token: string): Promise<boolean> {
  const rows = await db.update(cExportJobs).set({ updatedAt: new Date(),
    leaseExpiresAt: sql`now() + ${EXPORT_LEASE_MS} * interval '1 millisecond'` })
    .where(and(eq(cExportJobs.id, id), eq(cExportJobs.leaseToken, token), eq(cExportJobs.status, 'running'),
      sql`${cExportJobs.leaseExpiresAt} > now()`)).returning({ id: cExportJobs.id });
  return rows.length === 1;
}
export async function finishExport(db: ActiwaveDb, id: string, token: string, fields: {
  status: 'done' | 'failed'; storageKey?: string; error?: string | null; fileCount?: number | null; totalBytes?: number | null;
}) {
  const [row] = await db.update(cExportJobs).set({ ...fields, updatedAt: new Date(), leaseExpiresAt: null })
    .where(and(eq(cExportJobs.id, id), eq(cExportJobs.leaseToken, token), eq(cExportJobs.status, 'running'),
      sql`${cExportJobs.leaseExpiresAt} > now()`)).returning();
  return row ?? null;
}
