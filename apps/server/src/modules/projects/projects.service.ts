import type { ProjectListQuery, ProjectOverview } from "@actiwave/api";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import type {
  CastSaveInput,
  GraphHistoryItem,
  GraphLayout,
  GraphSaveInput,
  ProjectCreateInput,
  ProjectDetail,
  ProjectGraph,
  ProjectSummary,
  ProjectUpdateInput,
  RouteSaveInput,
  RouteSaved,
  ShotCreateInput,
  ShotSummary,
  StorylineUpdateInput,
} from "@actiwave/api";
import { GraphLayoutSchema } from "@actiwave/api";
import type { CodexAppearances, ThemeArt, VariableUsage, VariableUsageByLine } from "@actiwave/api";
import {
  EntityCard, Graph, Project as ProjectT, Shot, withContentIds,
  cleanEntityPlayer, cleanEntityText, entityFactsLine, collectConditionVars, displayVar, extractMentions,
  blankGraph, chapterCoverageIssues, describeIssue, graphSaveIssues, playProblems, problemText, routePictures, routeProblems, storyShotOrder, validateChapters, validateProject, validateRoute, validateVariables,
  MAIN_IMAGE_SLOT_ORDER, ProjectSelection as ProjectSelectionT, boardImageRefs, wiredBoardOf, type AssetRef, type Beat, type ChapterRoute, type PlayProblem,
  CONTENT_LANGS, LANG_NAMES, langFallbacks, readLanguages, type LocalizableWork,
  ANCHOR_SLOT, codexDocForCopy, codexImageSlot, withCodexGen, withCodexImage,
} from "@actiwave/dsl";
import { l10nLangsToLoad, type L10nRow, type L10nState } from "@actiwave/assistant";
import { analyzePaths, normalizeCodexLabels, normalizeGallery, playEntityPlayer, routePlayProblems, type PlayBundle, type PlayChapter, type PlayEntity, type PlayIdle, type PlayIdleClip, type PlayShot, type PlayStoryline, type PlayVoice, type SelectCandidateView } from "@actiwave/runtime-core";
import { freezePlayerSkin, normalizeTheme, ornamentIssue, type ThemeSpec } from "@actiwave/theme";
import { bundleBeat } from "./bundle-beat";
import { parseVoiceRef } from "@actiwave/generation";
import type { BeatMedia, PlayerAsset } from "@actiwave/api";
import type {
  CodexEntityCreateInput, CodexEntityInfo, CodexEntityUpdateInput, CodexSlotSetInput, ShotDetail,
  StorylinesView, StorylineSummary, ProjectSelection,
} from "@actiwave/api";
import type { JobTransaction } from "@actiwave/db/jobs";
import { posterUrls, schedulePosters } from "../assets/video-poster";
import { scheduleSpeech, settleSpeech, speechOf } from "../assets/video-speech";
import { withLineCues } from "./line-cues";
import { assetFileRows, bindVersionFile, fileUrls, localKeyOf, hydrateAssetFiles, registerBlob } from "@actiwave/db/files";
import { buildPlayerFont } from "./player-fonts";
import { env } from "../../config";
import { cAssets, cBlobs, cProjects, cProjectVersions, PUBLICATION_SOURCE_FORMAT, type CProjectRow, type FileManifestEntry, type LocalizationRow, type PublicationSource, type StorylineBackdropRef } from "@actiwave/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { repeatableRead } from "../../infra/db/transactions";
import { storage } from "../../infra/storage";
import { packAssetManifest, packAssetUrls } from "./pack-assets";
import { ProjectsRepository } from "./projects.repository";
import { chapterImageIds, chapterVoiceIds, readChapters } from "./chapters";
import { playRoute, readRoute } from "./chapter-route";
import { buildLanguageLayers, readRowVoice, resolveMedia, workUnits, type LocalizationRowLite, type UrlSwaps } from "./localization-layers";
import { LlmService } from "../llm/llm.service";
import { latestByBeat } from "../assets/frame-wall";
import { applyShotOps, batchElsewhere, readShotContent, readShotDoc } from "./shot-ops";
import { firstImageOf, firstPortOf, jsonEqual, splitShotDoc, type OpOutcome, type ShotDoc } from "@actiwave/canvas-model";
import { imageStorageKey, imageUsable } from "../assets/usable-image";
import { codexDrawing } from "../assets/codex-images";
import type { RestorePointDetail, RestorePointList, RestorePointReason, ShotOpsInput, ShotOpsResult, ShotRestoreResult } from "@actiwave/api";
import type { AuthUser } from "../../common/decorators/current-user.decorator";

/** 资产 id 的样子(旧 DSL 里的占位引用不是 uuid,没有文件) */
const ASSET_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 创作端作品服务:归属隔离(只读写自己的;非作者一律 404 不泄露)。
 * 变量集变更走最小 Project 骨架过 validateProject(声明自洽:重名/类型/范围)。
 */

/** 图鉴名称(ADR-063 C3):归一后非空才写进发布包与源快照 */
/** 画卷背景引用的资产 id(横版在前) */
function backdropIds(b: StorylineBackdropRef | null | undefined): string[] {
  return b ? [b.landscape.assetId, ...(b.portrait ? [b.portrait.assetId] : [])] : [];
}
/** 创作端视图:地址不可用时为 null,创作端据此提示「图片不可用」 */
function backdropView(b: StorylineBackdropRef | null | undefined, urls: Map<string, string>): StorylineSummary["backdrop"] {
  if (!b) return null;
  const image = (r: { assetId: string }) => ({ assetId: r.assetId, url: urls.get(r.assetId) ?? null });
  return { landscape: image(b.landscape), ...(b.portrait ? { portrait: image(b.portrait) } : {}) };
}
/** 发布包:横版地址可用才带;竖版不可用只去掉竖版 */
function playBackdrop(b: StorylineBackdropRef | null | undefined, urls: Map<string, string>): { backdrop?: PlayStoryline["backdrop"] } {
  const landscape = b ? urls.get(b.landscape.assetId) : undefined;
  if (!landscape) return {};
  const portrait = b?.portrait ? urls.get(b.portrait.assetId) : undefined;
  return { backdrop: { landscape, ...(portrait ? { portrait } : {}) } };
}

function withCodexLabels(raw: unknown): { codexLabels?: NonNullable<ReturnType<typeof normalizeCodexLabels>> } {
  const labels = normalizeCodexLabels(raw);
  return labels ? { codexLabels: labels } : {};
}

/** 译文行 → 拼装用的精简形状 */
export function toLite(r: LocalizationRow): LocalizationRowLite {
  return { lang: r.lang, key: r.key, kind: r.kind, value: r.value, source: r.source, speech: r.speech, origin: r.origin, reviewed: r.reviewed, voice: readRowVoice(r.voice) };
}

/** 发布包里的主题与皮肤快照(两者同时出现) */
const themeAndSkin = (theme: ThemeSpec) => {
  const assets = packAssetUrls(theme.ornament);
  return { theme, skin: { ...freezePlayerSkin(theme), ...(assets ? { assets } : {}) } };
};

@Injectable()
export class ProjectsService {
  constructor(
    private readonly repo: ProjectsRepository,
    private readonly llm: LlmService,
  ) {}

  private editConflict(currentRevision: number): never {
    throw new ConflictException({ message: '内容已被其他会话修改,本地草稿已保留,请比较最新内容后再应用', currentRevision });
  }

  /**
   * 严格读取一条分镜:读不过校验就明确报错,不改数据(读取时不再重建旧结构;改形状一律走一次性内容迁移,
   * 见 content-migration/)。报错只带分镜 slug 和出错位置,不带内容。
   */
  private readShot(slug: string, raw: unknown): Shot {
    const parsed = Shot.safeParse(raw);
    if (parsed.success) return parsed.data;
    const at = parsed.error.issues.slice(0, 3).map((i) => i.path.join(".") || "(根)").join("、");
    throw new UnprocessableEntityException(`分镜「${slug}」的内容读不过校验(${at}),没有做任何改动;请联系管理员处理`);
  }

  /** 全量分镜(严格读取)——graph 页轻表/usage 计数的公共读路径 */
  async allShots(projectId: string): Promise<Array<Shot & { revision: number }>> {
    return (await this.repo.listShotRows(projectId)).map((r) => {
      const shot = this.readShot(r.id, r.doc);
      return { ...shot, revision: r.revision, title: shot.title ?? r.title ?? undefined };
    });
  }

  /** 全量分镜连画布板(严格读取,任何一镜读不过就拒绝):缩略图、发布快照要看画布板的地方用 */
  async allShotDocs(projectId: string): Promise<Array<ShotDoc & { revision: number }>> {
    return (await this.repo.listShotRows(projectId)).map((r) => {
      const doc = readShotDoc(r.id, { doc: r.doc, board: r.board });
      return { ...doc, revision: r.revision, title: doc.title ?? r.title ?? undefined };
    });
  }

  /**
   * 旧 {kind:"ending",label} → 结局分镜(结局与分镜同构化,懒迁移;不做向前兼容):
   * 每个旧结局建一行 Shot(slug=图节点 id,唯一且稳定,二次读不再迁移),图节点重写为
   * {kind:"ending",shot}。非旧结局结构的坏数据按原语义 400。
   */
  private async migrateGraphDoc(projectId: string, raw: unknown): Promise<Graph> {
    const direct = Graph.safeParse(raw);
    if (direct.success) return direct.data;
    const legacy = raw as { nodes?: Array<Record<string, unknown>>; edges?: unknown[] } | null;
    const isLegacyEnding = (legacy?.nodes ?? []).some(
      (n) => n.kind === "ending" && typeof n.label === "string" && n.shot === undefined,
    );
    if (!isLegacyEnding) {
      throw new BadRequestException("分支图数据不符合 DSL schema,请检查存储内容");
    }
    const existingShots = new Set((await this.repo.listShotRows(projectId)).map((r) => r.id));
    const nodes: Array<Record<string, unknown>> = [];
    for (const n of legacy?.nodes ?? []) {
      if (n.kind !== "ending") {
        nodes.push(n);
        continue;
      }
      const nodeId = String(n.id);
      const label = String(n.label ?? "结局");
      let slug = nodeId;
      while (existingShots.has(slug)) slug = `${nodeId}_${Math.random().toString(36).slice(2, 6)}`;
      existingShots.add(slug);
      await this.repo.createShot(projectId, {
        slug,
        title: label,
        doc: Shot.parse(withContentIds({
          id: slug,
          title: label,
          intent: `结局:${label}`,
          beats: [{ durationMs: 3000, description: `「${label}」结局(待补充正文)` }],
          effects: [],
        })),
      });
      nodes.push({ id: nodeId, kind: "ending", shot: slug });
    }
    return Graph.parse({ nodes, edges: legacy?.edges ?? [] });
  }

  async migrateContent(user: AuthUser, id: string): Promise<{ ok: boolean }> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).migrateContent(user, id));
    if (!await this.repo.findOwned(id, user.id)) throw new NotFoundException('作品不存在');
    for (const line of await this.repo.listStorylineRows(id)) if (!Graph.safeParse(line.doc).success) {
      const graph = await this.migrateGraphDoc(id, line.doc);
      await this.repo.appendHistory(id, line.storylineSlug, line.doc, { source: 'manual', createdBy: user.id });
      if (!await this.repo.saveGraph(id, line.storylineSlug, graph, line.version)) this.editConflict(line.version);
    }
    return { ok: true };
  }

  async list(
    user: AuthUser,
    query: ProjectListQuery,
  ): Promise<{ items: ProjectSummary[]; total: number; page: number; pageSize: number }> {
    const { rows, total } = await this.repo.listByOwner(user.id, query.page, query.pageSize, query);
    // 卡片列表需要封面:批量解析(未选封面返回 null,前端降级渐变底+标题)
    const coverUrlOf = await this.resolveCoverUrls(rows.map((r) => ({ id: r.id, coverAssetId: r.coverAssetId })));
    // 资产库卡片显示每部作品的素材数:一次分组计数,只算已就绪的
    const counted = rows.length
      ? await this.repo.conn
          .select({ projectId: cAssets.projectId, kind: cAssets.kind, n: sql<number>`count(*)::int` })
          .from(cAssets)
          .where(and(inArray(cAssets.projectId, rows.map((r) => r.id)), eq(cAssets.status, "ready")))
          .groupBy(cAssets.projectId, cAssets.kind)
      : [];
    const countsOf = (id: string) => {
      const n = (kind: string) => counted.find((c) => c.projectId === id && c.kind === kind)?.n ?? 0;
      return { image: n("image"), video: n("video"), audio: n("audio") };
    };
    return {
      items: rows.map((r) => ({ ...ProjectsRepository.toSummary(r), coverUrl: coverUrlOf.get(r.id) ?? null, assetCounts: countsOf(r.id) })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(user: AuthUser, id: string): Promise<ProjectDetail> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    return this.withCoverUrl(id, row);
  }

  async overview(user:AuthUser,id:string):Promise<ProjectOverview> {
    const project = await this.get(user,id); // owner check precedes every aggregate
    return {project,stats:{...await this.repo.overviewCounts(id),variables:project.variables.length}};
  }

  /** 作品级单图(封面、标题图)的校验:属于本作品、是图片、已就绪 */
  private async checkImageAsset(projectId: string, assetId: string, label: string): Promise<void> {
    const asset = (
      await this.repo.conn
        .select({ id: cAssets.id, kind: cAssets.kind, status: cAssets.status })
        .from(cAssets)
        .where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId)))
        .limit(1)
    )[0];
    if (!asset) throw new BadRequestException(`${label}资产不存在(或不属于本作品)`);
    if (asset.kind !== "image") throw new BadRequestException(`${label}必须是图片资产`);
    if (asset.status !== "ready") throw new BadRequestException(`${label}资产尚未就绪(生成中或已失败)`);
  }

  /** 标题画面视频、配乐(ADR-102)的校验:属于本作品、种类对、已就绪、在素材库里(已采纳;发布只收采纳过的视频和音频) */
  private async checkTitleMedia(projectId: string, assetId: string, kind: "video" | "audio", label: string): Promise<void> {
    const [asset] = await this.repo.conn
      .select({ kind: cAssets.kind, status: cAssets.status, adopted: cAssets.adopted })
      .from(cAssets)
      .where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId)))
      .limit(1);
    if (!asset) throw new BadRequestException(`${label}资产不存在(或不属于本作品)`);
    if (asset.kind !== kind) throw new BadRequestException(`${label}必须是${kind === "video" ? "视频" : "音频"}资产`);
    if (asset.status !== "ready" || !asset.adopted) throw new BadRequestException(`${label}资产尚未就绪(生成中、已失败或未采纳)`);
  }

  /** 详情补封面、标题图、标题画面视频与配乐的 URL(单资产解析;未选返回 null) */
  private async withCoverUrl(projectId: string, row: { coverAssetId: string | null; titleImageAssetId?: string | null; titleVideoAssetId?: string | null; titleMusicAssetId?: string | null }): Promise<ProjectDetail> {
    const detail = ProjectsRepository.toDetail(row as never);
    const ids = [row.coverAssetId, row.titleImageAssetId, row.titleVideoAssetId, row.titleMusicAssetId].filter((x): x is string => Boolean(x));
    if (ids.length) {
      const urls = await this.resolveSingleAssetUrls(projectId, ids);
      if (row.coverAssetId && urls.get(row.coverAssetId)) detail.coverUrl = urls.get(row.coverAssetId)!;
      // 标题图(ADR-073)
      if (row.titleImageAssetId && urls.get(row.titleImageAssetId)) detail.titleImageUrl = urls.get(row.titleImageAssetId)!;
      // 标题画面的视频与配乐(ADR-102)
      if (row.titleVideoAssetId) detail.titleVideoUrl = urls.get(row.titleVideoAssetId) ?? null;
      if (row.titleMusicAssetId) detail.titleMusicUrl = urls.get(row.titleMusicAssetId) ?? null;
    }
    return detail;
  }

  /** 列表批量封面 URL(跨项目一次查;按行所属项目过滤,解析规则与单资产一致:图组取首槽) */
  private async resolveCoverUrls(items: Array<{ id: string; coverAssetId: string | null }>): Promise<Map<string, string>> {
    const pairs = items.filter((x) => x.coverAssetId);
    const out = new Map<string, string>();
    if (pairs.length === 0) return out;
    const assets = await this.repo.conn
      .select({ id: cAssets.id, projectId: cAssets.projectId, storageKey: cAssets.storageKey, provenance: cAssets.provenance })
      .from(cAssets)
      .where(
        and(inArray(cAssets.id, pairs.map((x) => x.coverAssetId!)), inArray(cAssets.projectId, pairs.map((x) => x.id))),
      );
    const urlOfAsset = new Map<string, string>();
    for (const a of await hydrateAssetFiles(this.repo.conn, assets)) {
      if (!a.storageKey) continue;
      const slots = (a.provenance as { items?: { slot: string; ext?: string; storageKey?: string }[] } | null)?.items;
      if (Array.isArray(slots) && slots.length > 0 && slots[0]?.ext) {
        urlOfAsset.set(a.id, storage.publicUrl(slots[0].storageKey ?? `${a.storageKey}/${slots[0].slot}.${slots[0].ext}`));
      } else {
        urlOfAsset.set(a.id, storage.publicUrl(a.storageKey));
      }
    }
    for (const p of pairs) {
      const url = urlOfAsset.get(p.coverAssetId!);
      if (url) out.set(p.id, url);
    }
    return out;
  }

  /**
   * 分支图画布数据:归属校验同 get;doc 经 Graph.parse 兜底(坏数据给 400 而非脏渲染)。
   * version 供整图保存乐观锁(0 = 尚无图);layout 坏数据静默置 null(视图态,不阻塞画布)。
   */
  async getGraph(user: AuthUser, id: string, storyline = "main"): Promise<ProjectGraph> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const graphRow = await this.repo.findGraphRow(id, storyline);
    let graph: ProjectGraph["graph"] = null;
    let layout: GraphLayout | null = null;
    let version = 0;
    if (graphRow) {
      version = graphRow.version;
      const direct = Graph.safeParse(graphRow.doc);
      if (direct.success) {
        graph = direct.data;
      } else {
        throw new ConflictException("旧剧情流需要显式内容迁移,读取不会修改作品");
      }
      const parsedLayout = GraphLayoutSchema.safeParse(graphRow.layout ?? null);
      layout = parsedLayout.success ? parsedLayout.data : null;
    }
    const allShots = await this.allShotDocs(id);
    const byId = new Map(allShots.map((s) => [s.id, s]));
    const chapters = readChapters(row.chapters);
    const route = graph ? readRoute(graphRow?.route, { chapters, graph, shotOf: (s) => byId.get(s) }) : null;
    const pictures = Object.fromEntries(await this.usableImageUrls(id, [...routePictures(route), ...(chapters ?? []).flatMap((c) => (c.cover ? [c.cover.assetId] : []))]));
    const media = await this.shotMedia(id, allShots);
    const shots = allShots.map((sh) => ({
      id: sh.id,
      revision: sh.revision,
      title: sh.title ?? null,
      intent: sh.intent,
      thumbUrl: media.get(sh.id)?.thumbUrl ?? null,
      ...(media.get(sh.id)?.thumbUrl ? { thumbAsset: media.get(sh.id)!.thumbAsset } : {}),
      beats: media.get(sh.id)?.beats ?? [],
      choices: sh.choices?.length ?? 0,
      ...(sh.choices?.length ? { cards: sh.choices.map((c) => ({ options: c.options.map((o) => ({ ...(o.goto ? { goto: o.goto } : {}), ...(o.revisit ? { revisit: true } : {}) })) })) } : {}),
      ...(sh.chapter ? { chapter: sh.chapter } : {}),
    }));
    // 选择线(ADR-023,派生视图):选项 goto 展开,图上可视化;不进 Graph.edges
    const choiceLines = allShots.flatMap((sh) =>
      (sh.choices ?? []).flatMap((card) =>
        card.options
          .filter((o) => o.goto)
          .map((o) => ({ optionId: o.id, fromShot: sh.id, toShot: o.goto!, label: o.label, ...(o.revisit ? { revisit: true } : {}) })),
      ),
    );
    return { graph, shots, layout, version, choiceLines, route, routeVersion: graphRow?.routeVersion ?? 0, pictures };
  }

  /**
   * 批量解析实体卡槽位资产 URL(codexList 与 getShot 共用):
   * urlOf: assetId → slot→url(图组:一行资产挂 N 槽,产物文件 {storageKey 目录}/{slot}.{ext});
   * null 键 = 旧单张任务的整行单 URL(实体卡槽位引用它时兜底);ast_* 占位 id 视为悬空(url=null)。
   */
  private async buildUrlOf(
    projectId: string,
    rows: Array<{ doc: unknown }>,
  ): Promise<Map<string, Map<string | null, string>>> {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const urlOf = new Map<string, Map<string | null, string>>();
    const assetIds = [
      ...new Set(
        rows.flatMap((r) => {
          const parsed = EntityCard.safeParse(r.doc);
          return parsed.success
            ? [...parsed.data.visual.slots.map((s) => s.asset.assetId), parsed.data.visual.anchor?.assetId ?? ""]
                .filter((aid) => UUID_RE.test(aid))
            : [];
        }),
      ),
    ];
    if (assetIds.length === 0) return urlOf;
    const assets = await this.repo.conn
      .select({ id: cAssets.id, storageKey: cAssets.storageKey, provenance: cAssets.provenance })
      .from(cAssets)
      .where(and(inArray(cAssets.id, assetIds), eq(cAssets.projectId, projectId)));

    for (const a of await hydrateAssetFiles(this.repo.conn, assets)) {
      if (!a.storageKey) continue;
      const items = (a.provenance as { items?: { slot: string; ext?: string; storageKey?: string }[] } | null)?.items;
      if (Array.isArray(items) && items.length > 0) {
        const m = new Map<string | null, string>();
        for (const it of items) {
          if (it?.slot && it.ext) m.set(it.slot, storage.publicUrl(it.storageKey ?? `${a.storageKey}/${it.slot}.${it.ext}`));
        }
        urlOf.set(a.id, m);
      } else {
        urlOf.set(a.id, new Map([[null, storage.publicUrl(a.storageKey)]]));
      }
    }
    return urlOf;
  }

  /** 行/doc → 设定集画布视图(profile + 媒体计数/槽位图 URL;坏 doc 宽容降级)。
   *  urlOf:assetId → 公开 URL(codexList 批量查表构建;单实体新建/更新时无槽位,可省) */
  private toCodexInfo(
    row: { slug: string; type: string; name: string; doc: unknown; revision?: number },
    urlOf: Map<string, Map<string | null, string>> = new Map(),
  ): CodexEntityInfo {
    const parsed = EntityCard.safeParse(row.doc);
    if (!parsed.success) {
      return { revision: row.revision ?? 1, slug: row.slug, type: row.type as CodexEntityInfo["type"], name: row.name, profile: "", visualPrompt: "", media: { images: 0, audio: false, slots: [] } };
    }
    const card = parsed.data;
    return {
      slug: card.id,
      revision: row.revision ?? 1,
      type: card.type,
      name: card.name,
      profile: card.profile ?? "",
      visualPrompt: card.visual.prompt ?? "",
      voice: parseVoiceRef(card.audio?.voice) ? card.audio!.voice! : null,
      player: card.player ?? null,
      ...(card.text && Object.keys(card.text).length ? { text: card.text } : {}),
      media: {
        images: card.visual.slots.length,
        audio: Boolean(card.audio?.voice || card.audio?.ambience),
        anchor: card.visual.anchor
          ? {
              assetId: card.visual.anchor.assetId,
              variant: card.visual.anchor.variant ?? null,
              url: urlOf.get(card.visual.anchor.assetId)?.get(card.visual.anchor.variant ?? null) ??
                urlOf.get(card.visual.anchor.assetId)?.get(null) ??
                null,
            }
          : null,
        slots: card.visual.slots.map((s) => ({
          slot: s.slot,
          assetId: s.asset.assetId,
          // 图组文件槽位:作参考时带上(P-89);单张资产(整行单 URL)为 null
          variant: urlOf.get(s.asset.assetId)?.has(null) ? null : (s.asset.variant ?? s.slot),
          // 图组:AssetRef.variant 优先(跨实体/跨槽位挂图,ADR-025),回落槽位名;旧单张:整行单 URL(null 键)
          url:
            urlOf.get(s.asset.assetId)?.get(s.asset.variant ?? s.slot) ??
            urlOf.get(s.asset.assetId)?.get(null) ??
            null,
        })),
      },
    };
  }

  async codexList(user: Pick<AuthUser, "id">, id: string): Promise<{ entities: CodexEntityInfo[] }> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const rows = await this.repo.listCodex(id);
    const urlOf = await this.buildUrlOf(id, rows);
    const drawing = await codexDrawing(this.repo.conn, id);
    return { entities: rows.map((r) => ({ ...this.toCodexInfo(r, urlOf), drawing: [...(drawing.get(r.slug) ?? [])] })) };
  }

  /**
   * 设定集关系数据(人物与场景详情的出场 / 常同场):逐镜收集引用到的实体
   * (@ 提及按名或 slug 命中 + 人名题卡 + 回响说话人),再标出引用该镜的剧情线。
   * 坏图静默跳过——这是辅助信息,不阻塞页面。
   */
  async codexAppearances(user: AuthUser, id: string): Promise<CodexAppearances> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const codex = await this.repo.listCodex(id);
    const slugOf = new Map<string, string>();
    for (const e of codex) slugOf.set(e.name, e.slug);
    for (const e of codex) slugOf.set(e.slug, e.slug);
    const linesOf = new Map<string, string[]>();
    const lineRows = await this.repo.listStorylineRows(id);
    for (const line of lineRows) {
      const g = Graph.safeParse(line.doc);
      if (!g.success) continue;
      for (const node of g.data.nodes) {
        if (node.kind === "start") continue;
        const list = linesOf.get(node.shot) ?? [];
        if (!list.includes(line.storylineSlug)) list.push(line.storylineSlug);
        linesOf.set(node.shot, list);
      }
    }
    const shots = (await this.allShots(id)).map((shot) => {
      const entities: string[] = [];
      const add = (token: string | undefined) => {
        const slug = token ? slugOf.get(token) : undefined;
        if (slug && !entities.includes(slug)) entities.push(slug);
      };
      for (const beat of shot.beats) {
        extractMentions(beat.description).forEach(add);
        for (const d of beat.dialogue) {
          extractMentions(d.speaker).forEach(add);
          extractMentions(d.text).forEach(add);
        }
        add(beat.card?.entity);
      }
      for (const echo of shot.echoes ?? []) {
        add(echo.speaker);
        extractMentions(echo.text).forEach(add);
      }
      return { slug: shot.id, title: shot.title ?? null, entities, lines: linesOf.get(shot.id) ?? [] };
    });
    return { shots, lines: lineRows.map((l) => ({ slug: l.storylineSlug, title: l.title })) };
  }

  /** 引用标识服务端生成(名字常为中文;分镜里的引用按它定位,不给改) */
  private async newEntitySlug(id: string): Promise<string> {
    const existing = new Set((await this.repo.listCodex(id)).map((r) => r.slug));
    let slug = "";
    do {
      slug = `ent_${Math.random().toString(36).slice(2, 10)}`;
    } while (existing.has(slug));
    return slug;
  }

  /** 新建设定条目 */
  async codexCreate(user: AuthUser, id: string, input: CodexEntityCreateInput): Promise<CodexEntityInfo> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).codexCreate(user, id, input));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const slug = await this.newEntitySlug(id);
    const card = {
      id: slug,
      type: input.type,
      name: input.name,
      profile: input.profile ?? "",
      visual: { prompt: "", slots: [] },
    };
    await this.repo.createCodex(id, { slug, type: input.type, name: input.name, doc: card });
    return this.toCodexInfo({ slug, type: input.type, name: input.name, doc: card });
  }

  /** 复制一个设定条目(ADR-098):设定、图鉴资料、出图设置和正在用的图都带上;出过的历史轮次留在原来那一条 */
  async codexCopy(user: AuthUser, id: string, slug: string): Promise<CodexEntityInfo> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).codexCopy(user, id, slug));
    const { card } = await this.ownedCard(user, id, slug);
    const suffix = " 副本";
    const copy: EntityCard = { ...card, id: await this.newEntitySlug(id), name: `${[...card.name].slice(0, 100 - suffix.length).join("")}${suffix}` };
    await this.repo.createCodex(id, { slug: copy.id, type: copy.type, name: copy.name, doc: copy });
    return this.toCodexInfo({ slug: copy.id, type: copy.type, name: copy.name, doc: copy }, await this.buildUrlOf(id, [{ doc: copy }]));
  }

  /**
   * 删除一个设定条目(ADR-098):还有分镜、剧情线或作品设置用着它就不删,说清楚在哪;别的条目「相关条目」里的它一起去掉。
   * 出过的图留在素材库,目录换成它的名字(实体没了以后按标识认不出是谁)。
   */
  async codexDelete(user: AuthUser, id: string, slug: string): Promise<{ ok: true }> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).codexDelete(user, id, slug));
    const { card, project } = await this.ownedCard(user, id, slug);
    const holds = (doc: unknown) => JSON.stringify(doc ?? null).includes(`"${slug}"`);
    const { shots } = await this.codexAppearances(user, id);
    const named = new Map(shots.map((s) => [s.slug, s]));
    const used = (await this.repo.listShotRows(id)).filter((r) => named.get(r.id)?.entities.includes(slug) || holds(r.doc) || holds(r.board));
    if (used.length > 0) {
      const titles = used.slice(0, 3).map((r) => `「${named.get(r.id)?.title ?? r.title ?? r.id}」`).join("、");
      throw new ConflictException(`${card.name}还在 ${used.length} 个分镜里（${titles}${used.length > 3 ? "等" : ""}），先把那里的它去掉，再来删`);
    }
    const line = (await this.repo.listStorylineRows(id)).find((l) => holds(l.doc) || holds(l.route));
    if (line) throw new ConflictException(`剧情线「${line.title}」还用着${card.name}，先在那里换掉，再来删`);
    if (holds([project.selection, project.variables, project.chapters, project.gallery])) throw new ConflictException(`${card.name}还是这部作品的主角人选，或者有数值记在它身上，先在剧情里换掉，再来删`);
    for (const other of await this.repo.listCodex(id)) {
      const parsed = EntityCard.safeParse(other.doc);
      if (!parsed.success || !parsed.data.player?.related?.includes(slug)) continue;
      const { related, ...rest } = parsed.data.player;
      const player = cleanEntityPlayer({ ...rest, related: related.filter((r) => r !== slug) });
      const { player: _old, ...doc } = parsed.data;
      if (!(await this.repo.updateCodex(id, other.slug, { name: other.name, doc: player ? { ...doc, player } : doc }, other.revision))) throw new ConflictException("设定刚刚改过，再试一次");
    }
    await this.repo.nameEntityFolder(id, slug, card.name);
    await this.repo.deleteCodex(id, slug);
    return { ok: true };
  }

  private async ownedCard(user: AuthUser, id: string, slug: string) {
    const project = await this.repo.findOwned(id, user.id);
    if (!project) throw new NotFoundException("作品不存在(或不属于你)");
    const row = await this.repo.findCodexRow(id, slug);
    if (!row) throw new NotFoundException("实体卡不存在(或不属于你)");
    return { project, card: EntityCard.parse(row.doc) };
  }

  async codexUpdate(user: AuthUser, id: string, slug: string, input: CodexEntityUpdateInput): Promise<CodexEntityInfo> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).codexUpdate(user, id, slug, input));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const existing = await this.repo.findCodexRow(id, slug);
    if (!existing) throw new NotFoundException("实体卡不存在(或不属于你)");
    const card = EntityCard.parse(existing.doc);
    if (input.name !== undefined) card.name = input.name;
    if (input.profile !== undefined) card.profile = input.profile;
    if (input.visualPrompt !== undefined) card.visual.prompt = input.visualPrompt.trim();
    if (input.voice !== undefined) {
      if (input.voice) card.audio = { ...card.audio, voice: input.voice };
      else if (card.audio) delete card.audio.voice;
    }
    if (input.player !== undefined) {
      const player = input.player ? cleanEntityPlayer(input.player) : undefined;
      if (player?.related?.length) {
        const slugs = new Set((await this.repo.listCodex(id)).map((r) => r.slug));
        const bad = player.related.find((r) => r === slug || !slugs.has(r));
        if (bad) throw new BadRequestException(bad === slug ? "player.related: 相关条目不能是自己" : `player.related: 实体 "${bad}" 不在设定集中`);
      }
      if (player) card.player = player;
      else delete card.player;
    }
    if (input.text !== undefined) {
      const text = cleanEntityText(card.type, input.text, card.text);
      if (text) card.text = text;
      else delete card.text;
    }
    if (input.gen !== undefined) {
      const bad = Object.keys(input.gen).find((slot) => !codexImageSlot(card.type, slot));
      if (bad) throw new BadRequestException(`「${card.name}」没有「${bad}」这张图`);
      card.visual = withCodexGen(card.visual, input.gen);
    }
    const ok = await this.repo.updateCodex(id, slug, { name: card.name, doc: card }, input.baseRevision);
    if (!ok) this.editConflict(existing.revision);
    return this.toCodexInfo({ slug, type: card.type, name: card.name, doc: card, revision: ok.revision }, await this.buildUrlOf(id, [{ doc: card }]));
  }

  /**
   * 换一格的图(ADR-025、ADR-098):点候选、从素材库选、上传后调用,当场生效。anchor = 定妆照,其余是 visual.slots 里的格子。
   * 校验素材(出好的图、属于本作品),图组里的一张写成带 variant 的引用;assetId=null 清空这一格。
   * 用上的图要能随作品发布、进素材库,没采纳过的一起记成已采纳。
   */
  async codexSetSlot(user: AuthUser, id: string, slug: string, input: CodexSlotSetInput): Promise<CodexEntityInfo> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).codexSetSlot(user, id, slug, input));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const existing = await this.repo.findCodexRow(id, slug);
    if (!existing) throw new NotFoundException("实体卡不存在(或不属于你)");
    const card = EntityCard.parse(existing.doc);
    if (!codexImageSlot(card.type, input.slot)) throw new BadRequestException(`「${card.name}」没有「${input.slot}」这张图`);
    let ref: AssetRef | null = null;
    if (input.assetId) {
      ref = await this.resolveCardImage(id, input.assetId, input.variant ?? (input.slot === ANCHOR_SLOT ? undefined : input.slot));
      await this.repo.conn.update(cAssets).set({ adopted: true, updatedAt: new Date() }).where(and(eq(cAssets.id, ref.assetId), eq(cAssets.adopted, false)));
    }
    card.visual = withCodexImage(card.visual, input.slot, ref);
    const ok = await this.repo.updateCodex(id, slug, { name: card.name, doc: card }, input.baseRevision);
    if (!ok) this.editConflict(existing.revision);
    return this.toCodexInfo({ slug, type: card.type, name: card.name, doc: card, revision: ok.revision }, await this.buildUrlOf(id, [{ doc: card }]));
  }

  /**
   * 实体卡挂图的资产校验:ready + image + 本项目。
   * 图组资产按 sourceSlot 定位文件(必须真实存在且已生成),写成带 variant 的 AssetRef;单张资产不带 variant。
   */
  private async resolveCardImage(projectId: string, assetId: string, sourceSlot: string | undefined): Promise<AssetRef> {
    let asset = (
      await this.repo.conn.select().from(cAssets).where(and(eq(cAssets.id, assetId), eq(cAssets.projectId, projectId))).limit(1)
    )[0];
    if (!asset) throw new BadRequestException("资产不存在(或不属于本作品)");
    asset = (await hydrateAssetFiles(this.repo.conn, [asset]))[0]!;
    if (asset.kind !== "image") throw new BadRequestException("必须是图片资产");
    if (asset.status !== "ready" || !asset.storageKey) throw new BadRequestException("资产尚未就绪(生成中或已失败)");
    const items = (asset.provenance as { items?: { slot: string; ext?: string; storageKey?: string }[] } | null)?.items;
    if (Array.isArray(items) && items.length > 0) {
      const hit = items.find((it) => it?.slot === sourceSlot && it.ext);
      if (!sourceSlot || !hit?.ext) throw new BadRequestException("图组资产中不存在该文件槽位");
      return { assetId, variant: sourceSlot };
    }
    return { assetId };
  }

  /**
   * 变量引用计数(作品画布变量卡 + 删变量拦截):
   * 扫分支图守卫叶子 + 分镜进入效果 + 风味选择(choice)选项效果,出现次数累计。
   * usage=总次数;byLine=逐剧情线分解(镜象 shot 的效果按引用它的线各自计入)。
   * 坏数据(graph/shot doc 不符 schema)静默跳过——计数是辅助信息,不阻塞画布。
   */
  async variableUsage(user: AuthUser, id: string): Promise<{ usage: VariableUsage; byLine: VariableUsageByLine }> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const usage: Record<string, number> = {};
    const byLine: Record<string, Record<string, number>> = {};
    const shots = await this.allShots(id);
    const shotById = new Map(shots.map((s) => [s.id, s]));
    for (const line of await this.repo.listStorylineRows(id)) {
      const bump = (key: string) => {
        usage[key] = (usage[key] ?? 0) + 1;
        const per = (byLine[key] ??= {});
        per[line.storylineSlug] = (per[line.storylineSlug] ?? 0) + 1;
      };
      try {
        const g = Graph.parse(line.doc);
        for (const edge of g.edges) {
          if (edge.guard) for (const v of collectConditionVars(edge.guard)) bump(v);
        }
        for (const stop of readRoute(line.route, { chapters: readChapters(row.chapters) })?.stops ?? []) {
          if (stop.condition) for (const v of collectConditionVars(stop.condition)) bump(v);
        }
        for (const node of g.nodes) {
          if (node.kind === "start") continue;
          const shot = shotById.get(node.shot);
          if (!shot) continue;
          for (const e of shot.effects) bump(displayVar(e.entity, e.key));
          for (const c of shot.choices) {
            for (const o of c.options) {
              for (const e of o.effects) bump(displayVar(e.entity, e.key));
            }
          }
        }
      } catch {
        // 坏数据:计数是辅助信息,不阻塞画布
      }
    }
    return { usage, byLine };
  }

  /** 整图快照保存(ADR-016):graphSaveIssues 结构校验(没写完的存得进去) → 乐观锁 upsert;版本过期 409。 */
  async saveGraph(user: AuthUser, id: string, storyline: string, input: GraphSaveInput): Promise<ProjectGraph> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).saveGraph(user, id, storyline, input));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const shots = await this.allShots(id);
    const issues = graphSaveIssues(input.graph, {
      variables: (row.variables as ProjectDetail["variables"]) ?? [],
      shotIds: new Set(shots.map((s) => s.id)),
    });
    if (issues.length > 0) {
      const project = { codex: [], storylines: [{ id: storyline, title: storyline, graph: input.graph }], shots };
      throw new BadRequestException(problemText(issues.map((i) => describeIssue(i, project))));
    }
    // 保存前把当前态存入历史(manual 源;第一次保存前只有自带的「开始」,无可记,直接写)
    const current = await this.repo.findGraphRow(id, storyline);
    if (current && current.version > 0) {
      await this.repo.appendHistory(id, storyline, current.doc, { source: "manual", createdBy: user.id });
    }
    const saved = await this.repo.saveGraph(id, storyline, input.graph, input.baseVersion);
    if (!saved) {
      throw new ConflictException({ message: "分支图已被其他会话修改,本地草稿已保留,请比较后再应用", currentVersion: (await this.repo.findGraphRow(id, storyline))?.version ?? 0 });
    }
    return this.getGraph(user, id, storyline);
  }

  /** 分镜全量(分镜画布页):懒迁移后的 Shot + 项目实体轻表(@ 解析与资产卡) */
  async getShot(user: AuthUser, id: string, slug: string): Promise<ShotDetail> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const existing = await this.repo.findShotRow(id, slug);
    if (!existing) throw new NotFoundException("分镜不存在(或不属于你)");
    const { shot, board } = splitShotDoc(readShotDoc(slug, existing));
    const codexRows = await this.repo.listCodex(id);
    const urlOf = await this.buildUrlOf(id, codexRows);
    const entities = codexRows.map((r) => this.toCodexInfo(r, urlOf));
    return { shot, board, entities, revision: existing.revision };
  }

  /**
   * 分镜保存(ADR-080):一批带旧值的操作,在最新内容上重放;能应用的提交,冲突和被拒绝的交给网页。
   * 批次号防重复:同一批再来一次(回包丢了重发)直接返回上一次的结局和现在的内容,不会把自己刚存下的改动当成冲突。
   */
  async shotOps(user: AuthUser, id: string, slug: string, input: ShotOpsInput): Promise<ShotOpsResult> {
    return this.repo.transaction(id, async (repo) => {
      const row = await repo.findOwned(id, user.id);
      if (!row) throw new NotFoundException("作品不存在(或不属于你)");
      const seen = await repo.findOpBatch(id, input.batchId);
      if (seen) {
        if (seen.shotSlug !== slug) batchElsewhere();
        const now = await repo.findShotRow(id, slug);
        if (!now) throw new NotFoundException("分镜不存在(或不属于你)");
        return { batchId: input.batchId, replayed: true, revision: now.revision, ...splitShotDoc(readShotDoc(slug, now)), outcomes: seen.outcomes as OpOutcome[] };
      }
      const r = await applyShotOps(repo, { projectId: id, slug, userId: user.id, ops: input.ops, restorePoint: "idle" });
      await repo.insertOpBatch(id, slug, input.batchId, user.id, r.outcomes);
      return { batchId: input.batchId, replayed: false, revision: r.revision, ...splitShotDoc(r.shot), outcomes: r.outcomes };
    });
  }

  /** 分镜恢复点列表(保留 30 天,新的在前) */
  async shotRestorePoints(user: AuthUser, id: string, slug: string): Promise<RestorePointList> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const items = await this.repo.listRestorePoints(id, slug);
    return { items: items.map((p) => ({ id: p.id, createdAt: p.createdAt.toISOString(), reason: p.reason as RestorePointReason, revision: p.revision, title: p.title, beats: p.beats, lines: p.lines })) };
  }

  /** 预览一个恢复点 */
  async shotRestorePoint(user: AuthUser, id: string, slug: string, pointId: string): Promise<RestorePointDetail> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const point = await this.repo.findRestorePoint(id, slug, pointId);
    if (!point) throw new NotFoundException("恢复点不存在(或已过保留期)");
    const { shot, board } = splitShotDoc(readShotDoc(slug, { doc: point.content, board: point.board }));
    return { id: point.id, createdAt: point.createdAt.toISOString(), reason: point.reason as RestorePointReason, revision: point.revision, title: shot.title ?? null, beats: shot.beats.length, lines: shot.beats.reduce((n, b) => n + b.dialogue.length, 0), shot, board };
  }

  /**
   * 恢复到一个恢复点:先给现在的内容留一个恢复点,再把那份内容写回,版本号接着往上涨。
   * 那份内容里的所属章节已经删了的,去掉所属章节(和删章节时一样);后来失效的素材引用不拦,进问题清单。
   */
  async restoreShot(user: AuthUser, id: string, slug: string, pointId: string): Promise<ShotRestoreResult> {
    return this.repo.transaction(id, async (repo) => {
      const row = await repo.findOwned(id, user.id);
      if (!row) throw new NotFoundException("作品不存在(或不属于你)");
      const point = await repo.findRestorePoint(id, slug, pointId);
      if (!point) throw new NotFoundException("恢复点不存在(或已过保留期)");
      const target = readShotDoc(slug, { doc: point.content, board: point.board });
      const locked = await repo.lockShotRow(id, slug);
      if (!locked) throw new NotFoundException("分镜不存在(或不属于你)");
      const current = readShotDoc(slug, locked);
      if (target.chapter && !(readChapters(row.chapters) ?? []).some((c) => c.id === target.chapter)) delete target.chapter;
      if (jsonEqual(target, current)) return { revision: locked.revision, ...splitShotDoc(current) };
      const now = splitShotDoc(current);
      await repo.insertRestorePoint(id, slug, { revision: locked.revision, content: now.shot, board: now.board, reason: "restore", userId: user.id });
      const revision = await repo.writeShotContent(id, slug, splitShotDoc(target), locked.revision);
      return { revision, ...splitShotDoc(target) };
    });
  }

  /** 历史版本列表(新→旧;图的快照取自历史 doc) */
  async getHistory(user: AuthUser, id: string, storyline = "main"): Promise<{ items: GraphHistoryItem[] }> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const rows = await this.repo.listHistory(id, storyline);
    const items: GraphHistoryItem[] = [];
    for (const r of rows) {
      const parsed = r.graph === null ? null : Graph.safeParse(r.graph);
      items.push({
        id: r.id,
        graph: parsed && parsed.success ? parsed.data : null,
        source: r.source,
        ...(r.by ? { by: r.by } : {}),
        createdAt: r.createdAt.toISOString(),
      });
    }
    return { items };
  }

  /** 恢复历史版本:旧当前态记 restore 源历史(可回退),快照拷贝为当前态,version+1。 */
  async restoreGraph(user: AuthUser, id: string, historyId: string, baseVersion: number, storyline = "main"): Promise<ProjectGraph> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).restoreGraph(user, id, historyId, baseVersion, storyline));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const current = await this.repo.findGraphRow(id, storyline);
    if (!current) throw new NotFoundException("该作品尚未建图");
    const history = await this.repo.findHistoryRow(id, historyId);
    if (!history) throw new NotFoundException("历史记录不存在");
    // 历史行 doc 是 { graph } 包装(见 appendHistory);旧结局结构先迁移成同构结局再恢复
    const graph = await this.migrateGraphDoc(id, (history.doc as { graph?: unknown }).graph);
    // 恢复语义(ADR-015):恢复 = 旧快照拷贝为新当前态;旧当前态先入历史(restore 源)可回退
    await this.repo.appendHistory(id, storyline, current.doc, { source: "restore", createdBy: user.id });
    const saved = await this.repo.saveGraph(id, storyline, graph, baseVersion);
    if (!saved) {
      throw new ConflictException({ message: "分支图已被其他会话修改,本地草稿已保留,请比较后再应用", currentVersion: (await this.repo.findGraphRow(id, storyline))?.version ?? 0 });
    }
    return this.getGraph(user, id, storyline);
  }

  /**
   * 章节路线保存(ADR-097):没接完的也存得进去(绕圈、没有下一章由发布检查提醒),只拦存进去就会坏的:
   * 条件用到没有的变量、选路页的图不可用。版本过期 409。
   */
  async saveRoute(user: AuthUser, id: string, storyline: string, input: RouteSaveInput): Promise<RouteSaved> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).saveRoute(user, id, storyline, input));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const line = await this.repo.findStorylineRow(id, storyline);
    if (!line) throw new NotFoundException("剧情流不存在(或不属于你)");
    let route: ChapterRoute | null = null;
    if (input.route) {
      const shots = new Map((await this.allShots(id)).map((s) => [s.id, s]));
      const graph = Graph.safeParse(line.doc);
      const chapters = readChapters(row.chapters);
      route = readRoute(input.route, { chapters, ...(graph.success ? { graph: graph.data, shotOf: (s: string) => shots.get(s) } : {}) });
      const issue = route && validateRoute(route, (row.variables as ProjectDetail["variables"]) ?? [])[0];
      if (issue) {
        const p = describeIssue({ ...issue, at: `storylines.${storyline}.${issue.at}` }, { codex: [], chapters: chapters ?? [], storylines: [{ id: storyline, title: line.title, graph: blankGraph() }], shots: [] });
        throw new BadRequestException(`${p.title}：${p.detail}`);
      }
      const pictures = routePictures(route);
      const usable = await this.usableImageUrls(id, pictures);
      if (pictures.some((x) => !usable.has(x))) throw new BadRequestException("选路页的图不存在、不属于本作品、尚未就绪或未采纳");
    }
    const saved = await this.repo.saveRoute(id, storyline, route, input.baseVersion);
    if (!saved) throw new ConflictException({ message: "章节路线在别处改过了,重新打开再改", currentVersion: line.routeVersion });
    return { route, routeVersion: saved.routeVersion };
  }

  /** 画布布局保存(视图态,自动保存后写赢;不动 version)。尚未建图 → 404。 */
  async saveLayout(user: AuthUser, id: string, storyline: string, layout: GraphLayout): Promise<{ ok: boolean }> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const ok = await this.repo.saveLayout(id, storyline, layout);
    if (!ok) throw new NotFoundException("该作品尚未建图,布局需在创建分支图后保存");
    return { ok: true };
  }

  /**
   * 快速创建分镜(画布"添加分镜节点"):最小合法 Shot——首行拍占位
   * (description=标题,正文归分镜画布编辑;ADR-018 资产引用走 @,不再建默认场景)。
   */
  async createShot(user: AuthUser, id: string, input: ShotCreateInput): Promise<ShotSummary> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).createShot(user, id, input));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const slug = `shot_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const intent = input.intent ?? "";
    // 这一章可能刚被删掉:照样建,只是不归章
    const chapter = readChapters(row.chapters)?.find((c) => c.id === input.chapter)?.id;
    const shotDoc = Shot.parse(withContentIds({
      id: slug,
      title: input.title,
      intent,
      ...(chapter ? { chapter } : {}),
      beats: [{ durationMs: 2000, description: input.title }],
      effects: [],
    }));
    await this.repo.createShot(id, { slug, title: input.title, doc: shotDoc });
    return { id: slug, revision: 1, title: input.title, intent, ...(chapter ? { chapter } : {}) };
  }

  // ---------- 剧情流与选角卡(ADR-028) ----------

  /** 剧情流列表 + 选角卡(项目画布「作品卡→选角卡→剧情卡×N」) */
  async storylinesView(user: AuthUser, id: string): Promise<StorylinesView> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    return this.storylinesOf(id, row.selection);
  }

  private async storylinesOf(projectId: string, selectionRaw: unknown): Promise<StorylinesView> {
    const rows = await this.repo.listStorylineRows(projectId);
    const parsed = selectionRaw ? ProjectSelectionT.safeParse(selectionRaw) : null;
    const graphs = rows.map((r) => {
      const g = Graph.safeParse(r.doc);
      return g.success ? g.data : { nodes: [], edges: [] };
    });
    // 剧情线卡缩略图(ADR-060):从开始按连线顺序往后找第一个有首帧的分镜
    const media = graphs.some((g) => g.nodes.length > 0) ? await this.shotMedia(projectId, await this.allShotDocs(projectId)) : new Map();
    const thumbOf = (g: Graph): string | null => {
      const byId = new Map(g.nodes.map((n) => [n.id, n]));
      const start = g.nodes.find((n) => n.kind === "start");
      const order = start ? [start.id] : [];
      const seen = new Set(order);
      for (let i = 0; i < order.length; i++) {
        for (const e of g.edges) {
          if (e.from === order[i] && !seen.has(e.to)) {
            seen.add(e.to);
            order.push(e.to);
          }
        }
      }
      for (const n of g.nodes) if (!seen.has(n.id)) order.push(n.id);
      for (const id of order) {
        const n = byId.get(id);
        const url = n && n.kind !== "start" ? media.get(n.shot)?.thumbUrl : null;
        if (url) return url;
      }
      return null;
    };
    const backdropUrls = await this.usableImageUrls(projectId, rows.flatMap((r) => backdropIds(r.backdrop)));
    return {
      revision: (await this.repo.findById(projectId))!.revision,
      // shotCount(shot/ending 节点数)供主角集面板识别空线(ADR-039:未绑定线可删可绑)
      storylines: rows.map((r, i) => {
        const g = graphs[i]!;
        return {
          slug: r.storylineSlug,
          title: r.title,
          version: r.version,
          shotCount: g.nodes.filter((n) => n.kind === "shot" || n.kind === "ending").length,
          endingCount: g.nodes.filter((n) => n.kind === "ending").length,
          thumbUrl: thumbOf(g),
          backdrop: backdropView(r.backdrop, backdropUrls),
        };
      }),
      selection: parsed?.success ? parsed.data : null,
    };
  }

  /** 新建剧情流(空图起步;编辑器在画布上逐步建图,保存时走结构校验) */
  async createStoryline(user: AuthUser, id: string, input: { title: string }): Promise<StorylineSummary> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).createStoryline(user, id, input));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const existing = new Set((await this.repo.listStorylineRows(id)).map((r) => r.storylineSlug));
    let slug = "";
    do {
      slug = `line_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    } while (existing.has(slug));
    await this.repo.createStoryline(id, { slug, title: input.title, doc: blankGraph() });
    return { slug, title: input.title, version: 1, shotCount: 0 };
  }

  /** 改名、设或清除画卷背景(ADR-063 C9):背景图须是本作已采纳、已就绪的图片 */
  async updateStoryline(user: AuthUser, id: string, slug: string, input: StorylineUpdateInput): Promise<StorylineSummary> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).updateStoryline(user, id, slug, input));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const target = (await this.repo.listStorylineRows(id)).find((r) => r.storylineSlug === slug);
    if (!target) throw new NotFoundException("剧情流不存在(或不属于你)");
    const backdrop: StorylineBackdropRef | null | undefined =
      input.backdrop === undefined
        ? undefined
        : input.backdrop && {
            landscape: { assetId: input.backdrop.landscape.assetId },
            ...(input.backdrop.portrait ? { portrait: { assetId: input.backdrop.portrait.assetId } } : {}),
          };
    const urls = await this.usableImageUrls(id, backdropIds(backdrop ?? target.backdrop));
    const bad = backdrop ? backdropIds(backdrop).find((x) => !urls.has(x)) : undefined;
    if (bad) throw new BadRequestException(`画卷背景的图片 ${bad} 不存在、不属于本作品、尚未就绪或未采纳`);
    await this.repo.updateStoryline(id, slug, { title: input.title, backdrop });
    const parsedGraph = Graph.safeParse(target.doc);
    const nodes = parsedGraph.success ? parsedGraph.data.nodes : [];
    return {
      slug,
      title: input.title ?? target.title,
      version: target.version,
      shotCount: nodes.filter((n) => n.kind === "shot" || n.kind === "ending").length,
      backdrop: backdropView(backdrop === undefined ? target.backdrop : backdrop, urls),
    };
  }

  /** 本作已采纳、已就绪的图片资产的地址;不满足的不在结果里(画卷背景用) */
  private async usableImageUrls(projectId: string, assetIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(assetIds)].filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));
    if (ids.length === 0) return new Map();
    const ok = await this.repo.conn
      .select({ id: cAssets.id })
      .from(cAssets)
      .where(and(inArray(cAssets.id, ids), eq(cAssets.projectId, projectId), eq(cAssets.kind, "image"), eq(cAssets.status, "ready"), eq(cAssets.adopted, true)));
    return this.resolveSingleAssetUrls(projectId, ok.map((r) => r.id));
  }

  /** 删除剧情流(至少保留一条);选角卡绑定行自动摘除,摘后无候选则整卡清除 */
  async deleteStoryline(user: AuthUser, id: string, slug: string): Promise<{ ok: boolean }> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).deleteStoryline(user, id, slug));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const lines = await this.repo.listStorylineRows(id);
    if (!lines.some((r) => r.storylineSlug === slug)) throw new NotFoundException("剧情流不存在(或不属于你)");
    if (lines.length <= 1) throw new BadRequestException("至少保留一条剧情流");
    await this.repo.deleteStoryline(id, slug);
    const parsed = row.selection ? ProjectSelectionT.safeParse(row.selection) : null;
    if (parsed?.success) {
      const kept = parsed.data.candidates.filter((c) => c.storyline !== slug);
      await this.repo.update(id, { selection: kept.length >= 1 ? { ...parsed.data, candidates: kept } : null });
    }
    return { ok: true };
  }

  async saveCast(user: AuthUser, id: string, input: CastSaveInput): Promise<StorylinesView> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).saveCast(user, id, input));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException('作品不存在');
    if (row.revision !== input.baseRevision) this.editConflict(row.revision);
    const cards = await this.repo.listCodex(id);
    // 没指定剧情线的主角:先用还空着、没人用的线(新作品自带的主线),没有再新建一条
    const taken = new Set(input.candidates.flatMap((c) => (c.storyline ? [c.storyline] : [])));
    const idle = (await this.repo.listStorylineRows(id))
      .filter((l) => !taken.has(l.storylineSlug) && !((l.doc as { nodes?: Array<{ kind?: string }> } | null)?.nodes ?? []).some((n) => n.kind !== "start"))
      .map((l) => l.storylineSlug);
    const candidates = [];
    for (const candidate of input.candidates) {
      const card = cards.find(c => c.slug === candidate.character);
      if (!card || card.type !== 'character') throw new BadRequestException('编排人物不存在');
      const storyline = candidate.storyline ?? idle.shift() ?? (await this.createStoryline(user, id, { title: card.name })).slug;
      candidates.push({ ...candidate, storyline });
    }
    return this.saveSelection(user, id, { candidates, ...(input.prompt ? { prompt: input.prompt } : {}) }, input.baseRevision);
  }

  /** 保存选角卡(角色↔剧情流绑定;null 清除)。跨引用校验:实体存在且为人物/线存在/不重复绑定。
   *  单主角也可配(ADR-039,1 个候选照常走选角画面);≥2 条线不配在 validateProject 拦。 */
  async saveSelection(user: AuthUser, id: string, selection: ProjectSelection | null, baseRevision: number): Promise<StorylinesView> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).saveSelection(user, id, selection, baseRevision));
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    if (selection) {
      const lines = await this.repo.listStorylineRows(id);
      const lineIds = new Set(lines.map((l) => l.storylineSlug));
      const codex = await this.repo.listCodex(id);
      const bySlug = new Map(codex.map((c) => [c.slug, c]));
      const bound = new Set<string>();
      for (const [i, c] of selection.candidates.entries()) {
        const at = `selection.candidates[${i}]`;
        const ent = bySlug.get(c.character);
        if (!ent) throw new BadRequestException(`${at}: 实体 "${c.character}" 不在设定集中`);
        if (ent.type !== "character") throw new BadRequestException(`${at}: "${c.character}" 不是人物实体(是 ${ent.type})`);
        if (!lineIds.has(c.storyline)) throw new BadRequestException(`${at}: 剧情流 "${c.storyline}" 不存在`);
        if (bound.has(c.storyline)) throw new BadRequestException(`${at}: 剧情流 "${c.storyline}" 被重复绑定`);
        bound.add(c.storyline);
      }
    }
    if (!await this.repo.update(id, { selection }, baseRevision)) this.editConflict(row.revision);
    return this.storylinesOf(id, selection);
  }

  // ---------- 试玩数据组装(ADR-028:草稿试玩与发布快照共用) ----------

  /** 单文件资产 URL(封面/BGM 等非图组引用;图组取首个文件槽) */
  /** 配音资产 → { url, 时长 }(ADR-058):只认本作品已采纳、已就绪的音频 */
  private async resolveVoiceMedia(projectId: string, assetIds: string[]): Promise<Map<string, PlayVoice>> {
    const out = new Map<string, PlayVoice>();
    const ids = [...new Set(assetIds)].filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));
    if (ids.length === 0) return out;
    const rows = await this.repo.conn.select().from(cAssets)
      .where(and(inArray(cAssets.id, ids), eq(cAssets.projectId, projectId), eq(cAssets.kind, "audio"), eq(cAssets.status, "ready"), eq(cAssets.adopted, true)));
    for (const a of await hydrateAssetFiles(this.repo.conn, rows)) {
      if (!a.storageKey) continue;
      const ms = (a.provenance as { durationMs?: unknown } | null)?.durationMs;
      out.set(a.id, { url: storage.publicUrl(a.storageKey), ms: typeof ms === "number" ? ms : 0 });
    }
    return out;
  }

  private async resolveSingleAssetUrls(
    projectId: string,
    assetIds: string[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const ids = assetIds.filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));
    if (ids.length === 0) return out;
    const assets = await this.repo.conn
      .select({ id: cAssets.id, storageKey: cAssets.storageKey, provenance: cAssets.provenance })
      .from(cAssets)
      .where(and(inArray(cAssets.id, ids), eq(cAssets.projectId, projectId)));
    for (const a of await hydrateAssetFiles(this.repo.conn, assets)) {
      if (!a.storageKey) continue;
      const items = (a.provenance as { items?: { slot: string; ext?: string; storageKey?: string }[] } | null)?.items;
      if (Array.isArray(items) && items.length > 0 && items[0]?.ext) {
        out.set(a.id, storage.publicUrl(items[0].storageKey ?? `${a.storageKey}/${items[0].slot}.${items[0].ext}`));
      } else {
        out.set(a.id, storage.publicUrl(a.storageKey));
      }
    }
    return out;
  }

  /**
   * 分镜素材状态(剧情长卷画框与拍点,ADR-053),一次查询批量计算:
   * - 首帧 = 首帧口上的图(第 2A 期:AI 图片节点挑中的、上传的、设定图都算;图要能用,规则同生成时取图);
   * - 视频 = 拍上显式引用的视频(ADR-050),否则该拍最新已采纳的 AI 视频;video: null 表示明确不放;
   * - 缩略图(卷首图同)按拍序找第一个有画面的拍,不限第一拍:有视频且已截好视频首帧图(ADR-070)就用它,
   *   没有视频才取首帧口上的图。缺视频首帧图的视频顺手排队补截(不等结果,下次读到就有)。
   *   thumbAsset 只在用的是一张单独的图时给(卷首图只收整张图片资产,图组里的某一张给不了)。
   */
  private async shotMedia(
    projectId: string,
    shots: Array<Pick<ShotDoc, "id" | "beats" | "board">>,
    codex?: EntityCard[],
  ): Promise<Map<string, { thumbUrl: string | null; thumbAsset?: string; beats: BeatMedia[]; frameUrls: Array<string | null> }>> {
    const rows = await this.repo.conn
      .select({ id: cAssets.id, kind: cAssets.kind, status: cAssets.status, adopted: cAssets.adopted, provenance: cAssets.provenance, meta: cAssets.meta, createdAt: cAssets.createdAt })
      .from(cAssets)
      .where(
        and(
          eq(cAssets.projectId, projectId),
          eq(cAssets.kind, "video"),
          eq(cAssets.adopted, true),
          eq(cAssets.status, "ready"),
          sql`${cAssets.provenance} ? 'beatId'`,
        ),
      )
      .orderBy(desc(cAssets.createdAt));
    const aiVideoOf = new Map<string, string>();
    for (const [k, beat] of latestByBeat(rows)) {
      const [shotId, beatId] = k.split("\u0000");
      if (beat.video) aiVideoOf.set(`${shotId}/${beatId}`, beat.video.id);
    }
    // 首帧口上的图:按引用一次查出,能用的才算(和生成时取图同一条规则)
    const cards =
      codex ??
      (await this.repo.listCodex(projectId)).flatMap((r) => {
        const parsed = EntityCard.safeParse(r.doc);
        return parsed.success ? [parsed.data] : [];
      });
    const firstRef = new Map<string, AssetRef>();
    for (const shot of shots) for (const b of shot.beats) {
      const ref = firstImageOf(firstPortOf(shot as ShotDoc, b.id, cards));
      if (ref) firstRef.set(`${shot.id}/${b.id}`, ref);
    }
    const imageIds = [...new Set([...firstRef.values()].map((r) => r.assetId))].filter((x) => ASSET_ID_RE.test(x));
    const imageRows = imageIds.length === 0 ? [] : await hydrateAssetFiles(this.repo.conn, await this.repo.conn
      .select({ id: cAssets.id, kind: cAssets.kind, status: cAssets.status, adopted: cAssets.adopted, storageKey: cAssets.storageKey, provenance: cAssets.provenance })
      .from(cAssets)
      .where(and(eq(cAssets.projectId, projectId), inArray(cAssets.id, imageIds))));
    const imageRow = new Map(imageRows.map((r) => [r.id, r]));
    const frameUrlOf = (key: string): { url: string; asset?: string } | undefined => {
      const ref = firstRef.get(key);
      const row = ref ? imageRow.get(ref.assetId) : undefined;
      const storageKey = row ? imageStorageKey(row, ref!.variant) : null;
      if (!storageKey) return undefined;
      const whole = !ref!.variant && !Array.isArray((row!.provenance as { items?: unknown } | null)?.items);
      return { url: storage.publicUrl(storageKey), ...(whole ? { asset: ref!.assetId } : {}) };
    };
    // 每拍实际放的视频:拍上显式引用优先,null=明确不放,缺省沿用该拍最新生成好的 AI 视频(生成好即采纳,ADR-094)
    const videoOf = (shotId: string, b: Pick<Shot, "beats">["beats"][number]): string | null =>
      b.video === null ? null : (b.video?.assetId ?? aiVideoOf.get(`${shotId}/${b.id}`) ?? null);
    const videoIds = shots.flatMap((sh) => sh.beats.flatMap((b) => videoOf(sh.id, b) ?? []));
    const posters = await posterUrls(this.repo.conn, videoIds);
    schedulePosters([...new Set(videoIds)].filter((id) => !posters.has(id)));
    const out = new Map<string, { thumbUrl: string | null; thumbAsset?: string; beats: BeatMedia[]; frameUrls: Array<string | null> }>();
    for (const shot of shots) {
      const beats = shot.beats.map<BeatMedia>((b) => {
        if (videoOf(shot.id, b)) return "video";
        return frameUrlOf(`${shot.id}/${b.id}`) ? "frame" : "none";
      });
      const frameUrls = shot.beats.map((b) => frameUrlOf(`${shot.id}/${b.id}`)?.url ?? null);
      const media: { thumbUrl: string | null; thumbAsset?: string; beats: BeatMedia[]; frameUrls: Array<string | null> } = { thumbUrl: null, beats, frameUrls };
      for (const b of shot.beats) {
        const video = videoOf(shot.id, b);
        const poster = video ? posters.get(video) : undefined;
        if (poster) {
          media.thumbUrl = poster;
          break;
        }
        const frame = frameUrlOf(`${shot.id}/${b.id}`);
        if (frame) {
          media.thumbUrl = frame.url;
          if (frame.asset) media.thumbAsset = frame.asset;
          break;
        }
      }
      out.set(shot.id, media);
    }
    return out;
  }

  /**
   * 拍级视频 URL 批量解析(bundle 影闭环):一次查该项目全部 ready 视频资产,
   * 按 `${shotId}/${beatId}` 取最新一条(重生成后旧视频自然被盖住)。
   */
  private async resolveBeatVideoUrls(projectId: string): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const rows = await this.repo.conn
      .select({ id: cAssets.id, storageKey: cAssets.storageKey, provenance: cAssets.provenance, createdAt: cAssets.createdAt })
      .from(cAssets)
      .where(
        and(
          eq(cAssets.projectId, projectId),
          eq(cAssets.kind, "video"),
          eq(cAssets.adopted, true),
          eq(cAssets.status, "ready"),
          sql`${cAssets.provenance} ? 'beatId'`,
        ),
      )
      .orderBy(desc(cAssets.createdAt));
    for (const a of rows) {
      const p = a.provenance as { shotId?: string; beatId?: string } | null;
      if (!a.storageKey || !p?.shotId || !p?.beatId) continue;
      const key = `${p.shotId}/${p.beatId}`;
      if (!out.has(key)) out.set(key, storage.publicUrl(a.storageKey));
    }
    return out;
  }

  /**
   * 组装 PlayBundle(实时读库;发布与草稿试玩共用):
   * 全量 validateProject(含选角卡/每线图结构/实体变量)→ 资产 URL 全解析 → runtime-core 可直接消费。
   * 校验不过抛 400(首个 issue 起拼)。发布时另查章节覆盖(ADR-064 D6:草稿试玩不拦)。
   */
  async assemblePlayBundle(projectId: string, opts: { publish?: boolean; languages?: "live" | "all" | "none" } = {}): Promise<PlayBundle> {
    const row = await this.repo.findById(projectId);
    if (!row) throw new NotFoundException("作品不存在");
    const codexRows = await this.repo.listCodex(projectId);
    const cards = codexRows
      .map((r) => EntityCard.safeParse(r.doc))
      .filter((p) => p.success)
      .map((p) => (p as { data: EntityCard }).data);
    const shotDocs = await this.allShotDocs(projectId);
    const shots = shotDocs.map(({ board: _board, ...shot }) => shot);
    const lineRows = await this.repo.listStorylineRows(projectId);
    const chapters = readChapters(row.chapters);
    const shotById = new Map(shots.map((s) => [s.id, s]));
    const graphs: Array<{ id: string; title: string; graph: Graph; layout?: PlayStoryline["layout"]; backdrop?: PlayStoryline["backdrop"]; route: ChapterRoute | null }> = [];
    // 画卷背景(ADR-063 C9):横版不可用(资产删了、没采纳)就整条不带,竖版不可用只去掉竖版
    const backdropUrls = await this.usableImageUrls(projectId, lineRows.flatMap((l) => backdropIds(l.backdrop)));
    for (const l of lineRows) {
      const direct = Graph.safeParse(l.doc);
      if (!direct.success) throw new ConflictException("旧剧情流需要显式内容迁移,读取不会修改作品");
      // 编辑器排布随包下发(ADR-053),玩家看到与创作者一致的长卷;坏布局直接省略
      const layout = GraphLayoutSchema.safeParse(l.layout ?? null);
      graphs.push({
        id: l.storylineSlug,
        title: l.title,
        graph: direct.data,
        ...(layout.success && Object.keys(layout.data.nodes).length ? { layout: layout.data } : {}),
        ...playBackdrop(l.backdrop, backdropUrls),
        route: readRoute(l.route, { chapters, graph: direct.data, shotOf: (s) => shotById.get(s) }),
      });
    }
    const routeUrls = await this.usableImageUrls(projectId, graphs.flatMap((g) => routePictures(g.route)));
    const selectionParsed = row.selection ? ProjectSelectionT.safeParse(row.selection) : null;

    // 1) 全量校验(借 dsl Project 骨架;这里只借规则,不落库)
    const skeleton = ProjectT.parse({
      schemaVersion: 1,
      meta: { title: row.title, tags: [] },
      premise: row.premise,
      style: { prompt: row.stylePrompt },
      variables: (row.variables as ProjectDetail["variables"]) ?? [],
      codex: cards,
      ...(selectionParsed?.success ? { selection: selectionParsed.data } : {}),
      storylines: graphs.map((g) => ({ id: g.id, title: g.title, graph: g.graph, ...(g.route ? { route: g.route } : {}) })),
      shots: shots.map(({ revision, ...shot }) => shot),
      ...(chapters ? { chapters } : {}),
    });
    // 草稿没写到结局也能试玩(玩到哪算哪),发布要有结局、章节要归齐
    const issues = opts.publish
      ? [...validateProject(skeleton), ...chapterCoverageIssues(skeleton)]
      : validateProject(skeleton).filter((i) => i.incomplete !== "ending");
    // 章节路线走不走得通,只在发布时拦(草稿可以先接一半)
    const loose = opts.publish ? routeProblems(skeleton) : [];
    if (issues.length > 0 || loose.length > 0) this.refuse([...(issues.length ? playProblems(issues, skeleton) : []), ...loose]);

    // 2) 资产 URL 解析(槽位图组 + 单文件:封面/BGM)
    const urlOf = await this.buildUrlOf(projectId, codexRows);
    const slotUrl = (card: EntityCard, slotName: string): string | undefined => {
      const slot = card.visual.slots.find((s) => s.slot === slotName);
      if (!slot) return undefined;
      return (
        urlOf.get(slot.asset.assetId)?.get(slot.asset.variant ?? slotName) ??
        urlOf.get(slot.asset.assetId)?.get(null) ??
        undefined
      );
    };
    const playEntities: PlayEntity[] = cards.map((c) => {
      let portraitUrl: string | undefined;
      for (const s of MAIN_IMAGE_SLOT_ORDER) {
        const u = slotUrl(c, s);
        if (u) { portraitUrl = u; break; }
      }
      // 只定了长相、没出图组的人物用定妆照:选角卡和身份卡不能只剩一个字
      const anchor = c.visual.anchor;
      if (!portraitUrl && anchor) {
        const urls = urlOf.get(anchor.assetId);
        portraitUrl = urls?.get(anchor.variant ?? null) ?? urls?.get(null) ?? undefined;
      }
      return {
        id: c.id,
        name: c.name,
        type: c.type,
        portraitUrl,
        fullFrontUrl: slotUrl(c, "full_front") ?? portraitUrl,
        player: playEntityPlayer(c, cards),
      };
    });
    const entityById = new Map(playEntities.map((e) => [e.id, e]));
    const cardById = new Map(cards.map((c) => [c.id, c]));

    const bgmIds = shots.flatMap((s) => (s.bgm?.asset?.assetId ? [s.bgm.asset.assetId] : []));
    const singleUrls = await this.resolveSingleAssetUrls(projectId, [
      ...(row.coverAssetId ? [row.coverAssetId] : []),
      ...(row.titleImageAssetId ? [row.titleImageAssetId] : []),
      ...(row.titleVideoAssetId ? [row.titleVideoAssetId] : []),
      ...(row.titleMusicAssetId ? [row.titleMusicAssetId] : []),
      ...bgmIds,
      ...shots.flatMap((s) => s.beats.flatMap((b) => (b.sound ? [b.sound.assetId] : []))),
    ]);
    const coverUrl = row.coverAssetId ? singleUrls.get(row.coverAssetId) : undefined;
    const titleImageUrl = row.titleImageAssetId ? singleUrls.get(row.titleImageAssetId) : undefined;
    const titleVideoUrl = row.titleVideoAssetId ? singleUrls.get(row.titleVideoAssetId) : undefined;
    const titleMusicUrl = row.titleMusicAssetId ? singleUrls.get(row.titleMusicAssetId) : undefined;

    const playShots: Record<string, PlayShot> = {};
    const media = await this.shotMedia(projectId, shotDocs, cards);
    // 没挑封面:先用场景图,没有就用故事里最先出现的那张画面(新手常常只出首帧,不出场景图)
    const finalCover =
      coverUrl ??
      playEntities.find((e) => e.type === "scene")?.portraitUrl ??
      storyShotOrder(graphs.map((g) => g.graph), shots.map((s) => s.id)).map((shot) => media.get(shot)?.thumbUrl).find(Boolean) ??
      undefined;
    const videoUrls = await this.resolveBeatVideoUrls(projectId);
    // 拍上显式引用的视频(ADR-050):优先于按 provenance 找的 AI 视频;null = 明确不放
    const beatVideoIds = shots.flatMap((s) => [
      ...s.beats.flatMap((b) => (b.video ? [b.video.assetId] : [])),
      // 待机片段(ADR-063 C8)引用的视频资产,与拍视频同一种解析
      ...(s.choices ?? []).flatMap((c) => (c.idle?.clips ?? []).flatMap((clip) => ("asset" in clip.src ? [clip.src.asset.assetId] : []))),
    ]);
    const beatVideoUrls = beatVideoIds.length ? await this.resolveSingleAssetUrls(projectId, beatVideoIds) : new Map<string, string>();
    const beatVideoOf = (shotId: string, b: Beat): string | undefined =>
      b.video === null ? undefined : b.video ? beatVideoUrls.get(b.video.assetId) : b.id ? videoUrls.get(`${shotId}/${b.id}`) : undefined;
    // 逐行配音(ADR-058):只有台词与配音原文一致的行才播;已采纳、已就绪的音频资产才算
    const voiceMedia = await this.resolveVoiceMedia(projectId, shots.flatMap((s) => [
      ...s.beats.flatMap((b) => b.dialogue.flatMap((l) => (l.voice ? [l.voice.asset.assetId] : []))),
      ...(s.echoes ?? []).flatMap((e) => (e.voice ? [e.voice.asset.assetId] : [])),
    ]).concat(chapterVoiceIds(chapters)));
    const voicesOf = (b: Beat): PlayVoice[] | undefined => {
      const voices = b.dialogue.map((l) => (l.voice && l.voice.text === l.text ? voiceMedia.get(l.voice.asset.assetId) ?? null : null));
      return voices.some(Boolean) ? (voices as PlayVoice[]) : undefined;
    };
    // 待机画面(ADR-063 C8):本幕的拍用它正在用的视频,资产用它自己的地址;解析不到的片段丢掉,一段不剩就不带这张卡
    const idlesOf = (s: Shot): { idles?: Record<string, PlayIdle> } => {
      const idles: Record<string, PlayIdle> = {};
      for (const card of s.choices ?? []) {
        const clips = (card.idle?.clips ?? []).flatMap((clip): PlayIdleClip[] => {
          const beat = "beat" in clip.src ? s.beats.find((b) => b.id === (clip.src as { beat: string }).beat) : undefined;
          const url = "asset" in clip.src ? beatVideoUrls.get(clip.src.asset.assetId) : beat ? beatVideoOf(s.id, beat) : undefined;
          return url ? [{ url, ...(clip.from !== undefined ? { from: clip.from } : {}), ...(clip.to !== undefined ? { to: clip.to } : {}) }] : [];
        });
        if (clips.length) idles[card.id] = { clips };
      }
      return Object.keys(idles).length ? { idles } : {};
    };
    for (const s of shots) {
      playShots[s.id] = {
        id: s.id,
        title: s.title,
        beats: s.beats.map((b, i) => {
          const videoUrl = beatVideoOf(s.id, b);
          // 没有视频就显示首帧(ADR-094);有视频的不带,免得发布包和导出多装一份图
          const frameUrl = videoUrl ? null : media.get(s.id)?.frameUrls[i];
          const voices = voicesOf(b);
          const soundUrl = b.sound ? singleUrls.get(b.sound.assetId) : undefined;
          return { ...bundleBeat(b), ...(videoUrl ? { videoUrl } : {}), ...(frameUrl ? { frameUrl } : {}), ...(voices ? { voices } : {}), ...(soundUrl ? { soundUrl } : {}) };
        }),
        // 待机画面另放 idles(解析成地址);选择卡里不再带原始引用
        choices: (s.choices ?? []).map(({ idle: _idle, ...card }) => card),
        effects: s.effects ?? [],
        ...idlesOf(s),
        bgmUrl: s.bgm?.asset?.assetId ? singleUrls.get(s.bgm.asset.assetId) : undefined,
        ...(media.get(s.id)?.thumbUrl ? { thumbUrl: media.get(s.id)!.thumbUrl! } : {}),
        ...(s.summary ? { summary: s.summary } : {}),
        ...(s.ending ? { ending: s.ending } : {}),
        ...(s.chapter && chapters ? { chapter: s.chapter } : {}),
        // 回响(ADR-063 C7):配音同对白,台词与配音原文一致、资产就绪时才带
        ...(s.echoes?.length
          ? {
              echoes: s.echoes.map((e) => {
                const voice = e.voice && e.voice.text === e.text ? voiceMedia.get(e.voice.asset.assetId) : undefined;
                return { speaker: e.speaker, text: e.text, ...(voice ? { voice } : {}) };
              }),
            }
          : {}),
      };
    }

    // 章节(ADR-064):卷首图、画卷背景取法同剧情线(横版不可用整套不带);评语配音同回响
    let playChapters: PlayChapter[] | undefined;
    if (chapters) {
      const imageUrls = await this.usableImageUrls(projectId, chapterImageIds(chapters));
      playChapters = chapters.map((c) => {
        const coverUrl = c.cover ? imageUrls.get(c.cover.assetId) : undefined;
        return {
          id: c.id,
          title: c.title,
          ...(c.epigraph ? { epigraph: c.epigraph } : {}),
          ...(coverUrl ? { coverUrl } : {}),
          ...playBackdrop(c.backdrop, imageUrls),
          ...(c.recap
            ? {
                recap: {
                  event: c.recap.event,
                  quotes: c.recap.quotes.map((q) => {
                    const voice = q.voice && q.voice.text === q.text ? voiceMedia.get(q.voice.asset.assetId) : undefined;
                    return { speaker: q.speaker, text: q.text, ...(q.condition ? { condition: q.condition } : {}), ...(voice ? { voice } : {}) };
                  }),
                },
              }
            : {}),
        };
      });
    }

    let selection: PlayBundle["selection"];
    if (selectionParsed?.success) {
      selection = {
        prompt: selectionParsed.data.prompt,
        candidates: selectionParsed.data.candidates.map<SelectCandidateView>((c) => {
          const ent = entityById.get(c.character);
          return {
            storylineId: c.storyline,
            character: c.character,
            name: ent?.name ?? c.character,
            portraitUrl: ent?.fullFrontUrl ?? ent?.portraitUrl,
            intro: c.intro ?? cardById.get(c.character)?.profile ?? "",
          };
        }),
      };
    }

    const routeOf = (g: (typeof graphs)[number]): Pick<PlayStoryline, "route"> => {
      const route = playRoute(g.route, g.graph, (s) => shotById.get(s), routeUrls);
      return route ? { route } : {};
    };
    const silent: PlayBundle = {
      schemaVersion: 1,
      meta: { title: row.title, synopsis: row.synopsis ?? undefined, coverUrl: finalCover, ...(titleImageUrl ? { titleImageUrl } : {}), ...(titleVideoUrl ? { titleVideoUrl } : {}), ...(titleMusicUrl ? { titleMusicUrl } : {}) },
      variables: skeleton.variables,
      codex: playEntities,
      ...(selection ? { selection } : {}),
      storylines: graphs.map((g) => ({ id: g.id, title: g.title, graph: g.graph, ...(g.layout ? { layout: g.layout } : {}), ...(g.backdrop ? { backdrop: g.backdrop } : {}), ...routeOf(g) })),
      shots: playShots,
      // 主题与回廊设置随发布快照固化:玩家端重新发布后才更新(ADR-053);
      // 皮肤(版式与纹样包图形快照)一并固化,纹样包代码升级不影响已发布作品(ADR-061 补充五)
      ...(row.theme ? themeAndSkin(normalizeTheme(row.theme)) : {}),
      gallery: normalizeGallery(row.gallery),
      // 图鉴名称(ADR-063 C3):同样随发布固化;没填不写,旧运行时与旧包一致
      ...withCodexLabels(row.codexLabels),
      // 章节(ADR-064):没有章节的作品不写,发布包与之前一致
      ...(playChapters ? { chapters: playChapters } : {}),
    };
    // 视频里在说台词的拍带上每句的开始时间(ADR-101);还没听写的排上,这次先按时间依次展示
    const speech = await this.speechFor(projectId, silent);
    const bundle = withLineCues(silent, (url) => speech.get(url)?.speech);
    // 开启条件够不够得到、会不会一章都打不开(ADR-097):把每种走法都算过才知道
    if (opts.publish && bundle.storylines.some((l) => l.route)) {
      const problems = routePlayProblems(bundle, analyzePaths(bundle, { maxRows: 0 }));
      if (problems.length > 0) this.refuse(problems);
    }
    // 语言叠加层(ADR-074):发布做对玩家开放的语言,草稿试玩做全部加上的语言;只有原文的作品不写
    const which = opts.languages ?? (opts.publish ? "live" : "all");
    if (which !== "none") await this.attachLanguages(projectId, row, skeleton, bundle, which, Boolean(opts.publish));
    return bundle;
  }

  /** 有要改的地方:说人话,带上每一处点过去改哪里(ADR-094) */
  private refuse(problems: PlayProblem[]): never {
    throw new BadRequestException({ message: problemText(problems), problems });
  }

  /** 有台词的拍正在用、还没听写的视频 */
  private async unheardVideos(projectId: string): Promise<string[]> {
    const beats = (await this.allShotDocs(projectId)).flatMap((s) => s.beats.filter((b) => b.dialogue.length > 0 && b.video !== null).map((b) => ({ shot: s.id, beat: b })));
    const own = await this.resolveBeatVideoUrls(projectId);
    const picked = beats.flatMap(({ beat }) => (beat.video ? [beat.video.assetId] : []));
    const pickedUrls = picked.length ? await this.resolveSingleAssetUrls(projectId, picked) : new Map<string, string>();
    const urls = beats.flatMap(({ shot, beat }) => (beat.video ? pickedUrls.get(beat.video.assetId) : own.get(`${shot}/${beat.id}`)) ?? []);
    return [...new Set([...(await speechOf(this.repo.conn, projectId, new Set(urls))).values()].filter((v) => !v.speech).map((v) => v.assetId))];
  }

  /** 有台词的拍正在用的视频(加上 extra 这些地址)的听写结果;还没听写的排进后台 */
  private async speechFor(projectId: string, bundle: PlayBundle, extra: Iterable<string> = []) {
    const beats = Object.values(bundle.shots).flatMap((s) => s.beats).filter((b) => b.videoUrl && b.dialogue.length > 0);
    const found = await speechOf(this.repo.conn, projectId, new Set([...beats.map((b) => b.videoUrl!), ...extra]));
    scheduleSpeech([...new Set([...found.values()].filter((v) => !v.speech).map((v) => v.assetId))]);
    return found;
  }

  /**
   * 给原文包加上语言叠加层(ADR-074)。发布时对玩家开放的语言还有没译的文字就拦下(素材没有语言版本时用原文的);
   * 草稿试玩不拦,没译的显示原文。
   */
  private async attachLanguages(projectId: string, row: CProjectRow, skeleton: ProjectT, bundle: PlayBundle, which: "live" | "all", publish: boolean): Promise<void> {
    const languages = readLanguages(row.languages);
    const targets = languages.targets.filter((t) => which === "all" || t.live).map((t) => t.lang);
    if (targets.length === 0) return;
    const rows = await this.repo.listLocalizations(projectId, [...new Set(targets.flatMap(langFallbacks))]);
    const work: LocalizableWork = {
      title: row.title,
      synopsis: row.synopsis,
      codexLabels: normalizeCodexLabels(row.codexLabels),
      selection: skeleton.selection ?? null,
      codex: skeleton.codex,
      storylines: skeleton.storylines,
      shots: skeleton.shots,
      chapters: skeleton.chapters ?? null,
    };
    const units = workUnits(work, (shotId, beatId) => Boolean(bundle.shots[shotId]?.beats.find((b) => b.id === beatId)?.videoUrl));
    const lite = rows.map(toLite);
    // 译文的配音(ADR-074 第 4 期):同原文配音,只认本作品已采纳、已就绪的音频
    const voiceMedia = await this.resolveVoiceMedia(projectId, lite.flatMap((r) => (r.voice ? [r.voice.asset.assetId] : [])));
    const urlSwaps = await this.mediaUrlSwaps(projectId, lite, targets);
    const versions = [...urlSwaps.values()].flatMap((s) => [...s.plain.values(), ...s.speech.values()]);
    const speech = versions.length ? await this.speechFor(projectId, bundle, versions) : new Map();
    const layers = buildLanguageLayers({ bundle, units, rows: lite, languages, targets, urlSwaps, voiceMedia, speechAt: (url) => speech.get(url)?.speech });
    if (publish) {
      const gaps = targets.filter((l) => layers.missing[l]!.length > 0);
      if (gaps.length > 0) {
        throw new BadRequestException(
          gaps.map((l) => `${LANG_NAMES[l] ?? l}版还有 ${layers.missing[l]!.length} 条文字没翻译(如「${layers.missing[l]![0]!.label}」)`).join("; ") +
            "。译完再发布,或先在发布页「语言」里取消对玩家开放",
        );
      }
    }
    bundle.languages = layers.languages;
    bundle.locales = layers.locales;
  }

  /**
   * 素材语言版本的地址替换表(ADR-074),每种语言一张:原资产的每个文件地址 → 语言版本同一槽位的文件
   * (没有同名槽位用单文件)。原资产或语言版本不属于本作、没就绪、没采纳的跳过(显示原文素材)。
   * 带人声的视频版本另放一张(speech),跟着玩家的配音设置换(ADR-074 第 4 期)。
   */
  private async mediaUrlSwaps(projectId: string, rows: readonly LocalizationRowLite[], targets: readonly string[]): Promise<Map<string, UrlSwaps>> {
    const perLang = new Map(targets.map((l) => [l, resolveMedia(rows, l)] as const));
    const ids = new Set<string>();
    for (const media of perLang.values()) for (const [asset, v] of media) ids.add(asset).add(v.variant);
    const uuids = [...ids].filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));
    const out = new Map<string, UrlSwaps>();
    if (uuids.length === 0) return out;
    const usable = await this.repo.conn
      .select({ id: cAssets.id })
      .from(cAssets)
      .where(and(inArray(cAssets.id, uuids), eq(cAssets.projectId, projectId), eq(cAssets.status, "ready"), eq(cAssets.adopted, true)));
    const ok = new Set(usable.map((r) => r.id));
    const files = (await assetFileRows(this.repo.conn, [...ok])).filter((f) => f.blob.state === "ready");
    const filesOf = (id: string) => files.filter((f) => f.assetId === id);
    for (const [lang, media] of perLang) {
      const plain = new Map<string, string>();
      const speech = new Map<string, string>();
      for (const [asset, { variant, speech: talking }] of media) {
        if (!ok.has(asset) || !ok.has(variant)) continue;
        const target = filesOf(variant);
        for (const f of filesOf(asset)) {
          const to = target.find((x) => x.slot === f.slot) ?? target.find((x) => x.slot === "") ?? (f.slot === "" ? target[0] : undefined);
          if (to) (talking ? speech : plain).set(storage.publicUrl(f.blob.storageKey), storage.publicUrl(to.blob.storageKey));
        }
      }
      out.set(lang, { plain, speech });
    }
    return out;
  }

  /**
   * 玩家会看到、听到的作品素材(ADR-074 翻译页「素材」一节):草稿试玩包(只有原文)里用到的文件对回资产。
   * 配音(按句生成的语音)不算,它跟着台词走(第 4 期);纹样包位图不属于作品。草稿组装不出来时为 null。
   */
  async playerAssets(projectId: string, row: CProjectRow): Promise<PlayerAsset[] | null> {
    let bundle: PlayBundle;
    try {
      bundle = await this.assemblePlayBundle(projectId, { languages: "none" });
    } catch (err) {
      if (err instanceof BadRequestException) return null;
      throw err;
    }
    const packUrls = new Set(Object.values(bundle.skin?.assets ?? {}).flatMap((a) => Object.values(a ?? {})));
    const urls = new Set(fileUrls(bundle).filter((u) => !packUrls.has(u)));
    const assets = await this.repo.conn
      .select()
      .from(cAssets)
      .where(and(eq(cAssets.projectId, projectId), eq(cAssets.status, "ready"), eq(cAssets.adopted, true)));
    const files = (await assetFileRows(this.repo.conn, assets.map((a) => a.id))).filter((f) => f.blob.state === "ready");
    const shotTitle = new Map(Object.values(bundle.shots).map((s) => [s.id, s.title] as const));
    const entityName = new Map(bundle.codex.map((e) => [e.id, e.name] as const));
    const KIND_NAMES: Record<string, string> = { image: "图片", video: "视频", audio: "音频" };
    const out: PlayerAsset[] = [];
    for (const a of assets) {
      if (a.kind !== "image" && a.kind !== "video" && a.kind !== "audio") continue;
      const p = (a.provenance ?? {}) as { text?: unknown; shotId?: unknown; entitySlug?: unknown; storylineTitle?: unknown };
      if (a.kind === "audio" && typeof p.text === "string") continue; // 按句生成的配音
      const used = files.filter((f) => f.assetId === a.id && urls.has(storage.publicUrl(f.blob.storageKey)));
      if (!used.length) continue;
      const where: string[] = [];
      if (a.id === row.coverAssetId) where.push("封面");
      if (a.id === row.titleImageAssetId) where.push("标题图");
      if (a.id === row.titleVideoAssetId) where.push("标题画面视频");
      if (a.id === row.titleMusicAssetId) where.push("标题画面配乐");
      if (typeof p.shotId === "string") where.push(`分镜「${shotTitle.get(p.shotId) ?? p.shotId}」`);
      if (typeof p.entitySlug === "string") where.push(`设定集「${entityName.get(p.entitySlug) ?? p.entitySlug}」`);
      if (typeof p.storylineTitle === "string") where.push(`剧情线「${p.storylineTitle}」画卷`);
      out.push({ assetId: a.id, kind: a.kind, name: a.displayName ?? KIND_NAMES[a.kind]!, url: storage.publicUrl(used[0]!.blob.storageKey), where });
    }
    return out;
  }

  /**
   * 可译的作品内容与「这一拍放不放视频」(翻译页用;不做全量校验,草稿有问题也能翻)。
   * 视频判定同组装:拍上显式引用优先,null = 明确不放,缺省看这一拍有没有已采纳的 AI 视频
   */
  /**
   * 小秘书工作副本里的多语言(ADR-088):没加别的语言返回 undefined。放视频的拍(不登记旁白)和翻译页同一条规则:
   * 拍上明确指定了视频,或没指定时这一拍有采纳的 AI 视频
   */
  async assistantL10n(projectId: string, row: CProjectRow, shots: readonly Shot[]): Promise<L10nState | undefined> {
    const languages = readLanguages(row.languages);
    if (!languages.targets.length) return undefined;
    const aiVideos = await this.resolveBeatVideoUrls(projectId);
    const videoBeats = shots.flatMap((s) => s.beats.flatMap((b) => {
      const has = b.video === null ? false : b.video ? true : aiVideos.has(`${s.id}/${b.id}`);
      return has ? [`${s.id}/${b.id}`] : [];
    }));
    return { ...(await assistantL10nRows(this.repo, projectId, row)), videoBeats };
  }

  async localizableWork(projectId: string, row: CProjectRow): Promise<{ work: LocalizableWork; hasVideo: (shotId: string, beatId: string) => boolean }> {
    const cards = (await this.repo.listCodex(projectId)).flatMap((r) => {
      const p = EntityCard.safeParse(r.doc);
      return p.success ? [p.data] : [];
    });
    const shots = (await this.allShots(projectId)).map(({ revision: _revision, ...shot }) => shot);
    const chapters = readChapters(row.chapters);
    const shotById = new Map(shots.map((s) => [s.id, s]));
    const storylines = (await this.repo.listStorylineRows(projectId)).flatMap((l) => {
      const g = Graph.safeParse(l.doc);
      if (!g.success) return [];
      return [{ id: l.storylineSlug, title: l.title, graph: g.data, route: readRoute(l.route, { chapters, graph: g.data, shotOf: (s) => shotById.get(s) }) }];
    });
    const selection = row.selection ? ProjectSelectionT.safeParse(row.selection) : null;
    const aiVideos = await this.resolveBeatVideoUrls(projectId);
    const explicit = new Map(shots.flatMap((s) => s.beats.flatMap((b) => (b.id ? [[`${s.id}/${b.id}`, b.video] as const] : []))));
    const hasVideo = (shotId: string, beatId: string) => {
      const v = explicit.get(`${shotId}/${beatId}`);
      return v === null ? false : v ? true : aiVideos.has(`${shotId}/${beatId}`);
    };
    return {
      work: {
        title: row.title,
        synopsis: row.synopsis,
        codexLabels: normalizeCodexLabels(row.codexLabels),
        selection: selection?.success ? selection.data : null,
        codex: cards,
        storylines,
        shots,
        chapters,
      },
      hasVideo,
    };
  }

  /** 草稿试玩数据(作者;实时读库) */
  async playdata(user: Pick<AuthUser, "id">, id: string): Promise<PlayBundle> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    return this.assemblePlayBundle(id);
  }

  /** 作品主题自带的位图地址;主题没有位图、或素材还没同步好时为 null */
  async themeArt(user: Pick<AuthUser, "id">, id: string): Promise<ThemeArt | null> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const assets = row.theme ? packAssetUrls(normalizeTheme(row.theme).ornament) : undefined;
    return assets ? { assets } : null;
  }

  /** 发布(ADR-028):归属 → 组装校验(不过 400)→ 不可达线阻断 → 版本快照(append-only)→ status=published。 */
  async publish(
    user: AuthUser,
    id: string,
    changelog: string | undefined,
    requestKey: string,
  ): Promise<{ version: number; publishedAt: string }> {
    // 在事务外先把没听写的视频听完(ADR-101):事务里看不到之后才写进来的结果
    if (!this.repo.inTransaction && (await this.repo.findOwned(id, user.id))) await settleSpeech(await this.unheardVideos(id));
    if (!this.repo.inTransaction) return repeatableRead(tx => new ProjectsService(new ProjectsRepository(tx as unknown as ProjectsRepository['conn'], true), this.llm).publish(user, id, changelog, requestKey));
    const owned = await this.repo.findOwned(id, user.id);
    if (!owned) throw new NotFoundException("作品不存在(或不属于你)");
    // 管理员因举报下架的作品(ADR-049),作者不能自行重新发布
    if (owned.takenDownAt) throw new ForbiddenException("作品已被管理员下架,如有异议请联系管理员");

    const [previous] = await this.repo.conn.select().from(cProjectVersions).where(and(eq(cProjectVersions.projectId, id), eq(cProjectVersions.requestKey, requestKey)));
    if (previous) {
      if (previous.changelog !== (changelog?.trim() || null)) throw new ConflictException('幂等键已用于不同发布请求');
      return { version: previous.version, publishedAt: previous.publishedAt.toISOString() };
    }
    await this.repo.conn.select({ id: cProjects.id }).from(cProjects).where(eq(cProjects.id, id)).for('update');
    const bundle = await this.assemblePlayBundle(id, { publish: true }); // 校验不过抛 400(带 issues;含章节覆盖)

    // 不可达线阻断:选角卡存在时,每条剧情流必须被候选行绑定
    if (bundle.selection) {
      const bound = new Set(bundle.selection.candidates.map((c) => c.storylineId));
      const unreachable = bundle.storylines.filter((s) => !bound.has(s.id));
      if (unreachable.length > 0) {
        throw new BadRequestException(
          `存在未被选角卡绑定的剧情流(玩家无法进入): ${unreachable.map((s) => s.title || s.id).join("、")}`,
        );
      }
    }

    const codex = await this.repo.listCodex(id), shotRows = await this.repo.listShotRows(id), lines = await this.repo.listStorylineRows(id);
    // 画布板(第 2A 期):已连线的部分进源快照,它引用的图收进这个版本的文件清单和快照素材,只供改编复制,不进发布包。
    // 发布时不能用的图(没就绪、删了、还在生成)不拦发布,这条线不进快照;能不能用和生成时取图同一条规则,文件要已登记
    // 封面和标题图也可以直接用出好的画面(ADR-094):不用先采纳
    const pictureIds = [owned.coverAssetId, owned.titleImageAssetId].filter((x): x is string => Boolean(x));
    const boardRefIds = [...new Set([...pictureIds, ...shotRows.flatMap(s => boardImageRefs(readShotDoc(s.id, { doc: s.doc, board: s.board }).board).map(r => r.assetId))])].filter(x => ASSET_ID_RE.test(x));
    const boardRows = boardRefIds.length ? await this.repo.conn.select().from(cAssets).where(and(eq(cAssets.projectId, id), inArray(cAssets.id, boardRefIds))) : [];
    const boardFiles = await assetFileRows(this.repo.conn, boardRows.map(a => a.id));
    const fileOf = <F extends { assetId: string; slot: string }>(files: F[], assetId: string, slot?: string): F | undefined => {
      const refs = files.filter(f => f.assetId === assetId);
      return refs.find(f => f.slot === (slot ?? '')) ?? refs.find(f => f.slot === '') ?? (slot ? undefined : refs[0]);
    };
    const boardUsable = (ref: AssetRef): boolean => {
      const row = boardRows.find(a => a.id === ref.assetId);
      return Boolean(row && imageUsable(row, ref.variant) && fileOf(boardFiles, ref.assetId, ref.variant)?.blob.state === 'ready');
    };
    const snapshotBoards = new Map(shotRows.map(s => [s.id, wiredBoardOf(readShotDoc(s.id, { doc: s.doc, board: s.board }).board, boardUsable)]));
    const boardRequests = [...snapshotBoards.values()].flatMap(b => boardImageRefs(b));
    const adoptedAssets = await this.repo.conn.select().from(cAssets).where(and(eq(cAssets.projectId, id), eq(cAssets.status, 'ready'), eq(cAssets.adopted, true)));
    const allAssets = [...adoptedAssets, ...boardRows.filter(a => !adoptedAssets.some(x => x.id === a.id) && (boardRequests.some(r => r.assetId === a.id) || (pictureIds.includes(a.id) && imageUsable(a))))];
    const allReferences = await assetFileRows(this.repo.conn, allAssets.map(a => a.id));
    // 纹样包素材(B2c)不属于作品资产,不参与下面的引用核对,另行绑定
    const packUrls = new Set(Object.values(bundle.skin?.assets ?? {}).flatMap(a => Object.values(a ?? {})));
    const urls = new Set(fileUrls(bundle).filter(u => !packUrls.has(u)));
    const requested: Array<{ id: string; slot?: string }> = [];
    const scan = (value: unknown, slot?: string) => {
      if (Array.isArray(value)) value.forEach(v => scan(v, slot));
      else if (value && typeof value === 'object') {
        const object = value as Record<string, unknown>;
        if (typeof object.assetId === 'string') requested.push({ id: object.assetId, slot: typeof object.variant === 'string' ? object.variant : slot });
        for (const v of Object.values(object)) scan(v, typeof object.slot === 'string' ? object.slot : slot);
      }
    };
    const chapters = readChapters(owned.chapters);
    // 章节路线(ADR-097):关着的也进源快照(改编、导出时接好的线还在),删掉的章和幕先去掉
    const shotById = new Map(shotRows.map(s => [s.id, this.readShot(s.id, s.doc)]));
    const routes = new Map(lines.map(l => {
      const g = Graph.safeParse(l.doc);
      return [l.storylineSlug, readRoute(l.route, { chapters, ...(g.success ? { graph: g.data, shotOf: (s: string) => shotById.get(s) } : {}) })] as const;
    }));
    codex.forEach(c => scan(c.doc)); shotRows.forEach(s => scan(s.doc)); lines.forEach(l => { scan(l.backdrop); scan(routes.get(l.storylineSlug)); }); scan(chapters); if (owned.coverAssetId) requested.push({ id: owned.coverAssetId }); if (owned.titleImageAssetId) requested.push({ id: owned.titleImageAssetId });
    // 标题画面的视频与配乐(ADR-102)
    for (const x of [owned.titleVideoAssetId, owned.titleMusicAssetId]) if (x) requested.push({ id: x });
    for (const ref of boardRequests) requested.push({ id: ref.assetId, ...(ref.variant ? { slot: ref.variant } : {}) });
    const usedIds = new Set<string>();
    for (const request of requested) {
      if (!/^[a-f0-9-]{36}$/i.test(request.id)) continue; // 旧DSL占位引用无实际文件,保持明确的空媒体。
      const file = fileOf(allReferences, request.id, request.slot);
      if (!file || file.blob.state !== 'ready') throw new ConflictException('作品引用了未采纳、缺失或未完成回填的资产,请先核对');
      usedIds.add(request.id); urls.add(storage.publicUrl(file.blob.storageKey));
    }
    const manifest: FileManifestEntry[] = [];
    for (const url of urls) {
      const [blob] = await this.repo.conn.select().from(cBlobs).where(and(eq(cBlobs.backend, 'local'), eq(cBlobs.storageKey, localKeyOf(url)!)));
      if (!blob || blob.state !== 'ready' || !blob.sha256 || blob.size === null) throw new ConflictException('发布资产尚未完成文件目录校验,请先回填并核对缺失文件');
      if (!allReferences.some(ref => ref.blob.id === blob.id)) throw new ConflictException('发布文件不属于当前作品的已采纳引用');
      manifest.push({ blobId: blob.id, backend: blob.backend, storageKey: blob.storageKey, url, sha256: blob.sha256, size: blob.size, mime: blob.mime });
    }
    // 网页字体子集(A3b):不属于任何资产,作为发布版本自己的文件登记(内容寻址、绑定版本后不会被回收)
    const font = await buildPlayerFont(id, bundle, env.PLAYER_FONT_DIR);
    if (font) {
      await storage.put(font.storageKey, font.bytes);
      const blob = await registerBlob(this.repo.conn as unknown as JobTransaction, { backend: 'local', storageKey: font.storageKey, sha256: font.sha256, size: font.bytes.byteLength, mime: 'font/woff2' });
      const url = storage.publicUrl(font.storageKey);
      bundle.fonts = [{ family: font.family, url }];
      manifest.push({ blobId: blob.id, backend: blob.backend, storageKey: blob.storageKey, url, sha256: blob.sha256!, size: blob.size!, mime: blob.mime });
    }
    // 纹样包位图素材(B2c):已同步、登记过的才绑定到版本,导出按 URL 扫描打包
    for (const entry of await packAssetManifest(bundle.skin?.assets, this.repo.conn)) if (!manifest.some(m => m.url === entry.url)) manifest.push(entry);
    const keys = new Set(manifest.map(f => f.storageKey));
    const references = allReferences.filter(f => f.blob.state === 'ready' && keys.has(f.blob.storageKey));
    // 视频与各幕首帧(回廊、结局卡的缩略图)不由剧本 assetId 引用,按发布文件清单收进源快照,改编时才能复制过去
    const beatFrame = (a: (typeof allAssets)[number]) => a.kind === 'image' && typeof (a.provenance as { beatId?: unknown } | null)?.beatId === 'string';
    for (const asset of allAssets) if ((asset.kind === 'video' || beatFrame(asset)) && references.some(f => f.assetId === asset.id)) usedIds.add(asset.id);
    // 素材的语言版本与译文的配音(ADR-074):叠加层里用到的同样收进源快照
    const localizations = await this.repo.listLocalizations(id);
    const voiceOfRow = (l: (typeof localizations)[number]) => (l.kind === 'text' ? readRowVoice(l.voice) : null);
    for (const l of localizations) {
      if (l.kind === 'media' && references.some(f => f.assetId === l.value)) usedIds.add(l.value);
      const v = voiceOfRow(l);
      if (v && references.some(f => f.assetId === v.asset.assetId)) usedIds.add(v.asset.assetId);
    }
    const selectedRefs = references.filter(f => usedIds.has(f.assetId));
    // 译文、音色表随源快照走(改编时一起复制);素材条目只留两头资产都在快照里的,配音只留音频在快照里的
    const snapshotLocalizations = localizations
      .filter(l => l.kind !== 'media' || (usedIds.has(l.value) && usedIds.has(l.key.slice('asset/'.length))))
      .map(l => {
        const v = voiceOfRow(l);
        return { lang: l.lang, key: l.key, kind: l.kind, value: l.value, source: l.source, ...(v && usedIds.has(v.asset.assetId) ? { voice: v } : {}), ...(l.speech ? { speech: true } : {}), origin: l.origin, reviewed: l.reviewed };
      });
    const source: PublicationSource = { formatVersion: PUBLICATION_SOURCE_FORMAT,
      project: { title: owned.title, synopsis: owned.synopsis, premise: owned.premise, stylePrompt: owned.stylePrompt, variables: owned.variables, selection: owned.selection, coverAssetId: owned.coverAssetId, ...(owned.titleImageAssetId ? { titleImageAssetId: owned.titleImageAssetId } : {}),
        ...(owned.titleVideoAssetId ? { titleVideoAssetId: owned.titleVideoAssetId } : {}), ...(owned.titleMusicAssetId ? { titleMusicAssetId: owned.titleMusicAssetId } : {}),
        ...(owned.theme ? { theme: normalizeTheme(owned.theme) } : {}), ...withCodexLabels(owned.codexLabels), ...(chapters ? { chapters } : {}),
        ...(owned.languages ? { languages: readLanguages(owned.languages) } : {}) },
      ...(snapshotLocalizations.length ? { localizations: snapshotLocalizations } : {}),
      codex: codex.map(c => ({ ...c, doc: codexDocForCopy(c.doc) })), shots: shotRows.map(s => ({ slug: s.id, title: s.title, revision: s.revision, doc: this.readShot(s.id, s.doc), board: snapshotBoards.get(s.id)! })),
      storylines: lines.map(l => ({ slug: l.storylineSlug, title: l.title, doc: l.doc, version: l.version, ...(l.backdrop ? { backdrop: l.backdrop } : {}), ...(routes.get(l.storylineSlug) ? { route: routes.get(l.storylineSlug) } : {}) })),
      assets: allAssets.filter(a => selectedRefs.some(f => f.assetId === a.id)).map(a => {
        const p = (a.provenance ?? {}) as Record<string, unknown>, group = Array.isArray(p.items) ? p.items as Array<Record<string, unknown>> : [];
        return { id: a.id, kind: a.kind, source: a.source, displayName: a.displayName, backend: a.backend,
          provenance: a.kind === 'video' ? { shotId: p.shotId, beatId: p.beatId, durationSec: p.durationSec } : a.kind === 'audio' ? { durationMs: p.durationMs } : beatFrame(a) ? { shotId: p.shotId, beatId: p.beatId } : group.length ? { items: group.filter(i => selectedRefs.some(f => f.assetId === a.id && f.slot === i.slot)).map(i => ({ slot: i.slot, ext: i.ext })) } : {} };
      }), files: selectedRefs.map(f => ({ assetId: f.assetId, slot: f.slot, blobId: f.blob.id })) };
    const version = owned.publishedVersion + 1;
    const inserted = await this.repo.insertVersion(id, { version, bundle, sourceSnapshot: source, fileManifest: manifest, requestKey,
      changelog: changelog?.trim() || null, publishedBy: user.id });
    const [saved] = await this.repo.conn.select({ id: cProjectVersions.id }).from(cProjectVersions).where(and(eq(cProjectVersions.projectId, id), eq(cProjectVersions.version, version)));
    for (const file of manifest) await bindVersionFile(this.repo.conn as unknown as JobTransaction, saved!.id, file.url, file.blobId);
    await this.repo.conn.update(cProjects).set({ publishedVersion: version, status: 'published', updatedAt: new Date() }).where(eq(cProjects.id, id));
    return { version: inserted.version, publishedAt: inserted.publishedAt.toISOString() };
  }

  /** 下线(status=offline,版本保留;再发布出新版)。 */
  async offline(user: AuthUser, id: string): Promise<{ status: "offline" }> {
    const owned = await this.repo.findOwned(id, user.id);
    if (!owned) throw new NotFoundException("作品不存在(或不属于你)");
    await this.repo.setStatus(id, "offline");
    return { status: "offline" };
  }

  async create(user: AuthUser, input: ProjectCreateInput): Promise<ProjectDetail> {
    const row = await this.repo.create({
      ownerId: user.id,
      title: input.title,
      synopsis: input.synopsis ?? null,
    });
    return ProjectsRepository.toDetail(row);
  }

  async update(user: AuthUser, id: string, patch: ProjectUpdateInput): Promise<ProjectDetail> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).update(user, id, patch));
    const existing = await this.repo.findOwned(id, user.id);
    if (!existing) throw new NotFoundException("作品不存在(或不属于你)");
    if (patch.variables) {
      // 变量集自洽校验(声明层:重名/类型/范围;跨引用在图/分镜保存时校验)
      const issues = validateVariables(patch.variables);
      if (issues.length > 0) {
        throw new BadRequestException(issues.map((i) => `${i.at}: ${i.message}`).join("; "));
      }
    }
    const fields: Parameters<ProjectsRepository["update"]>[1] = {};
    if (patch.title !== undefined) fields.title = patch.title;
    if (patch.synopsis !== undefined) fields.synopsis = patch.synopsis;
    if (patch.premise !== undefined) fields.premise = patch.premise;
    if (patch.stylePrompt !== undefined) fields.stylePrompt = patch.stylePrompt;
    if (patch.variables !== undefined) fields.variables = patch.variables;
    if (patch.visibility !== undefined) fields.visibility = patch.visibility;
    if (patch.allowRemix !== undefined) fields.allowRemix = patch.allowRemix;
    if (patch.theme !== undefined) {
      const issue = patch.theme === null ? null : ornamentIssue(patch.theme);
      if (issue) throw new BadRequestException(`theme.ornament: ${issue}`);
      fields.theme = patch.theme === null ? null : normalizeTheme(patch.theme);
    }
    if (patch.gallery !== undefined) fields.gallery = normalizeGallery(patch.gallery);
    if (patch.codexLabels !== undefined) fields.codexLabels = normalizeCodexLabels(patch.codexLabels);
    if (patch.narratorVoice !== undefined) fields.narratorVoice = patch.narratorVoice;
    if (patch.chapters !== undefined) fields.chapters = await this.checkedChapters(id, existing, patch);
    if (patch.languages !== undefined) fields.languages = await this.checkedLanguages(id, existing, patch.languages);
    if (patch.genDefaults !== undefined) fields.genDefaults = await this.checkedGenDefaults(patch.genDefaults, user.id);
    if (patch.coverAssetId !== undefined) {
      if (patch.coverAssetId) await this.checkImageAsset(id, patch.coverAssetId, "封面");
      fields.coverAssetId = patch.coverAssetId;
    }
    if (patch.titleImageAssetId !== undefined) {
      if (patch.titleImageAssetId) await this.checkImageAsset(id, patch.titleImageAssetId, "标题图");
      fields.titleImageAssetId = patch.titleImageAssetId;
    }
    if (patch.titleVideoAssetId !== undefined) {
      if (patch.titleVideoAssetId) await this.checkTitleMedia(id, patch.titleVideoAssetId, "video", "标题画面视频");
      fields.titleVideoAssetId = patch.titleVideoAssetId;
    }
    if (patch.titleMusicAssetId !== undefined) {
      if (patch.titleMusicAssetId) await this.checkTitleMedia(id, patch.titleMusicAssetId, "audio", "标题画面配乐");
      fields.titleMusicAssetId = patch.titleMusicAssetId;
    }
    const row = await this.repo.update(id, fields, patch.baseRevision);
    if (!row) this.editConflict(existing.revision);
    return this.withCoverUrl(id, row!);
  }

  /**
   * 作品生成默认(分镜改版第 2B 期;ADR-082 存模型标识):视频模型要在创作者可选的列表里且没下线;
   * 分辨率要是这部作品默认会用的那个模型有的档,按能力表的写法存;写提示词的模型要在创作者可选的文本模型里且没下线。
   * 之后模型下线时,读的时候显示「（已下线）」,生成时拦下来让创作者换一个,这里不管。
   * AI 小秘书应用改作品生成默认的改动时也调它(在应用的事务里,ADR-089)。
   */
  async checkedGenDefaults(next: NonNullable<ProjectUpdateInput["genDefaults"]>, userId?: string): Promise<NonNullable<ProjectUpdateInput["genDefaults"]>> {
    const { items } = await this.llm.listVideoModels();
    const chosen = next.videoModelKey ? items.find((m) => m.key === next.videoModelKey) : undefined;
    if (next.videoModelKey && !chosen) throw new BadRequestException("genDefaults.videoModelKey: 这个视频模型现在不能选(没开放给创作者或分镜页还不认识)");
    if (chosen?.offline) throw new BadRequestException(`genDefaults.videoModelKey: 模型「${chosen.label}」已下线,请换一个模型`);
    const out: NonNullable<ProjectUpdateInput["genDefaults"]> = { ...(chosen ? { videoModelKey: chosen.key } : {}) };
    if (next.resolution) {
      const model = chosen ?? items.find((m) => m.isDefault);
      if (!model) throw new BadRequestException("genDefaults.resolution: 后台还没有可用的视频模型,先不能定分辨率");
      const caps = model.capabilities.resolutions;
      const hit = caps.find((r) => r.toLowerCase() === next.resolution!.toLowerCase());
      if (caps.length > 0 && !hit) throw new BadRequestException(`genDefaults.resolution: ${model.label} 没有 ${next.resolution} 这一档`);
      out.resolution = hit ?? next.resolution;
    }
    if (next.promptModelKey) {
      const { items: text } = await this.llm.listTextModels(userId);
      const hit = text.find((m) => m.key === next.promptModelKey);
      if (!hit) throw new BadRequestException("genDefaults.promptModelKey: 这个模型现在不能用来写提示词(没开放给创作者)");
      if (hit.local?.problem) throw new BadRequestException(`genDefaults.promptModelKey: ${hit.local.problem}`);
      if (hit.offline) throw new BadRequestException(`genDefaults.promptModelKey: 模型「${hit.label}」已下线,请换一个模型`);
      out.promptModelKey = hit.key;
    }
    return out;
  }

  /**
   * 语言设置(ADR-074):原文与加上的语言都得是播放器支持的语言(可带地区,如 en-US);
   * 已经有译文时原文语言不能改(译文是照着原文译的)。去掉的语言译文保留,再加回来还在
   */
  private async checkedLanguages(id: string, existing: { languages: unknown }, next: NonNullable<ProjectUpdateInput["languages"]>): Promise<NonNullable<ProjectUpdateInput["languages"]>> {
    const supported = (lang: string) => (CONTENT_LANGS as readonly string[]).includes(lang.split("-")[0]!);
    const bad = [next.source, ...next.targets.map((t) => t.lang)].find((l) => !supported(l));
    if (bad) throw new BadRequestException(`暂不支持这种语言:${bad}(目前支持 ${CONTENT_LANGS.join("、")})`);
    const before = readLanguages(existing.languages);
    if (next.source !== before.source && (await this.repo.listLocalizations(id)).length > 0) {
      throw new BadRequestException("已经有译文了,原文语言不能改");
    }
    return next;
  }

  /**
   * 章节整体写入(ADR-064 D5):评语说话人、条件变量与 @ 引用按设定集校验;卷首图与画卷背景须是本作已采纳的图片,
   * 评语配音须是本作已就绪的音频。删掉的章,归它的分镜同一事务变成未分章。返回要写的列值(空 = null)。
   */
  private async checkedChapters(
    id: string,
    existing: { chapters: unknown; variables: unknown },
    patch: ProjectUpdateInput,
  ): Promise<ProjectT["chapters"] | null> {
    const chapters = patch.chapters ?? [];
    const cards = (await this.repo.listCodex(id))
      .map((r) => EntityCard.safeParse(r.doc))
      .flatMap((p) => (p.success ? [p.data] : []));
    const variables = patch.variables ?? ((existing.variables as ProjectDetail["variables"]) ?? []);
    const issues = validateChapters(chapters, { codex: cards, variables });
    if (issues.length > 0) throw new BadRequestException(issues.slice(0, 3).map((i) => `${i.at}: ${i.message}`).join("; "));
    const images = await this.usableImageUrls(id, chapterImageIds(chapters));
    const badImage = chapterImageIds(chapters).find((x) => !images.has(x));
    if (badImage) throw new BadRequestException(`章节的卷首图或画卷背景 ${badImage} 不存在、不属于本作品、尚未就绪或未采纳`);
    const voiceIds = [...new Set(chapterVoiceIds(chapters))];
    if (voiceIds.length > 0) {
      const uuidOk = voiceIds.filter((x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));
      const found = uuidOk.length
        ? await this.repo.conn
            .select({ id: cAssets.id })
            .from(cAssets)
            .where(and(inArray(cAssets.id, uuidOk), eq(cAssets.projectId, id), eq(cAssets.kind, "audio"), eq(cAssets.status, "ready")))
        : [];
      const ok = new Set(found.map((r) => r.id));
      const bad = voiceIds.find((x) => !ok.has(x));
      if (bad) throw new BadRequestException(`评语配音 ${bad} 不存在、不属于本作品或尚未就绪`);
    }
    const kept = new Set(chapters.map((c) => c.id));
    const removed = (readChapters(existing.chapters) ?? []).map((c) => c.id).filter((c) => !kept.has(c));
    await this.repo.clearShotChapters(id, removed);
    return chapters.length > 0 ? chapters : null;
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    if (!this.repo.inTransaction) return this.repo.transaction(id, repo => new ProjectsService(repo, this.llm).remove(user, id));
    const existing = await this.repo.findOwned(id, user.id);
    if (!existing) throw new NotFoundException("作品不存在(或不属于你)");
    await this.repo.delete(id);
  }
}

/**
 * 小秘书用的多语言:语言设置和各语言(含回退链上的)的文字译文。videoBeats 留空 = 不带视频的判断
 * (应用改动时用:只按条目名找译文,不需要知道哪些拍放视频);没加别的语言时 targets 为空。
 */
export async function assistantL10nRows(repo: ProjectsRepository, projectId: string, row: Pick<CProjectRow, "languages" | "codexLabels">): Promise<L10nState> {
  const languages = readLanguages(row.languages);
  const rows: Record<string, L10nRow[]> = {};
  if (languages.targets.length) {
    for (const r of await repo.listLocalizations(projectId, l10nLangsToLoad(languages.targets))) {
      if (r.kind !== "text") continue;
      (rows[r.lang] ??= []).push({ key: r.key, value: r.value, source: r.source, ...(r.origin ? { origin: r.origin } : {}), reviewed: r.reviewed });
    }
  }
  return { source: languages.source, targets: languages.targets, codexLabels: normalizeCodexLabels(row.codexLabels) ?? null, videoBeats: [], rows };
}
