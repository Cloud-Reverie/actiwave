import { BadRequestException, Injectable } from "@nestjs/common";
import {
  WizardDesignSchema,
  WizardPolishInput,
  WizardPolishResultSchema,
  WizardStoryShotsSchema,
  WizardStoryEndingsSchema,
  WizardGenerateInput,
  WizardCreateInput,
  type WizardDesign,
  type WizardPolishResult,
  type WizardStoryShots,
  type WizardTemplate,
} from "@actiwave/api";
import type { AuthUser } from "../../common/decorators/current-user.decorator";
import { LlmService } from "../llm/llm.service";
import { cAiLedger, cCodexEntities, cProjects, cShots, cStoryboardMaps } from "@actiwave/db";
import { and, eq, gte, isNull, like, sql } from "drizzle-orm";
import { db } from "../../infra/db/client";
import {
  CameraMove,
  EntityCard,
  MENTION_RE,
  Shot,
  ShotSize,
  validateProject,
  Beat,
  newContentId,
  type Graph,
  type Project,
  type Shot as ShotT,
  type VariableDecl,
} from "@actiwave/dsl";

/**
 * 新建项目 AI 引导向导(ADR-038)。
 * AI 能力全部经 skill 体系(wizard.polish/design/story,runSkillOnce + generateStructured);
 * 语义产物(中文实体名/自由文本景别)在本层 assemble 成合法 DSL(补 id、受控词表映射、
 * guard 合成、变量 clamp),validateProject 先行校验后单事务落库(remix 事务同款)。
 * 生成失败不自动重试——error 事件带回原因,用户手动重试。
 */

/** generate SSE 事件(controller 直写 data: 行);story 拆两段防推理模型思考段挤爆正文 */
export type WizardGenerateEvent =
  | { type: "stage"; stage: "design" | "shots" | "endings"; label: string }
  | { type: "ping" }
  | { type: "done"; result: WizardTemplate }
  | { type: "error"; message: string };

const SHOT_SIZE_WORDS = new Set<string>(ShotSize.options);
const CAMERA_MOVE_WORDS = new Set<string>(CameraMove.options);

/** 自由文本 → 受控词表(不在词表回落默认;DSL strict 校验的守门修正) */
const mapShotSize = (raw?: string): string => (raw && SHOT_SIZE_WORDS.has(raw) ? raw : "中景");
const mapCameraMove = (raw?: string): string => (raw && CAMERA_MOVE_WORDS.has(raw) ? raw : "固定");

const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), max);

/**
 * 标题剥包裹符:AI 标题建议常带书名号(《云深未央》)或引号,用户点选 chip 原样落库;
 * 标题在卡片/播放器/分享文案里自带展示层包裹,存储层一律纯名字(线上实测)。
 */
export function stripTitleWrappers(title: string): string {
  return title
    .trim()
    // 首剥左开符(《「『及引号),尾剥右闭符(》」』及引号);Unicode 转义写死(P-58 教训)
    .replace(/^[\u300A\u300C\u300E"'\u201C]+/, "")
    .replace(/[\u300B\u300D\u300F"'\u201D]+$/, "")
    .trim();
}

/**
 * @引用粘连纠错(线上实测):LLM 常把引用与后续描述直接相连——「@乾清宫朱红宫门在暮色中半启」,
 * mention token 吞掉正文导致校验误报。策略=最长实体名前缀匹配:token 以实体名开头且更长时,
 * 正文里截为「@实体名 」(空格隔开,后续描述保留);带 @ 的 speaker 直接归一为纯实体名。
 */
function makeMentionFixer(names: readonly string[]) {
  const exact = new Set(names);
  // 前缀候选按长度降序:同前缀取最长实体名(「林」与「林恪」都命中时取「林恪」)
  const prefixes = [...exact].filter((n) => n.length > 0).sort((a, b) => b.length - a.length);
  const prefixHit = (token: string): string | null => {
    if (exact.has(token)) return token;
    for (const n of prefixes) {
      if (token.length > n.length && token.startsWith(n)) return n;
    }
    return null;
  };
  return {
    /** 正文(description/dialogue text):@token → @实体名 + 空格 + token 尾部正文(粘连的描述拼回引用之后) */
    fixText(text: string): string {
      return text.replace(MENTION_RE, (m, token: string) => {
        const hit = prefixHit(token);
        return hit ? `@${hit} ${token.slice(hit.length)}` : m;
      });
    },
    /** speaker:带 @ 的归一为纯实体名(speaker 约定=实体名或「旁白」,不带 @) */
    fixSpeaker(speaker: string): string {
      const m = speaker.match(/^@(.+)$/);
      if (!m) return speaker;
      const hit = prefixHit(m[1]!);
      return hit ?? speaker;
    },
  };
}

/** 台词去掉包在整句外面的那对引号:模型有时把 text 写成「……」,玩家看到的字幕、配音的文本都会带上这对引号 */
export function bareLine(text: string): string {
  const t = text.trim();
  const m = t.match(/^「([^「」]+)」$/) ?? t.match(/^“([^“”]+)”$/) ?? t.match(/^"([^"]+)"$/);
  return m ? m[1]!.trim() : t;
}

/** 语义拍 → DSL Beat(补 id/durationMs/词表映射;@引用粘连纠错) */
function toBeat(shotSlug: string, b: { description: string; shotSize?: string; cameraMove?: string; lighting?: string; dialogue?: { speaker: string; text: string }[]; sfx?: string }, j: number, fix: ReturnType<typeof makeMentionFixer>): Beat {
  return Beat.parse({
    id: `b_${shotSlug}_${j + 1}`,
    durationMs: 4000,
    description: fix.fixText(b.description),
    shotSize: mapShotSize(b.shotSize),
    cameraMove: mapCameraMove(b.cameraMove),
    lighting: fix.fixText(b.lighting ?? ""),
    dialogue: (b.dialogue ?? []).map((d) => ({ id: newContentId("line"), speaker: fix.fixSpeaker(d.speaker), text: fix.fixText(bareLine(d.text)) })),
    sfx: b.sfx ?? "",
  });
}

type StoryShotLike = {
  title: string;
  intent?: string;
  beats: Array<{ description: string; shotSize?: string; cameraMove?: string; lighting?: string; dialogue?: { speaker: string; text: string }[]; sfx?: string }>;
};

/** 语义分镜 → DSL Shot */
function toShot(slug: string, s: StoryShotLike, fix: ReturnType<typeof makeMentionFixer>): ShotT {
  return Shot.parse({
    id: slug,
    title: s.title,
    intent: s.intent ?? "",
    beats: s.beats.map((b, j) => toBeat(slug, b, j, fix)),
  });
}

/** 向导模板 → DSL Project 骨架(校验与落库共用;id/slug 全部 server 生成,不依赖模型输出) */
export function buildProjectSkeleton(input: WizardCreateInput): Project {
  const { design, story } = input.template;
  const v = design.variable;
  const variable: VariableDecl = {
    key: v.key,
    type: "number",
    initial: clamp(Math.round(v.initial), v.min, v.max),
    min: v.min,
    max: v.max,
    description: v.name,
  };

  const codex = design.entities.map((e, i) =>
    EntityCard.parse({
      id: `ent_wiz_${i + 1}`,
      type: e.type,
      name: e.name,
      profile: e.profile,
      visual: { prompt: e.visualPrompt, slots: [] },
    }),
  );

  const fix = makeMentionFixer(design.entities.map((e) => e.name));
  const shots: ShotT[] = story.shots.map((s, i) => toShot(`s${i + 1}`, s, fix));

  // 选择卡:挂在 atShotIndex 镜的最后一拍,选项效果写变量(add ±N)
  const choiceHost = shots[story.choice.atShotIndex]!;
  choiceHost.choices = [
    {
      id: "ch_wiz",
      anchorBeat: choiceHost.beats[choiceHost.beats.length - 1]!.id!,
      narration: story.choice.narration,
      options: story.choice.options.map((o, j) => ({
        id: `opt_wiz_${j + 1}`,
        label: o.label,
        effects: [{ key: variable.key, op: "add" as const, value: o.effect }],
      })),
    },
  ];

  // 双结局(tone 兜底:缺 good/bad 时按数组序)
  const good = story.endings.find((e) => e.tone === "good") ?? story.endings[0]!;
  const bad = story.endings.find((e) => e.tone === "bad") ?? story.endings[1]!;
  shots.push(toShot("end_good", good, fix));
  shots.push(toShot("end_bad", bad, fix));

  // 单线图:start → s1→…→s5 →(守卫)end_good /(兜底,殿后)end_bad。
  // 守卫刻度无关:变量 > 初值=净正向进展→good(阈值不写死数值,AI 生成的变量刻度任意 0~100/±1 都成立)
  const nodeIds = story.shots.map((_, i) => `n_s${i + 1}`);
  const guardValue = variable.initial;
  const graph: Graph = {
    nodes: [
      { id: "n_start", kind: "start" },
      ...nodeIds.map((id, i) => ({ id, kind: "shot" as const, shot: `s${i + 1}` })),
      { id: "n_end_good", kind: "ending", shot: "end_good" },
      { id: "n_end_bad", kind: "ending", shot: "end_bad" },
    ],
    edges: [
      { from: "n_start", to: nodeIds[0]! },
      ...nodeIds.slice(1).map((id, i) => ({ from: nodeIds[i]!, to: id })),
      { from: nodeIds[4]!, to: "n_end_good", guard: { var: variable.key, op: "gt" as const, value: guardValue }, label: `${v.name}>${guardValue}` },
      { from: nodeIds[4]!, to: "n_end_bad", label: "否则" },
    ],
  };

  // 主角集(ADR-039):单主角也建完整结构——首个 character 绑 main 线,
  // 后续加主角在主角集面板手选剧情流或新建,不再产生孤儿线
  const protagonist = codex.find((c) => c.type === "character");
  const selection = protagonist ? { candidates: [{ character: protagonist.id, storyline: "main" }] } : undefined;

  return {
    schemaVersion: 1,
    meta: { title: input.title, synopsis: design.synopsis, tags: [] },
    premise: design.premise,
    style: { prompt: design.stylePrompt },
    variables: [variable],
    codex,
    storylines: [{ id: "main", title: "主线", graph }],
    shots,
    selection,
  };
}

/** 画布开箱布局:主链横排,双结局上下分叉(LayoutMap = Record<nodeId, {x,y}>) */
export function computeLayout(): Record<string, { x: number; y: number }> {
  const pos: Record<string, { x: number; y: number }> = { n_start: { x: 40, y: 240 } };
  for (let i = 0; i < 5; i++) pos[`n_s${i + 1}`] = { x: 300 + i * 280, y: 240 };
  pos.n_end_good = { x: 300 + 5 * 280, y: 100 };
  pos.n_end_bad = { x: 300 + 5 * 280, y: 380 };
  return pos;
}

const ENTITY_TYPE_LABEL = { character: "人物", scene: "场景", item: "道具" } as const;

/**
 * 给故事两段读的设定名单:一行一张,名字、类型和设定(截 120 字)。
 * 只给名字时,模型写对白只能猜人物的身份、口吻和关系,写出来的人和设定集对不上。
 */
export function entityRoster(design: Pick<WizardDesign, "entities">): string {
  return design.entities.map((e) => `- ${e.name}(${ENTITY_TYPE_LABEL[e.type]}):${[...e.profile.trim()].slice(0, 120).join("")}`).join("\n");
}

/**
 * 前段写成给结局段读的梗概:每镜的标题、导演意图、各拍的情节和对白,选择卡标在它挂的那一镜。
 * 只给标题时,结局不知道前五镜演了什么,会重演已经演过的情节,或者和第 5 镜留的悬念对不上。
 */
export function storyDigest(story: Pick<WizardStoryShots, "shots" | "choice">): string {
  return story.shots
    .map((s, i) => {
      const beats = s.beats.map((b) => [b.description.trim(), ...b.dialogue.map((d) => `${d.speaker}:${bareLine(d.text)}`)].join(" ")).join(" / ");
      const head = `第 ${i + 1} 镜「${s.title}」${s.intent?.trim() ? `(${s.intent.trim()})` : ""}`;
      return `${head}:${beats}${i === story.choice.atShotIndex ? "\n  (玩家在这一镜的末尾做选择)" : ""}`;
    })
    .join("\n");
}

@Injectable()
export class WizardService {
  constructor(private readonly llm: LlmService) {}

  /** 生成的并发名额:三段都走创作者本机时不占(ADR-092) */
  slot(user: AuthUser, signal?: AbortSignal): Promise<() => void> {
    return this.llm.textSlot("wizard.design", { userId: user.id }, signal);
  }

  /** 第 1 步「让 AI 润色」:单次同步调用,结果填回表单可再编辑 */
  async polish(user: AuthUser, input: WizardPolishInput): Promise<WizardPolishResult> {
    const { data } = await this.llm.runSkillOnce("wizard.polish", input, {
      userId: user.id,
      schema: WizardPolishResultSchema,
    });
    return { ...data, titleSuggestions: data.titleSuggestions.map(stripTitleWrappers).filter(Boolean) };
  }

  /**
   * 第 4 步生成:SSE 编排三段 skill(design → story.shots → story.endings),write 由 controller 提供。
   * story 拆两段:单次任务小,推理模型的思考段才不会把正文挤出 token 预算(实测教训)。
   * 失败即 error 事件中断(不自动重试);心跳由 controller 定时发。
   */
  async generate(user: AuthUser, input: WizardGenerateInput, write: (ev: WizardGenerateEvent) => void, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    write({ type: "stage", stage: "design", label: "构思设定集(世界观/实体/变量)…" });
    const design = (
      await this.llm.runSkillOnce(
        "wizard.design",
        { narrativeRoot: input.narrativeRoot, stylePrompt: input.stylePrompt ?? "", styleTemplate: input.styleTemplate ?? "" },
        { userId: user.id, schema: WizardDesignSchema, signal },
      )
    ).data;

    const entities = entityRoster(design);
    const variableDesc = `${design.variable.name}(key=${design.variable.key},数值 ${design.variable.min}~${design.variable.max},初始 ${design.variable.initial};正向选择增加、负向减少,结局按其高低分流)`;

    signal?.throwIfAborted();
    write({ type: "stage", stage: "shots", label: "编排故事前段(5 分镜+抉择)…" });
    const shots = (
      await this.llm.runSkillOnce(
        "wizard.story.shots",
        { title: input.title, premise: design.premise, stylePrompt: design.stylePrompt, entities, variableDesc },
        { userId: user.id, schema: WizardStoryShotsSchema, signal },
      )
    ).data;

    signal?.throwIfAborted();
    write({ type: "stage", stage: "endings", label: "写双结局(正向收束/负向落点)…" });
    const shotsSummary = storyDigest(shots);
    const choiceSummary = `${shots.choice.narration}(选项:${shots.choice.options.map((o) => `${o.label} ${o.effect > 0 ? "+" : ""}${o.effect}`).join(" / ")})`;
    const endings = (
      await this.llm.runSkillOnce(
        "wizard.story.endings",
        { title: input.title, premise: design.premise, shotsSummary, choiceSummary, entities, variableDesc },
        { userId: user.id, schema: WizardStoryEndingsSchema, signal },
      )
    ).data;

    write({ type: "done", result: { design, story: { ...shots, endings: endings.endings } } });
  }

  /** 第 5 步落库:DSL 化 → validateProject 先行校验 → 单事务写四张表(remix 事务同款) */
  async create(user: AuthUser, input: WizardCreateInput): Promise<{ id: string }> {
    const skeleton = buildProjectSkeleton({ ...input, title: stripTitleWrappers(input.title) });
    const issues = validateProject(skeleton);
    if (issues.length > 0) {
      throw new BadRequestException(`模板未通过结构校验,请重新生成:${issues.slice(0, 3).map((i) => i.message).join(";")}`);
    }

    return db.transaction(async (tx) => {
      const [row] = await tx
        .insert(cProjects)
        .values({
          ownerId: user.id,
          title: skeleton.meta.title,
          synopsis: skeleton.meta.synopsis ?? null,
          premise: skeleton.premise,
          stylePrompt: skeleton.style.prompt,
          variables: skeleton.variables,
          selection: skeleton.selection ?? null,
          // status=draft / visibility=private 走列默认
        })
        .returning({ id: cProjects.id });
      const projectId = row!.id;

      for (const card of skeleton.codex) {
        await tx.insert(cCodexEntities).values({ projectId, type: card.type, slug: card.id, name: card.name, doc: card });
      }
      for (const shot of skeleton.shots) {
        await tx.insert(cShots).values({ projectId, slug: shot.id, title: shot.title ?? "", doc: shot });
      }
      const line = skeleton.storylines[0]!;
      await tx.insert(cStoryboardMaps).values({
        projectId,
        storylineSlug: line.id,
        title: line.title ?? "主线",
        doc: line.graph,
        layout: computeLayout(),
      });
      // 润色和生成时作品还不存在,花费没有归属:这一天里还没归到作品上的向导调用记到这部作品,「AI 花费」才对得上(ADR-094)
      await tx.update(cAiLedger).set({ projectId, updatedAt: new Date() })
        .where(and(eq(cAiLedger.payerId, user.id), isNull(cAiLedger.projectId), like(cAiLedger.skill, "wizard.%"), gte(cAiLedger.acceptedAt, sql`now() - interval '24 hours'`)));
      return { id: projectId };
    });
  }
}
