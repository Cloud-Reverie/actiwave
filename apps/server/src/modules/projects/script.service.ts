import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import {
  EntityCard,
  Graph,
  Shot,
  ShotBoard,
  ProjectSelection,
  boardForCopy,
  boardImageRefs,
  emptyBoard,
  exportScript,
  wiredBoardOf,
  importScript,
  readLanguages,
  type Chapter,
  type RouteShotOf,
  type ScriptBoard,
  type ScriptFile,
  type ScriptIssue,
  type ScriptLocalization,
  type ScriptProjectInfo,
  type ScriptSource,
  type ScriptStoryline,
  type VariableDecl,
} from "@actiwave/dsl";
import {
  cAssets,
  cCodexEntities,
  cLocalizations,
  cProjectHistory,
  cProjectVersions,
  cProjects,
  cShots,
  cStoryboardMaps,
  type CProjectRow,
  type LocalizationRow,
  type PublicationLocalization,
  PUBLICATION_SOURCE_FORMAT,
  type PublicationSource,
} from "@actiwave/db";
import { GraphLayoutSchema, type ScriptImportResult } from "@actiwave/api";
import { normalizeCodexLabels, normalizeGallery, type PlayBundle } from "@actiwave/runtime-core";
import { normalizeTheme, ornamentIssue, ownTheme, themeIdFrom } from "@actiwave/theme";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { readRowVoice } from "./localization-layers";
import { ProjectsRepository } from "./projects.repository";
import { ProjectsService } from "./projects.service";
import { readChapters } from "./chapters";
import { readRoute } from "./chapter-route";
import { imageUsable } from "../assets/usable-image";
import { readShotDoc } from "./shot-ops";

/** 导入时的画布排布:手写剧本可只给节点坐标,出发点偏好缺省为空 */
const ImportLayout = GraphLayoutSchema.extend({ edgePrefs: GraphLayoutSchema.shape.edgePrefs.default({}) });

/**
 * 剧本导入导出(整改计划 3.2,ADR-059)。文件格式与校验在 @actiwave/dsl script.ts;
 * 这里负责从库里组装导出源、按目标作品过滤资产、补主题与排布校验,并在一个事务里整体写入。
 */
@Injectable()
export class ScriptService {
  constructor(
    private readonly repo: ProjectsRepository,
    private readonly projects: ProjectsService,
  ) {}

  /** 导出草稿,或已发布版本的源快照 */
  async export(user: AuthUser, id: string, version?: number): Promise<ScriptFile> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    if (version !== undefined) return this.exportVersion(row, version);

    const { codex, docs, shots, storylines } = await this.draftParts(id, readChapters(row.chapters));
    const localizations = scriptLocalizations(await this.repo.listLocalizations(id));
    // 画布板:只带已连线的部分,图要能用(和发布进源快照同一条规则),不带每拍单独选的模型和分辨率
    const refIds = [...new Set(docs.flatMap((d) => boardImageRefs(d.board).map((r) => r.assetId)))];
    const rows = refIds.length
      ? await this.repo.conn
          .select({ id: cAssets.id, kind: cAssets.kind, status: cAssets.status, adopted: cAssets.adopted, storageKey: cAssets.storageKey, provenance: cAssets.provenance })
          .from(cAssets)
          .where(and(eq(cAssets.projectId, id), inArray(cAssets.id, refIds)))
      : [];
    const usable = (ref: { assetId: string; variant?: string }) => {
      const r = rows.find((x) => x.id === ref.assetId);
      return Boolean(r && imageUsable(r, ref.variant));
    };
    const boards = nonEmptyBoards(docs.map((d) => ({ shot: d.id, board: boardForCopy(wiredBoardOf(d.board, usable)) })));
    return exportScript({ project: this.infoOf(row), codex, storylines, shots, localizations, boards }, new Date().toISOString());
  }

  /**
   * 草稿的剧本内容,实体按 id 引用(导出前的形状),不带译文;另给各分镜的画布板(shotBoards,按分镜 id):小秘书读作品、改作品用(ADR-086、ADR-087)。
   * 分镜按库里原样给(不拿行上的标题补缺),小秘书的修改要和应用时从库里读到的对得上。只读自己的作品。
   */
  async draftSource(userId: string, id: string): Promise<ScriptSource & { shotBoards: Record<string, ShotBoard> }> {
    const row = await this.repo.findOwned(id, userId);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const { codex, storylines } = await this.draftParts(id, readChapters(row.chapters), { shots: false });
    const docs = (await this.repo.listShotRows(id)).map((r) => readShotDoc(r.id, { doc: r.doc, board: r.board }));
    const shots = docs.map(({ board: _board, ...shot }) => shot);
    const shotBoards = Object.fromEntries(docs.map((d) => [d.id, d.board]));
    return { project: this.infoOf(row), codex, storylines, shots, shotBoards };
  }

  /** 草稿的设定、分镜(含画布板的原始行)、剧情流(含排布) */
  private async draftParts(id: string, chapters: Chapter[] | null, opts: { shots: boolean } = { shots: true }) {
    const codex = (await this.repo.listCodex(id)).flatMap((r) => {
      const parsed = EntityCard.safeParse(r.doc);
      return parsed.success ? [parsed.data] : [];
    });
    const docs = opts.shots ? await this.projects.allShotDocs(id) : [];
    const shots = docs.map(({ revision: _revision, board: _board, ...shot }) => shot);
    const shotById = new Map(shots.map((s) => [s.id, s]));
    const storylines: ScriptStoryline[] = (await this.repo.listStorylineRows(id)).map((l) => {
      const graph = Graph.safeParse(l.doc);
      if (!graph.success) throw new ConflictException(`剧情流「${l.title}」是旧格式,先在剧情里打开一次再导出`);
      const layout = GraphLayoutSchema.safeParse(l.layout ?? null);
      return { id: l.storylineSlug, title: l.title, graph: graph.data, ...(layout.success ? { layout: layout.data } : {}), ...(l.backdrop ? { backdrop: l.backdrop } : {}), ...routeOf(l.route, chapters, graph.data, opts.shots ? (s) => shotById.get(s) : undefined) };
    });
    return { codex, docs, shots, storylines };
  }

  private async exportVersion(row: CProjectRow, version: number): Promise<ScriptFile> {
    const [v] = await this.repo.conn
      .select({ bundle: cProjectVersions.bundle, source: cProjectVersions.sourceSnapshot })
      .from(cProjectVersions)
      .where(and(eq(cProjectVersions.projectId, row.id), eq(cProjectVersions.version, version)));
    if (!v) throw new NotFoundException("版本不存在");
    const source = v.source as PublicationSource | null;
    if (!source || source.formatVersion !== PUBLICATION_SOURCE_FORMAT) throw new ConflictException("这个版本没有可导出的源快照,重新发布后可导出");
    const bundle = v.bundle as PlayBundle;
    const parse = <T>(schema: { safeParse: (x: unknown) => { success: boolean; data?: T } }, doc: unknown, what: string): T => {
      const r = schema.safeParse(doc);
      if (!r.success) throw new ConflictException(`版本快照里的${what}是旧格式,无法导出`);
      return r.data as T;
    };
    const selection = source.project.selection ? ProjectSelection.safeParse(source.project.selection) : null;
    return exportScript(
      {
        project: {
          title: source.project.title,
          ...(source.project.synopsis ? { synopsis: source.project.synopsis } : {}),
          premise: source.project.premise,
          stylePrompt: source.project.stylePrompt,
          ...(source.project.coverAssetId ? { coverAssetId: source.project.coverAssetId } : {}),
          ...(source.project.titleImageAssetId ? { titleImageAssetId: source.project.titleImageAssetId } : {}),
          ...(source.project.titleVideoAssetId ? { titleVideoAssetId: source.project.titleVideoAssetId } : {}),
          ...(source.project.titleMusicAssetId ? { titleMusicAssetId: source.project.titleMusicAssetId } : {}),
          ...(bundle.theme ? { theme: bundle.theme } : {}),
          ...(bundle.gallery ? { gallery: bundle.gallery } : {}),
          ...(bundle.codexLabels ? { codexLabels: bundle.codexLabels } : {}),
          variables: (source.project.variables as VariableDecl[]) ?? [],
          ...(selection?.success ? { selection: selection.data } : {}),
          ...(readChapters(source.project.chapters) ? { chapters: readChapters(source.project.chapters)! } : {}),
          ...languagesOf(source.project.languages),
        },
        codex: source.codex.map((c) => parse<EntityCard>(EntityCard, c.doc, `实体「${c.name}」`)),
        storylines: source.storylines.map((l) => {
          const layout = bundle.storylines.find((b) => b.id === l.slug)?.layout;
          return { id: l.slug, title: l.title, graph: parse<Graph>(Graph, l.doc, `剧情流「${l.title}」`), ...(layout ? { layout } : {}), ...(l.backdrop ? { backdrop: l.backdrop } : {}), ...routeOf(l.route, readChapters(source.project.chapters)) };
        }),
        shots: source.shots.map((s) => parse<Shot>(Shot, s.doc, `分镜「${s.title ?? s.slug}」`)),
        localizations: scriptLocalizations(source.localizations ?? []),
        // 快照里的画布板本来就只有已连线的部分
        boards: nonEmptyBoards(source.shots.map((s) => ({ shot: s.slug, board: boardForCopy(parse<ShotBoard>(ShotBoard, s.board, `分镜「${s.title ?? s.slug}」的画布板`)) }))),
      },
      new Date().toISOString(),
    );
  }

  private infoOf(row: CProjectRow): ScriptProjectInfo {
    const selection = row.selection ? ProjectSelection.safeParse(row.selection) : null;
    return {
      title: row.title,
      ...(row.synopsis ? { synopsis: row.synopsis } : {}),
      premise: row.premise,
      stylePrompt: row.stylePrompt,
      ...(row.narratorVoice ? { narratorVoice: row.narratorVoice } : {}),
      ...(row.coverAssetId ? { coverAssetId: row.coverAssetId } : {}),
      ...(row.titleImageAssetId ? { titleImageAssetId: row.titleImageAssetId } : {}),
      ...(row.titleVideoAssetId ? { titleVideoAssetId: row.titleVideoAssetId } : {}),
      ...(row.titleMusicAssetId ? { titleMusicAssetId: row.titleMusicAssetId } : {}),
      ...(row.theme ? { theme: normalizeTheme(row.theme) } : {}),
      gallery: normalizeGallery(row.gallery),
      ...(normalizeCodexLabels(row.codexLabels) ? { codexLabels: normalizeCodexLabels(row.codexLabels) } : {}),
      variables: (row.variables as VariableDecl[]) ?? [],
      ...(selection?.success ? { selection: selection.data } : {}),
      ...(readChapters(row.chapters) ? { chapters: readChapters(row.chapters)! } : {}),
      ...languagesOf(row.languages),
    };
  }

  /** 校验剧本;任何一处错误 400,issues 逐条带文件位置 */
  private check(raw: unknown, knownAssetIds: ReadonlySet<string>) {
    const r = importScript(raw, { knownAssetIds });
    const issues: ScriptIssue[] = r.ok ? [] : r.issues;
    let theme: unknown = null;
    const warnings: ScriptIssue[] = r.ok ? [...r.warnings] : [];
    if (r.ok && r.info.theme !== undefined && r.info.theme !== null) {
      const issue = ornamentIssue(r.info.theme as Parameters<typeof ornamentIssue>[0]);
      if (issue) issues.push({ path: "project.theme.ornament", message: issue });
      else {
        const normalized = normalizeTheme(r.info.theme);
        // 导入的自有主题成为这部作品自己的一份:换新 id(ADR-061 补充六);引用预设的原样保留
        theme = normalized.source === "preset" ? normalized : ownTheme(normalized, themeIdFrom(randomUUID()));
      }
    }
    if (!r.ok || issues.length > 0) {
      throw new BadRequestException({
        message: `剧本未通过校验,共 ${issues.length} 处:${issues.slice(0, 3).map((i) => `${i.path} ${i.message}`).join(";")}`,
        issues,
      });
    }
    const layouts = r.storylines.map((l, i) => {
      if (l.layout === undefined) return null;
      const parsed = ImportLayout.safeParse(l.layout);
      if (parsed.success) return parsed.data;
      warnings.push({ path: `storylines[${i}].layout`, message: "画布排布格式不对,已忽略,打开画布时自动排布" });
      return null;
    });
    return { ...r, theme, gallery: normalizeGallery(r.info.gallery), codexLabels: normalizeCodexLabels(r.info.codexLabels), layouts, warnings };
  }

  /** 导入剧本新建作品:新作品没有资产,文件里的资产引用全部去掉并警告 */
  async importNew(user: AuthUser, raw: unknown): Promise<ScriptImportResult> {
    const r = this.check(raw, new Set());
    return this.repo.conn.transaction(async (tx) => {
      const [row] = await tx
        .insert(cProjects)
        .values({
          ownerId: user.id,
          title: r.info.title,
          synopsis: r.info.synopsis ?? null,
          premise: r.project.premise,
          stylePrompt: r.project.style.prompt,
          variables: r.project.variables,
          selection: r.project.selection ?? null,
          narratorVoice: r.info.narratorVoice ?? null,
          theme: r.theme,
          gallery: r.gallery,
          codexLabels: r.codexLabels,
          chapters: r.project.chapters?.length ? r.project.chapters : null,
          ...(r.info.languages ? { languages: r.info.languages } : {}),
        })
        .returning({ id: cProjects.id });
      await this.writeContent(tx as unknown as ProjectsRepository["conn"], row!.id, r);
      await writeLocalizations(tx as unknown as ProjectsRepository["conn"], row!.id, r.localizations, user.id);
      return { id: row!.id, warnings: r.warnings };
    });
  }

  /** 导入剧本覆盖草稿:设定集、分镜、剧情流整体替换;旧剧情流先记进历史版本 */
  async overwrite(user: AuthUser, id: string, raw: unknown, baseRevision: number): Promise<ScriptImportResult> {
    const owned = await this.repo.findOwned(id, user.id);
    if (!owned) throw new NotFoundException("作品不存在(或不属于你)");
    const assets = await this.repo.conn.select({ id: cAssets.id }).from(cAssets).where(eq(cAssets.projectId, id));
    const r = this.check(raw, new Set(assets.map((a) => a.id)));
    return this.repo.transaction(id, async (repo) => {
      const tx = repo.conn;
      const updated = await repo.update(
        id,
        {
          title: r.info.title,
          synopsis: r.info.synopsis ?? null,
          premise: r.project.premise,
          stylePrompt: r.project.style.prompt,
          variables: r.project.variables,
          selection: r.project.selection ?? null,
          narratorVoice: r.info.narratorVoice ?? null,
          coverAssetId: r.info.coverAssetId ?? null,
          titleImageAssetId: r.info.titleImageAssetId ?? null,
          titleVideoAssetId: r.info.titleVideoAssetId ?? null,
          titleMusicAssetId: r.info.titleMusicAssetId ?? null,
          theme: r.theme,
          gallery: r.gallery,
          codexLabels: r.codexLabels,
          chapters: r.project.chapters?.length ? r.project.chapters : null,
          // 旧文件没有语言设置与译文段:保留作品原有的
          ...(r.info.languages ? { languages: r.info.languages } : {}),
        },
        baseRevision,
      );
      if (!updated) throw new ConflictException({ message: "作品已被修改,请刷新后再导入", code: "EDIT_CONFLICT" });
      for (const line of await repo.listStorylineRows(id)) {
        await tx.insert(cProjectHistory).values({ projectId: id, storylineSlug: line.storylineSlug, doc: { graph: line.doc }, source: "manual", createdBy: user.id });
      }
      // 导入前给每个分镜留一个恢复点(ADR-080);恢复点按 slug 认,不随旧分镜一起删掉
      const before = await repo.listShotRows(id);
      for (const shot of before) {
        await repo.insertRestorePoint(id, shot.id, { revision: shot.revision, content: shot.doc, board: shot.board, reason: "import", userId: user.id });
      }
      await tx.delete(cStoryboardMaps).where(eq(cStoryboardMaps.projectId, id));
      await tx.delete(cShots).where(eq(cShots.projectId, id));
      await tx.delete(cCodexEntities).where(eq(cCodexEntities.projectId, id));
      // 同名分镜的版本号接着原来的往上涨,不回到 1(打开着的分镜页按版本号认得出内容换了)
      await this.writeContent(tx, id, r, new Map(before.map((s) => [s.id, s.revision])));
      await writeLocalizations(tx, id, r.localizations, user.id);
      return { id, warnings: r.warnings };
    });
  }

  /**
   * 写设定集、分镜(连画布板,文件里没有的镜是空画布板)、剧情流;设定集与分镜的 createdAt 逐条递增,
   * 读回时保持文件里的顺序(剧情流按 slug 排)。revisions = 覆盖导入前各镜的版本号
   */
  private async writeContent(
    tx: ProjectsRepository["conn"],
    projectId: string,
    r: { project: { codex: EntityCard[]; shots: Shot[] }; storylines: ScriptStoryline[]; layouts: Array<unknown | null>; boards: ScriptBoard[] },
    revisions: ReadonlyMap<string, number> = new Map(),
  ) {
    const base = Date.now();
    let n = 0;
    const at = () => new Date(base + n++);
    for (const card of r.project.codex) {
      await tx.insert(cCodexEntities).values({ projectId, type: card.type, slug: card.id, name: card.name, doc: card, createdAt: at() });
    }
    for (const shot of r.project.shots) {
      const board = r.boards.find((b) => b.shot === shot.id)?.board ?? emptyBoard();
      await tx.insert(cShots).values({ projectId, slug: shot.id, title: shot.title ?? null, doc: shot, board, revision: (revisions.get(shot.id) ?? 0) + 1, createdAt: at() });
    }
    for (const [i, line] of r.storylines.entries()) {
      await tx.insert(cStoryboardMaps).values({
        projectId,
        storylineSlug: line.id,
        title: line.title,
        doc: line.graph,
        ...(r.layouts[i] ? { layout: r.layouts[i] } : {}),
        ...(line.backdrop ? { backdrop: line.backdrop } : {}),
        ...(line.route ? { route: line.route } : {}),
      });
    }
  }
}

/** 章节路线(ADR-097):从没打开过的不写 */
function routeOf(raw: unknown, chapters: Chapter[] | null, graph?: Graph, shotOf?: RouteShotOf): Pick<ScriptStoryline, "route"> {
  const route = readRoute(raw, { chapters, graph, shotOf });
  return route ? { route } : {};
}

/** 只写有内容的画布板 */
function nonEmptyBoards(list: ScriptBoard[]): ScriptBoard[] {
  return list.filter((b) => b.board.nodes.length > 0 || b.board.beats.length > 0);
}

/** 语言设置只在有目标语言时写进文件 */
function languagesOf(raw: unknown): Pick<ScriptProjectInfo, "languages"> {
  const langs = readLanguages(raw);
  return langs.targets.length ? { languages: langs } : {};
}

/** 译文行 → 文件条目;配音条目第 4 期起随文件走 */
function scriptLocalizations(rows: ReadonlyArray<Pick<LocalizationRow | PublicationLocalization, "lang" | "key" | "kind" | "value" | "source" | "voice" | "speech" | "origin" | "reviewed">>): ScriptLocalization[] {
  return rows.map((r) => {
    const voice = r.kind === "text" ? readRowVoice(r.voice) : null;
    return {
      lang: r.lang,
      key: r.key,
      kind: r.kind,
      value: r.value,
      ...(r.source ? { source: r.source } : {}),
      ...(voice ? { voice } : {}),
      ...(r.speech ? { speech: true } : {}),
      origin: r.origin,
      reviewed: r.reviewed,
    };
  });
}

/** 文件带译文段时整体替换作品的译文;没有这一段(undefined)不动 */
async function writeLocalizations(tx: ProjectsRepository["conn"], projectId: string, list: ScriptLocalization[] | undefined, userId: string) {
  if (!list) return;
  await tx.delete(cLocalizations).where(eq(cLocalizations.projectId, projectId));
  const seen = new Map<string, ScriptLocalization>();
  for (const l of list) seen.set(`${l.lang}\u0000${l.key}`, l);
  const rows = [...seen.values()].map((l) => ({
    projectId,
    lang: l.lang,
    key: l.key,
    kind: l.kind,
    value: l.value,
    source: l.source ?? null,
    ...(l.kind === "text" && l.voice ? { voice: l.voice } : {}),
    speech: l.speech ?? false,
    origin: l.origin ?? "human",
    reviewed: l.reviewed ?? false,
    updatedBy: userId,
  }));
  for (let i = 0; i < rows.length; i += 500) await tx.insert(cLocalizations).values(rows.slice(i, i + 500));
}
