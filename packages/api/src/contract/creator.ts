import { z } from "zod";
import {
  CODEX_ENTITY_TYPE_VALUES,
  PROJECT_STATUS_VALUES,
  PROJECT_VISIBILITY_VALUES,
} from "@actiwave/db/enums";
import { Chapter, ChapterRoute, CodexImageGen, displayWidth, EntityId, EntityPlayer, Graph, MAX_CHAPTERS, ModelKey, ProjectLanguages, Shot as ShotT, ShotBoard, StorylineBackdrop, VariableDecl, type ChapterRoute as ChapterRouteT, type Graph as GraphT, type VariableDecl as VariableDeclT } from "@actiwave/dsl";
import { CODEX_LABEL_MAX, GALLERY_SPOILER_VALUES, type PlayBundle, type PlayCodexLabels, type PlayGallery } from "@actiwave/runtime-core";
import { ThemeSpecSchema } from "@actiwave/theme";
// 只取类型:canvas-model 不进契约的运行时(壳前端经 @actiwave/api/client 打进导出 App,P-94)
import type { OpOutcome, ShotOp } from "@actiwave/canvas-model";
import { PagedSchema, PaginationQuerySchema, defineEndpoint, type EndpointDef } from "./common";

// P-11:复杂派生导出显式注解 + 惰性别名,防声明发射劣化
export const ProjectVariablesSchema: z.ZodType<VariableDeclT[]> = z.array(VariableDecl);

/**
 * 创作域契约(ADR-015):/api/creator/projects*。
 * 授权:Casbin 路径规则(creator 层,迁移 0006);资源级归属(owner)校验在 service。
 * 内容子资源(codex/shots/graph)M0 后续接入;本文件先落项目级 CRUD。
 */

export const BaseRevisionSchema = z.number({ error: "基础版本缺失或无效,请刷新客户端后再保存" }).int().positive();

// ---------- 视图 ----------

export const ProjectSummarySchema = z.object({
  revision: BaseRevisionSchema,
  id: z.uuid(),
  title: z.string(),
  synopsis: z.string().nullable(),
  status: z.enum(PROJECT_STATUS_VALUES),
  visibility: z.enum(PROJECT_VISIBILITY_VALUES),
  updatedAt: z.string(), // ISO
  createdAt: z.string(),
  /** 封面公开 URL(null=未选,卡片降级渐变底+标题;列表即返回) */
  coverUrl: z.string().nullable(),
  /** 开放改编开关(true=消费端可见「我要改编」,他人可复制本作品) */
  allowRemix: z.boolean(),
  /** 改编来源快照(改编品非空;与 works.ts 的 RemixSource 同构,authorId 存量可缺) */
  remixSource: z.object({ projectId: z.uuid(), title: z.string(), authorNickname: z.string(), authorId: z.uuid().optional(), sourceVersion: z.number().int().positive().optional() }).nullable(),
  /** 已就绪素材数(列表接口才带;资产库卡片用) */
  assetCounts: z.object({ image: z.number().int().nonnegative(), video: z.number().int().nonnegative(), audio: z.number().int().nonnegative() }).optional(),
});
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;

/** 剧情回廊设置(ADR-053):开关(默认开启)与剧透档位(全隐藏 / 只显示名称 / 全公开) */
export const GallerySettingsSchema: z.ZodType<PlayGallery> = z.object({
  enabled: z.boolean(),
  spoiler: z.enum(GALLERY_SPOILER_VALUES),
});
export type GallerySettings = PlayGallery;

/** 图鉴的自定义名称（ADR-063 C3）：每项 ≤ 8 个汉字宽（西文字母半格），空串 = 用默认名；服务端经 normalizeCodexLabels 归一 */
const CodexLabel = z
  .string()
  .trim()
  .refine((v) => displayWidth(v) <= CODEX_LABEL_MAX, `每项最多 ${CODEX_LABEL_MAX} 个字(英文约 ${CODEX_LABEL_MAX * 2} 个字母)`)
  .optional();
export const CodexLabelsSchema: z.ZodType<PlayCodexLabels> = z
  .object({ title: CodexLabel, character: CodexLabel, item: CodexLabel, scene: CodexLabel, custom: CodexLabel })
  .strict();

/** 音色 id(ADR-058):带供应商前缀,如 minimax:female-shaonv;voice_id 可含空格与括号(官方系统音色如此命名) */
export const VoiceIdSchema = z.string().regex(/^minimax:[\w ()\-.]{1,80}$/, "音色 id 格式应为 minimax:<voice_id>");

/**
 * 作品生成默认(分镜改版第 2B 期):一部作品定一次。没定的项用后台路由(视频模型 = video.beat 路由,
 * 分辨率 = 模型的默认档,写提示词的模型 = 写提示词的 skill 路由);拍上单独选的(画布板 beats[].gen)优先。
 * 整体写入,{} = 全部用后台的。
 */
export const ProjectGenDefaultsSchema = z
  .object({
    /** 视频模型(模型标识,ADR-082) */
    videoModelKey: ModelKey.optional(),
    resolution: z.string().trim().min(1).max(16).optional(),
    /** 写提示词的模型(节拍和图片的提示词都用它,整部作品通用;模型标识) */
    promptModelKey: ModelKey.optional(),
  })
  .strict();
export type ProjectGenDefaults = z.infer<typeof ProjectGenDefaultsSchema>;

/** 读库里的作品生成默认:逐项取认得的,认不出的项当没定(不因为一项坏了丢掉其余的) */
export function readGenDefaults(raw: unknown): ProjectGenDefaults {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: ProjectGenDefaults = {};
  const model = ModelKey.safeParse(o.videoModelKey);
  if (model.success) out.videoModelKey = model.data;
  const res = ProjectGenDefaultsSchema.shape.resolution.safeParse(o.resolution);
  if (res.success && res.data) out.resolution = res.data;
  const prompt = ModelKey.safeParse(o.promptModelKey);
  if (prompt.success) out.promptModelKey = prompt.data;
  return out;
}

export const ProjectDetailSchema = ProjectSummarySchema.extend({
  premise: z.string(),
  stylePrompt: z.string(),
  variables: ProjectVariablesSchema,
  /** 封面资产 id(null=未选;发布页回显) */
  coverAssetId: z.uuid().nullable(),
  /** 标题图资产 id(ADR-073;null=未选,主菜单写标题文字);存量响应可缺 */
  titleImageAssetId: z.uuid().nullable().optional(),
  /** 标题图公开 URL(null=未选或资产不可用) */
  titleImageUrl: z.string().nullable().optional(),
  /** 标题画面的视频与配乐(ADR-102;null=未选,画面用封面、不放音乐);URL 为 null=未选或资产不可用 */
  titleVideoAssetId: z.uuid().nullable().optional(),
  titleVideoUrl: z.string().nullable().optional(),
  titleMusicAssetId: z.uuid().nullable().optional(),
  titleMusicUrl: z.string().nullable().optional(),
  /** 作品主题(ADR-053):随首个数据请求下发;null=默认「凌波」 */
  theme: ThemeSpecSchema.nullable(),
  gallery: GallerySettingsSchema,
  /** 图鉴的自定义名称(ADR-063 C3);null=全用默认名 */
  codexLabels: CodexLabelsSchema.nullable().optional(),
  /** 旁白音色 id(ADR-058);null=未设置,旁白不配音 */
  narratorVoice: z.string().nullable().optional(),
  /** 章节(ADR-064 D5):顺序即章序;资产只给 id(创作端按资产接口取地址);null=没有章节 */
  chapters: z.array(Chapter).nullable().optional(),
  /** 语言设置(ADR-074):原文语言与加上的语言;存量响应可缺 = 只有中文原文 */
  languages: ProjectLanguages.optional(),
  /** 作品生成默认(第 2B 期);存量响应可缺 = 全部用后台的 */
  genDefaults: ProjectGenDefaultsSchema.optional(),
  /** 发布过的最新一版(下线了也还是它);0 = 没发布过 */
  publishedVersion: z.number().int(),
});
export type ProjectDetail = z.infer<typeof ProjectDetailSchema>;

/** Read-only overview; counts refer to the current draft, never the published snapshot. */
export type ProjectOverview = {
  project: ProjectDetail;
  stats: { characters:number; scenes:number; items:number; custom:number; shots:number; beats:number; endings:number; storylines:number; variables:number };
};
export const ProjectOverviewSchema: z.ZodType<ProjectOverview> = z.object({
  project: ProjectDetailSchema,
  stats: z.object({ characters:z.number().int().nonnegative(), scenes:z.number().int().nonnegative(), items:z.number().int().nonnegative(), custom:z.number().int().nonnegative(), shots:z.number().int().nonnegative(), beats:z.number().int().nonnegative(), endings:z.number().int().nonnegative(), storylines:z.number().int().nonnegative(), variables:z.number().int().nonnegative() }),
});

// ---------- 作品进度(ADR-094) ----------

/** 新手从写完故事到发布的五步 */
export const WORK_STEP_VALUES = ["looks", "frames", "videos", "playtest", "publish"] as const;
export type WorkStepKey = (typeof WORK_STEP_VALUES)[number];

/** c_projects.guide:创作者跳过的步骤和上次从头试玩草稿的时间;其余进度都从作品内容算 */
export const ProjectGuideSchema = z.object({
  skipped: z.array(z.enum(WORK_STEP_VALUES)).default([]),
  playtestedAt: z.iso.datetime().nullable().default(null),
});
export type ProjectGuide = z.infer<typeof ProjectGuideSchema>;
export const readProjectGuide = (raw: unknown): ProjectGuide => ProjectGuideSchema.catch({ skipped: [], playtestedAt: null }).parse(raw ?? {});

/** 作品做到哪儿了:侧栏右边的进度、概览的「下一步」、首帧和发布页的提醒都看它。各拍按剧情顺序 */
export const WorkProgressSchema = z.object({
  /** ready = 有定妆照或主图,出图时有参考 */
  characters: z.array(z.object({ slug: z.string(), name: z.string(), ready: z.boolean(), imageUrl: z.string().nullable() })),
  shots: z.array(z.object({
    shotId: z.string(),
    title: z.string().nullable(),
    beats: z.array(z.object({
      beatId: z.string(),
      frameUrl: z.string().nullable(),
      /** 玩家会看到视频 */
      video: z.boolean(),
      /** 正在出首帧或做视频 */
      busy: z.enum(["frame", "video"]).nullable(),
      /** 首帧能由平台出(首帧口空着,或接的是 AI 图片节点) */
      canFrame: z.boolean(),
    })),
  })),
  skipped: z.array(z.enum(WORK_STEP_VALUES)),
  /** never 没从头试玩过;stale 试玩之后内容或画面又变了;fresh 试玩的就是现在这样 */
  playtest: z.enum(["never", "stale", "fresh"]),
  /** 最新发布的版本;changed = 发布之后草稿又变了;没发布过、已下线为 null */
  published: z.object({ version: z.number().int(), changed: z.boolean() }).nullable(),
});
export type WorkProgress = z.infer<typeof WorkProgressSchema>;

export const WorkProgressMarkSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("skip"), step: z.enum(["looks", "videos"]) }).strict(),
  z.object({ action: z.literal("playtested") }).strict(),
]);
export type WorkProgressMark = z.infer<typeof WorkProgressMarkSchema>;

export const ProjectListQuerySchema = PaginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(PROJECT_STATUS_VALUES).optional(),
  visibility: z.enum(PROJECT_VISIBILITY_VALUES).optional(),
});
export type ProjectListQuery = z.infer<typeof ProjectListQuerySchema>;

// ---------- 输入 ----------

export const ProjectCreateSchema = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(100),
  synopsis: z.string().trim().max(2000).optional(),
});
export type ProjectCreateInput = z.infer<typeof ProjectCreateSchema>;

export const ProjectUpdateSchema = z
  .object({
    baseRevision: BaseRevisionSchema,
    title: z.string().trim().min(1).max(100).optional(),
    synopsis: z.string().trim().max(2000).nullable().optional(),
    premise: z.string().max(20_000).optional(),
    stylePrompt: z.string().max(2000).optional(),
    variables: ProjectVariablesSchema.optional(),
    visibility: z.enum(PROJECT_VISIBILITY_VALUES).optional(),
    coverAssetId: z.uuid().nullable().optional(),
    /** 标题图(ADR-073):项目内已就绪的图片资产;null=清除 */
    titleImageAssetId: z.uuid().nullable().optional(),
    /** 标题画面的视频、配乐(ADR-102):项目内已就绪、已采纳的视频资产与音频资产;null=清除 */
    titleVideoAssetId: z.uuid().nullable().optional(),
    titleMusicAssetId: z.uuid().nullable().optional(),
    /** 开放改编开关(创作端「我的作品」卡片切换) */
    allowRemix: z.boolean().optional(),
    /** 作品主题:服务端经 normalizeTheme 归一后存储(未知字段丢弃、非法值回落凌波);null=恢复默认 */
    theme: z.record(z.string(), z.unknown()).nullable().optional(),
    gallery: GallerySettingsSchema.optional(),
    /** 图鉴的自定义名称(ADR-063 C3);null 或全空 = 恢复默认名 */
    codexLabels: CodexLabelsSchema.nullable().optional(),
    /** 旁白音色(ADR-058);null=清除 */
    narratorVoice: VoiceIdSchema.nullable().optional(),
    /** 章节(ADR-064):整体写入,顺序即章序;删掉的章,归它的分镜同一事务变成未分章;null 或空数组 = 去掉全部章节 */
    chapters: z.array(Chapter).max(MAX_CHAPTERS, `最多 ${MAX_CHAPTERS} 章`).nullable().optional(),
    /** 语言设置(ADR-074):整体写入;去掉的语言译文保留(再加回来还在) */
    languages: ProjectLanguages.optional(),
    /** 作品生成默认(第 2B 期):整体写入;视频模型要在可选列表里,分辨率要是那个模型有的档 */
    genDefaults: ProjectGenDefaultsSchema.optional(),
  })
  .refine((v) => Object.entries(v).some(([k,x]) => k !== "baseRevision" && x !== undefined), {
    message: "至少提供一个要更新的字段",
  });
export type ProjectUpdateInput = z.infer<typeof ProjectUpdateSchema>;

/** 实体卡视图(项目详情内嵌列表用) */
export const CodexEntitySummarySchema = z.object({
  id: z.uuid(),
  type: z.enum(CODEX_ENTITY_TYPE_VALUES),
  slug: z.string(),
  name: z.string(),
});
export type CodexEntitySummary = z.infer<typeof CodexEntitySummarySchema>;

/** 拍点素材状态(剧情长卷,ADR-053):video=视频已就绪;frame=有首帧、待视频;none=无首帧 */
export const BEAT_MEDIA_VALUES = ["video", "frame", "none"] as const;
export type BeatMedia = (typeof BEAT_MEDIA_VALUES)[number];

/** 分镜轻表(分支图画布节点卡片用:id/title/intent,正文按需再取) */
export const ShotSummarySchema = z.object({
  revision: BaseRevisionSchema,
  id: z.string(), // = Shot.id(c_shots.slug)
  title: z.string().nullable(),
  intent: z.string().nullable(),
  /** 首帧缩略图(长卷画框;null=缺首帧)。分支图接口批量计算,其他接口可缺省 */
  thumbUrl: z.string().nullable().optional(),
  /** 首帧缩略图的资产 id(章节卷首图「取某一幕的首帧」用,ADR-064 E7);缺首帧时缺省 */
  thumbAsset: z.string().optional(),
  /** 每拍素材状态,顺序同拍序。分支图接口批量计算,其他接口可缺省 */
  beats: z.array(z.enum(BEAT_MEDIA_VALUES)).optional(),
  /** 选择卡张数(结局信息的关键选择分镜下拉,ADR-063)。分支图接口给,其他接口可缺省 */
  choices: z.number().int().nonnegative().optional(),
  /** 选择卡的骨架(只有跳去哪一镜、是不是问询):章节路线用它判断哪一幕是本章结束(ADR-097)。分支图接口给,没有选择卡时缺省 */
  cards: z.array(z.object({ options: z.array(z.object({ goto: z.string().optional(), revisit: z.boolean().optional() })) })).optional(),
  /** 所属章节(ADR-064);未分章时缺省 */
  chapter: z.string().optional(),
});
export type ShotSummary = z.infer<typeof ShotSummarySchema>;

/** 画布布局(视图态,ADR-016):节点坐标 + 边出发/进入点偏好。绝不进 DSL Graph。
 *  edgePrefs=源端出发点(t/r/b;选择线扩展 l),targetEdgePrefs=目标端进入点(ADR-023 选择线双端可拖) */
export const GraphLayoutSchema = z.object({
  nodes: z.record(z.string(), z.object({ x: z.number(), y: z.number() })),
  edgePrefs: z.record(z.string(), z.enum(["l", "t", "r", "b"])),
  targetEdgePrefs: z.record(z.string(), z.enum(["l", "t", "r", "b"])).default({}),
});
export type GraphLayout = z.infer<typeof GraphLayoutSchema>;

/** 选择线(ADR-023,派生视图):选择卡选项的 goto,图上可视化用;不存 Graph.edges */
export const ChoiceLineSchema = z.object({
  /** 选项 id(稳定,出发点偏好的持久化键) */
  optionId: z.string(),
  fromShot: z.string(),
  toShot: z.string(),
  label: z.string(),
  /** 问询选项(ADR-063 C5):跳去的那一镜播完回到选择卡 */
  revisit: z.boolean().optional(),
});
export type ChoiceLine = z.infer<typeof ChoiceLineSchema>;

/** 分支图画布数据:graph 为 null 表示项目尚未建图;version 供整图保存乐观锁(0=尚无图) */
export const ProjectGraphSchema: z.ZodType<ProjectGraph> = z.object({
  graph: Graph.nullable(),
  shots: z.array(ShotSummarySchema),
  layout: GraphLayoutSchema.nullable(),
  version: z.number().int(),
  choiceLines: z.array(ChoiceLineSchema).default([]),
  route: ChapterRoute.nullable().default(null),
  routeVersion: z.number().int().default(0),
  pictures: z.record(z.string(), z.string()).default({}),
});
export type ProjectGraph = {
  graph: GraphT | null;
  shots: ShotSummary[];
  layout: GraphLayout | null;
  version: number;
  choiceLines: ChoiceLine[];
  /** 章节路线(ADR-097);null = 从没打开过 */
  route: ChapterRouteT | null;
  /** 章节路线的乐观锁,与 version 各管各的 */
  routeVersion: number;
  /** 选路页、章节卷首图用到的图:资产 id → 地址(不可用的不在里面) */
  pictures: Record<string, string>;
};

// ---------- 输入(画布编辑,ADR-016) ----------

/** 整图快照保存:baseVersion = GET 返回的 version(首建图传 0) */
export const GraphSaveSchema = z.object({
  graph: Graph,
  baseVersion: z.number().int().min(0),
});
export type GraphSaveInput = z.infer<typeof GraphSaveSchema>;

/** 章节路线保存(ADR-097):baseVersion = 读到的 routeVersion;route 为 null 时整份删掉 */
export const RouteSaveSchema = z.object({
  route: ChapterRoute.nullable(),
  baseVersion: z.number().int().min(0),
});
export type RouteSaveInput = z.infer<typeof RouteSaveSchema>;
export const RouteSavedSchema = z.object({ route: ChapterRoute.nullable(), routeVersion: z.number().int() });
export type RouteSaved = z.infer<typeof RouteSavedSchema>;

/** 快速创建分镜(画布"添加分镜节点"):服务端补全占位 beats 与场景引用 */
export const ShotCreateSchema = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(100),
  intent: z.string().trim().max(2000).optional(),
  /** 直接归进这一章(画布列表「在这一章加一幕」) */
  chapter: EntityId.optional(),
});
export type ShotCreateInput = z.infer<typeof ShotCreateSchema>;



// ---------- 端点 ----------

export const creatorProjectListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects",
  summary: "我的作品列表(当前用户,分页)",
  tag: "创作端",
  auth: true,
  query: ProjectListQuerySchema,
  response: PagedSchema(ProjectSummarySchema),
  successStatus: 200,
});

export const creatorProjectOverviewEndpoint = defineEndpoint({
  method:"GET", path:"/api/creator/projects/{id}/overview", summary:"概览与草稿统计", tag:"创作端", auth:true,
  params:{id:z.uuid()}, response:ProjectOverviewSchema, successStatus:200, extraErrors:{404:"作品不存在(或不属于你)"},
});

export const workProgressEndpoint = defineEndpoint({
  method: "GET", path: "/api/creator/projects/{id}/progress", summary: "作品做到哪儿了:人物长相、首帧、视频、试玩、发布", tag: "创作端", auth: true,
  params: { id: z.uuid() }, response: WorkProgressSchema, successStatus: 200, extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const workProgressMarkEndpoint = defineEndpoint({
  method: "POST", path: "/api/creator/projects/{id}/progress", summary: "跳过一步,或记下刚从头试玩过草稿", tag: "创作端", auth: true,
  params: { id: z.uuid() }, body: WorkProgressMarkSchema, response: WorkProgressSchema, successStatus: 200, extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorProjectCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects",
  summary: "新建作品",
  tag: "创作端",
  auth: true,
  body: ProjectCreateSchema,
  response: ProjectDetailSchema,
  successStatus: 201,
});

export const creatorProjectGetEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}",
  summary: "作品详情",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: ProjectDetailSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorProjectUpdateEndpoint = defineEndpoint({
  method: "PATCH",
  path: "/api/creator/projects/{id}",
  summary: "更新作品(标题/简介/前提/风格/变量/可见性)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: ProjectUpdateSchema,
  response: ProjectDetailSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorProjectDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/creator/projects/{id}",
  summary: "删除作品(级联删除全部内容子资源)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorProjectGraphEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/graph",
  summary: "剧情流分支图(画布数据;query.storyline 缺省 main)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: z.object({ storyline: z.string().trim().min(1).max(64).optional() }),
  response: ProjectGraphSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorProjectGraphSaveEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/creator/projects/{id}/graph",
  summary: "保存剧情流分支图(整图快照;baseVersion 乐观锁,不匹配 409;query.storyline 缺省 main)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: z.object({ storyline: z.string().trim().min(1).max(64).optional() }),
  body: GraphSaveSchema,
  response: ProjectGraphSchema,
  successStatus: 200,
  extraErrors: {
    404: "作品不存在(或不属于你)",
    409: "图已被其他会话修改(baseVersion 过期),请刷新后重试",
  },
});

export const creatorProjectLayoutSaveEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/creator/projects/{id}/graph/layout",
  summary: "保存画布布局(视图态;拖拽后自动保存,后写赢;query.storyline 缺省 main)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: z.object({ storyline: z.string().trim().min(1).max(64).optional() }),
  body: GraphLayoutSchema,
  response: z.object({ ok: z.boolean() }),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或尚未建图)" },
});

export const creatorProjectRouteSaveEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/creator/projects/{id}/graph/route",
  summary: "保存章节路线(ADR-097;一条剧情线一份,乐观锁用 routeVersion;query.storyline 缺省 main)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: z.object({ storyline: z.string().max(64).optional() }),
  body: RouteSaveSchema,
  response: RouteSavedSchema,
  successStatus: 200,
  extraErrors: {
    400: "条件用到没有的变量,或选路页的图不可用",
    404: "作品或剧情流不存在(或不属于你)",
    409: "路线已被其他会话修改(baseVersion 过期),请刷新后重试",
  },
});

export const creatorShotCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/shots",
  summary: "快速创建分镜(画布添加分镜节点;服务端补占位 beats/场景)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: ShotCreateSchema,
  response: ShotSummarySchema,
  successStatus: 201,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const GraphHistoryItemSchema = z.object({
  id: z.uuid(),
  graph: Graph.nullable(),
  source: z.string(),
  /** 小秘书改这条线之前留的(ADR-088) */
  by: z.literal("assistant").optional(),
  createdAt: z.string(), // ISO
});
export type GraphHistoryItem = z.infer<typeof GraphHistoryItemSchema>;

export const creatorGraphHistoryEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/graph/history",
  summary: "剧情流历史版本列表(新→旧,截断 50 条;query.storyline 缺省 main)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: z.object({ storyline: z.string().trim().min(1).max(64).optional() }),
  response: z.object({ items: z.array(GraphHistoryItemSchema) }),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorGraphRestoreEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/creator/projects/{id}/graph/history/{historyId}/restore",
  summary: "恢复历史版本(整图快照拷贝为当前态;乐观锁沿用 baseVersion;query.storyline 缺省 main)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), historyId: z.uuid() },
  query: z.object({ storyline: z.string().trim().min(1).max(64).optional() }),
  body: z.object({ baseVersion: z.number().int().min(0) }),
  response: ProjectGraphSchema,
  successStatus: 200,
  extraErrors: {
    404: "作品或历史记录不存在(或不属于你)",
    409: "图已被其他会话修改(版本过期),请刷新后重试",
  },
});

/** 变量引用计数:key → 在守卫/效果里的出现次数(作品画布变量卡 + 删变量拦截) */
export const VariableUsageSchema = z.record(z.string(), z.number().int().nonnegative());
export type VariableUsage = z.infer<typeof VariableUsageSchema>;

/** 变量引用逐剧情线分解:key → { storyline slug → 次数 }(镜象 shot 效果按引用线计入;
 *  变量卡主角头像小卡由此映射线) */
export const VariableUsageByLineSchema = z.record(
  z.string(),
  z.record(z.string(), z.number().int().nonnegative()),
);
export type VariableUsageByLine = z.infer<typeof VariableUsageByLineSchema>;

/** 实体卡视图(设定集画布):类型/名称/profile 固定展示;媒体计数 + 视觉槽位图 URL(ADR-021) */
export const CodexEntityInfoSchema = z.object({
  revision: BaseRevisionSchema,
  slug: z.string(),
  type: z.enum(CODEX_ENTITY_TYPE_VALUES),
  name: z.string(),
  profile: z.string(),
  /** 外观描述(visual.prompt):出图优先用它,不截取简介(整改计划阶段 4);旧响应缺省为空 */
  visualPrompt: z.string().default(""),
  /** 音色 id(ADR-058);旧数据里的描述文字不算,返回 null */
  voice: z.string().nullable().optional(),
  /** 图鉴资料(ADR-063);没写过为 null */
  player: EntityPlayer.nullable().optional(),
  /** 结构化设定字段(EntityCard.text;键见 @actiwave/dsl ENTITY_FACT_FIELDS);没写过缺省 */
  text: z.record(z.string(), z.string()).optional(),
  media: z.object({
    images: z.number().int().nonnegative(),
    audio: z.boolean(),
    /** 已挂资产槽位(url=null:资产被删或未转正;assetId 供人物参考/定场图引用,ADR-029) */
    slots: z.array(z.object({
      slot: z.string(),
      url: z.string().nullable(),
      assetId: z.string(),
      /** 图组文件槽位(作参考时带上,agent 按它取文件,P-89);单张资产为 null */
      variant: z.string().nullable().optional(),
    })),
    /** 定妆照(ADR-056):引用这个人物时的唯一参考;未设为 null */
    anchor: z.object({ assetId: z.string(), variant: z.string().nullable(), url: z.string().nullable() }).nullable().optional(),
  }),
  /** 正在出图的格子(anchor = 定妆照);只在设定集列表里给 */
  drawing: z.array(z.string()).optional(),
});
export type CodexEntityInfo = z.infer<typeof CodexEntityInfoSchema>;

/** 分镜画布数据:剧本(Shot)+ 画布板(第 2A 期,和剧本同一个版本号)+ 实体轻表(@ 解析与上方资产卡) */
export const ShotDetailSchema: z.ZodType<ShotDetail> = z.object({
  revision: BaseRevisionSchema,
  shot: ShotT,
  board: ShotBoard,
  entities: z.array(CodexEntityInfoSchema),
});
export type ShotDetail = {
  revision: number;
  shot: z.infer<typeof ShotT>;
  board: z.infer<typeof ShotBoard>;
  entities: CodexEntityInfo[];
};

/** 分镜全量(分镜画布页:Shot + 实体轻表) */
export const creatorShotGetEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/shots/{slug}",
  summary: "分镜详情(拍平 beats + 项目实体轻表;旧结构懒迁移)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string() },
  response: ShotDetailSchema,
  successStatus: 200,
  extraErrors: { 404: "作品或分镜不存在(或不属于你)" },
});

// ---------- 分镜自动保存与恢复点(ADR-080) ----------

/** 一批里的操作个数上限(网页停手约 1 秒发一批,正常远小于这个数) */
export const MAX_SHOT_OPS_PER_BATCH = 500;

/**
 * 分镜保存:一批带旧值的操作;batchId 由网页生成,回包丢了重发同一批时服务端直接返回上一次的结果。
 * 这里只描述外形(文档用);每个操作的确切形状是 @actiwave/canvas-model 的 ShotOp,服务端按它逐个校验。
 */
export const ShotOpsInputSchema = z
  .object({
    batchId: z.uuid(),
    ops: z.array(z.record(z.string(), z.unknown()).describe("一个操作(set / insert / delete / move),形状见 @actiwave/canvas-model 的 ShotOp")).min(1).max(MAX_SHOT_OPS_PER_BATCH),
  })
  .strict();
export type ShotOpsInput = { batchId: string; ops: ShotOp[] };

/** 一个操作的结局(文档用的外形;类型是 canvas-model 的 OpOutcome) */
const OpOutcomeDocSchema = z.object({
  status: z.enum(["applied", "conflict", "rejected"]),
  /** conflict:现在的值(缺省 = 现在没有这个字段) */
  current: z.unknown().optional(),
  /** rejected:哪条规则 */
  rule: z.string().optional(),
  message: z.string().optional(),
});

/**
 * 保存结果:outcomes 与 ops 一一对应(应用了 / 冲突带上现在的值 / 被拒绝带上规则);
 * revision、shot 与 board 是现在库里的最新内容(剧本和画布板),网页以它为基线,把还没发出的操作在上面重放。
 * replayed = 这一批之前已经存过,这次是重发。
 */
export const ShotOpsResultSchema = z.object({
  batchId: z.uuid(),
  replayed: z.boolean(),
  revision: BaseRevisionSchema,
  shot: ShotT,
  board: ShotBoard,
  outcomes: z.array(OpOutcomeDocSchema),
});
export type ShotOpsResult = {
  batchId: string;
  replayed: boolean;
  revision: number;
  shot: z.infer<typeof ShotT>;
  board: z.infer<typeof ShotBoard>;
  outcomes: OpOutcome[];
};

export const creatorShotOpsEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/shots/{slug}/ops",
  summary: "分镜保存:在最新内容上按顺序重放一批带旧值的操作(同一字段两边都改了才算冲突;批次号防重复)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string() },
  body: ShotOpsInputSchema,
  response: ShotOpsResultSchema,
  successStatus: 200,
  extraErrors: { 404: "作品或分镜不存在(或不属于你)", 422: "库里的分镜内容读不过校验,没有做任何改动" },
});

export const RESTORE_POINT_REASON_VALUES = ["idle", "assistant", "import", "restore"] as const;
export type RestorePointReason = (typeof RESTORE_POINT_REASON_VALUES)[number];

/** 恢复点列表的一项:每段编辑开始前留的整镜内容(保留 30 天) */
export const RestorePointSummarySchema = z.object({
  id: z.uuid(),
  createdAt: z.string(),
  /** idle = 隔了 30 分钟以上的第一次改动之前;assistant = AI 小秘书改之前;import = 导入剧本之前;restore = 恢复到别的恢复点之前 */
  reason: z.enum(RESTORE_POINT_REASON_VALUES),
  /** 留下时分镜的版本号 */
  revision: z.number().int(),
  title: z.string().nullable(),
  beats: z.number().int(),
  lines: z.number().int(),
});
export type RestorePointSummary = z.infer<typeof RestorePointSummarySchema>;

export const RestorePointListSchema = z.object({ items: z.array(RestorePointSummarySchema) });
export type RestorePointList = z.infer<typeof RestorePointListSchema>;

export const RestorePointDetailSchema = RestorePointSummarySchema.extend({ shot: ShotT, board: ShotBoard });
export type RestorePointDetail = RestorePointSummary & { shot: z.infer<typeof ShotT>; board: z.infer<typeof ShotBoard> };

export const ShotRestoreResultSchema = z.object({ revision: BaseRevisionSchema, shot: ShotT, board: ShotBoard });
export type ShotRestoreResult = { revision: number; shot: z.infer<typeof ShotT>; board: z.infer<typeof ShotBoard> };

export const creatorShotRestorePointsEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/shots/{slug}/restore-points",
  summary: "分镜恢复点列表(保留期 30 天内,新的在前)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string() },
  response: RestorePointListSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorShotRestorePointEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/shots/{slug}/restore-points/{pointId}",
  summary: "预览一个恢复点的整镜内容",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string(), pointId: z.uuid() },
  response: RestorePointDetailSchema,
  successStatus: 200,
  extraErrors: { 404: "作品或恢复点不存在(或已过保留期)" },
});

export const creatorShotRestoreEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/shots/{slug}/restore-points/{pointId}/restore",
  summary: "把分镜恢复到这个恢复点(恢复之前先给现在的内容留一个恢复点;版本号接着往上涨)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string(), pointId: z.uuid() },
  response: ShotRestoreResultSchema,
  successStatus: 200,
  extraErrors: { 404: "作品、分镜或恢复点不存在(或已过保留期)" },
});

export const CodexEntityCreateSchema = z.object({
  type: z.enum(CODEX_ENTITY_TYPE_VALUES),
  name: z.string().trim().min(1, "名称不能为空").max(100),
  profile: z.string().max(20_000).optional(),
});
export type CodexEntityCreateInput = z.infer<typeof CodexEntityCreateSchema>;

export const CodexEntityUpdateSchema = z
  .object({
    baseRevision: BaseRevisionSchema,
    name: z.string().trim().min(1).max(100).optional(),
    profile: z.string().max(20_000).optional(),
    /** 外观描述(visual.prompt);空串=清除,出图回落到截取简介 */
    visualPrompt: z.string().max(2000).optional(),
    /** 人物音色(ADR-058);null=清除 */
    voice: VoiceIdSchema.nullable().optional(),
    /** 图鉴资料(ADR-063;整段替换,空项去掉);null=清除 */
    player: EntityPlayer.nullable().optional(),
    /** 结构化设定字段(整段替换本类型的字段,空项去掉、超长截断;其他键保留);null=清除 */
    text: z.record(z.string(), z.string().max(400)).nullable().optional(),
    /** 出图设置(ADR-098):只给要改的格子(anchor = 定妆照),整格替换;null = 这一格都用默认 */
    gen: z.record(z.string().min(1).max(32), CodexImageGen.nullable()).optional(),
  })
  .refine((v) => Object.entries(v).some(([k,x]) => k !== "baseRevision" && x !== undefined), {
    message: "至少提供一个要更新的字段",
  });
export type CodexEntityUpdateInput = z.infer<typeof CodexEntityUpdateSchema>;

/** 实体类型 → 卡简介扩写 skill key(server skills.ts 同名映射的共享副本;custom 共用 item 的) */
export const PROFILE_EXPAND_SKILL_OF_TYPE: Record<(typeof CODEX_ENTITY_TYPE_VALUES)[number], string> = {
  character: "codex.entity.character.profile.expand",
  scene: "codex.entity.scene.profile.expand",
  item: "codex.entity.item.profile.expand",
  custom: "codex.entity.item.profile.expand",
};

/**
 * AI 写提示词(修订 ADR-026,分镜改版第 2B 期):服务端读这一版的剧本、画布板和作品设置,用写提示词的 skill 写好后
 * 直接作为一个操作写入(视频提示词写到拍上,画面提示词写到 AI 图片节点上),连同指纹(sourceHash)。
 * 创作者在等待的 30~90 秒里关掉页面,结果也不会丢。writeId 由页面生成,「停止」按它取消,取消了就不写入。
 */
export const PromptWriteTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("beat"), beatId: z.string().min(1).max(200) }).strict(),
  z.object({ kind: z.literal("node"), nodeId: z.string().min(1).max(200) }).strict(),
]);
export type PromptWriteTarget = z.infer<typeof PromptWriteTargetSchema>;

export const PromptWriteInputSchema = z
  .object({
    writeId: z.uuid(),
    target: PromptWriteTargetSchema,
    /** write = 按剧本写(或重写);polish = 在现在存着的那段上润色 */
    mode: z.enum(["write", "polish"]),
    /** 这次用哪个文本模型(模型标识,要在 GET /api/creator/text-models 的列表里);缺省 = 作品的写提示词模型,再缺省 = skill 路由上的 */
    modelKey: ModelKey.optional(),
  })
  .strict();
export type PromptWriteInput = z.infer<typeof PromptWriteInputSchema>;

/**
 * applied = 写入了:op 是写入的那个操作(页面放进撤销栈,撤销就是它的逆操作),revision 是写入后的版本号;
 * conflict = 写的时候这段提示词被别处改了,没有写入,text 是 AI 写出的文字;
 * cancelled = 被「停止」了,没有写入;gone = 拍或节点已经不在了。
 */
export const PromptWriteResultSchema = z.object({
  status: z.enum(["applied", "conflict", "cancelled", "gone"]),
  op: z.record(z.string(), z.unknown()).optional().describe("applied:写入的操作,形状见 @actiwave/canvas-model 的 ShotOp"),
  revision: BaseRevisionSchema.optional(),
  text: z.string().optional(),
  warnings: z.array(z.string()),
});
export type PromptWriteResult =
  | { status: "applied"; op: ShotOp; revision: number; text: string; warnings: string[] }
  | { status: "conflict"; text: string; warnings: string[] }
  | { status: "cancelled" | "gone"; warnings: string[] };

export const creatorPromptWriteEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/shots/{slug}/prompt-write",
  summary: "AI 写提示词:写好后由服务端作为一个操作写入(视频提示词或 AI 图片节点的画面提示词)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string() },
  body: PromptWriteInputSchema,
  response: PromptWriteResultSchema,
  successStatus: 200,
  extraErrors: {
    400: "这个模型不能选;节点不是 AI 图片节点;没有归属的节点只能润色自己写的;润色时没有自己写的内容",
    404: "作品或分镜不存在(或不属于你)",
  },
});

export const creatorPromptWriteCancelEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/prompt-writes/{writeId}/cancel",
  summary: "停止一次 AI 写提示词(还没写入的不再写入)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), writeId: z.uuid() },
  response: z.object({ cancelled: z.boolean() }),
  successStatus: 200,
});

/** 写提示词可选的文本模型:后台开了「创作者可选」的启用中的文本模型;估价 = 写一次大约多少点(按常见用量估,标价和乘了模型折扣的) */
export const TextModelOptionSchema = z.object({
  /** 模型标识(作品生成默认里存它) */
  key: z.string(),
  label: z.string(),
  note: z.string().nullable(),
  estimateListMpt: z.number().int().nullable(),
  estimateMpt: z.number().int().nullable(),
  /** 写提示词的 skill 路由指向的就是它(作品没选时用的) */
  isDefault: z.boolean(),
  /** 已下线:只在作品还选着它时列出来,不能再用 */
  offline: z.boolean().optional(),
  /**
   * 「我的 Codex（本机）」(ADR-092):连着的电脑和在不在线;problem 是用不了的原因(套餐不含、没连电脑、平台暂停),
   * 用不了时同时标 offline,只在作品还选着它时列出来,显示「（已停用）」
   */
  local: z.object({ device: z.string().nullable(), online: z.boolean(), problem: z.string().nullable() }).optional(),
});
export type TextModelOption = z.infer<typeof TextModelOptionSchema>;

export const creatorTextModelsEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/text-models",
  summary: "写提示词可选的文本模型(后台开了「创作者可选」的)",
  tag: "创作端",
  auth: true,
  response: z.object({ items: z.array(TextModelOptionSchema) }),
  successStatus: 200,
});

export const creatorCodexListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/codex",
  summary: "设定集实体卡列表(设定集画布数据)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: z.object({ entities: z.array(CodexEntityInfoSchema) }),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

/** 设定集关系(人物与场景详情的「出场 / 常同场」):每个分镜引用了哪些实体、被哪些剧情线用到 */
export const CodexAppearancesSchema = z.object({
  shots: z.array(z.object({
    slug: z.string(),
    title: z.string().nullable(),
    /** 本镜引用的实体 slug(@ 提及 + 人名题卡 + 回响说话人;去重,按首次出现排序) */
    entities: z.array(z.string()),
    /** 引用本镜的剧情线 slug(没挂到任何线上为空) */
    lines: z.array(z.string()),
  })),
  lines: z.array(z.object({ slug: z.string(), title: z.string() })),
});
export type CodexAppearances = z.infer<typeof CodexAppearancesSchema>;

export const creatorCodexAppearancesEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/codex/appearances",
  summary: "设定集关系数据(各分镜引用的实体 + 所在剧情线;详情面板派生出场/常同场)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: CodexAppearancesSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorCodexCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/codex",
  summary: "新建实体卡(类型/名称/profile;媒体槽后续接资产系统)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: CodexEntityCreateSchema,
  response: CodexEntityInfoSchema,
  successStatus: 201,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorCodexCopyEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/codex/{slug}/copy",
  summary: "复制一个设定条目:设定、图鉴资料和正在用的图都带上,名字后面加「副本」",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: EntityId },
  response: CodexEntityInfoSchema,
  successStatus: 201,
  extraErrors: { 404: "作品或实体卡不存在(或不属于你)" },
});

export const creatorCodexDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/creator/projects/{id}/codex/{slug}",
  summary: "删除一个设定条目:还有分镜、剧情线或作品设置用着它时不能删;它的图留在素材库里",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: EntityId },
  response: z.object({ ok: z.literal(true) }),
  successStatus: 200,
  extraErrors: { 404: "作品或实体卡不存在(或不属于你)", 409: "还有地方用着它" },
});

export const creatorCodexUpdateEndpoint = defineEndpoint({
  method: "PATCH",
  path: "/api/creator/projects/{id}/codex/{slug}",
  summary: "编辑实体卡(名称/profile;slug 是分镜引用锚,不可改)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string() },
  body: CodexEntityUpdateSchema,
  response: CodexEntityInfoSchema,
  successStatus: 200,
  extraErrors: { 404: "作品或实体卡不存在(或不属于你)" },
});

/** 换一格的图(ADR-025、ADR-098):点候选、从素材库选、上传后调用,当场生效。assetId=null 清空这一格。 */
export const CodexSlotSetSchema = z.object({
  baseRevision: BaseRevisionSchema,
  /** 哪一格:anchor = 定妆照(ADR-056),其余是 visual.slots 里的格子 */
  slot: z.string().min(1).max(32),
  /** 目标资产(须 ready+image+本项目);null=清空该槽位 */
  assetId: z.string().uuid().nullable(),
  /** 图组来源文件的槽位(写进 AssetRef.variant;上传/单张省略) */
  variant: z.string().min(1).max(32).optional(),
});
export type CodexSlotSetInput = z.infer<typeof CodexSlotSetSchema>;

export const creatorCodexSlotSetEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/creator/projects/{id}/codex/{slug}/slots",
  summary: "换上或清空一格的图(定妆照、其他角度、定场图…;立即落库,图组里的一张经 variant 定位)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string() },
  body: CodexSlotSetSchema,
  response: CodexEntityInfoSchema,
  successStatus: 200,
  extraErrors: { 400: "资产不可用(非 ready/非图片/不属于本项目)", 404: "作品或实体卡不存在(或不属于你)" },
});

export const creatorVariableUsageEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/variables/usage",
  summary: "变量引用计数(扫分支图守卫 + 分镜效果/风味选择;作品画布用;byLine 逐线分解)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: z.object({ usage: VariableUsageSchema, byLine: VariableUsageByLineSchema }),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

// ---------- 剧情流与选角卡(ADR-028) ----------

/** 剧情流视图(项目画布剧情流卡;shotCount=图中 shot/ending 节点数,主角集面板用于识别空线) */
/** 画卷背景里的一张图:资产与地址(资产不可用时地址为 null,播放器不带) */
const BackdropImageSchema = z.object({ assetId: z.string(), url: z.string().nullable() });
/** 剧情线画卷背景(ADR-063 C9)的创作端视图 */
export const StorylineBackdropViewSchema = z.object({ landscape: BackdropImageSchema, portrait: BackdropImageSchema.optional() });
export type StorylineBackdropView = z.infer<typeof StorylineBackdropViewSchema>;

export const StorylineSummarySchema = z.object({
  slug: z.string(),
  title: z.string(),
  version: z.number().int(),
  shotCount: z.number().int().min(0),
  /** 结局节点数(作品结构画布剧情线卡) */
  endingCount: z.number().int().min(0).optional(),
  /** 从开始往后第一个有首帧的分镜缩略图(作品结构画布剧情线卡) */
  thumbUrl: z.string().nullable().optional(),
  /** 画卷背景(ADR-063 C9);没有时 null */
  backdrop: StorylineBackdropViewSchema.nullable().optional(),
});
export type StorylineSummary = z.infer<typeof StorylineSummarySchema>;

export const StorylineCreateSchema = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(200),
});
export type StorylineCreateInput = z.infer<typeof StorylineCreateSchema>;

/** 修改剧情流:改名、设画卷背景(ADR-063 C9,null 清除);至少带一项 */
export const StorylineUpdateSchema = z
  .object({
    title: z.string().trim().min(1, "标题不能为空").max(200).optional(),
    backdrop: StorylineBackdrop.nullable().optional(),
  })
  .refine((v) => v.title !== undefined || v.backdrop !== undefined, { message: "没有要修改的内容" });
export type StorylineUpdateInput = z.infer<typeof StorylineUpdateSchema>;

/** 选角卡视图/保存体(dsl ProjectSelection 同构;null=清除) */
export const SelectionCandidateSchema = z.object({
  character: EntityId,
  intro: z.string().max(2000).optional(),
  storyline: z.string().min(1).max(64),
});
export type SelectionCandidate = z.infer<typeof SelectionCandidateSchema>;

export const ProjectSelectionSchema = z.object({
  prompt: z.string().max(2000).optional(),
  candidates: z.array(SelectionCandidateSchema).min(1, "选角卡至少 1 个候选").max(6),
});
export type ProjectSelection = z.infer<typeof ProjectSelectionSchema>;

/** 选角卡保存体(null=清除) */
export const SelectionSaveSchema = z.object({ selection: ProjectSelectionSchema.nullable(), baseRevision: BaseRevisionSchema });

export const StorylinesViewSchema = z.object({
  revision: BaseRevisionSchema,
  storylines: z.array(StorylineSummarySchema),
  selection: ProjectSelectionSchema.nullable(),
});
export type StorylinesView = z.infer<typeof StorylinesViewSchema>;

// ---------- 发布与试玩(ADR-028) ----------

/** PlayBundle 响应(运行时播放数据;形状权威源=runtime-core,契约层只透传类型) */
const PlayBundleResponse: z.ZodType<PlayBundle> = z.custom<PlayBundle>();

export const PublishInputSchema = z.object({
  idempotencyKey: z.uuid(),
  changelog: z.string().max(2000).optional(),
});
export type PublishInput = z.infer<typeof PublishInputSchema>;

export const creatorStorylinesEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/storylines",
  summary: "剧情流列表 + 选角卡(项目画布;多线时 selection 必配,单主角也可配)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: StorylinesViewSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorStorylineCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/storylines",
  summary: "新建剧情流(一视角一张图;slug 服务端生成)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: StorylineCreateSchema,
  response: StorylineSummarySchema,
  successStatus: 201,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorStorylineUpdateEndpoint = defineEndpoint({
  method: "PATCH",
  path: "/api/creator/projects/{id}/storylines/{slug}",
  summary: "修改剧情流:改名、设或清除画卷背景(背景图须是本作已采纳、已就绪的图片)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string() },
  body: StorylineUpdateSchema,
  response: StorylineSummarySchema,
  successStatus: 200,
  extraErrors: { 400: "画卷背景的图片不存在、不属于本作品、尚未就绪或未采纳", 404: "作品或剧情流不存在(或不属于你)" },
});

export const creatorStorylineDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/creator/projects/{id}/storylines/{slug}",
  summary: "删除剧情流(至少保留一条;选角卡绑定行自动摘除,摘后无候选则整卡清除)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string() },
  response: z.object({ ok: z.boolean() }),
  successStatus: 200,
  extraErrors: { 400: "最后一条剧情流不可删除", 404: "作品或剧情流不存在(或不属于你)" },
});

export const creatorSelectionSaveEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/creator/projects/{id}/selection",
  summary: "保存选角卡(角色↔剧情流绑定;null 清除;多线必须配,单主角亦可)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: SelectionSaveSchema,
  response: StorylinesViewSchema,
  successStatus: 200,
  extraErrors: {
    400: "候选引用不合法(实体不存在/非人物/剧情流不存在/重复绑定)",
    404: "作品不存在(或不属于你)",
  },
});

// ---------- 剧本导入导出(整改计划 3.2,ADR-059) ----------

/** 剧本文件内容由 @actiwave/dsl importScript 逐项校验(带文件位置),契约层只收 JSON 对象 */
export const ScriptImportSchema = z.object({ script: z.record(z.string(), z.unknown()) });
export type ScriptImportInput = z.infer<typeof ScriptImportSchema>;
export const ScriptOverwriteSchema = ScriptImportSchema.extend({ baseRevision: z.number().int().min(1) });
export type ScriptOverwriteInput = z.infer<typeof ScriptOverwriteSchema>;
export const ScriptIssueSchema = z.object({ path: z.string(), message: z.string() });
export const ScriptImportResultSchema = z.object({ id: z.uuid(), warnings: z.array(ScriptIssueSchema) });
export type ScriptImportResult = z.infer<typeof ScriptImportResultSchema>;
export const ScriptExportQuerySchema = z.object({
  /** 缺省导出草稿;填已发布版本号导出该版本快照 */
  version: z.coerce.number().int().min(1).optional(),
});

export const creatorScriptExportEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/script",
  summary: "导出剧本(DSL JSON,不含资产文件;?version= 导出已发布版本)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: ScriptExportQuerySchema,
  response: z.record(z.string(), z.unknown()),
  successStatus: 200,
});

export const creatorScriptImportEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/import",
  summary: "导入剧本新建作品(整体校验,任何一处错误整体不受理并逐条给出位置)",
  tag: "创作端",
  auth: true,
  body: ScriptImportSchema,
  response: ScriptImportResultSchema,
  successStatus: 201,
});

export const creatorScriptOverwriteEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/creator/projects/{id}/script",
  summary: "导入剧本覆盖草稿(baseRevision 乐观锁;设定集、分镜、剧情流整体替换)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: ScriptOverwriteSchema,
  response: ScriptImportResultSchema,
  successStatus: 200,
});

export const creatorPlaydataEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/playdata",
  summary: "草稿试玩数据(作者;实时读库组装 PlayBundle,校验不过 400)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: PlayBundleResponse,
  successStatus: 200,
  extraErrors: {
    400: "内容校验未通过(issues 列表;发布/试玩前先修复)",
    404: "作品不存在(或不属于你)",
  },
});

/** 作品主题自带的位图地址(ADR-072):创作端按玩家看到的样子画预览时用,与试玩数据 skin 里的那份相同;主题没有位图时为 null */
export const ThemeArtSchema = z.object({
  assets: z.object({
    backdrop: z.object({ landscape: z.string(), portrait: z.string() }).optional(),
    files: z.record(z.string(), z.string()).optional(),
  }),
});
export type ThemeArt = z.infer<typeof ThemeArtSchema>;

export const creatorThemeArtEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/theme-art",
  summary: "作品主题自带的位图地址(预览用;故事没接完也能取)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: ThemeArtSchema.nullable(),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const creatorPublishEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/publish",
  summary: "发布(校验→快照写 c_project_versions,version=max+1→status=published;重复发布出新版)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: PublishInputSchema,
  response: z.object({ version: z.number().int(), publishedAt: z.string() }),
  successStatus: 201,
  extraErrors: {
    400: "内容校验未通过(每线 ≥1 结局/选角卡绑定/不可达线等)",
    404: "作品不存在(或不属于你)",
  },
});

export const creatorOfflineEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/offline",
  summary: "下线作品(status=offline,版本保留;再发布出新版)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: z.object({}).optional(),
  response: z.object({ status: z.enum(PROJECT_STATUS_VALUES) }),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const CastSaveSchema = z.object({ baseRevision: BaseRevisionSchema, prompt: z.string().max(2000).optional(), candidates: z.array(z.object({ character: EntityId, storyline: EntityId.optional(), intro: z.string().max(2000).optional() })).min(1).max(6) });
export type CastSaveInput = z.infer<typeof CastSaveSchema>;
export const castSaveEndpoint = defineEndpoint({ method: 'POST', path: '/api/creator/projects/{id}/cast', params: { id: z.uuid() }, tag: '创作端', auth: true, summary: '原子保存主角编排及新剧情线', body: CastSaveSchema, response: StorylinesViewSchema, successStatus: 200 });
export const migrateContentEndpoint = defineEndpoint({ method: 'POST', path: '/api/creator/projects/{id}/migrate-content', params: { id: z.uuid() }, tag: '创作端', auth: true, summary: '显式迁移旧内容(读取不回写)', response: z.object({ ok: z.boolean() }), successStatus: 200 });
export const creatorEndpoints: EndpointDef[] = [
  creatorProjectOverviewEndpoint,
  workProgressEndpoint,
  workProgressMarkEndpoint,
  creatorShotOpsEndpoint,
  creatorShotRestorePointsEndpoint,
  creatorShotRestorePointEndpoint,
  creatorShotRestoreEndpoint,
  castSaveEndpoint,
  migrateContentEndpoint,
  creatorProjectListEndpoint,
  creatorProjectCreateEndpoint,
  creatorProjectGetEndpoint,
  creatorProjectGraphEndpoint,
  creatorProjectGraphSaveEndpoint,
  creatorProjectLayoutSaveEndpoint,
  creatorProjectRouteSaveEndpoint,
  creatorShotCreateEndpoint,
  creatorShotGetEndpoint,
  creatorGraphHistoryEndpoint,
  creatorGraphRestoreEndpoint,
  creatorVariableUsageEndpoint,
  creatorCodexListEndpoint,
  creatorCodexAppearancesEndpoint,
  creatorCodexCreateEndpoint,
  creatorCodexCopyEndpoint,
  creatorCodexDeleteEndpoint,
  creatorCodexUpdateEndpoint,
  creatorCodexSlotSetEndpoint,
  creatorPromptWriteEndpoint,
  creatorPromptWriteCancelEndpoint,
  creatorTextModelsEndpoint,
  creatorProjectUpdateEndpoint,
  creatorProjectDeleteEndpoint,
  creatorStorylinesEndpoint,
  creatorStorylineCreateEndpoint,
  creatorStorylineUpdateEndpoint,
  creatorStorylineDeleteEndpoint,
  creatorSelectionSaveEndpoint,
  creatorPlaydataEndpoint,
  creatorThemeArtEndpoint,
  creatorScriptExportEndpoint,
  creatorScriptImportEndpoint,
  creatorScriptOverwriteEndpoint,
  creatorPublishEndpoint,
  creatorOfflineEndpoint,
];
