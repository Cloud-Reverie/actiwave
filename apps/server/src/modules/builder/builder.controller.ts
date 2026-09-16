import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { log } from "../../common/log";
import { db } from "../../infra/db/client";
import { cExportJobs, cProjectVersions, cProjects, serviceHeartbeats } from "@actiwave/db";
import { exportMacAppJob } from "@actiwave/queue";
import { queue } from "../../infra/queue";
import { storage } from "../../infra/storage";
import { env } from "../../config";
import { Public } from "../../common/decorators/public.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import type { BuilderPingInput, BuilderTaskClaim } from "@actiwave/api";
import { BuilderPingSchema } from "@actiwave/api";

/**
 * builder 域(ADR-034 远程模式):构建机出站轮询,不开端口不连 DB。
 * 鉴权=BUILDER_TOKEN Bearer(config 注入;生产必填,dev 默认 dev-builder-token)。
 * casbin 放行 /api/builder/*(迁移 0016);JwtAuthGuard 被跳过(token 即身份)。
 */

function assertBuilderToken(req: FastifyRequest): void {
  const header = req.headers.authorization;
  const [scheme, token] = (header ?? "").split(" ");
  // 时序安全比较(ADR-041):防按字节侧信道探测 token
  const expected = Buffer.from(env.BUILDER_TOKEN, "utf8");
  const actual = Buffer.from(token ?? "", "utf8");
  const tokenOk = expected.length === actual.length && timingSafeEqual(expected, actual);
  if (scheme?.toLowerCase() !== "bearer" || !token || !tokenOk) {
    throw new UnauthorizedException("builder token 缺失或无效");
  }
}

@Public()
@Controller("builder")
export class BuilderController {
  /**
   * 领取下一个待构建任务:从 pg-boss 队列 fetch(抢占式),无则 task=null。
   * boss job 只在交产物端(result)complete;builder 断联未交 → job 过期重投重试。
   * 历史遗留:boss job 曾从不 complete,过期后反复重投已完成任务 → 此处见终态行就地
   * complete 清掉(幂等),永不把 done/failed 行重新拉回 running。
   */
  @Get("tasks/next")
  async claimTask(@Req() req: FastifyRequest): Promise<BuilderTaskClaim> {
    assertBuilderToken(req);
    for (let i = 0; i < 10; i++) {
      const jobs = await queue.fetch(exportMacAppJob, { batchSize: 1 });
      const job = jobs[0];
      if (!job) return { task: null };
      const jobId = job.data.jobId;
      const [row] = await db.select().from(cExportJobs).where(eq(cExportJobs.id, jobId));
      if (!row || row.status === "done" || row.status === "failed") {
        await queue.complete(exportMacAppJob, job.id); // 行已删或已终态:清掉重投的 boss job
        continue;
      }
      // 抢占即标记 running(心跳续期;断联由创建端僵尸清理兜底)
      await db
        .update(cExportJobs)
        .set({ status: "running", updatedAt: new Date() })
        .where(eq(cExportJobs.id, row.id));
      return { task: { jobId: row.id, projectId: row.projectId, version: row.version } };
    }
    return { task: null };
  }

  /** builder 拿发布快照 bundle(远程模式:不连 DB,经 server 转发) */
  @Get("tasks/:jobId/bundle")
  async bundle(@Req() req: FastifyRequest, @Param("jobId") jobId: string): Promise<{ bundle: unknown; title: string }> {
    assertBuilderToken(req);
    const [row] = await db
      .select({ job: cExportJobs, bundle: cProjectVersions.bundle, title: cProjects.title })
      .from(cExportJobs)
      .innerJoin(
        cProjectVersions,
        and(eq(cProjectVersions.projectId, cExportJobs.projectId), eq(cProjectVersions.version, cExportJobs.version)),
      )
      .innerJoin(cProjects, eq(cProjects.id, cExportJobs.projectId))
      .where(eq(cExportJobs.id, jobId));
    if (!row) throw new BadRequestException("任务或发布版本不存在");
    return { bundle: row.bundle, title: row.title };
  }

  /** 心跳:builder 仍在构建(刷新 updatedAt,防僵尸清理误杀) */
  @Post("tasks/heartbeat")
  async heartbeat(@Req() req: FastifyRequest): Promise<{ ok: boolean }> {
    assertBuilderToken(req);
    const jobId = (req.body as { jobId?: string })?.jobId;
    if (!jobId) throw new BadRequestException("缺少 jobId");
    const rows = await db
      .update(cExportJobs)
      .set({ updatedAt: new Date() })
      .where(and(eq(cExportJobs.id, jobId), inArray(cExportJobs.status, ["pending", "running"])))
      .returning({ id: cExportJobs.id });
    if (rows.length === 0) throw new BadRequestException("任务不存在或已终态");
    return { ok: true };
  }

  /** 监控心跳(ADR-036):builder 空闲轮询循环内定期上报,server 代写心跳表(一实例一行 upsert) */
  @Post("ping")
  @HttpCode(200)
  async ping(
    @Req() req: FastifyRequest,
    @Body(new ZodValidationPipe(BuilderPingSchema)) body: BuilderPingInput,
  ): Promise<{ ok: boolean }> {
    assertBuilderToken(req);
    await db
      .insert(serviceHeartbeats)
      .values({ app: "builder", instance: body.instance, host: body.host, proc: body.proc })
      .onConflictDoUpdate({
        target: [serviceHeartbeats.app, serviceHeartbeats.instance],
        set: { host: body.host, proc: body.proc, seenAt: new Date(), updatedAt: new Date() },
      });
    return { ok: true };
  }

  /** 交产物:multipart(file=zip)+ jobId/status/error/fileCount/totalBytes;
   *  产物 zip 可能超默认 10MB multipart 上限,这里按字段覆盖(2GB 顶) */
  @Post("tasks/result")
  async result(@Req() req: FastifyRequest): Promise<{ ok: boolean; storageKey?: string }> {
    assertBuilderToken(req);
    const parts = req.parts({ limits: { fileSize: 2 * 1024 * 1024 * 1024 } });
    let file: Buffer | null = null;
    const fields: Record<string, string> = {};
    for await (const part of parts) {
      if (part.type === "file") {
        file = await part.toBuffer();
      } else {
        fields[part.fieldname] = part.value as string;
      }
    }
    const jobId = fields.jobId;
    const status = fields.status as "done" | "failed" | undefined;
    if (!jobId || !status) throw new BadRequestException("缺少 jobId/status");

    const [job] = await db.select().from(cExportJobs).where(eq(cExportJobs.id, jobId));
    if (!job) throw new BadRequestException("任务不存在");

    if (status === "done") {
      if (!file || file.length === 0) throw new BadRequestException("done 必须带 zip 产物");
      const storageKey = `${job.projectId}/exports/${jobId}.app.zip`;
      await storage.put(storageKey, new Uint8Array(file), "application/zip");
      await db
        .update(cExportJobs)
        .set({
          status: "done",
          storageKey,
          fileCount: Number(fields.fileCount ?? 0) || null,
          totalBytes: Number(fields.totalBytes ?? 0) || null,
          error: null,
          updatedAt: new Date(),
        })
        .where(eq(cExportJobs.id, jobId));
      await settleQueueJob(jobId); // boss job 完成,断过期重投循环
      return { ok: true, storageKey };
    }
    // failed
    await db
      .update(cExportJobs)
      .set({ status: "failed", error: fields.error ?? "构建失败", updatedAt: new Date() })
      .where(eq(cExportJobs.id, jobId));
    await settleQueueJob(jobId);
    return { ok: true };
  }
}

/**
 * 交产物后 complete boss job(入队时 id=任务行 id)。失败只告警:
 * DB 已是终态,残留 boss job 过期重投时 claimTask 会就地 complete,自愈。
 */
async function settleQueueJob(jobId: string): Promise<void> {
  await queue.complete(exportMacAppJob, jobId).catch((e) =>
    log.warn(`complete 队列 job ${jobId} 失败(等待重投自愈)`, { jobId, err: e instanceof Error ? e.message : e }),
  );
}
