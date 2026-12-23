import { z } from "zod";
import { LangCode } from "@actiwave/dsl";
import { pickContentLang, type PlayBundle } from "@actiwave/runtime-core";
import { EXPORT_TARGET_VALUES, PLAY_EVENT_TYPE_VALUES, PLAY_PLATFORM_VALUES } from "@actiwave/db/enums";
import { defineEndpoint, type EndpointDef } from "./common";

/**
 * 消费域契约(ADR-028):/api/works*——作品发现与播放。
 * 状态语义:offline 一律 404;unlisted 直链可玩(不进列表);private 一律 404。
 * 改编(2026-09-11):GET 匿名;POST /api/works/{id}/remix 需创作者(casbin works/* POST)。
 */

/** 可下载产物(每个 target 取最新 done 的导出;消费端下载弹层按平台点亮) */
export const WorkDownloadSchema = z.object({
  target: z.enum(EXPORT_TARGET_VALUES),
  /** 产物下载路径(/api/files 直出) */
  url: z.string(),
  /** 产物 zip 实际大小(字节;展示下载体积) */
  sizeBytes: z.number().int().nullable(),
  /** 产物对应的发布版本号 */
  version: z.number().int(),
});
export type WorkDownload = z.infer<typeof WorkDownloadSchema>;

/** 改编来源快照(入库时落 c_projects.remix_source;源作品改名/删除不影响展示)。
 *  authorId optional:存量快照(2026-09-11 前)无此字段,前端链接降级到占位页 */
export const RemixSourceSchema = z.object({
  projectId: z.uuid(),
  title: z.string(),
  authorNickname: z.string(),
  authorId: z.uuid().optional(),
  sourceVersion: z.number().int().positive().optional(),
});
export type RemixSource = z.infer<typeof RemixSourceSchema>;

/** 一种语言的作品库条目文字与封面(ADR-074 第 5 期):取自发布包这种语言的叠加层,没换的项不出现(用原文的) */
export const WorkListingLocaleSchema = z.object({
  title: z.string().optional(),
  synopsis: z.string().nullable().optional(),
  coverUrl: z.string().nullable().optional(),
});
export type WorkListingLocale = z.infer<typeof WorkListingLocaleSchema>;

/** 作品提供的语言:原文语言与对玩家开放的语言(原文在前),同发布包 languages */
export const WorkLanguagesSchema = z.object({ source: z.string(), available: z.array(z.string()) });

export const WorksListItemSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  synopsis: z.string().nullable(),
  coverUrl: z.string().nullable(),
  author: z.object({ id: z.uuid(), nickname: z.string() }),
  latestVersion: z.number().int(),
  publishedAt: z.string(), // 最新版本发布时间(ISO)
  downloads: z.array(WorkDownloadSchema), // 各平台可下载产物(无则空数组)
  /** 作者已开放改编(消费端显示「我要改编」入口) */
  remixable: z.boolean(),
  /** 改编来源(本作品是改编品时非空;封面角标「改编自《…》—— @昵称」) */
  remixSource: RemixSourceSchema.nullable(),
  /**
   * 作品提供的语言(ADR-074);只有原文的作品与旧版本为 null。title / synopsis / coverUrl 是原文的。
   * 解析时缺省补上:新 App 连到还没部署这两项的服务端也能用
   */
  languages: WorkLanguagesSchema.nullable().default(null),
  /** 原文之外每种对玩家开放的语言的标题、简介、封面;App 作品库按 App 语言取(workListingIn) */
  locales: z.record(z.string(), WorkListingLocaleSchema).default({}),
});
export type WorksListItem = z.infer<typeof WorksListItemSchema>;

/** 作品库条目在某种界面语言下显示的标题、简介、封面:语言按播放器同一条回退链挑(en-US → en → 原文) */
export function workListingIn(
  work: Pick<WorksListItem, "title" | "synopsis" | "coverUrl" | "languages" | "locales">,
  wanted: string | null | undefined,
): { lang: string | undefined; title: string; synopsis: string | null; coverUrl: string | null } {
  const lang = pickContentLang(work.languages ?? undefined, wanted);
  const l = lang && lang !== work.languages?.source ? work.locales[lang] : undefined;
  return {
    lang,
    title: l?.title?.trim() || work.title,
    synopsis: l && l.synopsis !== undefined ? l.synopsis : work.synopsis,
    coverUrl: l?.coverUrl ?? work.coverUrl,
  };
}

export const WorksDetailSchema = WorksListItemSchema.extend({
  premise: z.string(),
});
export type WorksDetail = z.infer<typeof WorksDetailSchema>;

/** PlayBundle 响应(运行时播放数据;形状权威源=runtime-core,契约层只透传类型) */
const PlayBundleResponse: z.ZodType<PlayBundle> = z.custom<PlayBundle>();

export type WorksListResponse = {items:WorksListItem[];nextCursor:string|null};
export const WorksListResponseSchema:z.ZodType<WorksListResponse> = z.object({items:z.array(WorksListItemSchema),nextCursor:z.string().nullable()});

export const WorksListQuerySchema = z.object({
  cursor:z.string().max(64).optional(), limit:z.coerce.number().int().min(1).max(50).default(12), authorId:z.uuid().optional(),
  q:z.string().trim().max(100).optional(), remixable:z.enum(["true","false"]).transform(v=>v==="true").optional(),
});
export type WorksListQuery = z.infer<typeof WorksListQuerySchema>;

export const worksListEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/works",
  summary: "公开作品列表(published+public;消费端首页 SSR)",
  tag: "消费端",
  auth: false,
  query: WorksListQuerySchema,
  response: WorksListResponseSchema,
  successStatus: 200,
});

export const worksDetailEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/works/{id}",
  summary: "作品详情(未发布/offline/private 一律 404;unlisted 直链可访问)",
  tag: "消费端",
  auth: false,
  params: { id: z.uuid() },
  response: WorksDetailSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在或未公开" },
});

/** bundle 信封:带版本号(玩家存档按版本隔离,发布新版=开新档) */
export const WorksBundleEnvelopeSchema = z.object({
  version: z.number().int(),
  bundle: PlayBundleResponse,
});
export type WorksBundleEnvelope = z.infer<typeof WorksBundleEnvelopeSchema>;

/**
 * 作品包文件清单(ADR-049):移动端按清单下载并逐个校验,可按文件断点续传。
 * entitlement 为权益协议预留位:本期恒为 full;接入付费后未获权益返回 trial,服务端只下发试玩段。
 */
export const WorkEntitlementSchema = z.object({
  mode: z.enum(["full", "trial"]),
});
export type WorkEntitlement = z.infer<typeof WorkEntitlementSchema>;

export const WorkManifestFileSchema = z.object({
  /** 存储 key;bundle 里对应 /api/files/{key} */
  key: z.string(),
  url: z.string(),
  /** 旧版本发布时未登记清单则为 null(客户端跳过校验) */
  size: z.number().int().nonnegative().nullable(),
  sha256: z.string().nullable(),
});
export const WorkManifestSchema = z.object({
  version: z.number().int(),
  title: z.string(),
  totalBytes: z.number().int().nonnegative(),
  files: z.array(WorkManifestFileSchema),
  entitlement: WorkEntitlementSchema,
});
export type WorkManifest = z.infer<typeof WorkManifestSchema>;

export const worksManifestEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/works/{id}/versions/{version}/manifest",
  summary: "作品包文件清单(移动端下载校验;version=latest 取最新;含权益协议预留位)",
  tag: "消费端",
  auth: false,
  response: WorkManifestSchema,
});

export const worksBundleEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/works/{id}/versions/{version}/bundle",
  summary: "播放数据(发布快照,不可变;version=latest 取最新)",
  tag: "消费端",
  auth: false,
  params: { id: z.uuid(), version: z.string() },
  response: WorksBundleEnvelopeSchema,
  successStatus: 200,
  extraErrors: { 404: "作品不存在/未发布/版本不存在" },
});

/** 「我要改编」响应:复制产出的新项目(回执即跳转目标) */
export const WorksRemixResponseSchema = z.object({ projectId: z.uuid() });
export type WorksRemixResponse = z.infer<typeof WorksRemixResponseSchema>;

export const RemixInputSchema = z.object({ sourceVersion: z.number().int().min(1).max(2147483647) });

export const worksRemixEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/works/{id}/remix",
  summary: "我要改编:复制公开作品到调用者作品库(内容表+资产行共享引用)",
  tag: "消费端",
  auth: true,
  params: { id: z.uuid() },
  body: RemixInputSchema,
  response: WorksRemixResponseSchema,
  successStatus: 201,
  extraErrors: {
    403: "未开放改编/需创作者身份",
    404: "作品不存在或未公开",
  },
});

// ---------- 游玩埋点(ADR-062) ----------

export const PlayEventTypeSchema = z.enum(PLAY_EVENT_TYPE_VALUES);
export type PlayEventType = z.infer<typeof PlayEventTypeSchema>;

/** 单条事件:类型 + 可选参数(分镜 / 选项 / 结局 id)+ 可选时长 */
export const PlayEventSchema = z.object({
  type: PlayEventTypeSchema,
  key: z.string().max(80).optional(),
  ms: z.number().int().min(0).max(3_600_000).optional(),
  /** 当时显示的内容语言(ADR-074 第 5 期);作品只有原文或宿主自己记的事件(首屏加载)不带 */
  lang: LangCode.max(35).optional(),
});
export type PlayEvent = z.infer<typeof PlayEventSchema>;

/** 每次上报至多 PLAY_EVENT_BATCH_MAX 条;session 是播放页本次打开时随机生成的 id */
export const PLAY_EVENT_BATCH_MAX = 20;
export const PlayEventBatchSchema = z.object({
  version: z.number().int().min(1).max(2147483647),
  session: z.string().regex(/^[A-Za-z0-9_-]{8,40}$/),
  platform: z.enum(PLAY_PLATFORM_VALUES),
  events: z.array(PlayEventSchema).min(1).max(PLAY_EVENT_BATCH_MAX),
});
export type PlayEventBatch = z.infer<typeof PlayEventBatchSchema>;

export const worksPlayEventsEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/works/{id}/events",
  summary: "游玩埋点上报(匿名;不属于已发布作品或版本的事件静默丢弃;按来源限频)",
  tag: "消费端",
  auth: false,
  params: { id: z.uuid() },
  body: PlayEventBatchSchema,
  successStatus: 204,
  extraErrors: { 413: "请求体过大", 429: "上报过于频繁" },
});

/**
 * 新手示例作品(ADR-093):管理员从公开、开放改编的作品里选一部,第一次进「我的作品」的人看得到。
 * 点「打开看看」就复制成自己的一份,已经有一份时直接打开那一份。
 */
export const SampleWorkSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  synopsis: z.string().nullable(),
  coverUrl: z.string().nullable(),
  /** 我名下的那一份;还没打开过为空 */
  copyId: z.uuid().nullable(),
});
export type SampleWork = z.infer<typeof SampleWorkSchema>;
/** 没有选,或者选的那部现在不能复制(下架、不公开、关了改编)时 work 为空 */
export const SampleWorkViewSchema = z.object({ work: SampleWorkSchema.nullable() });
export type SampleWorkView = z.infer<typeof SampleWorkViewSchema>;
/** 管理端看到的:选了哪部;usable = 新手现在看不看得到 */
export const AdminSampleWorkSchema = z.object({ work: z.object({ id: z.uuid(), title: z.string(), author: z.string(), usable: z.boolean() }).nullable() });
export type AdminSampleWork = z.infer<typeof AdminSampleWorkSchema>;
export const AdminSampleWorkInputSchema = z.object({ projectId: z.uuid().nullable() });

const sampleEndpoints: EndpointDef[] = [
  defineEndpoint({
    method: "GET", path: "/api/creator/sample", summary: "新手示例作品;没有时 work 为空", tag: "创作端", auth: true,
    response: SampleWorkViewSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "POST", path: "/api/creator/sample/open", summary: "打开示例作品:还没有自己的一份就复制一份", tag: "创作端", auth: true,
    response: WorksRemixResponseSchema, successStatus: 200, extraErrors: { 404: "现在没有示例作品" },
  }),
  defineEndpoint({
    method: "GET", path: "/api/admin/sample", summary: "现在选的新手示例作品", tag: "管理端", auth: true,
    response: AdminSampleWorkSchema, successStatus: 200,
  }),
  defineEndpoint({
    method: "PUT", path: "/api/admin/sample", summary: "换新手示例作品;projectId 为空 = 不放示例", tag: "管理端", auth: true,
    body: AdminSampleWorkInputSchema, response: AdminSampleWorkSchema, successStatus: 200, extraErrors: { 409: "这部作品没有公开,或者没有开放改编" },
  }),
];

export const worksEndpoints: EndpointDef[] = [
  worksListEndpoint,
  worksDetailEndpoint,
  worksBundleEndpoint,
  worksManifestEndpoint,
  worksRemixEndpoint,
  worksPlayEventsEndpoint,
  ...sampleEndpoints,
];

