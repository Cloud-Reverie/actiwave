import { and, desc, eq, sql } from "drizzle-orm";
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
