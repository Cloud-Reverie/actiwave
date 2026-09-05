import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../../infra/db/client";
import { cProjects, cShots, cStoryboardMaps, type CProjectRow } from "@actiwave/db";
import { Shot } from "@actiwave/dsl";
import type { ProjectSummary, ProjectDetail } from "@actiwave/api";

/**
 * 创作端作品仓库:单表 CRUD + owner 归属过滤(资源级隔离与列级过滤同一处)。
 * 内容子资源(codex/shots/graph)按 projectId CASCADE 挂靠;graph 一项目一行 1:1。
 */
export class ProjectsRepository {
  static toSummary = toProjectSummary;
  static toDetail = toProjectDetail;

  async listByOwner(
    ownerId: string,
    page: number,
    pageSize: number,
  ): Promise<{ rows: CProjectRow[]; total: number }> {
    const rows = await db
      .select()
      .from(cProjects)
      .where(eq(cProjects.ownerId, ownerId))
      .orderBy(desc(cProjects.updatedAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const counted = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(cProjects)
      .where(eq(cProjects.ownerId, ownerId));
    return { rows, total: counted[0]?.count ?? 0 };
  }

  async findById(id: string): Promise<CProjectRow | undefined> {
    const [row] = await db.select().from(cProjects).where(eq(cProjects.id, id));
    return row;
  }

  /** 归属过滤读取:非作者视角一律"不存在"(404,不泄露他人资源) */
  async findOwned(id: string, ownerId: string): Promise<CProjectRow | undefined> {
    const [row] = await db
      .select()
      .from(cProjects)
      .where(and(eq(cProjects.id, id), eq(cProjects.ownerId, ownerId)));
    return row;
  }

  async create(input: {
    ownerId: string;
    title: string;
    synopsis: string | null;
  }): Promise<CProjectRow> {
    const [row] = await db
      .insert(cProjects)
      .values({
        ownerId: input.ownerId,
        title: input.title,
        synopsis: input.synopsis,
      })
      .returning();
    return row!;
  }

  async update(
    id: string,
    fields: Partial<{
      title: string;
      synopsis: string | null;
      premise: string;
      stylePrompt: string;
      variables: unknown;
      visibility: (typeof cProjects.$inferInsert)["visibility"];
    }>,
  ): Promise<CProjectRow | undefined> {
    const [row] = await db
      .update(cProjects)
      .set({ ...fields, updatedAt: new Date() })
      .where(eq(cProjects.id, id))
      .returning();
    return row;
  }

  async delete(id: string): Promise<boolean> {
    const rows = await db.delete(cProjects).where(eq(cProjects.id, id)).returning();
    return rows.length > 0;
  }

  /** 分支图 doc(未建图返回 undefined;doc 形状由 service 层 Graph.parse 校验) */
  async findGraph(projectId: string): Promise<unknown | undefined> {
    const [row] = await db
      .select({ doc: cStoryboardMaps.doc })
      .from(cStoryboardMaps)
      .where(eq(cStoryboardMaps.projectId, projectId));
    return row?.doc;
  }

  /** 分镜轻表(画布节点卡片用;slug = Shot.id;intent 从 doc 提取) */
  async listShotSummaries(
    projectId: string,
  ): Promise<{ id: string; title: string | null; intent: string | null }[]> {
    const rows = await db
      .select({ id: cShots.slug, title: cShots.title, doc: cShots.doc })
      .from(cShots)
      .where(eq(cShots.projectId, projectId))
      .orderBy(cShots.createdAt);
    return rows.map((r) => {
      const parsed = Shot.safeParse(r.doc);
      return {
        id: r.id,
        title: r.title,
        intent: parsed.success ? (parsed.data.intent ?? null) : null,
      };
    });
  }
}

/** 行 → 契约视图(时间戳 ISO 化;camelCase 已对齐) */
function toProjectSummary(row: CProjectRow): ProjectSummary {
  return {
    id: row.id,
    title: row.title,
    synopsis: row.synopsis,
    status: row.status,
    visibility: row.visibility,
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

function toProjectDetail(row: CProjectRow): ProjectDetail {
  return {
    ...toProjectSummary(row),
    premise: row.premise,
    stylePrompt: row.stylePrompt,
    variables: (row.variables as ProjectDetail["variables"]) ?? [],
  };
}
