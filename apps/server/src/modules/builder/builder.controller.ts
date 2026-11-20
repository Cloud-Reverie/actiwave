import type { FileMetadata } from '@actiwave/storage';
import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Param, Post, Query, Req, UnauthorizedException, PayloadTooLargeException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { cExportJobs, cProjectVersions, serviceHeartbeats } from '@actiwave/db';
import { claimExport, finishExport, heartbeatExport } from '@actiwave/db/jobs';
import { exportDesktopAppJob } from '@actiwave/queue';
import { db } from '../../infra/db/client';
import { queue } from '../../infra/queue';
import { storage } from '../../infra/storage';
import { env } from '../../config';
import { Public } from '../../common/decorators/public.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BuilderPingSchema, type BuilderPingInput, type BuilderTaskClaim } from '@actiwave/api';
import { log } from '../../common/log';

function assertBuilderToken(req: FastifyRequest): void {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  const expected = Buffer.from(env.BUILDER_TOKEN), actual = Buffer.from(token ?? '');
  if (scheme?.toLowerCase() !== 'bearer' || !token || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new UnauthorizedException('builder token 缺失或无效');
  }
}
async function leasedJob(jobId: string, token: string | undefined, active = false) {
  if (!token) throw new ConflictException('缺少执行租约,请升级 builder 并重新领取');
  const [row] = await db.select().from(cExportJobs).where(eq(cExportJobs.id, jobId));
  if (!row) throw new BadRequestException('任务不存在');
  if (row.leaseToken !== token || ((active || row.status === 'running') && (row.status !== 'running' || !row.leaseExpiresAt || row.leaseExpiresAt.getTime() <= Date.now()))) {
    throw new ConflictException('执行租约已失效,旧结果不会覆盖当前任务');
  }
  return row;
}

@Public()
@Controller('builder')
export class BuilderController {
  @Get('tasks/next')
  async claimTask(@Req() req: FastifyRequest): Promise<BuilderTaskClaim> {
    assertBuilderToken(req);
    for (let i = 0; i < 10; i++) {
      const [job] = await queue.fetch(exportDesktopAppJob, { batchSize: 1 });
      if (!job) return { task: null };
      const [existing] = await db.select().from(cExportJobs).where(eq(cExportJobs.id, job.data.jobId));
      if (!existing || ['done', 'failed'].includes(existing.status) || (existing.queueJobId && existing.queueJobId !== job.id)) {
        await queue.complete(exportDesktopAppJob, job.id);
        continue;
      }
      const row = await claimExport(db, existing.id, job.id);
      if (!row) continue;
      return { task: { jobId: row.id, projectId: row.projectId, version: row.version, leaseToken: row.leaseToken!, target: row.target } };
    }
    return { task: null };
  }

  @Get('tasks/:jobId/bundle')
  async bundle(@Req() req: FastifyRequest, @Param('jobId') jobId: string, @Query('leaseToken') token?: string) {
    assertBuilderToken(req);
    const job = await leasedJob(jobId, token, true);
    const [version] = await db.select({ bundle: cProjectVersions.bundle, fileManifest: cProjectVersions.fileManifest }).from(cProjectVersions)
      .where(and(eq(cProjectVersions.projectId, job.projectId), eq(cProjectVersions.version, job.version)));
    if (!version) throw new BadRequestException('发布版本不存在');
    const title = (version.bundle as { meta?: { title?: string } }).meta?.title ?? '未命名作品';
    return { bundle: version.bundle, title, fileManifest: version.fileManifest };
  }

  @Get('tasks/:jobId/status')
  async status(@Req() req: FastifyRequest, @Param('jobId') jobId: string, @Query('leaseToken') token?: string) {
    assertBuilderToken(req);
    const job = await leasedJob(jobId, token);
    return { status: job.status, storageKey: job.storageKey };
  }

  @Post('tasks/heartbeat')
  @HttpCode(200)
  async heartbeat(@Req() req: FastifyRequest) {
    assertBuilderToken(req);
    const body = req.body as { jobId?: string; leaseToken?: string };
    if (!body?.jobId || !body.leaseToken) throw new ConflictException('缺少 jobId/leaseToken,请升级 builder');
    if (!await heartbeatExport(db, body.jobId, body.leaseToken)) throw new ConflictException('执行租约已失效');
    return { ok: true };
  }

  @Post('ping')
  @HttpCode(200)
  async ping(@Req() req: FastifyRequest, @Body(new ZodValidationPipe(BuilderPingSchema)) body: BuilderPingInput) {
    assertBuilderToken(req);
    await db.insert(serviceHeartbeats).values({ app: 'builder', instance: body.instance, host: body.host, proc: body.proc })
      .onConflictDoUpdate({ target: [serviceHeartbeats.app, serviceHeartbeats.instance],
        set: { host: body.host, proc: body.proc, seenAt: new Date(), updatedAt: new Date() } });
    return { ok: true };
  }

  @Post('tasks/result')
  @HttpCode(200)
  async result(@Req() req: FastifyRequest): Promise<{ ok: boolean; storageKey?: string }> {
    assertBuilderToken(req);
    const fields: Record<string, string> = {};
    let file: FileMetadata | undefined, key: string | undefined;
    let commitAttempted = false;
    const abort = new AbortController();
    const cancel = () => abort.abort();
    req.raw.once('aborted', cancel);
    try {
      for await (const part of req.parts({ limits: { fileSize: 1024 ** 3, files: 1, fields: 8, fieldSize: 4096, parts: 9 } })) {
        if (part.type !== 'file') {
          if (part.fieldname in fields || part.valueTruncated) throw new BadRequestException('重复或过长的交付字段');
          fields[part.fieldname] = String(part.value); continue;
        }
        // 控制字段必须在文件前,先鉴权/校验租约,再开始占用磁盘。
        const { jobId, leaseToken, status } = fields;
        if (!jobId || !leaseToken || status !== 'done') throw new BadRequestException('jobId/leaseToken/status必须先于zip文件');
        const job = await leasedJob(jobId, leaseToken);
        if (job.status === 'done') { for await (const _chunk of part.file) { /* 幂等回执,消费请求流 */ } continue; }
        await leasedJob(jobId, leaseToken, true);
        key = `${job.projectId}/exports/${jobId}/${leaseToken}/${randomUUID()}${job.target === 'windows-app' ? '.windows.zip' : '.app.zip'}`;
        file = await storage.putStream(key, part.file, { signal: abort.signal, maxBytes: 1024 ** 3 });
        if (part.file.truncated) throw new PayloadTooLargeException('zip超过1GiB上传上限');
      }
      const { jobId, leaseToken, status } = fields;
      if (!jobId || !['done', 'failed'].includes(status ?? '')) throw new BadRequestException('缺少或非法jobId/status');
      const job = await leasedJob(jobId, leaseToken);
      if (job.status === 'done' && status === 'done') { await settle(job.queueJobId ?? job.id); return { ok: true, storageKey: job.storageKey! }; }
      if (job.status === 'failed' && status === 'failed') return { ok: true };
      await leasedJob(jobId, leaseToken, true);
      if (status === 'done' && (!file?.size || !key)) throw new BadRequestException('done必须带zip产物');
      commitAttempted = true;
      const finished = await finishExport(db, jobId, leaseToken!, status === 'done' ? {
        status: 'done', storageKey: key!, file: file!, error: null,
        fileCount: Math.max(0, Math.trunc(Number(fields.fileCount) || 0)), totalBytes: file!.size,
      } : { status: 'failed', error: (fields.error ?? '构建失败').slice(0, 2000) });
      if (!finished) {
        const current = await leasedJob(jobId, leaseToken);
        if (current.status === 'done' && status === 'done') return { ok: true, storageKey: current.storageKey! };
        throw new ConflictException('执行租约已失效或任务已终态');
      }
      await settle(finished.queueJobId ?? finished.id);
      return { ok: true, ...(finished.storageKey ? { storageKey: finished.storageKey } : {}) };
    } catch (error) {
      // DB提交结果不明时保留唯一key,由引用回填/GC处理,不能删掉可能已提交的产物。
      if (key && !commitAttempted) await storage.delete(key).catch(() => {});
      throw error;
    } finally { req.raw.off('aborted', cancel); }
  }
}
async function settle(id: string) {
  await queue.complete(exportDesktopAppJob, id).catch(error => log.warn('导出队列收尾失败,终态保持不变', { id, error: String(error) }));
}
