import { and, desc, eq, inArray } from "drizzle-orm";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { cAssets, cCodexEntities, cExportJobs, cProjects, cProjectVersions, cShots, cStoryboardMaps, users } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { storage } from "../../infra/storage";
import type { RemixSource, WorkDownload, WorksDetail, WorksListItem } from "@actiwave/api";
import type { PlayBundle } from "@actiwave/runtime-core";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { ProjectsRepository } from "../projects/projects.repository";

/**
 * 消费域服务(ADR-028):/api/works* 匿名查询。
 * 状态语义:offline 一律 404;unlisted 直链可玩(不进列表);private 一律 404。
 * 发布/下线写路径在 ProjectsService(同 controller,避免模块循环依赖)。
 * 「我要改编」(2026-09-11):POST works/:id/remix 在此域(消费语义),复制语义如下。
 */
@Injectable()
export class WorksService {
  constructor(private readonly repo: ProjectsRepository) {}

  // ---------- 消费端(/api/works*) ----------

  /** 公开作品列表(published+public;不透明游标=偏移量 base36;authorId 过滤=创作者主页) */
  async listWorks(query: { cursor?: string; limit: number; authorId?: string }): Promise<{ items: WorksListItem[]; nextCursor: string | null }> {
    const offset = query.cursor ? Number.parseInt(query.cursor, 36) : 0;
    if (!Number.isFinite(offset) || offset < 0) throw new BadRequestException("游标不合法");
    const rows = await db
      .select({
        id: cProjects.id,
        title: cProjects.title,
        synopsis: cProjects.synopsis,
        coverAssetId: cProjects.coverAssetId,
        premise: cProjects.premise,
        ownerId: cProjects.ownerId,
        authorNickname: users.nickname,
        allowRemix: cProjects.allowRemix,
        remixSource: cProjects.remixSource,
      })
      .from(cProjects)
      .innerJoin(users, eq(users.id, cProjects.ownerId))
      .where(
        and(
          eq(cProjects.status, "published"),
          eq(cProjects.visibility, "public"),
          ...(query.authorId ? [eq(cProjects.ownerId, query.authorId)] : []),
        ),
      )
      .orderBy(desc(cProjects.updatedAt))
      .limit(query.limit + 1)
      .offset(offset);

    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    if (page.length === 0) return { items: [], nextCursor: null };

    // 版本摘要(最新版本号+发布时间)与封面 URL:按本页项目批量补
    const versions = await db
      .select({ projectId: cProjectVersions.projectId, version: cProjectVersions.version, publishedAt: cProjectVersions.publishedAt })
      .from(cProjectVersions)
      .where(inArray(cProjectVersions.projectId, page.map((r) => r.id)));
    const latestByProject = new Map<string, { version: number; publishedAt: Date }>();
    for (const v of versions) {
      const cur = latestByProject.get(v.projectId);
      if (!cur || v.version > cur.version) latestByProject.set(v.projectId, { version: v.version, publishedAt: v.publishedAt });
    }
    const coverUrlOf = await this.resolveCovers(page.map((r) => ({ id: r.id, coverAssetId: r.coverAssetId })));
    const downloadsOf = await this.resolveDownloads(page.map((r) => r.id));

    const items: WorksListItem[] = page.map((r) => {
      const latest = latestByProject.get(r.id);
      return {
        id: r.id,
        title: r.title,
        synopsis: r.synopsis,
        coverUrl: coverUrlOf.get(r.id) ?? null,
        author: { id: r.ownerId, nickname: r.authorNickname },
        latestVersion: latest?.version ?? 0,
        publishedAt: (latest?.publishedAt ?? new Date(0)).toISOString(),
        downloads: downloadsOf.get(r.id) ?? [],
        remixable: r.allowRemix,
        remixSource: (r.remixSource as RemixSource | null) ?? null,
      };
    });
    return { items, nextCursor: hasMore ? (offset + query.limit).toString(36) : null };
  }

  /** 作品详情(未发布/offline/private 404;unlisted 直链可访问) */
  async workDetail(id: string): Promise<WorksDetail> {
    const [row] = await db
      .select({
        id: cProjects.id,
        title: cProjects.title,
        synopsis: cProjects.synopsis,
        coverAssetId: cProjects.coverAssetId,
        premise: cProjects.premise,
        ownerId: cProjects.ownerId,
        authorNickname: users.nickname,
        status: cProjects.status,
        visibility: cProjects.visibility,
        allowRemix: cProjects.allowRemix,
        remixSource: cProjects.remixSource,
      })
      .from(cProjects)
      .innerJoin(users, eq(users.id, cProjects.ownerId))
      .where(eq(cProjects.id, id));
    if (!row || row.status !== "published" || row.visibility === "private") {
      throw new NotFoundException("作品不存在或未公开");
    }
    const version = await this.repo.maxVersion(id);
    const [publishedAt] = version > 0
      ? (await db.select({ publishedAt: cProjectVersions.publishedAt }).from(cProjectVersions).where(and(eq(cProjectVersions.projectId, id), eq(cProjectVersions.version, version))))
      : [];
    const coverUrlOf = await this.resolveCovers([{ id: row.id, coverAssetId: row.coverAssetId }]);
    const downloadsOf = await this.resolveDownloads([row.id]);
    return {
      id: row.id,
      title: row.title,
      synopsis: row.synopsis,
      coverUrl: coverUrlOf.get(row.id) ?? null,
      author: { id: row.ownerId, nickname: row.authorNickname },
      latestVersion: version,
      publishedAt: (publishedAt?.publishedAt ?? new Date(0)).toISOString(),
      premise: row.premise,
      downloads: downloadsOf.get(row.id) ?? [],
      remixable: row.allowRemix,
      remixSource: (row.remixSource as RemixSource | null) ?? null,
    };
  }

  /** 播放数据(发布快照;version="latest" 或具体版本号)。信封带版本号供存档隔离。 */
  async workBundle(id: string, version: string): Promise<{ version: number; bundle: PlayBundle }> {
    const [row] = await db
      .select({ status: cProjects.status, visibility: cProjects.visibility })
      .from(cProjects)
      .where(eq(cProjects.id, id));
    if (!row || row.status !== "published" || row.visibility === "private") {
      throw new NotFoundException("作品不存在或未公开");
    }
    const v = version === "latest" ? await this.repo.maxVersion(id) : Number.parseInt(version, 10);
    if (!Number.isFinite(v) || v < 1) throw new NotFoundException("版本不存在");
    const found = await this.repo.findVersion(id, v);
    if (!found) throw new NotFoundException("版本不存在");
    return { version: v, bundle: found.bundle as PlayBundle };
  }

  /**
   * 「我要改编」:复制公开作品到调用者作品库(2026-09-11)。
   * 前置:published+public+allowRemix(消费域语义;未开放=403)。
   * 复制范围:c_projects 行(重置 draft/private/allowRemix=false)+ 三张内容表(实体/分镜/分支图)
   * + ready 资产行(共享引用源文件,storageKey 原样;源作品删除后改编作品资产失效,已知权衡);
   * 版本表从空开始(首次发布=v1)。remixSource 快照落库,改编品封面角标持久可示。
   */
  async remix(workId: string, user: AuthUser): Promise<{ projectId: string }> {
    // 源作品与作者(join users:昵称进快照展示,ownerId 供 @作者 链接)
    const [src] = await db
      .select({
        id: cProjects.id,
        title: cProjects.title,
        synopsis: cProjects.synopsis,
        coverAssetId: cProjects.coverAssetId,
        premise: cProjects.premise,
        stylePrompt: cProjects.stylePrompt,
        styleRefAssetId: cProjects.styleRefAssetId,
        genResolution: cProjects.genResolution,
        genMaxShotMs: cProjects.genMaxShotMs,
        genModel: cProjects.genModel,
        variables: cProjects.variables,
        selection: cProjects.selection,
        status: cProjects.status,
        visibility: cProjects.visibility,
        allowRemix: cProjects.allowRemix,
        ownerId: cProjects.ownerId,
        authorNickname: users.nickname,
      })
      .from(cProjects)
      .innerJoin(users, eq(users.id, cProjects.ownerId))
      .where(eq(cProjects.id, workId));
    if (!src || src.status !== "published" || src.visibility !== "public") {
      throw new NotFoundException("作品不存在或未公开");
    }
    if (!src.allowRemix) throw new ForbiddenException("作者未开放改编");

    const remixSource: RemixSource = {
      projectId: src.id,
      title: src.title,
      authorNickname: src.authorNickname,
      authorId: src.ownerId,
    };

    // 源内容(实体卡 / 分镜 / 分支图)与 ready 资产行:全部在同一事务内拷入新项目
    return await db.transaction(async (tx) => {
      const [newProject] = await tx
        .insert(cProjects)
        .values({
          ownerId: user.id,
          title: src.title,
          synopsis: src.synopsis,
          premise: src.premise,
          stylePrompt: src.stylePrompt,
          variables: src.variables,
          selection: src.selection,
          genResolution: src.genResolution,
          genMaxShotMs: src.genMaxShotMs,
          genModel: src.genModel,
          // status=draft / visibility=private / allowRemix=false 走列默认
          remixSource,
        })
        .returning({ id: cProjects.id });
      const projectId = newProject!.id;

      // 资产共享引用拷贝(ready;pending/generating/failed 不拷):新 id + 新项目,storageKey 原样
      const srcAssets = await tx
        .select()
        .from(cAssets)
        .where(and(eq(cAssets.projectId, src.id), eq(cAssets.status, "ready")));
      const oldToNew = new Map<string, string>(); // 旧 assetId → 新 assetId(引用 remap 用)
      for (const a of srcAssets) {
        const { id: _oldId, projectId: _oldPid, createdBy: _oldBy, folderId: _oldFolder, createdAt: _c, updatedAt: _u, ...rest } = a;
        const [row] = await tx
          .insert(cAssets)
          .values({ ...rest, projectId, folderId: null, createdBy: user.id })
          .returning({ id: cAssets.id });
        oldToNew.set(a.id, row!.id);
      }
      const remap = (oldId: string | null | undefined): string | null => (oldId ? (oldToNew.get(oldId) ?? null) : null);

      // 实体卡(doc 深拷:visual.slots[].asset.assetId remap;源槽位资产未拷则置占位,保持 EntityCard schema 合法)
      const srcCodex = await tx.select().from(cCodexEntities).where(eq(cCodexEntities.projectId, src.id));
      for (const e of srcCodex) {
        const doc = structuredClone(e.doc) as {
          visual?: { slots?: Array<{ asset?: { assetId?: string } }> };
          [k: string]: unknown;
        };
        if (doc.visual?.slots) {
          for (const slot of doc.visual.slots) {
            if (slot.asset?.assetId) {
              slot.asset.assetId = oldToNew.get(slot.asset.assetId) ?? "__remix_pending__"; // 占位:槽位留存待重新生成
            }
          }
        }
        await tx.insert(cCodexEntities).values({ projectId, type: e.type, slug: e.slug, name: e.name, doc });
      }

      // 分镜(doc 深拷:bgm.asset.assetId remap;beats/choices/effects 原样)
      const srcShots = await tx.select().from(cShots).where(eq(cShots.projectId, src.id));
      for (const s of srcShots) {
        const doc = structuredClone(s.doc) as { bgm?: { asset?: { assetId?: string } }; [k: string]: unknown };
        if (doc.bgm?.asset?.assetId) {
          const mapped = oldToNew.get(doc.bgm.asset.assetId);
          if (mapped) doc.bgm.asset.assetId = mapped;
          else delete doc.bgm.asset;
        }
        await tx.insert(cShots).values({ projectId, slug: s.slug, title: s.title, doc });
      }

      // 分支图(一线一行;doc/layout 原样)
      const srcGraphs = await tx.select().from(cStoryboardMaps).where(eq(cStoryboardMaps.projectId, src.id));
      for (const g of srcGraphs) {
        await tx.insert(cStoryboardMaps).values({
          projectId,
          storylineSlug: g.storylineSlug,
          title: g.title,
          doc: structuredClone(g.doc),
          layout: g.layout ? structuredClone(g.layout) : null,
        });
      }

      // 封面 remap(源封面资产已拷则指向新行,否则清空)
      const newCoverId = remap(src.coverAssetId);
      if (newCoverId !== src.coverAssetId) {
        await tx.update(cProjects).set({ coverAssetId: newCoverId }).where(eq(cProjects.id, projectId));
      }

      return { projectId };
    });
  }

  /** 批量解析封面 URL(封面=单文件资产;缺失返回缺项) */
  private async resolveCovers(items: Array<{ id: string; coverAssetId: string | null }>): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const withCover = items.filter((x) => x.coverAssetId);
    if (withCover.length === 0) return out;
    const assets = await db
      .select({ id: cAssets.id, storageKey: cAssets.storageKey, provenance: cAssets.provenance })
      .from(cAssets)
      .where(inArray(cAssets.id, withCover.map((x) => x.coverAssetId!)));
    const urlByAsset = new Map<string, string>();
    for (const a of assets) {
      if (!a.storageKey) continue;
      const files = (a.provenance as { items?: { slot: string; ext?: string }[] } | null)?.items;
      if (Array.isArray(files) && files.length > 0 && files[0]?.ext) {
        urlByAsset.set(a.id, storage.publicUrl(`${a.storageKey}/${files[0].slot}.${files[0].ext}`));
      } else {
        urlByAsset.set(a.id, storage.publicUrl(a.storageKey));
      }
    }
    for (const x of withCover) {
      const url = x.coverAssetId ? urlByAsset.get(x.coverAssetId) : undefined;
      if (url) out.set(x.id, url);
    }
    return out;
  }

  /** 批量解析可下载产物(每个 projectId+target 取最新 done 导出;下载弹层按平台点亮) */
  private async resolveDownloads(projectIds: string[]): Promise<Map<string, WorkDownload[]>> {
    const out = new Map<string, WorkDownload[]>();
    if (projectIds.length === 0) return out;
    const rows = await db
      .select({
        projectId: cExportJobs.projectId,
        target: cExportJobs.target,
        version: cExportJobs.version,
        storageKey: cExportJobs.storageKey,
        totalBytes: cExportJobs.totalBytes,
        createdAt: cExportJobs.createdAt,
      })
      .from(cExportJobs)
      .where(and(inArray(cExportJobs.projectId, projectIds), eq(cExportJobs.status, "done")));
    // 同 target 多版本(或重复导出)取最新:version 大者优先,再比 createdAt
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const key = `${r.projectId}:${r.target}`;
      const cur = latest.get(key);
      if (!cur || r.version > cur.version || (r.version === cur.version && r.createdAt > cur.createdAt)) {
        latest.set(key, r);
      }
    }
    for (const r of latest.values()) {
      if (!r.storageKey) continue; // done 态必有 storageKey,防御性跳过
      const list = out.get(r.projectId) ?? [];
      list.push({ target: r.target, url: storage.publicUrl(r.storageKey), sizeBytes: r.totalBytes, version: r.version });
      out.set(r.projectId, list);
    }
    return out;
  }
}
