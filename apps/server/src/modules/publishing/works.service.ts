import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Project, readLanguages, remapL10nKey, validateProject } from '@actiwave/dsl';
import { newId, PUBLICATION_SOURCE_FORMAT, cAssets, cBlobs, cCodexEntities, cExportJobs, cLocalizations, cProjects, cProjectVersions, cShots, cStoryboardMaps, users } from '@actiwave/db';
import { bindAssetFile } from '@actiwave/db/files';
import { boardForCopy, parseShotDoc, splitShotDoc, withoutSourceHash } from '@actiwave/canvas-model';
import { normalizeTheme, ownTheme, themeIdFrom, type ThemeSpec } from '@actiwave/theme';
import { db } from '../../infra/db/client';
import { repeatableRead } from '../../infra/db/transactions';
import { storage } from '../../infra/storage';
import type { WorksListQuery, RemixSource, WorkDownload, WorkListingLocale, WorkManifest, WorksDetail, WorksListItem } from '@actiwave/api';
import type { FileManifestEntry } from '@actiwave/db';
import { normalizeCodexLabels, type PlayBundle } from '@actiwave/runtime-core';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { ProjectsRepository } from '../projects/projects.repository';
import { remixIdentifiers } from './remix-source';

/** 改编带上原作主题:引用预设原样保留;自有主题复制成改编作品自己的一份(新 id,ADR-061 补充六) */
function remixTheme(raw: unknown): ThemeSpec | null {
  if (raw === undefined || raw === null) return null;
  const theme = normalizeTheme(raw);
  return theme.source === 'preset' ? theme : ownTheme(theme, themeIdFrom(randomUUID()));
}
/** 发布包每种语言的叠加层(只认对象,旧包与只有原文的作品为空) */
const bundleLocales = sql`(case when jsonb_typeof(${cProjectVersions.bundle}->'locales') = 'object' then ${cProjectVersions.bundle}->'locales' else '{}'::jsonb end)`;
const localeOps = sql`(case when jsonb_typeof(l.value->'ops') = 'array' then l.value->'ops' else '[]'::jsonb end)`;
/** 作品库三项在叠加层里的路径(ADR-074 第 5 期):标题、简介、封面 */
const LISTING_PATHS = sql`('["meta","title"]'::jsonb, '["meta","synopsis"]'::jsonb, '["meta","coverUrl"]'::jsonb)`;
/** 每种语言改到这三项的那几条叠加:{ 语言: [[路径, 值] | [路径]] } */
const listingOps = sql<Record<string, unknown> | null>`(select jsonb_object_agg(l.key, (select coalesce(jsonb_agg(op), '[]'::jsonb) from jsonb_array_elements(${localeOps}) op where op->0 in ${LISTING_PATHS})) from jsonb_each(${bundleLocales}) l)`;
/** 任一语言的标题包含搜索词 */
const localizedTitleMatches = (q: string) => sql`exists (select 1 from jsonb_each(${bundleLocales}) l, jsonb_array_elements(${localeOps}) op where op->0 = '["meta","title"]'::jsonb and position(lower(${q}) in lower(op->>1)) > 0)`;

/** 叠加层里的三项 → 每种语言的作品库条目(没换的项不出现) */
export function listingLocales(raw: unknown): Record<string, WorkListingLocale> {
  const out: Record<string, WorkListingLocale> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [lang, ops] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(ops)) continue;
    const entry: WorkListingLocale = {};
    for (const op of ops) {
      if (!Array.isArray(op) || !Array.isArray(op[0])) continue;
      const field = op[0][1], value = op.length > 1 && typeof op[1] === 'string' ? op[1] : null;
      if (field === 'title') { if (value) entry.title = value; }
      else if (field === 'synopsis') entry.synopsis = value;
      else if (field === 'coverUrl') entry.coverUrl = value;
    }
    out[lang] = entry;
  }
  return out;
}
function listingLanguages(raw: unknown): WorksListItem['languages'] {
  if (!raw || typeof raw !== 'object') return null;
  const { source, available } = raw as { source?: unknown; available?: unknown };
  if (typeof source !== 'string' || !Array.isArray(available) || !available.every(a => typeof a === 'string')) return null;
  return { source, available: available as string[] };
}

const publicFields = {
  id: cProjects.id, ownerId: cProjects.ownerId, authorNickname: users.nickname, allowRemix: cProjects.allowRemix,
  status: cProjects.status, visibility: cProjects.visibility, remixSource: cProjects.remixSource,
  version: cProjectVersions.version, publishedAt: cProjectVersions.publishedAt,
  title: sql<string>`coalesce(${cProjectVersions.sourceSnapshot}->'project'->>'title', ${cProjectVersions.bundle}->'meta'->>'title', '未命名作品')`,
  synopsis: sql<string | null>`coalesce(${cProjectVersions.sourceSnapshot}->'project'->>'synopsis', ${cProjectVersions.bundle}->'meta'->>'synopsis')`,
  premise: sql<string>`coalesce(${cProjectVersions.sourceSnapshot}->'project'->>'premise', '')`,
  coverUrl: sql<string | null>`${cProjectVersions.bundle}->'meta'->>'coverUrl'`,
  hasSource: sql<boolean>`${cProjectVersions.sourceSnapshot} is not null`,
  languages: sql<unknown>`${cProjectVersions.bundle}->'languages'`,
  listingOps,
};
@Injectable()
export class WorksService {
  constructor(private readonly repo: ProjectsRepository) {}
  private publicQuery() {
    return db.select(publicFields).from(cProjects).innerJoin(users, eq(users.id, cProjects.ownerId))
      .innerJoin(cProjectVersions, and(eq(cProjectVersions.projectId, cProjects.id), eq(cProjectVersions.version, cProjects.publishedVersion)));
  }
  async listWorks(query: WorksListQuery): Promise<{ items: WorksListItem[]; nextCursor: string | null }> {
    const offset = query.cursor ? Number.parseInt(query.cursor, 36) : 0;
    if (!Number.isFinite(offset) || offset < 0) throw new BadRequestException('游标不合法');
    const rows = await this.publicQuery().where(and(eq(cProjects.status, 'published'), eq(cProjects.visibility, 'public'), query.authorId ? eq(cProjects.ownerId, query.authorId) : undefined,
      query.q ? sql`(position(lower(${query.q}) in lower(${publicFields.title})) > 0 or ${localizedTitleMatches(query.q)})` : undefined,
      query.remixable === undefined ? undefined : query.remixable ? and(eq(cProjects.allowRemix,true),sql`${cProjectVersions.sourceSnapshot} is not null`) : sql`(${cProjects.allowRemix} = false or ${cProjectVersions.sourceSnapshot} is null)`))
      .orderBy(desc(cProjectVersions.publishedAt),desc(cProjects.id)).limit(query.limit + 1).offset(offset);
    const page = rows.slice(0, query.limit), downloads = await this.resolveDownloads(page.map(r => r.id));
    return { items: page.map(r => ({ id: r.id, title: r.title, synopsis: r.synopsis, coverUrl: r.coverUrl,
      author: { id: r.ownerId, nickname: r.authorNickname }, latestVersion: r.version, publishedAt: r.publishedAt.toISOString(),
      downloads: downloads.get(r.id) ?? [], remixable: r.allowRemix && r.hasSource, remixSource: r.remixSource as RemixSource | null,
      languages: listingLanguages(r.languages), locales: listingLocales(r.listingOps) })),
      nextCursor: rows.length > query.limit ? (offset + query.limit).toString(36) : null };
  }
  async workDetail(id: string): Promise<WorksDetail> {
    const [r] = await this.publicQuery().where(eq(cProjects.id, id));
    if (!r || r.status !== 'published' || r.visibility === 'private') throw new NotFoundException('作品不存在或未公开');
    return { id: r.id, title: r.title, synopsis: r.synopsis, premise: r.premise, coverUrl: r.coverUrl,
      author: { id: r.ownerId, nickname: r.authorNickname }, latestVersion: r.version, publishedAt: r.publishedAt.toISOString(),
      downloads: (await this.resolveDownloads([id])).get(id) ?? [], remixable: r.allowRemix && r.hasSource, remixSource: r.remixSource as RemixSource | null,
      languages: listingLanguages(r.languages), locales: listingLocales(r.listingOps) };
  }
  async workBundle(id: string, version: string): Promise<{ version: number; bundle: PlayBundle }> {
    const [project] = await db.select().from(cProjects).where(eq(cProjects.id, id));
    if (!project || project.status !== 'published' || project.visibility === 'private') throw new NotFoundException('作品不存在或未公开');
    const v = version === 'latest' ? project.publishedVersion : /^[1-9]\d*$/.test(version) ? Number(version) : NaN;
    if (!Number.isSafeInteger(v) || v < 1 || v > project.publishedVersion) throw new NotFoundException('版本不存在');
    const row = await this.repo.findVersion(id, v); if (!row) throw new NotFoundException('版本不存在');
    return { version: v, bundle: row.bundle as PlayBundle };
  }
  /**
   * 作品包文件清单(ADR-049):发布时登记的 SHA-256 / 大小;旧版本无清单时按 bundle 列出文件、校验值为 null。
   * entitlement 本期恒为 full(权益协议预留位)。
   */
  async workManifest(id: string, version: string): Promise<WorkManifest> {
    const { version: v, bundle } = await this.workBundle(id, version);
    const [row] = await db.select({ fileManifest: cProjectVersions.fileManifest }).from(cProjectVersions)
      .where(and(eq(cProjectVersions.projectId, id), eq(cProjectVersions.version, v)));
    const manifest = (row?.fileManifest ?? null) as FileManifestEntry[] | null;
    const prefix = "/api/files/";
    const keys: string[] = [];
    const walk = (n: unknown): void => {
      if (typeof n === "string") { if (n.startsWith(prefix) && !keys.includes(n.slice(prefix.length))) keys.push(n.slice(prefix.length)); }
      else if (Array.isArray(n)) n.forEach(walk);
      else if (n && typeof n === "object") Object.values(n).forEach(walk);
    };
    walk(bundle);
    const byKey = new Map((manifest ?? []).map((f) => [f.storageKey, f]));
    const files = keys.map((key) => {
      const f = byKey.get(key);
      return { key, url: `${prefix}${key}`, size: f?.size ?? null, sha256: f?.sha256 ?? null };
    });
    const title = (bundle as { meta?: { title?: string } }).meta?.title ?? "";
    return { version: v, title, totalBytes: files.reduce((n, f) => n + (f.size ?? 0), 0), files, entitlement: { mode: "full" } };
  }

  async remix(workId: string, user: AuthUser, sourceVersion: number): Promise<{ projectId: string }> {
    return repeatableRead(async tx => {
      const [src] = await tx.select().from(cProjects).where(eq(cProjects.id, workId)).for('share');
      if (!src || src.status !== 'published' || src.visibility !== 'public') throw new NotFoundException('作品不存在或未公开');
      if (!src.allowRemix) throw new ForbiddenException('作者未开放改编');
      if (sourceVersion > src.publishedVersion) throw new NotFoundException('指定源版本不存在');
      const [version] = await tx.select().from(cProjectVersions).where(and(eq(cProjectVersions.projectId, workId), eq(cProjectVersions.version, sourceVersion)));
      const source = version?.sourceSnapshot;
      if (!source || source.formatVersion !== PUBLICATION_SOURCE_FORMAT || !version.fileManifest) throw new ConflictException('该版本没有可编辑源快照,作者重新发布后可改编');
      const [author] = await tx.select({ nickname: users.nickname }).from(users).where(eq(users.id, src.ownerId));
      const assets = new Map(source.assets.map(a => [a.id, newId()]));
      const transform = remixIdentifiers(source, assets), projectId = newId();
      const checkReferences = (value: unknown) => {
        if (Array.isArray(value)) value.forEach(checkReferences);
        else if (value && typeof value === 'object') for (const [key, v] of Object.entries(value)) {
          if ((key === 'assetId' || key === 'coverAssetId' || key === 'titleImageAssetId') && typeof v === 'string' && /^[a-f0-9-]{36}$/i.test(v) && !assets.has(v)) throw new ConflictException('源快照含未绑定资产');
          checkReferences(v);
        }
      };
      checkReferences(source.project); source.codex.forEach(c => checkReferences(c.doc)); source.shots.forEach(s => { checkReferences(s.doc); checkReferences(s.board); }); source.storylines.forEach(l => checkReferences(l.backdrop));
      // 分镜连画布板:id 和资产换成新作品的,去掉每拍单独选的模型和分辨率、所有提示词指纹,再整体校验一遍
      const shots = source.shots.map(s => {
        const parsed = parseShotDoc({ ...transform.rewrite(s.doc), board: transform.rewrite(s.board) });
        if (!parsed.success) throw new ConflictException(`源快照里的分镜「${s.title ?? s.slug}」读不过(${parsed.path}:${parsed.message})`);
        const { shot, board } = splitShotDoc(parsed.data);
        return { slug: s.slug, title: s.title, shot: withoutSourceHash(shot), board: boardForCopy(board) };
      });
      const project = transform.rewrite(source.project);
      const checked = Project.parse({ schemaVersion: 1, meta: { title: project.title, tags: [] }, premise: project.premise,
        style: { prompt: project.stylePrompt }, variables: project.variables, ...(project.selection ? { selection: project.selection } : {}),
        codex: source.codex.map(c => transform.rewrite(c.doc)), shots: shots.map(s => s.shot),
        storylines: source.storylines.map(l => ({ id: transform.idOf(l.slug), title: l.title, graph: transform.rewrite(l.doc) })),
        ...(project.chapters ? { chapters: project.chapters } : {}) });
      const issues = validateProject(checked);
      if (issues.length) throw new ConflictException(`源快照内容不完整: ${issues[0]!.message}`);
      await tx.insert(cProjects).values({ id: projectId, ownerId: user.id, title: `${source.project.title.slice(0,96)}·改编`, synopsis: project.synopsis,
        premise: project.premise, stylePrompt: project.stylePrompt, variables: project.variables, selection: project.selection,
        coverAssetId: project.coverAssetId, titleImageAssetId: project.titleImageAssetId ?? null, status: 'draft', visibility: 'private', allowRemix: false, theme: remixTheme(source.project.theme),
        codexLabels: normalizeCodexLabels(source.project.codexLabels),
        // 章节(ADR-064):id 与评语说话人、条件实体、卷首图与背景、配音资产都已换成新作品的
        chapters: checked.chapters ?? null,
        // 语言设置与译文(ADR-074):条目位置里的 id、译文里的 @ 引用、素材语言版本都换成新作品的
        languages: source.project.languages ? readLanguages(source.project.languages) : null,
        remixSource: { projectId: workId, sourceVersion, title: source.project.title, authorId: src.ownerId, authorNickname: author?.nickname ?? '' } });
      for (const a of source.assets) {
        const refs = source.files.filter(f => f.assetId === a.id);
        if (!refs.length) throw new ConflictException('源快照缺少资产文件引用');
        const files = refs.map(ref => { const file = version.fileManifest!.find(f => f.blobId === ref.blobId); if (!file || file.backend !== a.backend) throw new ConflictException('源快照文件清单不完整'); return { ...ref, file }; });
        const single = files.find(f => f.slot === '');
        const provenance = transform.rewrite(a.provenance ?? {});
        if (!single) provenance.items = files.map(f => ({ slot: f.slot, ext: f.file.storageKey.split('.').pop(), storageKey: f.file.storageKey }));
        await tx.insert(cAssets).values({ id: assets.get(a.id)!, projectId, kind: a.kind, source: a.source, backend: a.backend,
          displayName: a.displayName, adopted: true, status: 'ready', storageKey: single?.file.storageKey ?? `group/${assets.get(a.id)}`,
          size: single?.file.size ?? null, mime: single?.file.mime ?? null, provenance, createdBy: user.id });
        for (const ref of files) {
          const [blob] = await tx.select().from(cBlobs).where(eq(cBlobs.id, ref.blobId));
          if (!blob || blob.sha256 !== ref.file.sha256 || blob.size !== ref.file.size || blob.state !== 'ready') throw new ConflictException('源版本文件校验信息不一致或不可用');
          await bindAssetFile(tx, assets.get(a.id)!, ref.slot, ref.blobId);
        }
      }
      for (const card of source.codex) await tx.insert(cCodexEntities).values({ projectId, slug: transform.idOf(card.slug), type: card.type, name: card.name, doc: transform.rewrite(card.doc) });
      for (const shot of shots) await tx.insert(cShots).values({ projectId, slug: transform.idOf(shot.slug), title: shot.title, doc: shot.shot, board: shot.board });
      const braced = (text: string) => text.replace(/@\{([^{}\n]+)\}/g, (_m, token: string) => `@{${transform.idOf(token)}}`);
      const localized = (source.localizations ?? []).flatMap(l => {
        const key = remapL10nKey(l.key, transform.idOf, a => assets.get(a) ?? a);
        if (l.kind === 'media') {
          const variant = assets.get(l.value);
          return variant && key !== l.key ? [{ ...l, key, value: variant }] : [];
        }
        // 音色表(第 4 期):key 里的实体 id 换成新的,音色 id 不变
        if (l.kind === 'voice') return [{ ...l, key, voice: undefined }];
        // 译文的配音:音频资产换成复制出的新资产;生成时的译文同样换引用,之后照常比对
        const v = l.voice as { asset?: { assetId?: string }; text?: string } | undefined;
        const voiceAsset = v?.asset?.assetId ? assets.get(v.asset.assetId) : undefined;
        const voice = voiceAsset && typeof v?.text === 'string' ? { asset: { assetId: voiceAsset }, text: braced(transform.rewrite(v.text)) } : undefined;
        return l.kind === 'text' ? [{ ...l, key, value: braced(transform.rewrite(l.value)), source: l.source === null ? null : transform.rewrite(l.source), voice }] : [];
      });
      for (let i = 0; i < localized.length; i += 500) {
        await tx.insert(cLocalizations).values(localized.slice(i, i + 500).map(l => ({ projectId, lang: l.lang, key: l.key, kind: l.kind, value: l.value, source: l.source,
          ...(l.voice ? { voice: l.voice } : {}), speech: Boolean(l.speech), origin: l.origin, reviewed: l.reviewed, updatedBy: user.id })));
      }
      // 画卷背景(ADR-063 C9)随剧情线复制,资产 id 换成复制出的新资产
      for (const line of source.storylines) await tx.insert(cStoryboardMaps).values({ projectId, storylineSlug: transform.idOf(line.slug), title: line.title, doc: transform.rewrite(line.doc), version: 1,
        ...(line.backdrop ? { backdrop: transform.rewrite(line.backdrop) } : {}) });
      return { projectId };
    });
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
