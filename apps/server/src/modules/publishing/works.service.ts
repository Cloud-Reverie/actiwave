import { and, desc, eq, inArray } from "drizzle-orm";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { cAssets, cExportJobs, cProjects, cProjectVersions, users } from "@actiwave/db";
import { db } from "../../infra/db/client";
import { storage } from "../../infra/storage";
import type { WorkDownload, WorksDetail, WorksListItem } from "@actiwave/api";
import type { PlayBundle } from "@actiwave/runtime-core";
import { ProjectsRepository } from "../projects/projects.repository";

/**
 * 消费域服务(ADR-028):/api/works* 匿名查询。
 * 状态语义:offline 一律 404;unlisted 直链可玩(不进列表);private 一律 404。
 * 发布/下线写路径在 ProjectsService(同 controller,避免模块循环依赖)。
 */
@Injectable()
export class WorksService {
  constructor(private readonly repo: ProjectsRepository) {}

  // ---------- 消费端(/api/works*) ----------

  /** 公开作品列表(published+public;不透明游标=偏移量 base36) */
  async listWorks(query: { cursor?: string; limit: number }): Promise<{ items: WorksListItem[]; nextCursor: string | null }> {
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
      })
      .from(cProjects)
      .innerJoin(users, eq(users.id, cProjects.ownerId))
      .where(and(eq(cProjects.status, "published"), eq(cProjects.visibility, "public")))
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
