import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "../../infra/db/client";
import { cExportJobs, cProjectVersions, cProjects, type CExportJobRow } from "@actiwave/db";

/**
 * 导出域仓库(ADR-034):c_export_jobs 单源 + 归属/版本探测的最小查询。
 * 归属语义与 ProjectsRepository.findOwned 一致:非作者一律"不存在"(404 不泄露)。
 */
export class ExportsRepository {
  async findOwnedProject(projectId: string, ownerId: string): Promise<{ id: string } | undefined> {
    const [row] = await db
      .select({ id: cProjects.id })
      .from(cProjects)
      .where(and(eq(cProjects.id, projectId), eq(cProjects.ownerId, ownerId)));
    return row;
  }

  async maxVersion(projectId: string): Promise<number> {
    const [row] = await db
      .select({ max: sql<number>`coalesce(max(${cProjectVersions.version}), 0)::int` })
      .from(cProjectVersions)
      .where(eq(cProjectVersions.projectId, projectId));
    return row?.max ?? 0;
  }

  async versionExists(projectId: string, version: number): Promise<boolean> {
    const [row] = await db
      .select({ version: cProjectVersions.version })
      .from(cProjectVersions)
      .where(and(eq(cProjectVersions.projectId, projectId), eq(cProjectVersions.version, version)));
    return row !== undefined;
  }

  async insertJob(input: {
    projectId: string;
    version: number;
    target: "macos-app";
    createdBy: string;
  }): Promise<CExportJobRow> {
    const [row] = await db.insert(cExportJobs).values(input).returning();
    return row!;
  }

  /** 进行中任务(pending/running 最新一条) */
  async findActiveJob(projectId: string): Promise<CExportJobRow | undefined> {
    const [row] = await db
      .select()
      .from(cExportJobs)
      .where(and(eq(cExportJobs.projectId, projectId), inArray(cExportJobs.status, ["pending", "running"])))
      .orderBy(desc(cExportJobs.createdAt))
      .limit(1);
    return row;
  }

  /** 僵尸清理:builder 崩溃/重启遗留的超时 pending/running 置 failed,避免永久挡住新导出 */
  async failStaleJobs(projectId: string, updatedBefore: Date): Promise<void> {
    await db
      .update(cExportJobs)
      .set({ status: "failed", error: "导出任务超时中止(worker 失联),请重新发起", updatedAt: new Date() })
      .where(
        and(
          eq(cExportJobs.projectId, projectId),
          inArray(cExportJobs.status, ["pending", "running"]),
          lt(cExportJobs.updatedAt, updatedBefore),
        ),
      );
  }

  /** 任务列表(新→旧;前端轮询 items[0]) */
  async listJobs(projectId: string, limit: number): Promise<CExportJobRow[]> {
    return db
      .select()
      .from(cExportJobs)
      .where(eq(cExportJobs.projectId, projectId))
      .orderBy(desc(cExportJobs.createdAt))
      .limit(limit);
  }
}
