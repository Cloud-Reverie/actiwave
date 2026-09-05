/**
 * 凌波内容格式(DSL)—— schema v1(2026-09-05 定稿,见 memory/dsl-design.md)。
 *
 * 三层:设定集(codex 实体卡)/ 分支图(graph)/ 分镜场景(shots)+ 项目配置(meta/style/variables)。
 * 边界:DSL 只装内容与结构;生成产物、生成状态、资产文件属平台资产系统,一律经 AssetRef 引用。
 * 校验分两层:本文件 schema 只管单体结构;跨引用(边指向、实体类型、变量声明)在 validate.ts。
 */
import { z } from "zod";

/** 内容格式主版本号。发布 Bundle 必须携带;升级版本 = 运行时按 SUPPORTED_SCHEMA_VERSION 承诺兼容。 */
export const SCHEMA_VERSION = 1;

/** 资产引用:剧本中所有对平台资产系统(图/音/视频文件)的引用统一走这个结构。 */
export const AssetRef = z.object({
  assetId: z.string().min(1),
  /** 变体槽(如场景卡白天/夜晚、角色服装),语义由使用方约定 */
  variant: z.string().optional(),
});

export type AssetRef = z.infer<typeof AssetRef>;

// ---------- 标识 ----------

/** 实体/节点/分镜的稳定 ID:项目内唯一的人类可读 slug(不靠数组下标,编辑器重排不破坏引用) */
export const EntityId = z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/);
export type EntityId = z.infer<typeof EntityId>;

/** 变量名:camelCase */
export const VarKey = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,63}$/);
export type VarKey = z.infer<typeof VarKey>;

// ---------- 变量与条件 ----------

export const VarType = z.enum(["number", "boolean", "string"]);
export type VarType = z.infer<typeof VarType>;

export const VarValue = z.union([z.number(), z.boolean(), z.string()]);
export type VarValue = z.infer<typeof VarValue>;

/** 变量声明(项目配置;MVP 仅全局作用域) */
export const VariableDecl = z.object({
  key: VarKey,
  type: VarType,
  initial: VarValue,
  min: z.number().optional(),
  max: z.number().optional(),
  description: z.string().optional(),
});
export type VariableDecl = z.infer<typeof VariableDecl>;

/** 比较算子;布尔用 eq true/false 表达 */
export const VarOperator = z.enum(["eq", "ne", "gt", "gte", "lt", "lte"]);
export type VarOperator = z.infer<typeof VarOperator>;

/**
 * 条件树(分支边守卫):组合节点 {all|any|not} 递归,叶子 {var, op, value}。
 * 刻意不做自由表达式字符串——可校验、可视化编辑、运行时零解析。
 */
export interface Condition {
  all?: Condition[];
  any?: Condition[];
  not?: Condition;
  var?: string;
  op?: z.infer<typeof VarOperator>;
  value?: VarValue;
}

export const Condition: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(Condition) }),
    z.object({ any: z.array(Condition) }),
    z.object({ not: Condition }),
    z.object({ var: VarKey, op: VarOperator, value: VarValue }),
  ]),
);

/** 变量效果(分镜/选项执行时对全局变量的写操作) */
export const VarEffect = z
  .object({
    key: VarKey,
    op: z.enum(["set", "add"]),
    value: VarValue,
  })
  .refine((e) => e.op !== "add" || typeof e.value === "number", {
    message: "add 仅适用于 number 变量",
  });
export type VarEffect = z.infer<typeof VarEffect>;

// ---------- 设定集(实体卡) ----------

/** 视觉锚点槽位:用途标签开放(front/side/expression_angry/night/…),数量不定死 */
export const VisualSlot = z.object({
  slot: z.string().min(1),
  asset: AssetRef,
  /** 该槽位在卡基础描述之上的补充描述 */
  prompt: z.string().optional(),
});
export type VisualSlot = z.infer<typeof VisualSlot>;

/**
 * 实体卡(设定集)。type 开放枚举:item/custom 为预留(MVP 只消费 character/scene,
 * 解析端对未知类型应宽容忽略——向前兼容)。
 */
export const EntityCard = z.object({
  id: EntityId,
  type: z.enum(["character", "scene", "item", "custom"]),
  name: z.string().min(1),
  /** 叙事锚点(人设/性格/口吻):LLM 写台词/改剧情时注入;纯视觉型实体可空 */
  profile: z.string().max(20_000).default(""),
  /** 视觉锚点:基础 prompt 片段(prompt 组装时与镜头描述拼合)+ 定妆/定场照槽位 */
  visual: z.object({
    prompt: z.string(),
    slots: z.array(VisualSlot).default([]),
  }),
  /** 文本设定(人设/氛围/时代…),键开放 */
  text: z.record(z.string(), z.string()).optional(),
  /** 听觉锚点(MVP 占位:voice=音色描述,ambience=环境声描述/资产) */
  audio: z
    .object({
      voice: z.string().optional(),
      ambience: z.string().optional(),
    })
    .optional(),
});
export type EntityCard = z.infer<typeof EntityCard>;

// ---------- 分镜场景(拍级时间轴) ----------

/** 生成元素溯源(定向重生成的数据基础) */
export const Provenance = z.object({
  model: z.string(),
  seed: z.number().int().optional(),
  prompt: z.string().optional(),
});
export type Provenance = z.infer<typeof Provenance>;

export const Beat = z.discriminatedUnion("kind", [
  /** 静态背景:引用场景卡(可选 variant) */
  z.object({
    kind: z.literal("bg"),
    scene: EntityId,
    variant: z.string().optional(),
  }),
  /** 立绘:引用角色卡及其视觉槽位 */
  z.object({
    kind: z.literal("sprite"),
    character: EntityId,
    slot: z.string().optional(),
    /** enter/exit/换位留给将来;MVP 只要出现/消失 */
    action: z.enum(["show", "hide"]).default("show"),
  }),
  /** 生成视频镜头:prompt 用导演语言描述镜头;一致性由 prompt 组装器拼入场景卡+角色卡 */
  z.object({
    kind: z.literal("shot"),
    prompt: z.string().min(1),
    durationMs: z.number().int().positive(),
    scene: EntityId.optional(),
    characters: z.array(EntityId).default([]),
    provenance: Provenance.optional(),
  }),
  /** 台词 */
  z.object({
    kind: z.literal("line"),
    character: EntityId,
    text: z.string().min(1).max(2000),
    emotion: z.string().optional(),
  }),
  /** 旁白 */
  z.object({ kind: z.literal("narration"), text: z.string().min(1).max(2000) }),
  z.object({ kind: z.literal("bgm"), asset: AssetRef.optional(), prompt: z.string().optional() }),
  z.object({ kind: z.literal("sfx"), asset: AssetRef.optional(), prompt: z.string().optional() }),
  /** 风味选择:不影响路由(路由级选择在分支图),可带变量效果 */
  z.object({
    kind: z.literal("choice"),
    prompt: z.string().optional(),
    options: z
      .array(
        z.object({
          text: z.string().min(1).max(500),
          effects: z.array(VarEffect).default([]),
        }),
      )
      .min(1),
  }),
  z.object({ kind: z.literal("wait"), durationMs: z.number().int().positive() }),
]);
export type Beat = z.infer<typeof Beat>;

/** 分镜场景:分支图节点的引用目标。自带场景/出场角色,便于 prompt 组装器整取。 */
export const Shot = z.object({
  id: EntityId,
  title: z.string().optional(),
  /** 导演意图:本镜要达成什么(一句话)。LLM 改写上下文 / AI 展开种子 / 大纲摘要 */
  intent: z.string().max(2000).default(""),
  scene: EntityId,
  characters: z.array(EntityId).default([]),
  beats: z.array(Beat).min(1),
  /** 进入分镜时施加的变量效果 */
  effects: z.array(VarEffect).default([]),
});
export type Shot = z.infer<typeof Shot>;

// ---------- 分支图 ----------

export const GraphNode = z.discriminatedUnion("kind", [
  z.object({ id: EntityId, kind: z.literal("start") }),
  z.object({ id: EntityId, kind: z.literal("shot"), shot: EntityId }),
  z.object({
    id: EntityId,
    kind: z.literal("ending"),
    /** 结局称号(图鉴感) */
    label: z.string().min(1),
  }),
]);
export type GraphNode = z.infer<typeof GraphNode>;

/** 有向边:同源多边按数组序求守卫,首个满足者通行;无守卫视为恒真 */
export const GraphEdge = z.object({
  from: EntityId,
  to: EntityId,
  guard: Condition.optional(),
  /** 图上连线展示用标签(如选项文案) */
  label: z.string().optional(),
});
export type GraphEdge = z.infer<typeof GraphEdge>;

export const Graph = z.object({
  nodes: z.array(GraphNode),
  edges: z.array(GraphEdge),
});
export type Graph = z.infer<typeof Graph>;

// ---------- 项目顶层 ----------

export const ProjectMeta = z.object({
  title: z.string().min(1),
  author: z.string().optional(),
  synopsis: z.string().optional(),
  cover: AssetRef.optional(),
  tags: z.array(z.string()).default([]),
});
export type ProjectMeta = z.infer<typeof ProjectMeta>;

/** 全局风格锚点:跨镜头画风一致的根(prompt 组装的顶层上下文) */
export const ProjectStyle = z.object({
  prompt: z.string(),
  ref: AssetRef.optional(),
});
export type ProjectStyle = z.infer<typeof ProjectStyle>;

/** 叙事根:世界设定/时代/基调/禁忌(自由长文本)。LLM 生成/改写剧情时注入的最顶层上下文。 */
export const Premise = z.string().max(20_000);

export const Project: z.ZodType<Project> = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  meta: ProjectMeta,
  premise: Premise.default(""),
  style: ProjectStyle,
  variables: z.array(VariableDecl).default([]),
  codex: z.array(EntityCard).default([]),
  graph: Graph,
  shots: z.array(Shot).default([]),
});
export interface Project {
  schemaVersion: 1;
  meta: z.infer<typeof ProjectMeta>;
  premise: string;
  style: z.infer<typeof ProjectStyle>;
  variables: VariableDecl[];
  codex: EntityCard[];
  graph: Graph;
  shots: Shot[];
}
