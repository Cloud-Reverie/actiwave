/**
 * 剧本文件(整改计划 3.2,ADR-059):作品整体导出 / 导入的 DSL JSON。
 *
 * 结构与内部模型一一对应(设定集 → 分支图 → 分镜),外加一层作品信息。与内部模型的差别只有两处:
 * - 实体引用写名称:变量归属、条件与效果里的 entity、选角卡的人物,都写实体名;导入时按名称解析,
 *   也认文件里的实体 id。导出时名称重复的实体退回写 id。
 * - id 可省:实体、分镜、剧情流、拍、选择卡、选项缺 id 时导入自动生成;文件内互相引用按作者写的 id 解析。
 *   导出带上全部 id,原样导入时 @ 引用、跳转、锚点都不变。
 *
 * 资产只按 id 引用,不含文件。导入时不属于目标作品的资产引用被去掉并给出警告,不算错误。
 * 画布板(分镜改版第 2A 期)是可选的一段 boards:每镜只带已连线的部分,不带每拍单独选的模型和分辨率;
 * 实体引用同样写名称。导入时整批替换目标作品的画布板,文件里没有这一段时清空;导入的提示词指纹一律去掉。
 * 纯函数,服务端导入接口与 AI 代理生成剧本共用。
 */
import { z } from "zod";
import {
  EntityId,
  Project,
  StorylineBackdrop,
  type Chapter,
  type ChapterRoute,
  type Condition,
  type EntityCard,
  type Graph,
  type Shot,
  type VarEffect,
  type VariableDecl,
} from "./types";
import { cleanRoute } from "./route";
import { validateProject } from "./validate";
import { ShotBoard, boardForCopy, boardIntegrityIssues, wiredBoardOf, withoutSourceHash } from "./board";
import { CONTENT_LANGS, LANG_CODE_RE, LOCALIZATION_KIND_VALUES, ProjectLanguages, type LocalizationKind } from "./localization";

export const SCRIPT_FORMAT = "actiwave.script";
/**
 * 剧本文件的版本号。2 = 分镜改版首批上线(提示词新形状、画布板段落)。旧版本的文件不转换,也不再能导入:
 * 作品还在的从作品重新导出一份(方案「内容迁移 · 要转的存放处」)。
 */
export const SCRIPT_VERSION = 2;

/** 作品信息:Project 的 meta / premise / style 与平台列(封面、主题、剧情回廊)摊平在一起 */
export interface ScriptProjectInfo {
  title: string;
  synopsis?: string;
  premise: string;
  stylePrompt: string;
  narratorVoice?: string;
  coverAssetId?: string;
  /** 标题图(ADR-073) */
  titleImageAssetId?: string;
  /** 标题画面的视频与配乐(ADR-102) */
  titleVideoAssetId?: string;
  titleMusicAssetId?: string;
  /** 作品主题(ThemeSpec,服务端按主题规则校验) */
  theme?: unknown;
  /** 剧情回廊设置 */
  gallery?: unknown;
  /** 图鉴的自定义名称（ADR-063 C3，服务端按规则归一） */
  codexLabels?: unknown;
  variables: VariableDecl[];
  selection?: { prompt?: string; candidates: Array<{ character: string; storyline: string; intro?: string }> };
  /** 章节(ADR-064):评语说话人与条件里的实体写名称,同回响 */
  chapters?: Chapter[];
  /** 作品的语言设置(ADR-074) */
  languages?: ProjectLanguages;
}

/**
 * 译文与素材语言版本(ADR-074),同 c_localizations 的一行。key 里的实体、分镜、章节写 id(导出时文件里都带 id);
 * 素材条目的两头资产不属于目标作品时去掉并警告。
 */
export interface ScriptLocalization {
  lang: string;
  key: string;
  kind: LocalizationKind;
  value: string;
  /** 照哪句原文译的(原文改了就标「原文已改」) */
  source?: string | null;
  /** 译文的配音(第 4 期):音频资产与生成时的译文;资产不属于目标作品时去掉并警告 */
  voice?: { asset: { assetId: string }; text: string };
  speech?: boolean;
  origin?: "human" | "ai";
  reviewed?: boolean;
}

export interface ScriptStoryline {
  id: string;
  title: string;
  graph: Graph;
  /** 画布排布(视图态,原样保存) */
  layout?: unknown;
  /** 画卷背景(ADR-063 C9,外观):资产不属于目标作品时去掉 */
  backdrop?: StorylineBackdrop;
  /** 章节路线(ADR-097):开启条件里的实体写名称;选路页的图不属于目标作品时去掉 */
  route?: ChapterRoute;
}

export interface ScriptFile {
  format: typeof SCRIPT_FORMAT;
  schemaVersion: typeof SCRIPT_VERSION;
  exportedAt?: string;
  project: ScriptProjectInfo;
  codex: EntityCard[];
  storylines: ScriptStoryline[];
  shots: Shot[];
  /** 译文(ADR-074);旧文件没有这一段 */
  localizations?: ScriptLocalization[];
  /** 画布板(分镜改版第 2A 期);没有这一段时导入会清空各分镜的画布板 */
  boards?: ScriptBoard[];
}

/** 一镜的画布板:只有已连线的部分,不带每拍单独选的模型和分辨率(gen) */
export interface ScriptBoard {
  /** 分镜 id */
  shot: string;
  board: ShotBoard;
}

export interface ScriptIssue {
  /** 文件里的位置,如 shots[2].choices[0].options[1].goto;整体规则(validateProject)给的是人话位置 */
  path: string;
  message: string;
}

// ---------- 实体引用改写 ----------

const mapCondition = (cond: Condition | undefined, f: (e: string) => string): Condition | undefined => {
  if (!cond) return cond;
  const out: Condition = { ...cond };
  if (cond.all) out.all = cond.all.map((c) => mapCondition(c, f)!);
  if (cond.any) out.any = cond.any.map((c) => mapCondition(c, f)!);
  if (cond.not) out.not = mapCondition(cond.not, f);
  if (cond.entity !== undefined) out.entity = f(cond.entity);
  return out;
};
const mapEffects = (effects: VarEffect[] | undefined, f: (e: string) => string) =>
  effects?.map((e) => (e.entity !== undefined ? { ...e, entity: f(e.entity) } : e));

/** 画布板里的实体引用(设定图来源、移除过的自动参考);形状不对的原样留给 zod 报错 */
function mapBoardEntities(board: unknown, f: (e: string) => string): unknown {
  if (!board || typeof board !== "object") return board;
  const b = board as { nodes?: unknown; beats?: unknown };
  const src = (v: unknown) => (v && typeof v === "object" && typeof (v as { entity?: unknown }).entity === "string" ? { ...(v as object), entity: f((v as { entity: string }).entity) } : v);
  const srcs = (v: unknown) => (Array.isArray(v) ? v.map(src) : v);
  return {
    ...b,
    ...(Array.isArray(b.nodes)
      ? {
          nodes: b.nodes.map((n) => {
            if (!n || typeof n !== "object") return n;
            const node = n as { refs?: unknown; refsRemoved?: unknown };
            return {
              ...node,
              ...(node.refs !== undefined ? { refs: srcs(node.refs) } : {}),
              ...(Array.isArray(node.refsRemoved) ? { refsRemoved: node.refsRemoved.map((e) => (typeof e === "string" ? f(e) : e)) } : {}),
            };
          }),
        }
      : {}),
    ...(Array.isArray(b.beats)
      ? {
          beats: b.beats.map((x) => {
            if (!x || typeof x !== "object") return x;
            const beat = x as { first?: unknown; last?: unknown; refs?: unknown };
            return {
              ...beat,
              ...(beat.first !== undefined ? { first: src(beat.first) } : {}),
              ...(beat.last !== undefined ? { last: src(beat.last) } : {}),
              ...(beat.refs !== undefined ? { refs: srcs(beat.refs) } : {}),
            };
          }),
        }
      : {}),
  };
}

interface RefParts {
  variables: VariableDecl[];
  selection?: ScriptProjectInfo["selection"];
  storylines: Array<{ graph: Graph; route?: ChapterRoute }>;
  shots: Shot[];
  chapters?: Chapter[];
}

/** 把所有实体引用过一遍 f(导出:id→名称;导入:名称→id) */
function mapEntityRefs<T extends RefParts>(parts: T, f: (e: string) => string): T {
  return {
    ...parts,
    variables: parts.variables.map((v) => (v.entity !== undefined ? { ...v, entity: f(v.entity) } : v)),
    ...(parts.selection
      ? { selection: { ...parts.selection, candidates: parts.selection.candidates.map((c) => ({ ...c, character: f(c.character) })) } }
      : {}),
    // 章节结算评语(ADR-064):说话人与条件里的实体;导入时结构尚未校验,形状不对的原样留给 zod 报错
    ...(Array.isArray(parts.chapters)
      ? {
          chapters: parts.chapters.map((ch) => {
            const quotes = ch?.recap?.quotes;
            if (!Array.isArray(quotes)) return ch;
            return {
              ...ch,
              recap: {
                ...ch.recap!,
                quotes: quotes.map((q) =>
                  q && typeof q === "object"
                    ? {
                        ...q,
                        ...(typeof q.speaker === "string" ? { speaker: f(q.speaker) } : {}),
                        ...(q.condition ? { condition: mapCondition(q.condition, f) } : {}),
                      }
                    : q,
                ),
              },
            };
          }),
        }
      : {}),
    storylines: parts.storylines.map((l) => ({
      ...l,
      graph: { ...l.graph, edges: l.graph.edges.map((e) => (e.guard ? { ...e, guard: mapCondition(e.guard, f) } : e)) },
      // 导入时结构尚未校验,形状不对的原样留给 zod 报错
      ...(Array.isArray(l.route?.stops)
        ? { route: { ...l.route!, stops: l.route!.stops.map((s) => (s?.condition ? { ...s, condition: mapCondition(s.condition, f) } : s)) } }
        : {}),
    })),
    shots: parts.shots.map((s) => ({
      ...s,
      effects: mapEffects(s.effects, f) ?? [],
      ...(Array.isArray(s.beats) ? { beats: s.beats.map((b) => (b?.card?.entity !== undefined ? { ...b, card: { ...b.card, entity: f(b.card.entity) } } : b)) } : {}),
      ...(Array.isArray(s.echoes) ? { echoes: s.echoes.map((e) => (typeof e?.speaker === "string" ? { ...e, speaker: f(e.speaker) } : e)) } : {}),
      choices: (s.choices ?? []).map((c) => ({
        ...c,
        options: c.options.map((o) => ({
          ...o,
          effects: mapEffects(o.effects, f) ?? [],
          ...(o.condition ? { condition: mapCondition(o.condition, f) } : {}),
        })),
      })),
    })),
  };
}

// ---------- 导出 ----------

export interface ScriptSource {
  project: ScriptProjectInfo;
  codex: EntityCard[];
  storylines: ScriptStoryline[];
  shots: Shot[];
  localizations?: ScriptLocalization[];
  /** 已连线、去掉 gen 的画布板(调用方准备好);空的不必给 */
  boards?: ScriptBoard[];
}

/** 导出:实体引用改写成名称(名称重复的保留 id),其余原样 */
export function exportScript(source: ScriptSource, exportedAt?: string): ScriptFile {
  const count = new Map<string, number>();
  for (const c of source.codex) count.set(c.name, (count.get(c.name) ?? 0) + 1);
  const nameOf = new Map(source.codex.filter((c) => count.get(c.name) === 1).map((c) => [c.id, c.name]));
  const toName = (id: string) => nameOf.get(id) ?? id;
  const mapped = mapEntityRefs(
    {
      variables: source.project.variables,
      selection: source.project.selection,
      storylines: source.storylines,
      shots: source.shots,
      ...(source.project.chapters ? { chapters: source.project.chapters } : {}),
    },
    toName,
  );
  const { selection, variables, chapters } = mapped;
  return {
    format: SCRIPT_FORMAT,
    schemaVersion: SCRIPT_VERSION,
    ...(exportedAt ? { exportedAt } : {}),
    project: { ...source.project, variables, ...(selection ? { selection } : {}), ...(chapters ? { chapters } : {}) },
    // 图鉴相关条目(ADR-063)同样写名称
    codex: source.codex.map((c) => (c.player?.related ? { ...c, player: { ...c.player, related: c.player.related.map(toName) } } : c)),
    storylines: mapped.storylines,
    shots: mapped.shots,
    ...(source.localizations?.length ? { localizations: source.localizations } : {}),
    ...(source.boards?.length ? { boards: source.boards.map((b) => ({ shot: b.shot, board: mapBoardEntities(b.board, toName) as ShotBoard })) } : {}),
  };
}

// ---------- 导入 ----------

const Rec = z.record(z.string(), z.unknown());
const Envelope = z.object({
  format: z.literal(SCRIPT_FORMAT, { message: `format 应为 "${SCRIPT_FORMAT}"` }),
  schemaVersion: z.literal(SCRIPT_VERSION, {
    error: (iss) =>
      typeof iss.input === "number" && iss.input < SCRIPT_VERSION
        ? `这是升级之前导出的剧本文件(schemaVersion ${iss.input}),格式已经变了,不能再导入;请从作品重新导出一份`
        : `只支持 schemaVersion ${SCRIPT_VERSION}`,
  }),
  exportedAt: z.string().optional(),
  project: z.object({
    title: z.string().min(1, "作品标题不能为空").max(100),
    synopsis: z.string().max(2000).optional(),
    premise: z.string().max(20_000).default(""),
    stylePrompt: z.string().max(4000).default(""),
    narratorVoice: z.string().optional(),
    coverAssetId: z.string().optional(),
    titleImageAssetId: z.string().optional(),
    titleVideoAssetId: z.string().optional(),
    titleMusicAssetId: z.string().optional(),
    theme: z.unknown().optional(),
    gallery: z.unknown().optional(),
    codexLabels: z.unknown().optional(),
    variables: z.array(Rec).default([]),
    selection: z
      .object({ prompt: z.string().optional(), candidates: z.array(Rec) })
      .optional(),
    chapters: z.array(Rec).optional(),
    languages: z.unknown().optional(),
  }),
  codex: z.array(Rec).default([]),
  storylines: z.array(Rec).default([]),
  shots: z.array(Rec).default([]),
  localizations: z
    .array(
      z.object({
        lang: z.string().regex(LANG_CODE_RE, "语言代码格式不对(如 zh、en)"),
        key: z.string().min(1).max(300),
        kind: z.enum(LOCALIZATION_KIND_VALUES).default("text"),
        value: z.string().min(1).max(6000),
        source: z.string().max(6000).nullable().optional(),
        voice: z.object({ asset: z.object({ assetId: z.string().min(1) }), text: z.string().max(6000) }).optional(),
        speech: z.boolean().optional(),
        origin: z.enum(["human", "ai"]).optional(),
        reviewed: z.boolean().optional(),
      }),
    )
    .max(50_000)
    .optional(),
  boards: z.array(z.object({ shot: z.string().min(1, "分镜 id 不能为空"), board: Rec })).optional(),
});

export interface ScriptImportOptions {
  /** 目标作品已有的资产 id;不在其中的资产引用去掉并警告。缺省不检查 */
  knownAssetIds?: ReadonlySet<string>;
  /** id 生成(测试可注入);缺省 前缀_ + 8 位随机 */
  newId?: (prefix: string) => string;
}

export type ScriptImportResult =
  | {
      ok: true;
      project: Project;
      info: ScriptProjectInfo;
      storylines: ScriptStoryline[];
      /** 文件里有译文段时给出(可能为空数组);没有这一段为 undefined,覆盖导入时保留作品原有译文 */
      localizations?: ScriptLocalization[];
      /** 画布板:文件里没有这一段时为空数组(导入就是清空);只有已连线的部分,素材已按目标作品过滤 */
      boards: ScriptBoard[];
      warnings: ScriptIssue[];
    }
  | { ok: false; issues: ScriptIssue[] };

const pathText = (path: ReadonlyArray<PropertyKey>) =>
  path.reduce<string>((s, k) => (typeof k === "number" ? `${s}[${k}]` : s ? `${s}.${String(k)}` : String(k)), "");

/** Project 校验报错的位置换回文件里的位置 */
function filePath(path: ReadonlyArray<PropertyKey>): string {
  const [head, ...rest] = path;
  if (head === "variables" || head === "selection" || head === "chapters") return pathText(["project", head, ...rest]);
  if (head === "premise") return "project.premise";
  if (head === "style") return "project.stylePrompt";
  if (head === "meta") return pathText(["project", ...(rest[0] === "narratorVoice" ? ["narratorVoice"] : rest)]);
  return pathText(path);
}

const randomId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;
const isId = (v: unknown): v is string => typeof v === "string" && EntityId.safeParse(v).success;
const isAssetRef = (v: unknown): v is { assetId: string } =>
  !!v && typeof v === "object" && typeof (v as { assetId?: unknown }).assetId === "string";

/**
 * 导入:先整体校验,任何一处错误都不产出结果(由调用方整体回滚),错误逐条带文件位置。
 * 通过时给出补齐 id、实体引用换成 id 的 Project,以及作品信息、画布排布和资产警告。
 */
export function importScript(raw: unknown, opts: ScriptImportOptions = {}): ScriptImportResult {
  const env = Envelope.safeParse(raw);
  if (!env.success) return { ok: false, issues: env.error.issues.map((i) => ({ path: pathText(i.path), message: i.message })) };
  const file = env.data;
  const newId = opts.newId ?? randomId;
  const issues: ScriptIssue[] = [];
  const warnings: ScriptIssue[] = [];
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

  // 1) 补 id;同一类 id 重复直接报错
  const taken = (kind: string) => {
    const used = new Set<string>();
    return (value: unknown, path: string, prefix: string): string => {
      if (value !== undefined && !isId(value)) {
        issues.push({ path, message: `${kind} id 只能用小写字母开头的字母、数字、_、-(2~64 位)` });
        return newId(prefix);
      }
      let id = value as string | undefined;
      if (id && used.has(id)) issues.push({ path, message: `${kind} id "${id}" 重复` });
      while (!id || used.has(id)) id = newId(prefix);
      used.add(id);
      return id;
    };
  };
  const entityId = taken("实体");
  const codex: Array<Record<string, unknown> & { id: string }> = file.codex.map((c, i) => ({
    ...clone(c),
    id: entityId(c.id, `codex[${i}].id`, "ent"),
  }));
  const shotId = taken("分镜");
  const lineId = taken("剧情流");
  const storylines = file.storylines.map((l, i) => ({ ...clone(l), id: lineId(l.id, `storylines[${i}].id`, "line") }));
  const chapterId = taken("章节");
  const chapters: Array<Record<string, unknown> & { id: string }> | undefined = file.project.chapters?.map((c, i) => ({
    ...clone(c),
    id: chapterId(c.id, `project.chapters[${i}].id`, "ch"),
  }));
  const shots = file.shots.map((s, i) => {
    // 提示词指纹一律去掉:导入的剧本和指纹记下的不是同一份,「剧本已改」从头算
    const shot = { ...withoutSourceHash(clone(s)), id: shotId(s.id, `shots[${i}].id`, "shot") } as Record<string, unknown>;
    const beatId = taken("拍");
    const dialogueLineId = taken("台词");
    if (Array.isArray(shot.beats))
      shot.beats = shot.beats.map((b, j) => {
        if (!b || typeof b !== "object") return b;
        const beat = b as { id?: unknown; dialogue?: unknown };
        return {
          ...beat,
          id: beatId(beat.id, `shots[${i}].beats[${j}].id`, "beat"),
          ...(Array.isArray(beat.dialogue)
            ? {
                dialogue: beat.dialogue.map((l, k) =>
                  l && typeof l === "object" ? { ...l, id: dialogueLineId((l as { id?: unknown }).id, `shots[${i}].beats[${j}].dialogue[${k}].id`, "line") } : l,
                ),
              }
            : {}),
        };
      });
    const cardId = taken("选择卡");
    if (Array.isArray(shot.choices))
      shot.choices = shot.choices.map((c, j) => {
        if (!c || typeof c !== "object") return c;
        const card = c as Record<string, unknown>;
        const optionId = taken("选项");
        return {
          ...card,
          id: cardId(card.id, `shots[${i}].choices[${j}].id`, "card"),
          ...(Array.isArray(card.options)
            ? {
                options: card.options.map((o, k) =>
                  o && typeof o === "object"
                    ? { ...o, id: optionId((o as { id?: unknown }).id, `shots[${i}].choices[${j}].options[${k}].id`, "opt") }
                    : o,
                ),
              }
            : {}),
        };
      });
    return shot;
  });

  // 2) 实体名称 → id(名称重复时只能用 id 引用)
  const byName = new Map<string, string | null>();
  for (const c of codex) {
    const name = typeof c.name === "string" ? c.name : "";
    if (name) byName.set(name, byName.has(name) ? null : c.id);
  }
  const ids = new Set(codex.map((c) => c.id));
  const ambiguous = new Set<string>();
  const toId = (ref: string) => {
    const hit = byName.get(ref);
    if (hit) return hit;
    if (hit === null && !ids.has(ref)) ambiguous.add(ref);
    return ref;
  };

  // 3) 资产引用:不属于目标作品的去掉
  const known = opts.knownAssetIds;
  const keep = (ref: unknown, path: string): boolean => {
    if (!known || !isAssetRef(ref) || known.has(ref.assetId)) return true;
    warnings.push({ path, message: `资产 ${ref.assetId} 不在这个作品里,已去掉引用` });
    return false;
  };
  for (const [i, c] of codex.entries()) {
    const visual = c.visual as { slots?: unknown[]; anchor?: unknown } | undefined;
    if (!visual || typeof visual !== "object") continue;
    if (Array.isArray(visual.slots))
      visual.slots = visual.slots.filter((s, j) => keep((s as { asset?: unknown })?.asset, `codex[${i}].visual.slots[${j}]`));
    if (visual.anchor !== undefined && !keep(visual.anchor, `codex[${i}].visual.anchor`)) delete visual.anchor;
  }
  for (const [i, s] of shots.entries()) {
    const bgm = s.bgm as { asset?: unknown } | undefined;
    if (bgm?.asset !== undefined && !keep(bgm.asset, `shots[${i}].bgm.asset`)) delete bgm.asset;
    // 待机片段(C8):引用的视频资产不属于目标作品时去掉那一段,一段不剩就去掉待机画面
    if (Array.isArray(s.choices))
      for (const [j, card] of (s.choices as Array<Record<string, unknown>>).entries()) {
        const idle = card?.idle as { clips?: Array<{ src?: { asset?: unknown } }> } | undefined;
        if (!idle || !Array.isArray(idle.clips)) continue;
        idle.clips = idle.clips.filter((c, k) => c?.src?.asset === undefined || keep(c.src.asset, `shots[${i}].choices[${j}].idle.clips[${k}]`));
        if (idle.clips.length === 0) delete card.idle;
      }
    if (Array.isArray(s.echoes))
      for (const [k, echo] of (s.echoes as Array<Record<string, unknown>>).entries()) {
        const voice = echo?.voice as { asset?: unknown } | undefined;
        if (voice && !keep(voice.asset, `shots[${i}].echoes[${k}].voice`)) delete echo.voice;
      }
    if (!Array.isArray(s.beats)) continue;
    for (const [j, b] of (s.beats as Array<Record<string, unknown>>).entries()) {
      if (!b || typeof b !== "object") continue;
      if (b.video && !keep(b.video, `shots[${i}].beats[${j}].video`)) delete b.video;
      if (b.sound && !keep(b.sound, `shots[${i}].beats[${j}].sound`)) delete b.sound;
      if (!Array.isArray(b.dialogue)) continue;
      for (const [k, line] of (b.dialogue as Array<Record<string, unknown>>).entries()) {
        const voice = line?.voice as { asset?: unknown } | undefined;
        if (voice && !keep(voice.asset, `shots[${i}].beats[${j}].dialogue[${k}].voice`)) delete line.voice;
      }
    }
  }
  // 画卷背景(C9):格式不对报错;横版不在这个作品里就整个去掉,竖版不在就只去掉竖版
  const backdrops = storylines.map((l, i): StorylineBackdrop | undefined => {
    const raw = (l as { backdrop?: unknown }).backdrop;
    if (raw === undefined || raw === null) return undefined;
    const parsed = StorylineBackdrop.safeParse(raw);
    if (!parsed.success) {
      issues.push(...parsed.error.issues.map((e) => ({ path: pathText(["storylines", i, "backdrop", ...e.path]), message: e.message })));
      return undefined;
    }
    if (!keep(parsed.data.landscape, `storylines[${i}].backdrop.landscape`)) return undefined;
    const { portrait, ...rest } = parsed.data;
    return portrait && keep(portrait, `storylines[${i}].backdrop.portrait`) ? { ...rest, portrait } : rest;
  });
  // 章节路线(ADR-097):选路页上的图、地图的底图
  for (const [i, l] of storylines.entries()) {
    const { stops, map } = (l as { route?: { stops?: unknown; map?: { picture?: unknown } } }).route ?? {};
    if (map?.picture !== undefined && !keep(map.picture, `storylines[${i}].route.map.picture`)) delete map.picture;
    if (!Array.isArray(stops)) continue;
    for (const [j, s] of (stops as Array<Record<string, unknown>>).entries())
      if (s?.picture !== undefined && !keep(s.picture, `storylines[${i}].route.stops[${j}].picture`)) delete s.picture;
  }
  // 章节(ADR-064):卷首图、画卷背景(取法同剧情线)、评语配音;不属于目标作品的去掉
  for (const [i, ch] of (chapters ?? []).entries()) {
    const at = `project.chapters[${i}]`;
    if (ch.cover !== undefined && !keep(ch.cover, `${at}.cover`)) delete ch.cover;
    const bd = ch.backdrop as { landscape?: unknown; portrait?: unknown } | undefined;
    if (bd && typeof bd === "object") {
      if (!keep(bd.landscape, `${at}.backdrop.landscape`)) delete ch.backdrop;
      else if (bd.portrait !== undefined && !keep(bd.portrait, `${at}.backdrop.portrait`)) delete bd.portrait;
    }
    const quotes = (ch.recap as { quotes?: unknown } | undefined)?.quotes;
    if (Array.isArray(quotes))
      for (const [k, q] of (quotes as Array<Record<string, unknown>>).entries()) {
        const voice = q?.voice as { asset?: unknown } | undefined;
        if (voice && !keep(voice.asset, `${at}.recap.quotes[${k}].voice`)) delete q.voice;
      }
  }
  const info: ScriptProjectInfo = { ...clone(file.project) } as unknown as ScriptProjectInfo;
  delete info.chapters;
  if (info.coverAssetId && !keep({ assetId: info.coverAssetId }, "project.coverAssetId")) delete info.coverAssetId;
  if (info.titleImageAssetId && !keep({ assetId: info.titleImageAssetId }, "project.titleImageAssetId")) delete info.titleImageAssetId;
  if (info.titleVideoAssetId && !keep({ assetId: info.titleVideoAssetId }, "project.titleVideoAssetId")) delete info.titleVideoAssetId;
  if (info.titleMusicAssetId && !keep({ assetId: info.titleMusicAssetId }, "project.titleMusicAssetId")) delete info.titleMusicAssetId;
  // 语言设置与译文(ADR-074):语言设置不合规则整段丢掉并警告;素材条目的资产不属于目标作品就去掉
  if (file.project.languages !== undefined) {
    const langs = ProjectLanguages.safeParse(file.project.languages);
    const supported = (l: string) => (CONTENT_LANGS as readonly string[]).includes(l);
    if (!langs.success || !supported(langs.data.source)) {
      delete info.languages;
      warnings.push({ path: "project.languages", message: "语言设置格式不对,已忽略" });
    } else {
      const targets = langs.data.targets.filter((t) => supported(t.lang) && t.lang !== langs.data.source);
      if (targets.length < langs.data.targets.length) warnings.push({ path: "project.languages", message: "有暂不支持的语言,已去掉" });
      info.languages = { source: langs.data.source, targets };
    }
  }
  const localizations = file.localizations?.flatMap((l, i) => {
    if (l.kind === "media") {
      const asset = l.key.startsWith("asset/") ? l.key.slice("asset/".length) : "";
      return keep({ assetId: asset }, `localizations[${i}].key`) && keep({ assetId: l.value }, `localizations[${i}].value`) ? [l] : [];
    }
    // 译文的配音:音频不属于目标作品时只去掉配音,译文留着
    if (!l.voice || keep(l.voice.asset, `localizations[${i}].voice`)) return [l];
    const { voice: _voice, ...rest } = l;
    return [rest];
  });

  if (issues.length > 0) return { ok: false, issues };

  // 4) 结构校验(逐项 zod) + 实体引用换 id + 整体规则
  const mapped = mapEntityRefs(
    {
      variables: info.variables,
      selection: info.selection,
      storylines: storylines as unknown as Array<{ graph: Graph }>,
      shots: shots as unknown as Shot[],
      ...(chapters ? { chapters: chapters as unknown as Chapter[] } : {}),
    },
    toId,
  );
  for (const c of codex) {
    const player = c.player as { related?: unknown } | undefined;
    if (player && Array.isArray(player.related)) player.related = player.related.map((r) => (typeof r === "string" ? toId(r) : r));
  }
  // 画布板:实体名称换成 id 再按结构校验;素材过滤、对剧本的引用在分镜校验之后查
  const boardEntries = (file.boards ?? []).flatMap((e, i) => {
    const parsed = ShotBoard.safeParse(withoutSourceHash(mapBoardEntities(clone(e.board), toId)));
    if (parsed.success) return [{ i, shot: e.shot, board: parsed.data }];
    issues.push(...parsed.error.issues.map((x) => ({ path: pathText(["boards", i, "board", ...x.path]), message: x.message })));
    return [];
  });
  for (const name of ambiguous) issues.push({ path: "codex", message: `有多个实体叫「${name}」,引用它的地方请改写实体 id` });
  const candidate = {
    schemaVersion: 1,
    meta: {
      title: info.title,
      tags: [],
      ...(info.synopsis ? { synopsis: info.synopsis } : {}),
      ...(info.narratorVoice ? { narratorVoice: info.narratorVoice } : {}),
    },
    premise: info.premise,
    style: { prompt: info.stylePrompt },
    variables: mapped.variables,
    codex,
    ...(mapped.selection ? { selection: mapped.selection } : {}),
    storylines: mapped.storylines.map((l) => {
      const { layout: _layout, backdrop: _backdrop, ...rest } = l as Record<string, unknown>;
      return rest;
    }),
    shots: mapped.shots,
    ...(mapped.chapters ? { chapters: mapped.chapters } : {}),
  };
  const parsed = Project.safeParse(candidate);
  if (!parsed.success) {
    issues.push(...parsed.error.issues.map((i) => ({ path: filePath(i.path), message: i.message })));
    return { ok: false, issues };
  }
  issues.push(...validateProject(parsed.data).map((i) => ({ path: i.at, message: i.message })));

  // 5) 画布板:分镜要在文件里、每镜一条;不属于目标作品的素材去掉(连同接它的线),只留已连线的部分,
  //    去掉每拍单独选的模型和分辨率,再查对剧本的引用(拍要在、来源节点要在等)
  const boards: ScriptBoard[] = [];
  for (const e of boardEntries) {
    const shot = parsed.data.shots.find((s) => s.id === e.shot);
    if (!shot) {
      issues.push({ path: `boards[${e.i}].shot`, message: `分镜 "${e.shot}" 不在文件里` });
      continue;
    }
    if (boards.some((b) => b.shot === e.shot)) {
      issues.push({ path: `boards[${e.i}].shot`, message: `分镜 "${e.shot}" 的画布板有两条` });
      continue;
    }
    const allowed = new Set<string>();
    for (const [j, n] of e.board.nodes.entries()) {
      const ref = n.kind === "imageAi" ? n.picked : n.asset;
      if (ref && keep(ref, `boards[${e.i}].board.nodes[${j}].${n.kind === "imageAi" ? "picked" : "asset"}`)) allowed.add(ref.assetId);
    }
    const board = boardForCopy(wiredBoardOf(e.board, (ref) => allowed.has(ref.assetId)));
    const beatIds = new Set(shot.beats.map((b) => b.id));
    const bad = boardIntegrityIssues(board, beatIds);
    if (bad.length > 0) {
      issues.push(...bad.map((x) => ({ path: pathText(["boards", e.i, "board", ...x.path]), message: x.message })));
      continue;
    }
    if (board.nodes.length > 0 || board.beats.length > 0) boards.push({ shot: e.shot, board });
  }
  if (issues.length > 0) return { ok: false, issues };

  const chapterIds = new Set((parsed.data.chapters ?? []).map((c) => c.id));
  const shotById = new Map(parsed.data.shots.map((s) => [s.id, s]));
  return {
    ok: true,
    project: parsed.data,
    info: {
      ...info,
      variables: parsed.data.variables,
      ...(parsed.data.selection ? { selection: parsed.data.selection } : {}),
      ...(parsed.data.chapters ? { chapters: parsed.data.chapters } : {}),
    },
    storylines: parsed.data.storylines.map((l, i) => ({
      id: l.id,
      title: l.title ?? l.id,
      graph: l.graph,
      ...((storylines[i] as { layout?: unknown }).layout !== undefined ? { layout: (storylines[i] as { layout?: unknown }).layout } : {}),
      ...(backdrops[i] ? { backdrop: backdrops[i] } : {}),
      ...(l.route ? { route: cleanRoute(l.route, { chapterIds, graph: l.graph, shotOf: (id) => shotById.get(id) }) } : {}),
    })),
    ...(localizations ? { localizations: localizations as ScriptLocalization[] } : {}),
    boards,
    warnings,
  };
}
