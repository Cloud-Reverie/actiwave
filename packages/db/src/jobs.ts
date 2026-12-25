/** 任务持久化协议(ADR-042/W2)。纯数据库函数,server/agent/builder 共用。 */
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { registerBlob, bindAssetFile } from './files';
import { BudgetError, generationCost, markReservation, recordCost, reserveGeneration, settle, type GenerationKind } from './budget';
import type { ActiwaveDb } from './client';
import { cAiLedger, cAssets, cCodexEntities, cExportJobs, cGenerationExecutions, cProjects, cShots } from './schema';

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

/** 还需要 worker 推进的执行阶段;恢复扫描只看这些 */
export const GENERATION_IN_FLIGHT = ['queued', 'running', 'calling', 'submitted', 'materializing'] as const;

/** 只依赖入队能力,不让 db 包引用 @actiwave/queue;QueueAdapter 结构上满足 */
export interface GenerationQueue {
  send(spec: { name: string }, data: { assetId: string }, opts: { db: ReturnType<typeof queueTransaction> }): Promise<string | null>;
}

/**
 * 派发生成任务:入队并在同一事务里把 job id 记到该资产的在途执行上(P-114)。
 * 恢复扫描凭这个 id 判断任务是否还在队列里,在就只续期、不补投。调用者须持有资产行锁(受理事务新建的行本身已持有)。
 * 返回 null 表示没有入队(P-32),由调用者按各自语义报错回滚。
 */
export async function dispatchGeneration(tx: JobTransaction, queue: GenerationQueue, spec: { name: string }, assetId: string): Promise<string | null> {
  const jobId = await queue.send(spec, { assetId }, { db: queueTransaction(tx) });
  if (jobId) await tx.update(cGenerationExecutions).set({ queueJobId: jobId })
    .where(and(eq(cGenerationExecutions.assetId, assetId), inArray(cGenerationExecutions.status, [...GENERATION_IN_FLIGHT])));
  return jobId;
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

/** 图组的执行记录只保留 provenance.items 里仍在的槽位;单张任务(slot='')与无 items 的旧数据原样返回 */
export function keptRuns<T extends { slot: string }>(provenance: unknown, runs: T[]): T[] {
  const items = (provenance as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return runs;
  const kept = new Set(items.map((i) => String((i as { slot?: unknown }).slot)));
  return runs.filter((r) => r.slot === '' || kept.has(r.slot));
}

export async function syncGenerationAsset(tx: JobTransaction, assetId: string): Promise<void> {
  const [asset] = await tx.select().from(cAssets).where(eq(cAssets.id, assetId)).for('update');
  if (!asset) return;
  const p = (asset.provenance ?? {}) as Record<string, unknown>;
  // 图组只看 provenance.items 里仍保留的槽位:作者放弃失败槽位后(部分采纳),那些执行记录留作对账,不再左右整组状态
  const runs = keptRuns(p, await latestExecutions(tx, assetId));
  if (!runs.length) return;
  const single = runs.find(r => r.slot === '');
  const context = single?.context ?? runs.find(r => r.context)?.context;
  const applied = runs.map(r => r.input.appliedRequest).filter((value): value is Record<string, unknown> => !!value && typeof value === 'object');
  const degradations = applied.flatMap(value => Array.isArray(value.degradations) ? value.degradations : []);
  const uncertain = runs.some(r => r.status === 'needs_reconciliation');
  const failed = runs.some(r => r.status === 'failed');
  const ready = runs.every(r => r.status === 'succeeded');
  const errors = runs.filter(r => r.error).map(r => `${r.slot || '任务'}: ${r.error}`).join('; ');
  const items = Array.isArray(p.items) ? p.items as Array<Record<string, unknown>> : null;
  // 拍的视频生成好就能用(ADR-094):没有显式指定成片的拍直接播最新的一段,不等作者采纳
  const beatVideo = ready && asset.kind === 'video' && typeof p.shotId === 'string' && typeof p.beatId === 'string';
  const provenance = { ...p,
    ...(context ? { model: context.upstream, modelKey: context.modelKey } : {}),
    ...(applied.length ? { degradations } : {}),
    ...(single?.result?.durationMs != null ? { durationMs: single.result.durationMs } : {}),
    ...(single?.vendorTaskId ? { vendorTaskId: single.vendorTaskId, submittedAt: single.submittedAt?.toISOString(), pollStartedAt: single.pollStartedAt?.toISOString() } : {}),
    ...(items ? { items: items.map(item => {
      const run = runs.find(r => r.slot === item.slot);
      return run ? { ...item, ...(run.result?.ext ? { ext: run.result.ext, storageKey: run.result.storageKey } : {}), error: run.error ?? undefined } : item;
    }) } : {}),
  };
  await tx.update(cAssets).set({
    status: uncertain || failed ? 'failed' : ready ? 'ready' : 'generating',
    provenance,
    ...(beatVideo ? { adopted: true } : {}),
    ...(ready ? { storageKey: single?.result?.storageKey ?? `${asset.projectId}/tmp/${asset.id}` } : {}),
    meta: uncertain || failed ? { error: errors || '生成失败', requiresReconciliation: uncertain } : errors ? { error: errors, recoveryPending: true } : null,
    updatedAt: new Date(),
  }).where(eq(cAssets.id, assetId));
}

/** 单张图出好之后可能要自动用上的地方:画布板上的 AI 图片节点,或设定条目的一格图(定妆照、其他角度、定场图…) */
type ImageHome =
  | { projectId: string; shotId: string; nodeId: string }
  | { projectId: string; entitySlug: string; slot: string };

async function homeOfImage(tx: JobTransaction, assetId: string): Promise<ImageHome | null> {
  const [asset] = await tx.select({ kind: cAssets.kind, projectId: cAssets.projectId, provenance: cAssets.provenance }).from(cAssets).where(eq(cAssets.id, assetId));
  if (asset?.kind !== 'image') return null;
  const p = (asset.provenance ?? {}) as { shotId?: unknown; nodeId?: unknown; entitySlug?: unknown; slot?: unknown };
  if (typeof p.shotId === 'string' && typeof p.nodeId === 'string') return { projectId: asset.projectId, shotId: p.shotId, nodeId: p.nodeId };
  if (typeof p.entitySlug === 'string' && typeof p.slot === 'string') return { projectId: asset.projectId, entitySlug: p.entitySlug, slot: p.slot };
  return null;
}

/**
 * 还没挑过图的地方,先出好的那张直接用上(ADR-094、ADR-098):首帧、出视频、播放不等作者点一下;挑过的不动,重新出图也不替换。
 * 调用方已经锁住作品行(和保存同一个顺序:作品 → 分镜或设定 → 资产)。只补一个空着的字段,不留恢复点,也不动 updated_at:
 * 恢复点按「人隔了多久没改」来留,平台自己写的这一下不算。
 */
async function pickFirstImage(tx: JobTransaction, home: ImageHome, assetId: string): Promise<void> {
  if ('nodeId' in home) {
    const where = and(eq(cShots.projectId, home.projectId), eq(cShots.slug, home.shotId));
    const [shot] = await tx.select({ board: cShots.board }).from(cShots).where(where).for('update');
    const board = shot?.board as { nodes?: Array<Record<string, unknown>> } | undefined;
    const target = board?.nodes?.find((n) => n.id === home.nodeId);
    if (!board || !target || target.kind !== 'imageAi' || target.picked) return;
    const nodes = board.nodes!.map((n) => (n === target ? { ...n, picked: { assetId } } : n));
    await tx.update(cShots).set({ board: { ...board, nodes }, revision: sql`${cShots.revision} + 1` }).where(where);
    return;
  }
  const where = and(eq(cCodexEntities.projectId, home.projectId), eq(cCodexEntities.slug, home.entitySlug));
  const [row] = await tx.select({ doc: cCodexEntities.doc }).from(cCodexEntities).where(where).for('update');
  const doc = row?.doc as { visual?: { anchor?: { assetId?: string }; slots?: Array<{ slot: string; asset?: { assetId?: string } }> } } | undefined;
  if (!doc?.visual) return;
  // 定妆照在 visual.anchor,其余在 visual.slots(读写规则和 dsl 的 codexImageOf / withCodexImage 一致,db 包不依赖 dsl)
  const { anchor, slots = [] } = doc.visual;
  const main = home.slot === 'anchor';
  if (main ? anchor?.assetId : slots.some((s) => s.slot === home.slot && s.asset?.assetId)) return;
  const visual = main ? { ...doc.visual, anchor: { assetId } }
    : { ...doc.visual, slots: [...slots.filter((s) => s.slot !== home.slot), { slot: home.slot, asset: { assetId } }] };
  await tx.update(cCodexEntities).set({ doc: { ...doc, visual }, revision: sql`${cCodexEntities.revision} + 1` }).where(where);
  // 设定的图要进素材库、能随作品发布,用上就算采纳(目录和名字受理时已经定好)
  await tx.update(cAssets).set({ adopted: true }).where(eq(cAssets.id, assetId));
}

/** 结果与资产投影共用事务,所有路径遵循 asset→execution 的锁顺序(要写分镜或设定的先锁作品)。 */
export async function updateExecution(db: ActiwaveDb, id: string, token: string,
  fields: Partial<typeof cGenerationExecutions.$inferInsert>,
  /**
   * notSubmitted:渠道明确拒绝了提交(确定未受理),从 calling 转失败时释放预占而不是进人工核对(ADR-078)。
   * undelivered:渠道已经成功、给了产物地址,平台重试用尽仍没取回(ADR-084):成本照记,不向创作者收。
   */
  opts: { notSubmitted?: boolean; undelivered?: boolean } = {}): Promise<GenerationExecution | null> {
  return db.transaction(async tx => {
    const [run] = await tx.select().from(cGenerationExecutions).where(eq(cGenerationExecutions.id, id));
    if (!run) return null;
    const home = fields.status === 'succeeded' && run.assetId ? await homeOfImage(tx, run.assetId) : null;
    if (home) await tx.select({ id: cProjects.id }).from(cProjects).where(eq(cProjects.id, home.projectId)).for('update');
    const asset = run.assetId ? (await tx.select({ kind: cAssets.kind }).from(cAssets).where(eq(cAssets.id, run.assetId)).for('update'))[0] : null;
    const [updated] = await tx.update(cGenerationExecutions).set({ ...fields, updatedAt: new Date() })
      .where(and(eq(cGenerationExecutions.id, id), eq(cGenerationExecutions.leaseToken, token),
        inArray(cGenerationExecutions.status, ['running', 'calling', 'submitted', 'materializing']),
        sql`${cGenerationExecutions.leaseExpiresAt} > now()`)).returning();
    const kind: GenerationKind = asset?.kind === 'video' || asset?.kind === 'audio' ? asset.kind : 'image';
    // 语音的产物地址在终态提交时清空(整段音频已落盘),所以成功的终态也算出了结果
    if (updated?.result && (updated.result.url || updated.status === 'succeeded') && updated.context) {
      // 渠道已经出结果:先记上实际成本,产物存好才结算(只在创作者拿到结果时扣);取不回来按未交付
      await reserveGeneration(tx, updated, kind);
      const [entry] = await tx.select({ estimatedMilli: cAiLedger.estimatedMilli }).from(cAiLedger).where(eq(cAiLedger.callId, updated.id));
      if (entry && entry.estimatedMilli !== null) {
        try {
          const cost = generationCost(updated.context, kind, updated.input);
          if (updated.status === 'succeeded') await settle(tx, updated.id, cost.milli, cost);
          else {
            await recordCost(tx, updated.id, cost.milli, cost);
            if (updated.status === 'failed' && opts.undelivered) await markReservation(tx, updated.id, 'undelivered', updated.error ?? '渠道已出结果，平台未能取回产物');
            else if (updated.status === 'failed' || updated.status === 'needs_reconciliation') await markReservation(tx, updated.id, 'needs_reconciliation', updated.error ?? '产物和费用待核对');
          }
        }
        catch (error) { if (!(error instanceof BudgetError)) throw error; await markReservation(tx, updated.id, 'needs_reconciliation', error.message); }
      }
      else await markReservation(tx, updated.id, 'needs_reconciliation', '旧调用价格缺失,产物可取回但费用需人工核对');
    } else if (updated?.status === 'needs_reconciliation' || updated?.status === 'failed' && !opts.notSubmitted && (run.status === 'calling' || run.vendorTaskId)) {
      await markReservation(tx, updated.id, 'needs_reconciliation', updated.error ?? '渠道结果和费用待核对');
    } else if (updated?.status === 'failed') {
      await markReservation(tx, updated.id, 'released', '渠道调用前失败,确认未发生费用');
    }
    if (updated?.status === 'succeeded' && updated.assetId && updated.result?.storageKey && updated.result.sha256 && updated.result.size != null) {
      const blob = await registerBlob(tx, { backend: 'local', storageKey: updated.result.storageKey, sha256: updated.result.sha256,
        size: updated.result.size, mime: updated.result.ext === 'mp4' ? 'video/mp4' : updated.result.ext === 'svg' ? 'image/svg+xml' : `image/${updated.result.ext === 'jpg' ? 'jpeg' : updated.result.ext}` });
      await bindAssetFile(tx, updated.assetId, updated.slot, blob.id);
    }
    if (updated?.assetId) await syncGenerationAsset(tx, updated.assetId);
    if (home && updated?.assetId && updated.result?.storageKey) await pickFirstImage(tx, home, updated.assetId);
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
      heartbeatAt: new Date(), updatedAt: new Date(), startedAt: run.startedAt ?? new Date(),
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
  file?: { sha256: string; size: number; mime: string; backend?: string };
}) {
  return db.transaction(async tx => {
    const [job] = await tx.select().from(cExportJobs).where(eq(cExportJobs.id, id)).for('update');
    if (!job || job.status !== 'running' || job.leaseToken !== token || !job.leaseExpiresAt || job.leaseExpiresAt.getTime() <= Date.now()) return null;
    const { file, ...values } = fields;
    const blob = file && values.storageKey ? await registerBlob(tx, { ...file, backend: file.backend ?? 'local', storageKey: values.storageKey }) : null;
    if (values.status === 'done' && !blob) throw new Error('导出成功必须绑定已校验文件');
    const [row] = await tx.update(cExportJobs).set({ ...values, ...(blob ? { blobId: blob.id } : {}), updatedAt: new Date(), leaseExpiresAt: null })
      .where(and(eq(cExportJobs.id, id), eq(cExportJobs.leaseToken, token), eq(cExportJobs.status, 'running'), sql`${cExportJobs.leaseExpiresAt} > now()`)).returning();
    return row ?? null;
  });
}
