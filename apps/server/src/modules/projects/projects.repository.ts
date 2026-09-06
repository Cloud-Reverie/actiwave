import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../../infra/db/client";
import {
  cCodexEntities,
  cProjectHistory,
  cProjects,
  cShots,
  cStoryboardMaps,
  type CProjectRow,
} from "@actiwave/db";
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

  /** 画布行全量(doc + 布局 + 乐观锁版本;未建图返回 undefined) */
  async findGraphRow(
    projectId: string,
  ): Promise<{ doc: unknown; layout: unknown; version: number } | undefined> {
    const [row] = await db
      .select({ doc: cStoryboardMaps.doc, layout: cStoryboardMaps.layout, version: cStoryboardMaps.version })
      .from(cStoryboardMaps)
      .where(eq(cStoryboardMaps.projectId, projectId));
    return row;
  }

  /**
   * 整图保存(乐观锁,ADR-016):baseVersion=0 且行不存在 → 插入 version=1;
   * 行存在且 version 与 baseVersion 相等 → 更新并 +1;否则(过期/误判无图)返回 undefined → service 409。
   */
  async saveGraph(
    projectId: string,
    doc: unknown,
    baseVersion: number,
  ): Promise<{ version: number } | undefined> {
    const [row] = await db
      .insert(cStoryboardMaps)
      .values({ projectId, doc, version: 1 })
      .onConflictDoUpdate({
        target: cStoryboardMaps.projectId,
        set: { doc, version: sql`${cStoryboardMaps.version} + 1`, updatedAt: new Date() },
        setWhere: and(
          eq(cStoryboardMaps.projectId, projectId),
          eq(cStoryboardMaps.version, baseVersion),
        ),
      })
      .returning({ version: cStoryboardMaps.version });
    return row;
  }

  /** 布局保存(视图态;不动 version 以免干扰结构乐观锁)。行不存在 → false(尚未建图)。 */
  async saveLayout(projectId: string, layout: unknown): Promise<boolean> {
    const rows = await db
      .update(cStoryboardMaps)
      .set({ layout, updatedAt: new Date() })
      .where(eq(cStoryboardMaps.projectId, projectId))
      .returning({ projectId: cStoryboardMaps.projectId });
    return rows.length > 0;
  }

  /** 追加一条编辑历史(append-only)。doc 统一为 { graph } 包装——
   *  与 ADR-015 的整份 Project 快照形状不同,画布历史只记图(分支图历史/恢复用) */
  async appendHistory(
    projectId: string,
    graph: unknown,
    input: { source: "autosave" | "manual" | "restore"; createdBy: string },
  ): Promise<void> {
    await db.insert(cProjectHistory).values({
      projectId,
      doc: { graph },
      source: input.source,
      createdBy: input.createdBy,
    });
  }

  /** 历史列表(新→旧;截断 50 条;doc 里的图快照 + 时间/来源) */
  async listHistory(
    projectId: string,
  ): Promise<{ id: string; graph: unknown; source: string; createdAt: Date }[]> {
    const rows = await db
      .select({
        id: cProjectHistory.id,
        doc: cProjectHistory.doc,
        source: cProjectHistory.source,
        createdAt: cProjectHistory.createdAt,
      })
      .from(cProjectHistory)
      .where(eq(cProjectHistory.projectId, projectId))
      .orderBy(desc(cProjectHistory.createdAt))
      .limit(50);
    return rows.map((r) => ({
      id: r.id,
      graph: (r.doc as { graph?: unknown }).graph ?? null,
      source: r.source,
      createdAt: r.createdAt,
    }));
  }

  /** 单条历史(恢复用;归属由 projectId 联合过滤) */
  async findHistoryRow(projectId: string, historyId: string): Promise<{ doc: unknown } | undefined> {
    const [row] = await db
      .select({ doc: cProjectHistory.doc })
      .from(cProjectHistory)
      .where(and(eq(cProjectHistory.projectId, projectId), eq(cProjectHistory.id, historyId)));
    return row;
  }

  /** 项目首个场景实体 slug(快速建分镜的场景引用;无 → undefined) */
  async findFirstScene(projectId: string): Promise<string | undefined> {
    const [row] = await db
      .select({ slug: cCodexEntities.slug })
      .from(cCodexEntities)
      .where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.type, "scene")))
      .orderBy(cCodexEntities.createdAt)
      .limit(1);
    return row?.slug;
  }

  /** 建实体卡(快速建分镜时自动补「默认场景」) */
  async createCodexEntity(
    projectId: string,
    input: { slug: string; type: "scene"; name: string; doc: unknown },
  ): Promise<void> {
    await db.insert(cCodexEntities).values({
      projectId,
      type: input.type,
      slug: input.slug,
      name: input.name,
      doc: input.doc,
    });
  }

  /** 单分镜 doc(编辑用;不存在返回 undefined) */
  async findShotDoc(projectId: string, slug: string): Promise<unknown | undefined> {
    const [row] = await db
      .select({ doc: cShots.doc })
      .from(cShots)
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug)));
    return row?.doc;
  }

  /** 编辑分镜:title 走冗余列,intent 改 doc(事实源);返回更新后的 doc/title 行 */
  async updateShot(
    projectId: string,
    slug: string,
    input: { title: string | null; intent: string; doc: unknown },
  ): Promise<boolean> {
    const rows = await db
      .update(cShots)
      .set({ title: input.title, doc: input.doc, updatedAt: new Date() })
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug)))
      .returning({ slug: cShots.slug });
    return rows.length > 0;
  }

  /** 建分镜(slug = Shot.id;title 冗余列 + doc 事实源) */
  async createShot(
    projectId: string,
    input: { slug: string; title: string | null; doc: unknown },
  ): Promise<void> {
    await db.insert(cShots).values({
      projectId,
      slug: input.slug,
      title: input.title,
      doc: input.doc,
    });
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

  /** 设定集实体卡行(设定集画布;profile/媒体从 doc 提取) */
  async listCodex(projectId: string) {
    const rows = await db
      .select({ slug: cCodexEntities.slug, type: cCodexEntities.type, name: cCodexEntities.name, doc: cCodexEntities.doc })
      .from(cCodexEntities)
      .where(eq(cCodexEntities.projectId, projectId))
      .orderBy(cCodexEntities.createdAt);
    return rows;
  }

  async findCodexRow(projectId: string, slug: string) {
    const [row] = await db
      .select({ slug: cCodexEntities.slug, type: cCodexEntities.type, name: cCodexEntities.name, doc: cCodexEntities.doc })
      .from(cCodexEntities)
      .where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, slug)));
    return row;
  }

  async createCodex(
    projectId: string,
    input: { slug: string; type: "character" | "scene" | "item" | "custom"; name: string; doc: unknown },
  ): Promise<void> {
    await db.insert(cCodexEntities).values({
      projectId,
      type: input.type,
      slug: input.slug,
      name: input.name,
      doc: input.doc,
    });
  }

  async updateCodex(
    projectId: string,
    slug: string,
    input: { name: string; doc: unknown },
  ): Promise<boolean> {
    const res = await db
      .update(cCodexEntities)
      .set({ name: input.name, doc: input.doc, updatedAt: new Date() })
      .where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, slug)))
      .returning({ slug: cCodexEntities.slug });
    return res.length > 0;
  }

  /** 分镜全量 doc(变量引用计数用:effects + choice 选项效果都在正文里) */
  async listShotDocs(projectId: string): Promise<unknown[]> {
    const rows = await db
      .select({ doc: cShots.doc })
      .from(cShots)
      .where(eq(cShots.projectId, projectId));
    return rows.map((r) => r.doc);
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
