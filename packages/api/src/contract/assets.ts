/** 资产契约(ADR-019 MVP#2):生成发起/状态/采纳;文件本体经 /api/files/* 或 CDN 直出 */
import { z } from "zod";
import { MAX_ECHOES, MAX_RECAP_QUOTES } from "@actiwave/dsl";
import { defineEndpoint } from "./common";
import { ExportQueueItemSchema } from "./exports";

export const AssetStatusSchema = z.enum(["pending", "generating", "ready", "failed"]);
export type AssetStatus = z.infer<typeof AssetStatusSchema>;

/** 图组任务的槽位产物(ADR-022:人物 5 张一个 task,整组 ready/failed/采纳) */
export const AssetItemSchema = z.object({
  slot: z.string(),
  /** 该槽位的生成 prompt(详情展示用) */
  prompt: z.string(),
  url: z.string().nullable(),
  error: z.string().nullable(),
});
export type AssetItem = z.infer<typeof AssetItemSchema>;

export const AssetInfoSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["image", "video", "audio", "other"]),
  status: AssetStatusSchema,
  url: z.string().nullable(),
  /** 图组任务的分槽位产物(旧单张任务无此字段);url 为首个产物,便于简单预览 */
  items: z.array(AssetItemSchema).optional(),
  provenance: z.record(z.string(), z.unknown()).nullable(),
  meta: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
});
export type AssetInfo = z.infer<typeof AssetInfoSchema>;

export const AssetGenerateSchema = z.object({
  kind: z.literal("image"),
  prompt: z.string().min(1).max(2000),
  /** 生成 skill(路由键,须已配模型路由;如首帧用 shot.beat.frame)。不设缺省:旧缺省 image.entity 无路由,静默 503 */
  skill: z.string().min(1, "缺少 skill(生成技能),如首帧用 shot.beat.frame").max(100),
  width: z.number().int().min(256).max(2048).optional(),
  height: z.number().int().min(256).max(2048).optional(),
  /** 采纳时回填实体卡 visual.slots 的目标(ADR-021;缺省纯预览,不回填) */
  entitySlug: z.string().min(1).max(64).optional(),
  slot: z.string().min(1).max(32).optional(),
  /** 溯源信息(ADR-027 首帧先行:首帧任务记拍/拍号;生成不消费,仅任务列表展示) */
  shotId: z.string().min(1).max(64).optional(),
  beatId: z.string().min(1).max(64).optional(),
  /** 拍秒数(首帧竖/横比推导的辅助信息;生成不消费) */
  durationSec: z.number().int().min(1).max(15).optional(),
  /** 人物主体参考图资产(ADR-029:定妆照 → MiniMax subject_reference,跨分镜锁人脸/人身) */
  referenceAssetId: z.string().uuid().optional(),
  /** 参考图是图组时取哪个槽位的文件(ADR-056,P-89);缺省取首张 */
  referenceVariant: z.string().min(1).max(32).optional(),
});
export type AssetGenerateInput = z.infer<typeof AssetGenerateSchema>;

/**
 * 任务队列条目(ADR-019 创作端视图):c_assets 单源——
 * 输入 = provenance(prompt/skill/尺寸/回填目标),输出 = 产物 URL 或失败原因(meta.error)。
 */
export const AssetTaskSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["image", "video", "audio", "other"]),
  status: AssetStatusSchema,
  projectId: z.string().uuid(),
  projectTitle: z.string(),
  /** provenance.entitySlug 对应的实体卡名;实体已删时回退显示 slug */
  entityName: z.string().nullable(),
  /** 拍级溯源(ADR-027 首帧/视频任务):provenance.shotId/beatId 原样透传 */
  shotId: z.string().nullable(),
  beatId: z.string().nullable(),
  /** 视频任务秒数 */
  durationSec: z.number().nullable(),
  slot: z.string().nullable(),
  /** 生成目标:anchor=定妆照候选(ADR-056),采纳时挑其中一张;其余为空 */
  target: z.string().nullable().optional(),
  prompt: z.string().nullable(),
  skill: z.string().nullable(),
  /** 生成模型(agent 完成时写入 provenance) */
  model: z.string().nullable(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  url: z.string().nullable(),
  error: z.string().nullable(),
  /** 可能已被渠道受理,须核对费用/结果,不能直接重试提交。 */
  requiresReconciliation: z.boolean().optional(),
  /** 已采纳(产物已转正脱离 tmp 生命周期;上传资产恒 true)——任务队列按钮状态,不靠前端记忆 */
  adopted: z.boolean(),
  /** 图组任务的分槽位产物(整组一套;旧单张任务无此字段) */
  items: z.array(AssetItemSchema).optional(),
  /** 排队位置与预计剩余秒数(整改计划阶段 4;只对排队中/生成中的任务;etaSec 为估算,无历史数据时 null) */
  queue: z.object({ ahead: z.number().int().nonnegative(), etaSec: z.number().nullable() }).nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AssetTask = z.infer<typeof AssetTaskSchema>;

/**
 * 任务队列统一投影(生成 + 构建一个视图):status 归一四态
 * (asset: generating→running / ready→done;export 原生四态)。
 * assetTask/exportJob 二选一携带全量详情(侧栏按 kind 分支渲染)。
 */
export const TaskQueueItemSchema = z.object({
  /** 排重 key:原始任务 id(assetId / export jobId) */
  id: z.string().uuid(),
  kind: z.enum(["asset", "export"]),
  status: z.enum(["pending", "running", "done", "failed"]),
  /** 一行标题(如「图片生成·林晚」「Mac 应用导出 v3」) */
  title: z.string(),
  /** 输入/产物摘要(一行) */
  summary: z.string(),
  projectId: z.string().uuid(),
  projectTitle: z.string(),
  /** 产物直链(asset 图/视频;export zip 下载) */
  resultUrl: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  assetTask: AssetTaskSchema.nullable(),
  exportJob: ExportQueueItemSchema.nullable(),
});
export type TaskQueueItem = z.infer<typeof TaskQueueItemSchema>;

export const assetImagesetEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/assets/imageset",
  summary: "生成设定集图组(一个任务:人物=头像+四朝向 5 张一套,场景=定场,物品=本体;整组 ready/采纳)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: z.object({
    entitySlug: z.string().min(1).max(64),
    /** 指定槽位子集(单槽位重生成);缺省=该类型全套槽位 */
    slots: z.array(z.string().min(1).max(32)).min(1).max(10).optional(),
    /** anchor=生成定妆照候选(ADR-056,一次 2 张,只限人物);采纳时挑一张写入 visual.anchor */
    target: z.literal("anchor").optional(),
  }),
  response: z.object({ id: z.string().uuid(), slots: z.array(z.string()) }),
  successStatus: 201,
  extraErrors: { 404: "作品或实体卡不存在" },
});

export const assetTaskListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/tasks",
  summary: "任务队列(统一视图:AI 生成 + 导出构建;进行中自动轮询)",
  tag: "创作端",
  auth: true,
  query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }),
  response: z.object({ items: z.array(TaskQueueItemSchema) }),
  successStatus: 200,
});

/**
 * 拍级产物恢复(ADR-027 补全):按 provenance.shotId+beatId 查该拍历史首帧/视频任务,
 * 分镜弹层重开时恢复「生成中/已完成」状态与产物,不再依赖弹层本地 state(关掉即丢)。
 */
export const assetBeatListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/beat-assets",
  summary: "按拍查生成资产(新→旧;首帧 kind=image / 视频 kind=video 各取最新即可)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: z.object({ shotId: z.string().min(1).max(64), beatId: z.string().min(1).max(64) }),
  /** chosenFrameId:这一拍的当前首帧(首帧墙挑中的优先,整改计划 3.3) */
  response: z.object({ assets: z.array(AssetInfoSchema), chosenFrameId: z.string().nullable().optional() }),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

/** 首帧墙(整改计划 1.2):一拍一行,带首帧口上的图和视频的状态 */
export const FrameWallAssetSchema = z.object({
  id: z.string(),
  status: AssetStatusSchema,
  url: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
});
export type FrameWallAsset = z.infer<typeof FrameWallAssetSchema>;

const WallRefSchema = z.object({ assetId: z.string(), variant: z.string().optional() });

/**
 * 首帧口上接的是什么(第 2A 期,方案「首帧墙、缩略图与卷首图」;和 canvas-model 的 FirstPort 同义):
 * none 空着;ai AI 图片节点(picked = 挑中的那张,改挑时当旧值带上);file 上传或素材库的图;entity 设定图;other 接了但拿不到图
 */
export const FrameWallFirstSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("ai"), nodeId: z.string(), picked: WallRefSchema.optional() }),
  z.object({ kind: z.literal("file"), nodeId: z.string() }),
  z.object({ kind: z.literal("entity"), entityId: z.string(), name: z.string() }),
  z.object({ kind: z.literal("other"), message: z.string() }),
]);
export type FrameWallFirst = z.infer<typeof FrameWallFirstSchema>;

export const FrameWallItemSchema = z.object({
  shotId: z.string(),
  shotTitle: z.string().nullable(),
  beatId: z.string(),
  beatIndex: z.number().int(),
  durationMs: z.number(),
  description: z.string(),
  first: FrameWallFirstSchema,
  /** 首帧口上现在的图(就绪、能用才有):AI 节点挑中的、上传的、设定图 */
  frameUrl: z.string().nullable(),
  /** 首帧口上 AI 图片节点最新一轮的候选(按候选编号);不是 AI 节点或还没出过图时为空 */
  candidates: z.array(FrameWallAssetSchema),
  /** 最新 AI 视频任务(无则 null) */
  video: FrameWallAssetSchema.nullable(),
  /** 拍上显式引用的视频(ADR-050);null=明确不放视频;缺省=沿用最新已采纳 AI 视频 */
  beatVideoAssetId: z.string().nullable().optional(),
});
export type FrameWallItem = z.infer<typeof FrameWallItemSchema>;

/** 读不过校验的分镜(没有改动它,墙上不列它的拍):at 是出错位置,不带内容 */
export const FrameWallUnreadableSchema = z.object({
  shotId: z.string(),
  shotTitle: z.string().nullable(),
  at: z.string(),
});
export type FrameWallUnreadable = z.infer<typeof FrameWallUnreadableSchema>;

export const frameWallEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/frame-wall",
  summary: "首帧墙:全部分镜的拍,带首帧口上的节点和图、最新一轮候选与视频状态",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  response: z.object({ items: z.array(FrameWallItemSchema), unreadable: z.array(FrameWallUnreadableSchema).default([]) }),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});


/** 文件直出(dev local-disk;S3/CDN 后由域名承担)。body 是二进制,契约声明宽容类型 */
export const filesEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/files/*", // fastify 通配路由注册为 *(漂移检查按字符串比对)
  summary: "公开文件流(GET/HEAD;单Range为206,条件命中304,越界416)",
  tag: "创作端",
  auth: false,
  params: { key: z.string() },
  response: z.any(),
  successStatus: 200,
  extraErrors: { 400: '非法文件路径', 404: '文件不存在', 416: '范围无效或不支持多Range' },
});

export const assetGenerateEndpoint = defineEndpoint({
    method: "POST",
    path: "/api/creator/projects/{id}/assets/generate",
    summary: "发起资产生成(入队/后台执行,秒回 assetId)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid() },
    body: AssetGenerateSchema,
    response: z.object({ id: z.string().uuid(), status: AssetStatusSchema }),
    successStatus: 201,
    extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const assetGetEndpoint = defineEndpoint({
    method: "GET",
    path: "/api/creator/projects/{id}/assets/{assetId}",
    summary: "资产状态(轮询;ready 后带 url)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid(), assetId: z.uuid() },
    response: AssetInfoSchema,
    successStatus: 200,
    extraErrors: { 404: "资产不存在(或不属于你)" },
});

export const AssetAdoptSchema = z.object({ variant: z.string().min(1).max(32).optional() }).optional();
export type AssetAdoptInput = z.infer<typeof AssetAdoptSchema>;

export const assetAdoptEndpoint = defineEndpoint({
    method: "POST",
    path: "/api/creator/projects/{id}/assets/{assetId}/adopt",
    summary: "采纳:tmp 产物转正式(脱离生命周期过期;返回可挂 DSL 的 URL)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid(), assetId: z.uuid() },
    /** 定妆照候选(provenance.target=anchor)采纳哪一张;缺省取第一张 */
    body: AssetAdoptSchema,
    response: z.object({ ok: z.boolean(), url: z.string() }),
    successStatus: 200,
    extraErrors: { 404: "资产不存在或尚未生成完成" },
});

/** 图组部分采纳(整改计划 2.1):放弃失败槽位,只采纳成功的几张;失败槽位的费用核对不受影响 */
export const assetAdoptPartialEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/assets/{assetId}/adopt-partial",
  summary: "图组部分采纳:放弃失败槽位,成功的图回填到实体卡",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), assetId: z.uuid() },
  response: z.object({ ok: z.boolean(), url: z.string(), dropped: z.array(z.string()) }),
  successStatus: 200,
  extraErrors: { 400: "不是失败的图组或没有成功的槽位", 409: "还有槽位在生成" },
});

export const assetRetryEndpoint = defineEndpoint({
    method: "POST",
    path: "/api/creator/projects/{id}/assets/{assetId}/retry",
    summary: "重试失败任务(置回 pending 再入队;图组只补失败槽位;视频任务在途丢失轮询时也可续传)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid(), assetId: z.uuid() },
    response: z.object({ ok: z.boolean() }),
    successStatus: 200,
    extraErrors: { 400: "仅失败的任务可重试(视频在途任务需已提交渠道)", 404: "资产不存在(或不属于你)" },
});

/**
 * 视频生成任务(ADR-027):首帧+运动提示词 → 渠道 I2V 异步任务。
 * prompt 是渠道约束(MiniMax ≤2000 字符),与 videoprompt 快照的 20000 上限不同;超长先压缩再生成。
 */
export const AssetVideoGenerateSchema = z.object({
  prompt: z.string().min(1).max(2000),
  /** 首帧资产;和人物主体参考都不传时只用提示词生成,要模型支持(能力表 textOnly,ADR-078) */
  firstFrameAssetId: z.string().uuid().optional(),
  /** 人物主体参考资产(ADR-029:S2V-01 锁人脸) */
  subjectRefAssetId: z.string().uuid().optional(),
  /** 主体参考是图组时取哪个槽位的文件(ADR-056) */
  subjectRefVariant: z.string().min(1).max(32).optional(),
  /** 视频 skill(路由键,admin /admin/llm 配 modality=video 的模型路由) */
  skill: z.string().max(100).default("video.beat"),
  /** 视频时长(秒,整数,通常是节拍时长);受理时按模型的范围取整,不报错(ADR-078) */
  durationSec: z.number().int().min(1).max(600).default(6),
  /** 尾帧资产(首尾帧模式,须同时有首帧;模型不支持时丢弃并记录) */
  lastFrameAssetId: z.string().uuid().optional(),
  /** 创作者在生成区选的视频模型(ADR-078);不传=按 skill 路由 */
  modelId: z.string().uuid().optional(),
  /** 分辨率档(写法同模型能力表,如 720p、768P;不传=模型缺省档) */
  resolution: z.string().min(2).max(16).optional(),
  /** 宽高比:adaptive 跟随首帧,或固定比例;没有首帧时一律 16:9(ADR-030 修订) */
  ratio: z.enum(["adaptive", "16:9", "9:16", "4:3", "1:1", "3:4", "21:9"]).optional(),
  /** 是否要原生音频(模型不支持时降级为静音并记录) */
  generateAudio: z.boolean().optional(),
  /** 溯源信息(任务列表展示/按拍过滤用,不参与生成) */
  shotId: z.string().min(1).max(64).optional(),
  beatId: z.string().min(1).max(64).optional(),
});
export type AssetVideoGenerateInput = z.infer<typeof AssetVideoGenerateSchema>;

/** 视频模型能力(给生成区画选项用;与 @actiwave/generation 的 VideoCapabilities 同形) */
export const VideoModelCapabilitiesSchema = z.object({
  firstFrame: z.boolean(),
  /** 只用提示词生成(一张图都不带也能出视频,ADR-078) */
  textOnly: z.boolean(),
  lastFrame: z.boolean(),
  subjectRefs: z.number().int(),
  refsExcludeFrames: z.boolean(),
  durations: z.array(z.number().int()),
  durationRange: z.object({ min: z.number().int(), max: z.number().int() }).optional(),
  resolutions: z.array(z.string()),
  defaultResolution: z.string().optional(),
  ratios: z.array(z.string()).optional(),
  framesForceAdaptiveRatio: z.boolean().optional(),
  audio: z.boolean(),
  maxPromptChars: z.number().int(),
});
export type VideoModelCapabilities = z.infer<typeof VideoModelCapabilitiesSchema>;

export const VideoModelOptionSchema = z.object({
  id: z.string().uuid(),
  /** 渠道里的模型名(如 doubao-seedance-2-5-260628) */
  model: z.string(),
  /** 给创作者看的简称(如 Seedance 2.5) */
  label: z.string(),
  providerName: z.string(),
  providerType: z.string(),
  /** 是 video.beat 路由当前指向的模型(不选时用它) */
  isDefault: z.boolean(),
  capabilities: VideoModelCapabilitiesSchema,
  /** 估价用:按分辨率计价,或旧的 6/10 秒两档、按次价(毫元) */
  pricing: z.object({
    video: z.object({ unit: z.enum(["second", "mtoken"]), rates: z.record(z.string(), z.number()) }).nullable(),
    perCallMilli: z.number().int().nullable(),
    video6Milli: z.number().int().nullable(),
    video10Milli: z.number().int().nullable(),
  }),
});
export type VideoModelOption = z.infer<typeof VideoModelOptionSchema>;

export const videoModelsEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/video-models",
  summary: "生成区可选的视频模型(启用中、能力表认识、配了价格),带能力与单价",
  tag: "创作端",
  auth: true,
  response: z.object({ items: z.array(VideoModelOptionSchema) }),
  successStatus: 200,
});

export const assetVideoGenerateEndpoint = defineEndpoint({
    method: "POST",
    path: "/api/creator/projects/{id}/assets/video",
    summary: "发起视频生成(首帧先行:建 kind=video 任务入队,agent 提交渠道并轮询;秒回 assetId)",
    tag: "创作端",
    auth: true,
    params: { id: z.uuid() },
    body: AssetVideoGenerateSchema,
    response: z.object({ id: z.string().uuid(), status: AssetStatusSchema }),
    successStatus: 201,
    extraErrors: { 400: "首帧/主体参考资产不可用、参数非法,或不带图而模型不能只用提示词生成", 404: "作品或引用资产不存在(或不属于你)" },
});

// ---------- 资产库(ADR-025:目录树 + 上传 + AI 子树只读) ----------

export const AssetFolderKindSchema = z.enum(["user", "system"]);
export type AssetFolderKind = z.infer<typeof AssetFolderKindSchema>;

export const AssetSourceSchema = z.enum(["ai", "upload"]);
export type AssetSource = z.infer<typeof AssetSourceSchema>;

/** 目录行(库内浏览;system=AI 子树,用户不可改删) */
export const AssetFolderSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  kind: AssetFolderKindSchema,
  /** system 实体目录的归属 slug(显示名 server 读时解析;实体删除后目录保留) */
  entitySlug: z.string().nullable(),
  createdAt: z.string(),
});
export type AssetFolder = z.infer<typeof AssetFolderSchema>;

/**
 * 库内文件卡:一行 c_assets 展开成 N 张(图组=每槽位一张;上传/单张=1 张)。
 * 引用回写:assetId + variant(图组文件的来源槽位 → AssetRef.variant;单张 null)。
 */
export const AssetFileSchema = z.object({
  assetId: z.string().uuid(),
  variant: z.string().nullable(),
  name: z.string(),
  /** 库内逻辑路径(如「素材/主角.png」「AI/林探长/全身·正面」);顶层为文件名本身 */
  path: z.string(),
  source: AssetSourceSchema,
  kind: z.enum(["image", "video", "audio", "other"]),
  url: z.string().nullable(),
  /** 字节(上传时记录;AI 产物缺省 null) */
  size: z.number().int().nullable(),
  createdAt: z.string(),
});
export type AssetFile = z.infer<typeof AssetFileSchema>;

/** 目录内容(breadcrumb 首项=项目根,id=null) */
export const AssetLibrarySchema = z.object({
  breadcrumb: z.array(z.object({ id: z.string().uuid().nullable(), name: z.string() })),
  folders: z.array(AssetFolderSchema),
  files: z.array(AssetFileSchema),
});
export type AssetLibrary = z.infer<typeof AssetLibrarySchema>;

export const assetLibraryEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/assets/library",
  summary: "资产库目录内容(子目录+文件卡;folderId 缺省=项目根)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: z.object({ folderId: z.string().uuid().optional() }),
  response: AssetLibrarySchema,
  successStatus: 200,
  extraErrors: { 404: "作品或目录不存在(或不属于你)" },
});

export const assetFileListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/assets/files",
  summary: "全项目可引用文件扁平列表(实体卡选图浮层;kind 过滤,含 AI 与上传)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: z.object({ kind: z.enum(["image", "video", "audio", "other"]).default("image") }),
  response: z.object({ files: z.array(AssetFileSchema) }),
  successStatus: 200,
  extraErrors: { 404: "作品不存在(或不属于你)" },
});

export const AssetFolderCreateSchema = z.object({
  name: z.string().trim().min(1, "目录名不能为空").max(40),
  parentId: z.string().uuid().optional(),
});
export type AssetFolderCreateInput = z.infer<typeof AssetFolderCreateSchema>;

export const assetFolderCreateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/assets/folders",
  summary: "新建用户目录(顶层保留名 AI;系统目录下不可建;深度 ≤5)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: AssetFolderCreateSchema,
  response: AssetFolderSchema,
  successStatus: 201,
  extraErrors: {
    400: "目录名非法/同名冲突/超出嵌套深度/系统目录下不可创建",
    404: "作品或父目录不存在(或不属于你)",
  },
});

export const assetFolderDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/creator/projects/{id}/assets/folders/{folderId}",
  summary: "删除空的用户目录(系统目录与非空目录拒绝)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), folderId: z.string().uuid() },
  response: z.object({ ok: z.boolean() }),
  successStatus: 200,
  extraErrors: { 403: "系统目录(AI 子树)不可删除", 409: "目录非空(含子目录或文件)", 404: "目录不存在(或不属于你)" },
});

export const assetUploadEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/assets/upload",
  summary: "上传素材(multipart 多文件;白名单 png/jpg/webp/gif ≤10M、H.264 mp4 ≤80M、mp3/m4a/ogg ≤20M)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  query: z.object({ folderId: z.string().uuid().optional() }),
  /** multipart 由 controller 手动解析(同 filesEndpoint 的宽容声明) */
  body: z.any(),
  response: z.object({ files: z.array(AssetFileSchema) }),
  successStatus: 201,
  extraErrors: {
    400: "文件类型不在白名单/内容与格式不符/目标目录是系统目录/文件名为空",
    413: "文件超过大小上限",
    404: "作品或目标目录不存在(或不属于你)",
  },
});

export const assetDeleteEndpoint = defineEndpoint({
  method: "DELETE",
  path: "/api/creator/projects/{id}/assets/{assetId}",
  summary: "删除上传资产引用(物理文件按受控GC回收;被实体卡槽位/封面引用时409;AI产物不可删)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), assetId: z.string().uuid() },
  response: z.object({ ok: z.boolean() }),
  successStatus: 200,
  extraErrors: {
    403: "AI 生成资产不可删除",
    409: "资产仍被引用(message 带引用清单)",
    404: "资产不存在(或不属于你)",
  },
});

// ---------- 对白配音(ADR-058) ----------

/** 为一个分镜的若干句对白配音;按已保存的分镜取台词 */
export const VoiceBatchSchema = z.object({
  /** 按台词 id 认是哪一句(ADR-080):别处在前面插一句、调了顺序,也不会配到另一句上 */
  lines: z.array(z.object({ beatId: z.string().min(1).max(200), lineId: z.string().min(1).max(200) })).min(1).max(100),
});
export type VoiceBatchInput = z.infer<typeof VoiceBatchSchema>;

export const VoiceBatchResultSchema = z.object({
  accepted: z.array(z.object({ beatId: z.string(), lineId: z.string(), text: z.string(), assetId: z.string().uuid() })),
});
export type VoiceBatchResult = z.infer<typeof VoiceBatchResultSchema>;

export const voiceBatchEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/shots/{shotId}/voices",
  summary: "对白配音:按已保存的分镜逐句建音频任务(整批受理;缺音色的句子整批拒绝)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), shotId: z.string() },
  body: VoiceBatchSchema,
  response: VoiceBatchResultSchema,
  successStatus: 201,
  extraErrors: { 400: "句子不存在或缺音色(整批未受理)", 403: "预算不足(整批未受理)" },
});

/** 为结局分镜的回响配音(ADR-063 C7):按已保存的分镜取台词,与对白配音同一条路由与计费 */
export const EchoVoiceBatchSchema = z.object({
  echoes: z.array(z.number().int().min(0).max(MAX_ECHOES - 1)).min(1).max(MAX_ECHOES),
});
export type EchoVoiceBatchInput = z.infer<typeof EchoVoiceBatchSchema>;

export const EchoVoiceBatchResultSchema = z.object({
  accepted: z.array(z.object({ echo: z.number().int(), text: z.string(), assetId: z.string().uuid() })),
});
export type EchoVoiceBatchResult = z.infer<typeof EchoVoiceBatchResultSchema>;

export const echoVoiceBatchEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/shots/{shotId}/echo-voices",
  summary: "回响配音:按已保存的结局分镜逐条建音频任务(整批受理;缺音色的整批拒绝)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), shotId: z.string() },
  body: EchoVoiceBatchSchema,
  response: EchoVoiceBatchResultSchema,
  successStatus: 201,
  extraErrors: { 400: "回响不存在或缺音色(整批未受理)", 403: "预算不足(整批未受理)" },
});

/** 为章节结算的评语配音(ADR-064 E3):按已保存的章节取台词,与回响配音同一条路由与计费 */
export const RecapVoiceBatchSchema = z.object({
  quotes: z.array(z.number().int().min(0).max(MAX_RECAP_QUOTES - 1)).min(1).max(MAX_RECAP_QUOTES),
});
export type RecapVoiceBatchInput = z.infer<typeof RecapVoiceBatchSchema>;

export const RecapVoiceBatchResultSchema = z.object({
  accepted: z.array(z.object({ quote: z.number().int(), text: z.string(), assetId: z.string().uuid() })),
});
export type RecapVoiceBatchResult = z.infer<typeof RecapVoiceBatchResultSchema>;

export const recapVoiceBatchEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/chapters/{chapterId}/recap-voices",
  summary: "章节结算评语配音:按已保存的章节逐条建音频任务(整批受理;缺音色的整批拒绝)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), chapterId: z.string() },
  body: RecapVoiceBatchSchema,
  response: RecapVoiceBatchResultSchema,
  successStatus: 201,
  extraErrors: { 400: "评语不存在或缺音色(整批未受理)", 403: "预算不足(整批未受理)", 404: "章节不存在(先保存章节)" },
});

/** 画卷背景生成(ADR-063 C9):横版 2048×576 或竖版 576×2048;note 是作者补充,拼在提示词后面 */
export const BackdropGenerateSchema = z.object({
  orientation: z.enum(["landscape", "portrait"]),
  note: z.string().trim().max(200).optional(),
});
export type BackdropGenerateInput = z.infer<typeof BackdropGenerateSchema>;
export const BackdropGenerateResultSchema = z.object({ assetId: z.string().uuid(), prompt: z.string() });
export type BackdropGenerateResult = z.infer<typeof BackdropGenerateResultSchema>;

export const storylineBackdropGenerateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/storylines/{slug}/backdrop",
  summary: "生成剧情线画卷背景:按作品画风与本线概要拼提示词,建图片任务(完成后由创作端采纳并设为本线背景)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string() },
  body: BackdropGenerateSchema,
  response: BackdropGenerateResultSchema,
  successStatus: 201,
  extraErrors: { 403: "预算不足", 404: "作品或剧情流不存在(或不属于你)" },
});

export const chapterBackdropGenerateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/chapters/{chapterId}/backdrop",
  summary: "生成章节画卷背景(ADR-064 E7):按作品画风与本章各幕拼提示词,建图片任务(完成后由创作端采纳,随保存章节写入)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), chapterId: z.string() },
  body: BackdropGenerateSchema,
  response: BackdropGenerateResultSchema,
  successStatus: 201,
  extraErrors: { 403: "预算不足", 404: "作品或章节不存在(章节须先保存)" },
});

export const VoicePreviewSchema = z.object({ voice: z.string().regex(/^minimax:[\w ()\-.]{1,80}$/) });

export const voicePreviewEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/voice-preview",
  summary: "音色试听:用固定台词合成一句(按配音计费)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: VoicePreviewSchema,
  response: z.object({ id: z.string().uuid() }),
  successStatus: 201,
});

// ---------- 画布板上的生成(第 2A 期):服务端按版本号读剧本和画布板组装请求,先做生成前的检查 ----------

/** 要创作者先回答的问题(和 canvas-model 的 GenQuestion 同形) */
export const GenQuestionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("prefer"), message: z.string() }),
  z.object({
    kind: z.literal("unusable"),
    message: z.string(),
    items: z.array(z.object({ port: z.enum(["first", "last", "refs"]), reason: z.string() })),
    keep: z.number().int().nonnegative().optional(),
  }),
  z.object({ kind: z.literal("noImage"), message: z.string(), nodeId: z.string().optional() }),
]);
export type GenQuestion = z.infer<typeof GenQuestionSchema>;

/** 对确认项的回答:noImage=go 直接生成;unusable=drop 这次不带用不上的图 */
export const GenAnswersSchema = z.object({ noImage: z.literal("go").optional(), unusable: z.literal("drop").optional() }).strict();
export type GenAnswers = z.infer<typeof GenAnswersSchema>;

/** revision:页面上这份分镜的版本号;和库里的对不上时 409,页面把没发出的改动发完后重发 */
export const BoardGenerateSchema = z.object({
  revision: z.number().int().positive(),
  answers: GenAnswersSchema.optional(),
}).strict();
export type BoardGenerateInput = z.infer<typeof BoardGenerateSchema>;

export const BoardGenerateResultSchema = z.discriminatedUnion("status", [
  /** 已受理:视频一个任务,出图一轮几张候选各一个任务;notices 是按没接处理的连线 */
  z.object({ status: z.literal("accepted"), assetIds: z.array(z.string().uuid()), notices: z.array(z.string()) }),
  z.object({ status: z.literal("confirm"), questions: z.array(GenQuestionSchema) }),
  /** 生成不了:reason 说明为什么;nodeId = 首帧口上还没出图的那个节点 */
  z.object({ status: z.literal("blocked"), reason: z.string(), nodeId: z.string().optional() }),
]);
export type BoardGenerateResult = z.infer<typeof BoardGenerateResultSchema>;

export const beatVideoGenerateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/shots/{slug}/beats/{beatId}/video",
  summary: "按画布板生成这一拍的视频(服务端组装请求;先做生成前的检查,要确认的返回问题)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string().min(1).max(64), beatId: z.string().min(1).max(64) },
  body: BoardGenerateSchema,
  response: BoardGenerateResultSchema,
  successStatus: 200,
});

export const nodeImageGenerateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/shots/{slug}/nodes/{nodeId}/image",
  summary: "AI 图片节点出一轮候选(提示词写过的用写过的,否则跟随归属的拍;参考口手动的优先,其次自动的人物参考)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string().min(1).max(64), nodeId: z.string().min(1).max(64) },
  body: BoardGenerateSchema,
  response: BoardGenerateResultSchema,
  successStatus: 200,
});

/** AI 图片节点出过的一轮候选(溯源里记着节点 id 和轮次) */
export const NodeRoundSchema = z.object({
  round: z.string(),
  createdAt: z.string(),
  candidates: z.array(AssetInfoSchema),
});
export type NodeRound = z.infer<typeof NodeRoundSchema>;

export const nodeRoundsEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/shots/{slug}/node-rounds",
  summary: "这一镜各个 AI 图片节点出过的各轮候选(新→旧)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: z.string().min(1).max(64) },
  response: z.object({ nodes: z.array(z.object({ nodeId: z.string(), rounds: z.array(NodeRoundSchema) })) }),
  successStatus: 200,
});

/**
 * 批量生成(第 2A 期,方案「生成前的检查」最后一段):首帧墙勾选多拍出首帧或生成视频,开始前给一张汇总确认。
 * 所选的拍分成几类:一张图都不带(跳过 / 直接生成)、接了用不上的图(跳过 / 不带它一起生成)、
 * 首尾帧和参考图都接了还没选过用哪边(都用首尾帧 / 都用参考图,必须选,记在各拍上)、其余直接生成;
 * 另列出生成不了的和不用出图的拍。出首帧时首帧口空着的拍各建一个归属于它的 AI 图片节点接到首帧口,再出图。
 * 整批一个事务:建节点、记选择、受理任务、预占额度,额度不够整批不受理;同一 idempotencyKey 重发返回首次结果。
 */
export const BoardBatchAnswersSchema = z.object({
  noImage: z.enum(["skip", "go"]).optional(),
  unusable: z.enum(["skip", "drop"]).optional(),
  prefer: z.enum(["frames", "refs"]).optional(),
}).strict();
export type BoardBatchAnswers = z.infer<typeof BoardBatchAnswersSchema>;

export const BoardBatchSchema = z.object({
  idempotencyKey: z.string().min(8).max(64),
  kind: z.enum(["frame", "video"]),
  items: z.array(z.object({ shotId: z.string().min(1).max(64), beatId: z.string().min(1).max(64) }).strict()).min(1).max(50),
  /** true = 只要汇总,不受理 */
  preview: z.boolean().optional(),
  /** 缺省:noImage、unusable 跳过;prefer 没有缺省,有这一类的拍时不给就只返回汇总 */
  answers: BoardBatchAnswersSchema.optional(),
}).strict();
export type BoardBatchInput = z.infer<typeof BoardBatchSchema>;

export const BOARD_BATCH_CATEGORY_VALUES = ["go", "noImage", "unusable", "prefer", "blocked", "skip"] as const;
export type BoardBatchCategory = (typeof BOARD_BATCH_CATEGORY_VALUES)[number];

export const BoardBatchSummaryItemSchema = z.object({
  shotId: z.string(),
  beatId: z.string(),
  /** 「分镜标题」第 N 拍 */
  label: z.string(),
  /** go 直接生成;noImage / unusable / prefer 要选;blocked 生成不了;skip 不用出图(首帧口接的是上传的图或设定图) */
  category: z.enum(BOARD_BATCH_CATEGORY_VALUES),
  /** 给人看的一句说明(为什么在这一类) */
  message: z.string().optional(),
  /** 出首帧时首帧口空着,会新建 AI 图片节点 */
  creates: z.boolean().optional(),
  /** 出几张图(首帧)或几秒(视频) */
  amount: z.number().int(),
  /** 按受理时的价格估算(毫元);算不出时为 null */
  estimateMilli: z.number().int().nullable(),
});
export type BoardBatchSummaryItem = z.infer<typeof BoardBatchSummaryItemSchema>;

export const BoardBatchResultSchema = z.discriminatedUnion("status", [
  /** remainingMilli:今日剩余额度(个人与平台的日额度取小;没有日限额时为 null) */
  z.object({ status: z.literal("summary"), items: z.array(BoardBatchSummaryItemSchema), remainingMilli: z.number().int().nullable() }),
  z.object({
    status: z.literal("accepted"),
    replayed: z.boolean(),
    /** 受理了几拍 */
    beats: z.number().int(),
    assetIds: z.array(z.string()),
    skipped: z.array(z.object({ shotId: z.string(), beatId: z.string(), reason: z.string() })),
    notices: z.array(z.string()),
  }),
]);
export type BoardBatchResult = z.infer<typeof BoardBatchResultSchema>;

export const boardBatchEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/board/batch",
  summary: "批量出首帧或生成视频(画布板口径):先给汇总,回答之后整批受理",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: BoardBatchSchema,
  response: BoardBatchResultSchema,
  successStatus: 200,
  extraErrors: {
    400: "同一拍重复出现、拍不存在",
    403: "个人额度不足(整批未受理)",
    409: "分镜刚被别处改过(整批未受理,重新提交即可)",
    503: "平台额度不足或生成服务不可用(整批未受理)",
  },
});

export const assetEndpoints = [
  assetGenerateEndpoint,
  assetVideoGenerateEndpoint,
  videoModelsEndpoint,
  assetGetEndpoint,
  assetAdoptEndpoint,
  assetAdoptPartialEndpoint,
  assetRetryEndpoint,
  voiceBatchEndpoint,
  echoVoiceBatchEndpoint,
  recapVoiceBatchEndpoint,
  storylineBackdropGenerateEndpoint,
  chapterBackdropGenerateEndpoint,
  voicePreviewEndpoint,
  assetImagesetEndpoint,
  assetTaskListEndpoint,
  assetBeatListEndpoint,
  frameWallEndpoint,
  beatVideoGenerateEndpoint,
  nodeImageGenerateEndpoint,
  nodeRoundsEndpoint,
  boardBatchEndpoint,
  assetLibraryEndpoint,
  assetFileListEndpoint,
  assetFolderCreateEndpoint,
  assetFolderDeleteEndpoint,
  assetUploadEndpoint,
  assetDeleteEndpoint,
  filesEndpoint,
] as const;
