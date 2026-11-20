import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { ExportJob, ExportTarget } from "@actiwave/api";
import { exportDesktopAppJob } from "@actiwave/queue";
import { cExportJobs, cProjects, cProjectVersions, type CExportJobRow } from "@actiwave/db";
import { queue } from "../../infra/queue";
import { db } from "../../infra/db/client";
import { queueTransaction } from "@actiwave/db/jobs";
import { eq, and, inArray } from "drizzle-orm";
import { storage } from "../../infra/storage";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { ExportsRepository } from "./exports.repository";


/**
 * 导出域 service(ADR-034 构建域):server 只入队,构建在 apps/builder worker。
 * 导出源=发布版本快照(c_project_versions,append-only):产物可追溯、发布时已过校验。
 */
@Injectable()
export class ExportsService {
  constructor(private readonly repo: ExportsRepository) {}

  /** 发起导出:入队秒回任务行;409 挡住重复进行中任务 */
  async create(
    user: AuthUser,
    projectId: string,
    input: { version?: number; target: ExportTarget },
  ): Promise<ExportJob> {
    const row = await db.transaction(async tx => {
      // 与部分唯一索引共同守住并发受理;旧任务由租约恢复器处理,不由创建端删弃。
      const [project] = await tx.select({ id: cProjects.id, publishedVersion: cProjects.publishedVersion }).from(cProjects)
        .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, user.id))).for('update');
      if (!project) throw new NotFoundException("作品不存在(或不属于你)");
      const version = input.version ?? project.publishedVersion;
      if (version <= 0) throw new BadRequestException('作品尚未发布:导出基于发布版本快照,请先发布');
      const [published] = await tx.select({ id: cProjectVersions.id }).from(cProjectVersions).where(and(eq(cProjectVersions.projectId, projectId), eq(cProjectVersions.version, version)));
      if (!published) throw new NotFoundException('指定发布版本不存在');
      const active = await tx.select({ id: cExportJobs.id }).from(cExportJobs)
        .where(and(eq(cExportJobs.projectId, projectId), eq(cExportJobs.target, input.target), inArray(cExportJobs.status, ['pending', 'running'])));
      if (active.length) throw new ConflictException("该平台已有导出任务进行中,请等待完成后再发起");
      const [created] = await tx.insert(cExportJobs).values({ projectId, version: version!, target: input.target, createdBy: user.id }).returning();
      let jobId: string | null;
      try {
        jobId = await queue.send(exportDesktopAppJob, { jobId: created!.id }, { id: created!.id, db: queueTransaction(tx) });
        if (!jobId) throw new Error('queue.send returned null');
      } catch {
        throw new ServiceUnavailableException("导出任务入队失败,已回滚,请稍后重试");
      }
      const [accepted] = await tx.update(cExportJobs).set({ queueJobId: jobId }).where(eq(cExportJobs.id, created!.id)).returning();
      return accepted!;
    });
    return toJobView(row);
  }

  /** 任务列表(新→旧,limit 20;items[0] 是最新,前端轮询它到终态) */
  async list(user: AuthUser, projectId: string): Promise<{ items: ExportJob[] }> {
    const owned = await this.repo.findOwnedProject(projectId, user.id);
    if (!owned) throw new NotFoundException("作品不存在(或不属于你)");
    const rows = await this.repo.listJobs(projectId, 20);
    return { items: rows.map(toJobView) };
  }
}

/** 行 → 契约视图;downloadUrl 由 storageKey 派生(仅 done 态有 storageKey) */
function toJobView(row: CExportJobRow): ExportJob {
  return {
    id: row.id,
    projectId: row.projectId,
    version: row.version,
    target: row.target,
    status: row.status,
    storageKey: row.storageKey,
    downloadUrl: row.storageKey ? storage.publicUrl(row.storageKey) : null,
    fileCount: row.fileCount,
    totalBytes: row.totalBytes,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
