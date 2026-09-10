import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { ExportJob } from "@actiwave/api";
import { exportMacAppJob } from "@actiwave/queue";
import type { CExportJobRow } from "@actiwave/db";
import { queue } from "../../infra/queue";
import { storage } from "../../infra/storage";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { ExportsRepository } from "./exports.repository";

/** 僵尸任务阈值:pending/running 超此时长且无心跳(updatedAt)视为 worker 失联 */
const STALE_JOB_MS = 30 * 60 * 1000;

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
    input: { version?: number; target: "macos-app" },
  ): Promise<ExportJob> {
    const owned = await this.repo.findOwnedProject(projectId, user.id);
    if (!owned) throw new NotFoundException("作品不存在(或不属于你)");

    let version = input.version;
    if (version === undefined) {
      version = await this.repo.maxVersion(projectId);
      if (version <= 0) throw new BadRequestException("作品尚未发布:导出基于发布版本快照,请先发布");
    } else if (!(await this.repo.versionExists(projectId, version))) {
      throw new NotFoundException("指定发布版本不存在(或不属于你)");
    }

    await this.repo.failStaleJobs(projectId, new Date(Date.now() - STALE_JOB_MS));
    const active = await this.repo.findActiveJob(projectId);
    if (active) throw new ConflictException("已有导出任务进行中,请等待完成后再发起");

    const row = await this.repo.insertJob({
      projectId,
      version,
      target: input.target,
      createdBy: user.id,
    });
    // boss job id=任务行 id:builder 交产物时 server 按它 complete,断联未交则 boss 过期重投兜底
    const jobId = await queue.send(exportMacAppJob, { jobId: row.id }, { id: row.id });
    if (!jobId) throw new Error("导出任务入队失败(队列不可用),请稍后重试");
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
