import { normalizeTheme } from "@actiwave/theme";
import { normalizeCodexLabels, normalizeGallery } from "@actiwave/runtime-core";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../../infra/db/client";
import {
  cAssetFolders,
  cCodexEntities,
  cLocalizations,
  cProjectHistory,
  cProjectVersions,
  cProjects,
  cShotOpBatches,
  cShotRestorePoints,
  cShots,
  cStoryboardMaps,
  type StorylineBackdropRef,
  type CProjectRow, type FileManifestEntry, type LocalizationRow, type PublicationSource,
} from "@actiwave/db";
import type { ProjectSummary, ProjectDetail, ProjectListQuery } from "@actiwave/api";
import { readGenDefaults } from "@actiwave/api";
import { readChapters } from "./chapters";
import { blankGraph, readLanguages } from "@actiwave/dsl";

/** 剧情线的固定顺序:作品自带的主线在前,后来加的按新建先后(slug 里带着新建时刻) */
export const storylineOrder = [sql`(${cStoryboardMaps.storylineSlug} <> 'main')`, asc(cStoryboardMaps.storylineSlug)];

/**
 * 创作端作品仓库:单表 CRUD + owner 归属过滤(资源级隔离与列级过滤同一处)。
 * 内容子资源(codex/shots/storyline 图)按 projectId CASCADE 挂靠;剧情流一线一行(ADR-028)。
 */
export class ProjectsRepository {
  constructor(readonly conn: typeof db = db, readonly inTransaction = false) {}
  async transaction<T>(projectId: string, work: (repo: ProjectsRepository) => Promise<T>): Promise<T> {
    return this.conn.transaction(async tx => {
      await tx.select({ id: cProjects.id }).from(cProjects).where(eq(cProjects.id, projectId)).for('update');
      return work(new ProjectsRepository(tx as unknown as typeof db, true));
    });
  }

  static toSummary = toProjectSummary;
  static toDetail = toProjectDetail;

  async listByOwner(
    ownerId: string,
    page: number,
    pageSize: number,
    filters: Pick<ProjectListQuery, "q" | "status" | "visibility"> = {},
  ): Promise<{ rows: CProjectRow[]; total: number }> {
    const where = and(
      eq(cProjects.ownerId, ownerId),
      filters.q ? sql`position(lower(${filters.q}) in lower(${cProjects.title})) > 0` : undefined,
      filters.status ? eq(cProjects.status, filters.status) : undefined,
      filters.visibility ? eq(cProjects.visibility, filters.visibility) : undefined,
    );
    const rows = await this.conn
      .select()
      .from(cProjects)
      .where(where)
      .orderBy(desc(cProjects.updatedAt), desc(cProjects.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const counted = await this.conn
      .select({ count: sql<number>`count(*)::int` })
      .from(cProjects)
      .where(where);
    return { rows, total: counted[0]?.count ?? 0 };
  }

  /** Three bounded aggregate queries; no document hydration, migration or lazy creation. */
  async overviewCounts(projectId: string) {
    const [entities, shots, lines] = await Promise.all([
      this.conn
        .select({ type: cCodexEntities.type, count: sql<number>`count(*)::int` })
        .from(cCodexEntities)
        .where(eq(cCodexEntities.projectId, projectId))
        .groupBy(cCodexEntities.type),
      this.conn
        .select({
          shots: sql<number>`count(*)::int`,
          beats: sql<number>`coalesce(sum(case when jsonb_typeof(${cShots.doc}->'beats') = 'array' then jsonb_array_length(${cShots.doc}->'beats') else 0 end),0)::int`,
        })
        .from(cShots)
        .where(eq(cShots.projectId, projectId)),
      this.conn
        .select({
          storylines: sql<number>`count(*)::int`,
          endings: sql<number>`coalesce(sum((select count(*) from jsonb_array_elements(case when jsonb_typeof(${cStoryboardMaps.doc}->'nodes') = 'array' then ${cStoryboardMaps.doc}->'nodes' else '[]'::jsonb end) as node where node->>'kind' = 'ending')),0)::int`,
        })
        .from(cStoryboardMaps)
        .where(eq(cStoryboardMaps.projectId, projectId)),
    ]);
    const count = (type: string) => entities.find(e => e.type === type)?.count ?? 0;
    return {
      characters: count("character"), scenes: count("scene"),
      items: count("item"), custom: count("custom"),
      shots: shots[0]?.shots ?? 0, beats: shots[0]?.beats ?? 0,
      storylines: lines[0]?.storylines ?? 0, endings: lines[0]?.endings ?? 0,
    };
  }

  async findById(id: string): Promise<CProjectRow | undefined> {
    const [row] = await this.conn.select().from(cProjects).where(eq(cProjects.id, id));
    return row;
  }

  /** 归属过滤读取:非作者视角一律"不存在"(404,不泄露他人资源) */
  async findOwned(id: string, ownerId: string): Promise<CProjectRow | undefined> {
    const [row] = await this.conn
      .select()
      .from(cProjects)
      .where(and(eq(cProjects.id, id), eq(cProjects.ownerId, ownerId)));
    return row;
  }

  /** 新建空白作品,同时建好带「开始」的主线(ADR-094)。主线的版本记 0:还没保存过,第一次保存带 baseVersion=0 */
  async create(input: {
    ownerId: string;
    title: string;
    synopsis: string | null;
  }): Promise<CProjectRow> {
    return this.conn.transaction(async (tx) => {
      const [row] = await tx
        .insert(cProjects)
        .values({
          ownerId: input.ownerId,
          title: input.title,
          synopsis: input.synopsis,
        })
        .returning();
      await tx.insert(cStoryboardMaps).values({ projectId: row!.id, storylineSlug: "main", title: "主线", doc: blankGraph(), version: 0 });
      return row!;
    });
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
      selection: unknown;
      coverAssetId: string | null;
      titleImageAssetId: string | null;
      titleVideoAssetId: string | null;
      titleMusicAssetId: string | null;
      allowRemix: boolean;
      theme: unknown;
      gallery: unknown;
      codexLabels: unknown;
      narratorVoice: string | null;
      chapters: unknown;
      languages: unknown;
      genDefaults: unknown;
    }>,
    baseRevision?: number,
  ): Promise<CProjectRow | undefined> {
    const [row] = await this.conn
      .update(cProjects)
      .set({ ...fields, revision: sql`${cProjects.revision} + 1`, updatedAt: new Date() })
      .where(and(eq(cProjects.id, id), baseRevision === undefined ? undefined : eq(cProjects.revision, baseRevision)))
      .returning();
    return row;
  }

  async setStatus(id: string, status: "draft" | "published" | "offline"): Promise<boolean> {
    const rows = await this.conn
      .update(cProjects)
      .set({ status, updatedAt: new Date() })
      .where(eq(cProjects.id, id))
      .returning({ id: cProjects.id });
    return rows.length > 0;
  }

  async delete(id: string): Promise<boolean> {
    const rows = await this.conn.delete(cProjects).where(eq(cProjects.id, id)).returning();
    return rows.length > 0;
  }

  // ---------- 剧情流(ADR-028):一线一行 (project_id, storyline_slug) ----------

  /** 剧情流行全量(固定顺序 storylineOrder;按 updatedAt 会随改名/保存漂移致画布跳线) */
  async listStorylineRows(projectId: string): Promise<
    { storylineSlug: string; title: string; doc: unknown; layout: unknown; backdrop: StorylineBackdropRef | null; route: unknown; routeVersion: number; version: number }[]
  > {
    return this.conn
      .select({
        storylineSlug: cStoryboardMaps.storylineSlug,
        title: cStoryboardMaps.title,
        doc: cStoryboardMaps.doc,
        layout: cStoryboardMaps.layout,
        backdrop: cStoryboardMaps.backdrop,
        route: cStoryboardMaps.route,
        routeVersion: cStoryboardMaps.routeVersion,
        version: cStoryboardMaps.version,
      })
      .from(cStoryboardMaps)
      .where(eq(cStoryboardMaps.projectId, projectId))
      .orderBy(...storylineOrder);
  }

  /** 单条剧情流行(未建返回 undefined) */
  async findStorylineRow(
    projectId: string,
    storylineSlug: string,
  ): Promise<{ doc: unknown; layout: unknown; title: string; route: unknown; routeVersion: number; version: number } | undefined> {
    const [row] = await this.conn
      .select({
        doc: cStoryboardMaps.doc,
        layout: cStoryboardMaps.layout,
        title: cStoryboardMaps.title,
        route: cStoryboardMaps.route,
        routeVersion: cStoryboardMaps.routeVersion,
        version: cStoryboardMaps.version,
      })
      .from(cStoryboardMaps)
      .where(and(eq(cStoryboardMaps.projectId, projectId), eq(cStoryboardMaps.storylineSlug, storylineSlug)));
    return row;
  }

  /** 新建剧情流(slug 由 service 生成保证唯一) */
  async createStoryline(
    projectId: string,
    input: { slug: string; title: string; doc: unknown },
  ): Promise<void> {
    await this.conn.insert(cStoryboardMaps).values({
      projectId,
      storylineSlug: input.slug,
      title: input.title,
      doc: input.doc,
      version: 1,
    });
  }

  /** 改名、设或清除画卷背景(ADR-063 C9);只改传了的字段 */
  async updateStoryline(projectId: string, slug: string, patch: { title?: string; backdrop?: StorylineBackdropRef | null }): Promise<boolean> {
    const rows = await this.conn
      .update(cStoryboardMaps)
      .set({ ...(patch.title !== undefined ? { title: patch.title } : {}), ...(patch.backdrop !== undefined ? { backdrop: patch.backdrop } : {}), updatedAt: new Date() })
      .where(and(eq(cStoryboardMaps.projectId, projectId), eq(cStoryboardMaps.storylineSlug, slug)))
      .returning({ slug: cStoryboardMaps.storylineSlug });
    return rows.length > 0;
  }

  async deleteStoryline(projectId: string, slug: string): Promise<boolean> {
    const rows = await this.conn
      .delete(cStoryboardMaps)
      .where(and(eq(cStoryboardMaps.projectId, projectId), eq(cStoryboardMaps.storylineSlug, slug)))
      .returning({ slug: cStoryboardMaps.storylineSlug });
    return rows.length > 0;
  }

  /** 画布行全量(doc + 布局 + 乐观锁版本;未建图返回 undefined) */
  async findGraphRow(
    projectId: string,
    storylineSlug: string,
  ): Promise<{ doc: unknown; layout: unknown; route: unknown; routeVersion: number; version: number } | undefined> {
    return this.findStorylineRow(projectId, storylineSlug);
  }

  /**
   * 整图保存(乐观锁,ADR-016):baseVersion=0:行不存在 → 插入 version=1;新作品自带的主线(version=0,还没保存过)→ 更新成 1;
   * 行存在且 version 与 baseVersion 相等 → 更新并 +1;否则(过期/误判无图)返回 undefined → service 409。
   */
  async saveGraph(
    projectId: string,
    storylineSlug: string,
    doc: unknown,
    baseVersion: number,
  ): Promise<{ version: number } | undefined> {
    if (baseVersion > 0) {
      const [row] = await this.conn.update(cStoryboardMaps).set({ doc, version: sql`${cStoryboardMaps.version} + 1`, updatedAt: new Date() })
        .where(and(eq(cStoryboardMaps.projectId, projectId), eq(cStoryboardMaps.storylineSlug, storylineSlug), eq(cStoryboardMaps.version, baseVersion))).returning({ version: cStoryboardMaps.version });
      return row;
    }
    const [row] = await this.conn
      .insert(cStoryboardMaps)
      .values({ projectId, storylineSlug, title: "主线", doc, version: 1 })
      .onConflictDoUpdate({
        target: [cStoryboardMaps.projectId, cStoryboardMaps.storylineSlug],
        set: { doc, version: sql`${cStoryboardMaps.version} + 1`, updatedAt: new Date() },
        setWhere: and(
          eq(cStoryboardMaps.projectId, projectId),
          eq(cStoryboardMaps.storylineSlug, storylineSlug),
          eq(cStoryboardMaps.version, baseVersion),
        ),
      })
      .returning({ version: cStoryboardMaps.version });
    return row;
  }

  /** 章节路线保存(ADR-097):自己的乐观锁 route_version,不动画布的 version;版本对不上或线不存在返回 undefined */
  async saveRoute(projectId: string, storylineSlug: string, route: unknown, baseVersion: number): Promise<{ routeVersion: number } | undefined> {
    const [row] = await this.conn
      .update(cStoryboardMaps)
      .set({ route, routeVersion: sql`${cStoryboardMaps.routeVersion} + 1`, updatedAt: new Date() })
      .where(and(eq(cStoryboardMaps.projectId, projectId), eq(cStoryboardMaps.storylineSlug, storylineSlug), eq(cStoryboardMaps.routeVersion, baseVersion)))
      .returning({ routeVersion: cStoryboardMaps.routeVersion });
    return row;
  }

  /** 布局保存(视图态;不动 version 以免干扰结构乐观锁)。行不存在 → false(尚未建图)。 */
  async saveLayout(projectId: string, storylineSlug: string, layout: unknown): Promise<boolean> {
    const rows = await this.conn
      .update(cStoryboardMaps)
      .set({ layout, updatedAt: new Date() })
      .where(and(eq(cStoryboardMaps.projectId, projectId), eq(cStoryboardMaps.storylineSlug, storylineSlug)))
      .returning({ projectId: cStoryboardMaps.projectId });
    return rows.length > 0;
  }

  /**
   * 追加一条编辑历史(append-only)。doc 统一为 { graph } 包装(按线记录,ADR-028);
   * by = "assistant":这是小秘书改这条线之前留的(ADR-088,记在 doc 里,不加新的 source 取值)
   */
  async appendHistory(
    projectId: string,
    storylineSlug: string,
    graph: unknown,
    input: { source: "autosave" | "manual" | "restore"; createdBy: string; by?: "assistant" },
  ): Promise<void> {
    await this.conn.insert(cProjectHistory).values({
      projectId,
      storylineSlug,
      doc: { graph, ...(input.by ? { by: input.by } : {}) },
      source: input.source,
      createdBy: input.createdBy,
    });
  }

  /** 历史列表(新→旧;截断 50 条;doc 里的图快照 + 时间/来源) */
  async listHistory(
    projectId: string,
    storylineSlug: string,
  ): Promise<{ id: string; graph: unknown; source: string; by: "assistant" | null; createdAt: Date }[]> {
    const rows = await this.conn
      .select({
        id: cProjectHistory.id,
        doc: cProjectHistory.doc,
        source: cProjectHistory.source,
        createdAt: cProjectHistory.createdAt,
      })
      .from(cProjectHistory)
      .where(and(eq(cProjectHistory.projectId, projectId), eq(cProjectHistory.storylineSlug, storylineSlug)))
      .orderBy(desc(cProjectHistory.createdAt))
      .limit(50);
    return rows.map((r) => ({
      id: r.id,
      graph: (r.doc as { graph?: unknown }).graph ?? null,
      source: r.source,
      by: (r.doc as { by?: unknown }).by === "assistant" ? "assistant" as const : null,
      createdAt: r.createdAt,
    }));
  }

  /** 单条历史(恢复用;归属由 projectId 联合过滤) */
  async findHistoryRow(projectId: string, historyId: string): Promise<{ doc: unknown } | undefined> {
    const [row] = await this.conn
      .select({ doc: cProjectHistory.doc })
      .from(cProjectHistory)
      .where(and(eq(cProjectHistory.projectId, projectId), eq(cProjectHistory.id, historyId)));
    return row;
  }

  // ---------- 发布版本(ADR-028:c_project_versions append-only) ----------

  async maxVersion(projectId: string): Promise<number> {
    const [row] = await this.conn
      .select({ max: sql<number>`coalesce(max(${cProjectVersions.version}), 0)::int` })
      .from(cProjectVersions)
      .where(eq(cProjectVersions.projectId, projectId));
    return row?.max ?? 0;
  }

  async insertVersion(
    projectId: string,
    input: { version: number; bundle: unknown; changelog: string | null; publishedBy: string; sourceSnapshot?: PublicationSource; fileManifest?: FileManifestEntry[]; requestKey?: string },
  ): Promise<{ version: number; publishedAt: Date }> {
    const [row] = await this.conn
      .insert(cProjectVersions)
      .values({
        projectId,
        version: input.version,
        bundle: input.bundle,
        changelog: input.changelog,
        publishedBy: input.publishedBy,
        sourceSnapshot: input.sourceSnapshot, fileManifest: input.fileManifest, requestKey: input.requestKey,
      })
      .returning({ version: cProjectVersions.version, publishedAt: cProjectVersions.publishedAt });
    return row!;
  }

  async findVersion(
    projectId: string,
    version: number,
  ): Promise<{ bundle: unknown; publishedAt: Date } | undefined> {
    const [row] = await this.conn
      .select({ bundle: cProjectVersions.bundle, publishedAt: cProjectVersions.publishedAt })
      .from(cProjectVersions)
      .where(and(eq(cProjectVersions.projectId, projectId), eq(cProjectVersions.version, version)));
    return row;
  }

  /** 项目首个场景实体 slug(快速建分镜的场景引用;无 → undefined) */
  async findFirstScene(projectId: string): Promise<string | undefined> {
    const [row] = await this.conn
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
    await this.conn.insert(cCodexEntities).values({
      projectId,
      type: input.type,
      slug: input.slug,
      name: input.name,
      doc: input.doc,
    });
  }

  async findShotRow(projectId: string, slug: string) {
    return (await this.conn.select().from(cShots).where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug))))[0];
  }
  /** 单分镜 doc(编辑用;不存在返回 undefined) */
  async findShotDoc(projectId: string, slug: string): Promise<unknown | undefined> {
    const [row] = await this.conn
      .select({ doc: cShots.doc, revision: cShots.revision })
      .from(cShots)
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug)));
    return row?.doc;
  }

  /** 删掉的章节(ADR-064 D5):归它们的分镜去掉 chapter(变成未分章),分镜 revision +1;返回受影响的分镜数 */
  async clearShotChapters(projectId: string, chapterIds: string[]): Promise<number> {
    if (chapterIds.length === 0) return 0;
    const rows = await this.conn
      .update(cShots)
      .set({ doc: sql`${cShots.doc} - 'chapter'`, revision: sql`${cShots.revision} + 1`, updatedAt: new Date() })
      .where(and(eq(cShots.projectId, projectId), inArray(sql`${cShots.doc} ->> 'chapter'`, chapterIds)))
      .returning({ slug: cShots.slug });
    return rows.length;
  }

  /** 建分镜(slug = Shot.id;title 冗余列 + doc 事实源) */
  async createShot(
    projectId: string,
    input: { slug: string; title: string | null; doc: unknown; board?: unknown },
  ): Promise<void> {
    await this.conn.insert(cShots).values({
      projectId,
      slug: input.slug,
      title: input.title,
      doc: input.doc,
      ...(input.board !== undefined ? { board: input.board } : {}),
    });
  }

  /**
   * 删一条分镜行(只有撤销小秘书新建的分镜用,ADR-088;调用方已经锁住这一行并核对过内容)。
   * 版本号对不上返回 false。恢复点和保存批次按分镜 id 记,留着到期清理。
   */
  async deleteShot(projectId: string, slug: string, revision: number): Promise<boolean> {
    const rows = await this.conn
      .delete(cShots)
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug), eq(cShots.revision, revision)))
      .returning({ slug: cShots.slug });
    return rows.length > 0;
  }

  /** 分镜原始行(轻表层之上带 doc;service 层负责旧结构懒迁移后组意图) */
  /**
   * 锁住一条分镜行再读(操作服务、恢复到恢复点用;必须在事务里)。
   * idle = 距离上一次改动已经超过 30 分钟(按数据库时间算),这一次有改动时先留一个恢复点。
   */
  async lockShotRow(projectId: string, slug: string): Promise<{ doc: unknown; board: unknown; revision: number; idle: boolean } | undefined> {
    if (!this.inTransaction) throw new Error("lockShotRow 必须在事务里调用");
    const [row] = await this.conn
      .select({ doc: cShots.doc, board: cShots.board, revision: cShots.revision, idle: sql<boolean>`${cShots.updatedAt} < now() - interval '30 minutes'` })
      .from(cShots)
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug)))
      .for("update");
    return row;
  }

  /** 写回整镜内容(剧本和画布板),版本号加一(调用方已经锁住这一行并核对过版本号);返回新的版本号 */
  async writeShotContent(projectId: string, slug: string, content: { shot: { title?: string }; board: unknown }, revision: number): Promise<number> {
    const [row] = await this.conn
      .update(cShots)
      .set({ title: content.shot.title ?? null, doc: content.shot, board: content.board, revision: sql`${cShots.revision} + 1`, updatedAt: new Date() })
      .where(and(eq(cShots.projectId, projectId), eq(cShots.slug, slug), eq(cShots.revision, revision)))
      .returning({ revision: cShots.revision });
    if (!row) throw new Error(`分镜 ${slug} 的版本号在锁住之后变了`);
    return row.revision;
  }

  /** 保存批次(批次号防重复):没有返回 undefined */
  async findOpBatch(projectId: string, batchId: string): Promise<{ shotSlug: string; outcomes: unknown } | undefined> {
    const [row] = await this.conn
      .select({ shotSlug: cShotOpBatches.shotSlug, outcomes: cShotOpBatches.outcomes })
      .from(cShotOpBatches)
      .where(and(eq(cShotOpBatches.projectId, projectId), eq(cShotOpBatches.batchId, batchId)));
    return row;
  }

  /** 记下一批的结果,顺手清掉同一分镜一天以前的批次 */
  async insertOpBatch(projectId: string, slug: string, batchId: string, userId: string, outcomes: unknown): Promise<void> {
    await this.conn
      .delete(cShotOpBatches)
      .where(and(eq(cShotOpBatches.projectId, projectId), eq(cShotOpBatches.shotSlug, slug), sql`${cShotOpBatches.createdAt} < now() - interval '1 day'`));
    await this.conn.insert(cShotOpBatches).values({ projectId, shotSlug: slug, batchId, userId, outcomes });
  }

  /** 留一个恢复点,顺手清掉这部作品 30 天以前的恢复点 */
  async insertRestorePoint(
    projectId: string,
    slug: string,
    input: { revision: number; content: unknown; board: unknown; reason: string; userId: string | null },
  ): Promise<void> {
    await this.conn
      .delete(cShotRestorePoints)
      .where(and(eq(cShotRestorePoints.projectId, projectId), sql`${cShotRestorePoints.createdAt} < now() - interval '30 days'`));
    await this.conn.insert(cShotRestorePoints).values({
      projectId,
      shotSlug: slug,
      revision: input.revision,
      content: input.content,
      board: input.board,
      reason: input.reason,
      createdBy: input.userId,
    });
  }

  /** 一个分镜保留期内的恢复点,新的在前(列表只要标题和拍数、句数,不取整份内容) */
  async listRestorePoints(projectId: string, slug: string) {
    const c = cShotRestorePoints.content;
    return this.conn
      .select({
        id: cShotRestorePoints.id,
        revision: cShotRestorePoints.revision,
        reason: cShotRestorePoints.reason,
        createdAt: cShotRestorePoints.createdAt,
        title: sql<string | null>`${c} ->> 'title'`,
        beats: sql<number>`coalesce(jsonb_array_length(${c} -> 'beats'), 0)::int`,
        lines: sql<number>`coalesce((select sum(jsonb_array_length(b -> 'dialogue')) from jsonb_array_elements(${c} -> 'beats') as b), 0)::int`,
      })
      .from(cShotRestorePoints)
      .where(and(eq(cShotRestorePoints.projectId, projectId), eq(cShotRestorePoints.shotSlug, slug), sql`${cShotRestorePoints.createdAt} >= now() - interval '30 days'`))
      .orderBy(desc(cShotRestorePoints.createdAt), desc(cShotRestorePoints.id))
      .limit(200);
  }

  async findRestorePoint(projectId: string, slug: string, pointId: string) {
    const [row] = await this.conn
      .select({ id: cShotRestorePoints.id, revision: cShotRestorePoints.revision, content: cShotRestorePoints.content, board: cShotRestorePoints.board, reason: cShotRestorePoints.reason, createdAt: cShotRestorePoints.createdAt })
      .from(cShotRestorePoints)
      .where(and(eq(cShotRestorePoints.projectId, projectId), eq(cShotRestorePoints.shotSlug, slug), eq(cShotRestorePoints.id, pointId), sql`${cShotRestorePoints.createdAt} >= now() - interval '30 days'`));
    return row;
  }

  async listShotRows(projectId: string): Promise<{ id: string; title: string | null; doc: unknown; board: unknown; revision: number }[]> {
    const rows = await this.conn
      .select({ id: cShots.slug, title: cShots.title, doc: cShots.doc, board: cShots.board, revision: cShots.revision })
      .from(cShots)
      .where(eq(cShots.projectId, projectId))
      .orderBy(cShots.createdAt);
    return rows;
  }

  /** 译文行(ADR-074);langs 缺省 = 全部语言 */
  async listLocalizations(projectId: string, langs?: string[]): Promise<LocalizationRow[]> {
    if (langs && langs.length === 0) return [];
    return this.conn
      .select()
      .from(cLocalizations)
      .where(and(eq(cLocalizations.projectId, projectId), langs ? inArray(cLocalizations.lang, langs) : undefined))
      .orderBy(asc(cLocalizations.lang), asc(cLocalizations.key));
  }

  /** 按条目合并写入一种语言的译文:upserts 写入或覆盖,removes 删掉;返回实际删掉的条数 */
  async saveLocalizations(
    projectId: string,
    lang: string,
    upserts: Array<Pick<LocalizationRow, "key" | "kind" | "value" | "source" | "speech" | "origin" | "reviewed"> & { voice?: unknown }>,
    removes: string[],
    userId: string | null,
  ): Promise<number> {
    const now = new Date();
    for (let i = 0; i < upserts.length; i += 500) {
      const chunk = upserts.slice(i, i + 500);
      await this.conn
        .insert(cLocalizations)
        .values(chunk.map((u) => ({ ...u, projectId, lang, updatedBy: userId, updatedAt: now })))
        .onConflictDoUpdate({
          target: [cLocalizations.projectId, cLocalizations.lang, cLocalizations.key],
          set: {
            kind: sql`excluded.kind`,
            value: sql`excluded.value`,
            source: sql`excluded.source`,
            speech: sql`excluded.speech`,
            origin: sql`excluded.origin`,
            reviewed: sql`excluded.reviewed`,
            // 配音另由生成写入;只有调用方带上配音时才覆盖(挪了位置的句子把配音带到新位置)
            voice: sql`coalesce(excluded.voice, ${cLocalizations.voice})`,
            updatedBy: sql`excluded.updated_by`,
            updatedAt: now,
          },
        });
    }
    if (!removes.length) return 0;
    const gone = await this.conn
      .delete(cLocalizations)
      .where(and(eq(cLocalizations.projectId, projectId), eq(cLocalizations.lang, lang), inArray(cLocalizations.key, removes)))
      .returning({ id: cLocalizations.id });
    return gone.length;
  }

  /** 设定集实体卡行(设定集画布;profile/媒体从 doc 提取) */
  async listCodex(projectId: string) {
    const rows = await this.conn
      .select({ slug: cCodexEntities.slug, type: cCodexEntities.type, name: cCodexEntities.name, doc: cCodexEntities.doc, revision: cCodexEntities.revision })
      .from(cCodexEntities)
      .where(eq(cCodexEntities.projectId, projectId))
      // 新建作品时一次建好的几个时间相同,再按标识排,改过之后顺序也不变
      .orderBy(cCodexEntities.createdAt, sql`length(${cCodexEntities.slug})`, cCodexEntities.slug);
    return rows;
  }

  async findCodexRow(projectId: string, slug: string) {
    const [row] = await this.conn
      .select({ slug: cCodexEntities.slug, type: cCodexEntities.type, name: cCodexEntities.name, doc: cCodexEntities.doc, revision: cCodexEntities.revision })
      .from(cCodexEntities)
      .where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, slug)));
    return row;
  }

  async createCodex(
    projectId: string,
    input: { slug: string; type: "character" | "scene" | "item" | "custom"; name: string; doc: unknown },
  ): Promise<void> {
    await this.conn.insert(cCodexEntities).values({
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
    baseRevision: number,
  ): Promise<{ revision: number } | undefined> {
    const res = await this.conn
      .update(cCodexEntities)
      .set({ name: input.name, doc: input.doc, revision: sql`${cCodexEntities.revision} + 1`, updatedAt: new Date() })
      .where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, slug), eq(cCodexEntities.revision, baseRevision)))
      .returning({ revision: cCodexEntities.revision });
    return res[0];
  }

  /** 条目要删了:它在素材库里的目录改用它的名字(同名的目录已经有了就带上标识) */
  async nameEntityFolder(projectId: string, slug: string, name: string): Promise<void> {
    const [folder] = await this.conn.select({ id: cAssetFolders.id, parentId: cAssetFolders.parentId }).from(cAssetFolders)
      .where(and(eq(cAssetFolders.projectId, projectId), eq(cAssetFolders.kind, "system"), eq(cAssetFolders.entitySlug, slug)));
    if (!folder) return;
    const [taken] = await this.conn.select({ id: cAssetFolders.id }).from(cAssetFolders)
      .where(and(eq(cAssetFolders.projectId, projectId), folder.parentId ? eq(cAssetFolders.parentId, folder.parentId) : isNull(cAssetFolders.parentId), eq(cAssetFolders.name, name)));
    await this.conn.update(cAssetFolders).set({ name: taken ? `${name} ${slug}` : name, updatedAt: new Date() }).where(eq(cAssetFolders.id, folder.id));
  }

  /** 删实体卡(调用方已核对没有地方用着它,或者小秘书撤销「新建条目」时内容没被改过) */
  async deleteCodex(projectId: string, slug: string): Promise<boolean> {
    const rows = await this.conn
      .delete(cCodexEntities)
      .where(and(eq(cCodexEntities.projectId, projectId), eq(cCodexEntities.slug, slug)))
      .returning({ slug: cCodexEntities.slug });
    return rows.length > 0;
  }
}

/** 行 → 契约视图(时间戳 ISO 化;camelCase 已对齐;coverUrl 默认 null,service 列表/详情按需解析覆盖) */
function toProjectSummary(row: CProjectRow): ProjectSummary {
  return {
    id: row.id,
    title: row.title,
    revision: row.revision,
    synopsis: row.synopsis,
    status: row.status,
    visibility: row.visibility,
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    coverUrl: null,
    allowRemix: row.allowRemix,
    remixSource: (row.remixSource as ProjectSummary["remixSource"]) ?? null,
  };
}

function toProjectDetail(row: CProjectRow): ProjectDetail {
  return {
    ...toProjectSummary(row),
    premise: row.premise,
    stylePrompt: row.stylePrompt,
    variables: (row.variables as ProjectDetail["variables"]) ?? [],
    coverAssetId: row.coverAssetId ?? null,
    titleImageAssetId: row.titleImageAssetId ?? null,
    titleImageUrl: null,
    titleVideoAssetId: row.titleVideoAssetId ?? null,
    titleVideoUrl: null,
    titleMusicAssetId: row.titleMusicAssetId ?? null,
    titleMusicUrl: null,
    // 读出也归一:旧数据、枚举演进后的未知值都回落默认(ADR-053)
    theme: row.theme ? normalizeTheme(row.theme) : null,
    gallery: normalizeGallery(row.gallery),
    codexLabels: normalizeCodexLabels(row.codexLabels),
    narratorVoice: row.narratorVoice ?? null,
    chapters: readChapters(row.chapters),
    languages: readLanguages(row.languages),
    genDefaults: readGenDefaults(row.genDefaults),
    publishedVersion: row.publishedVersion,
  };
}
