import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  GraphHistoryItem,
  GraphLayout,
  GraphSaveInput,
  ProjectCreateInput,
  ProjectDetail,
  ProjectGraph,
  ProjectSummary,
  ProjectUpdateInput,
  ShotCreateInput,
  ShotUpdateInput,
  ShotSummary,
} from "@actiwave/api";
import { GraphLayoutSchema } from "@actiwave/api";
import type { VariableUsage } from "@actiwave/api";
import { EntityCard, Graph, Shot, collectConditionVars, validateGraph, validateVariables } from "@actiwave/dsl";
import type { CodexEntityCreateInput, CodexEntityInfo, CodexEntityUpdateInput } from "@actiwave/api";
import { ProjectsRepository } from "./projects.repository";
import type { AuthUser } from "../../common/decorators/current-user.decorator";

/**
 * 创作端作品服务:归属隔离(只读写自己的;非作者一律 404 不泄露)。
 * 变量集变更走最小 Project 骨架过 validateProject(声明自洽:重名/类型/范围)。
 */
@Injectable()
export class ProjectsService {
  constructor(private readonly repo: ProjectsRepository) {}

  async list(
    user: AuthUser,
    query: { page: number; pageSize: number },
  ): Promise<{ items: ProjectSummary[]; total: number; page: number; pageSize: number }> {
    const { rows, total } = await this.repo.listByOwner(user.id, query.page, query.pageSize);
    return {
      items: rows.map((r) => ProjectsRepository.toSummary(r)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(user: AuthUser, id: string): Promise<ProjectDetail> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    return ProjectsRepository.toDetail(row);
  }

  /**
   * 分支图画布数据:归属校验同 get;doc 经 Graph.parse 兜底(坏数据给 400 而非脏渲染)。
   * version 供整图保存乐观锁(0 = 尚无图);layout 坏数据静默置 null(视图态,不阻塞画布)。
   */
  async getGraph(user: AuthUser, id: string): Promise<ProjectGraph> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const graphRow = await this.repo.findGraphRow(id);
    let graph: ProjectGraph["graph"] = null;
    let layout: GraphLayout | null = null;
    let version = 0;
    if (graphRow) {
      version = graphRow.version;
      const parsed = Graph.safeParse(graphRow.doc);
      if (!parsed.success) {
        throw new BadRequestException("分支图数据不符合 DSL schema,请检查存储内容");
      }
      graph = parsed.data;
      const parsedLayout = GraphLayoutSchema.safeParse(graphRow.layout ?? null);
      layout = parsedLayout.success ? parsedLayout.data : null;
    }
    return { graph, shots: await this.repo.listShotSummaries(id), layout, version };
  }

  /** 行/doc → 设定集画布视图(profile + 媒体计数;坏 doc 宽容降级) */
  private toCodexInfo(row: { slug: string; type: string; name: string; doc: unknown }): CodexEntityInfo {
    const parsed = EntityCard.safeParse(row.doc);
    if (!parsed.success) {
      return { slug: row.slug, type: row.type as CodexEntityInfo["type"], name: row.name, profile: "", media: { images: 0, audio: false } };
    }
    const card = parsed.data;
    return {
      slug: card.id,
      type: card.type,
      name: card.name,
      profile: card.profile ?? "",
      media: {
        images: card.visual.slots.length,
        audio: Boolean(card.audio?.voice || card.audio?.ambience),
      },
    };
  }

  async codexList(user: AuthUser, id: string): Promise<{ entities: CodexEntityInfo[] }> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    return { entities: (await this.repo.listCodex(id)).map((r) => this.toCodexInfo(r)) };
  }

  /** 新建实体卡:slug 服务端生成(用户名常为中文,slug 是分镜/beat 的引用锚,不暴露编辑) */
  async codexCreate(user: AuthUser, id: string, input: CodexEntityCreateInput): Promise<CodexEntityInfo> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const existing = new Set((await this.repo.listCodex(id)).map((r) => r.slug));
    let slug = "";
    do {
      slug = `ent_${Math.random().toString(36).slice(2, 10)}`;
    } while (existing.has(slug));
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

  async codexUpdate(user: AuthUser, id: string, slug: string, input: CodexEntityUpdateInput): Promise<CodexEntityInfo> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const existing = await this.repo.findCodexRow(id, slug);
    if (!existing) throw new NotFoundException("实体卡不存在(或不属于你)");
    const card = EntityCard.parse(existing.doc);
    if (input.name !== undefined) card.name = input.name;
    if (input.profile !== undefined) card.profile = input.profile;
    const ok = await this.repo.updateCodex(id, slug, { name: card.name, doc: card });
    if (!ok) throw new NotFoundException("实体卡不存在(或不属于你)");
    return this.toCodexInfo({ slug, type: card.type, name: card.name, doc: card });
  }

  /**
   * 变量引用计数(作品画布变量卡徽标 + 删变量拦截):
   * 扫分支图守卫叶子 + 分镜进入效果 + 风味选择(choice)选项效果,出现次数累计。
   * 坏数据(graph/shot doc 不符 schema)静默跳过——计数是辅助信息,不阻塞画布。
   */
  async variableUsage(user: AuthUser, id: string): Promise<{ usage: VariableUsage }> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const usage: Record<string, number> = {};
    const bump = (key: string) => {
      usage[key] = (usage[key] ?? 0) + 1;
    };
    const graphRow = await this.repo.findGraphRow(id);
    const graphParsed = graphRow ? Graph.safeParse(graphRow.doc) : null;
    if (graphParsed?.success) {
      for (const edge of graphParsed.data.edges) {
        if (edge.guard) for (const v of collectConditionVars(edge.guard)) bump(v);
      }
    }
    for (const doc of await this.repo.listShotDocs(id)) {
      const shot = Shot.safeParse(doc);
      if (!shot.success) continue;
      for (const e of shot.data.effects) bump(e.key);
      for (const beat of shot.data.beats) {
        if (beat.kind !== "choice") continue;
        for (const opt of beat.options) for (const e of opt.effects) bump(e.key);
      }
    }
    return { usage };
  }

  /** 整图快照保存(ADR-016):validateGraph 结构校验 → 乐观锁 upsert;版本过期 409。 */
  async saveGraph(user: AuthUser, id: string, input: GraphSaveInput): Promise<ProjectGraph> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const shots = await this.repo.listShotSummaries(id);
    const issues = validateGraph(input.graph, {
      variables: (row.variables as ProjectDetail["variables"]) ?? [],
      shotIds: new Set(shots.map((s) => s.id)),
    });
    if (issues.length > 0) {
      throw new BadRequestException(issues.map((i) => `${i.at}: ${i.message}`).join("; "));
    }
    // 保存前把当前态存入历史(manual 源;首建图无可记,直接写)
    const current = await this.repo.findGraphRow(id);
    if (current) {
      await this.repo.appendHistory(id, current.doc, { source: "manual", createdBy: user.id });
    }
    const saved = await this.repo.saveGraph(id, input.graph, input.baseVersion);
    if (!saved) {
      throw new ConflictException("分支图已被其他会话修改(版本过期),请刷新页面后重试");
    }
    return this.getGraph(user, id);
  }

  /** 编辑分镜(标题/导演意图;intent 改 doc 事实源,title 同步冗余列) */
  async updateShot(
    user: AuthUser,
    id: string,
    shotId: string,
    input: ShotUpdateInput,
  ): Promise<ShotSummary> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const existing = await this.repo.findShotDoc(id, shotId);
    if (!existing) throw new NotFoundException("分镜不存在(或不属于你)");
    const shot = Shot.parse(existing);
    if (input.title !== undefined) shot.title = input.title;
    if (input.intent !== undefined) shot.intent = input.intent;
    const ok = await this.repo.updateShot(id, shotId, {
      title: shot.title ?? null,
      intent: shot.intent,
      doc: shot,
    });
    if (!ok) throw new NotFoundException("分镜不存在(或不属于你)");
    return { id: shotId, title: shot.title ?? null, intent: shot.intent };
  }

  /** 历史版本列表(新→旧;图的快照取自历史 doc) */
  async getHistory(user: AuthUser, id: string): Promise<{ items: GraphHistoryItem[] }> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const rows = await this.repo.listHistory(id);
    const items: GraphHistoryItem[] = [];
    for (const r of rows) {
      const parsed = r.graph === null ? null : Graph.safeParse(r.graph);
      items.push({
        id: r.id,
        graph: parsed && parsed.success ? parsed.data : null,
        source: r.source,
        createdAt: r.createdAt.toISOString(),
      });
    }
    return { items };
  }

  /** 恢复历史版本:旧当前态记 restore 源历史(可回退),快照拷贝为当前态,version+1。 */
  async restoreGraph(user: AuthUser, id: string, historyId: string, baseVersion: number): Promise<ProjectGraph> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const current = await this.repo.findGraphRow(id);
    if (!current) throw new NotFoundException("该作品尚未建图");
    const history = await this.repo.findHistoryRow(id, historyId);
    if (!history) throw new NotFoundException("历史记录不存在");
    // 历史行 doc 是 { graph } 包装(见 appendHistory)
    const graph = Graph.safeParse((history.doc as { graph?: unknown }).graph);
    if (!graph.success) throw new BadRequestException("历史快照数据不符合 DSL schema,无法恢复");
    // 恢复语义(ADR-015):恢复 = 旧快照拷贝为新当前态;旧当前态先入历史(restore 源)可回退
    await this.repo.appendHistory(id, current.doc, { source: "restore", createdBy: user.id });
    const saved = await this.repo.saveGraph(id, (history.doc as { graph?: unknown }).graph, baseVersion);
    if (!saved) {
      throw new ConflictException("分支图已被其他会话修改(版本过期),请刷新页面后重试");
    }
    return this.getGraph(user, id);
  }

  /** 画布布局保存(视图态,自动保存后写赢;不动 version)。尚未建图 → 404。 */
  async saveLayout(user: AuthUser, id: string, layout: GraphLayout): Promise<{ ok: boolean }> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    const ok = await this.repo.saveLayout(id, layout);
    if (!ok) throw new NotFoundException("该作品尚未建图,布局需在创建分支图后保存");
    return { ok: true };
  }

  /**
   * 快速创建分镜(画布"添加分镜节点"):服务端补全最小合法 Shot——
   * beats 放 narration 占位(正文归分镜编辑器);scene 取项目首个场景实体,
   * 无场景时自动建「默认场景」实体(设定集 CRUD 上线前可改名)。
   */
  async createShot(user: AuthUser, id: string, input: ShotCreateInput): Promise<ShotSummary> {
    const row = await this.repo.findOwned(id, user.id);
    if (!row) throw new NotFoundException("作品不存在(或不属于你)");
    let scene = await this.repo.findFirstScene(id);
    if (!scene) {
      scene = "scene_default";
      await this.repo.createCodexEntity(id, {
        slug: scene,
        type: "scene",
        name: "默认场景",
        doc: {
          id: scene,
          type: "scene",
          name: "默认场景",
          visual: { prompt: "(待补充场景视觉描述)" },
        },
      });
    }
    const slug = `shot_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const shotDoc = Shot.parse({
      id: slug,
      title: input.title,
      intent: input.intent ?? "",
      scene,
      characters: [],
      beats: [{ kind: "narration", text: "(待补:本镜正文)" }],
      effects: [],
    });
    await this.repo.createShot(id, { slug, title: input.title, doc: shotDoc });
    return { id: slug, title: input.title, intent: input.intent ?? "" };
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
    const row = await this.repo.update(id, fields);
    return ProjectsRepository.toDetail(row!);
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    const existing = await this.repo.findOwned(id, user.id);
    if (!existing) throw new NotFoundException("作品不存在(或不属于你)");
    await this.repo.delete(id);
  }
}
