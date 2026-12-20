/**
 * 接入我的 Codex(ADR-092):创作者把自己电脑上的 OpenAI Codex 接进来,给自己的作品写文字、出图,不扣点数。
 * 创作端 /api/creator/codex-link/*(状态、生成连接口令和那段话、断开、设置);
 * 本机连接器 /api/codex-link/*(用口令换电脑凭证、心跳、长轮询领任务、交结果、下载连接器安装包),
 * 连接器的接口不走登录,凭电脑凭证(Authorization: Bearer cxl_…)。
 */
import { z } from "zod";
import { defineEndpoint } from "./common";

export const CODEX_LINK_OS = ["darwin", "win32", "linux"] as const;
export const CODEX_LINK_JOB_KIND = ["text", "image", "step"] as const;
/** 任务失败的类别:offline 电脑没连上 / timeout 超时 / codex Codex 报错(含额度用完)/ rejected 结果不合格 / cancelled 取消 / unsupported 这台电脑做不了 */
export const CODEX_LINK_ERROR_CODES = ["offline", "timeout", "codex", "quota", "rejected", "cancelled", "unsupported"] as const;
export type CodexLinkErrorCode = (typeof CODEX_LINK_ERROR_CODES)[number];

/** 电脑上的一个 Codex 模型(model/list 读到的) */
export const CodexLinkModelSchema = z.object({
  id: z.string().min(1).max(100),
  displayName: z.string().max(100),
  efforts: z.array(z.string().max(30)).max(20),
  defaultEffort: z.string().max(30).nullable(),
  isDefault: z.boolean(),
});
export type CodexLinkModel = z.infer<typeof CodexLinkModelSchema>;

export const CodexLinkPrefsSchema = z.object({
  /** 创作时默认使用我的 Codex(写文字和出图) */
  createOn: z.boolean(),
  createModel: z.string().nullable(),
  createEffort: z.string().nullable(),
  /** 小秘书默认使用我的 Codex */
  assistantOn: z.boolean(),
  assistantModel: z.string().nullable(),
  assistantEffort: z.string().nullable(),
});
export type CodexLinkPrefs = z.infer<typeof CodexLinkPrefsSchema>;
export const CodexLinkPrefsPatchSchema = z
  .object({
    createOn: z.boolean(),
    createModel: z.string().trim().min(1).max(100).nullable(),
    createEffort: z.string().trim().min(1).max(30).nullable(),
    assistantOn: z.boolean(),
    assistantModel: z.string().trim().min(1).max(100).nullable(),
    assistantEffort: z.string().trim().min(1).max(30).nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "至少改一项");
export type CodexLinkPrefsPatch = z.infer<typeof CodexLinkPrefsPatchSchema>;

export const CodexLinkDeviceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  os: z.string(),
  arch: z.string(),
  codexVersion: z.string(),
  linkVersion: z.string(),
  /** ChatGPT 套餐类型;free 不能出图 */
  planType: z.string().nullable(),
  models: z.array(CodexLinkModelSchema),
  /** 最近 90 秒内有心跳 */
  online: z.boolean(),
  connectedAt: z.string(),
  lastSeenAt: z.string(),
  /** 连接器版本低于最低要求,收不到任务,要重新连接一次 */
  outdated: z.boolean(),
  /** 这台电脑的 Codex 有全局说明(AGENTS.md)时它的大小(字节):会影响生成结果,页面上提示;没有为 null */
  agentsMdBytes: z.number().int().nullable(),
});
export type CodexLinkDevice = z.infer<typeof CodexLinkDeviceSchema>;

export const CodexLinkStatusSchema = z.object({
  /** 所在套餐开了「自带模型」功能 */
  allowed: z.boolean(),
  device: CodexLinkDeviceSchema.nullable(),
  prefs: CodexLinkPrefsSchema,
  /** 推荐的模型和思考强度(设置里留空时用它;不在这台电脑的模型列表里时用 Codex 自己的默认模型) */
  recommended: z.object({
    create: z.object({ model: z.string(), effort: z.string() }),
    assistant: z.object({ model: z.string(), effort: z.string() }),
  }),
  link: z.object({ version: z.string(), minVersion: z.string() }),
});
export type CodexLinkStatus = z.infer<typeof CodexLinkStatusSchema>;

/** 生成连接口令:返回给创作者复制进自己 Codex 的那段话(口令 10 分钟内有效、只能用一次) */
export const CodexLinkConnectSchema = z.object({
  expiresAt: z.string(),
  command: z.string(),
  paragraph: z.string(),
});
export type CodexLinkConnect = z.infer<typeof CodexLinkConnectSchema>;

// ---------- 本机连接器 ----------

/** 连接器每次报给平台的电脑情况 */
const ReportSchema = z.object({
  codexVersion: z.string().trim().max(100),
  linkVersion: z.string().trim().regex(/^\d+\.\d+\.\d+$/),
  planType: z.string().trim().max(40).nullable(),
  models: z.array(CodexLinkModelSchema).max(50),
  /** Codex 的全局说明(~/.codex/AGENTS.md 或 AGENTS.override.md)有多大,没有为 null;只报大小,不传内容 */
  agentsMdBytes: z.number().int().min(0).max(100_000_000).nullable().optional(),
});
export const CodexLinkRedeemSchema = ReportSchema.extend({
  token: z.string().trim().min(10).max(200),
  device: z.object({
    name: z.string().trim().min(1).max(100),
    os: z.enum(CODEX_LINK_OS),
    arch: z.string().trim().max(20),
  }),
});
export type CodexLinkRedeemInput = z.infer<typeof CodexLinkRedeemSchema>;

/** 平台给连接器的设置(兑换时给一次,心跳每次都带最新的) */
export const CodexLinkSettingsSchema = z.object({
  textLanes: z.number().int(),
  imageLanes: z.number().int(),
  heartbeatSec: z.number().int(),
  /** 长轮询最长挂多久(秒) */
  pollSec: z.number().int(),
  minVersion: z.string(),
  latestVersion: z.string(),
  /** 最新版安装包的 sha256(平台上有这个包时才有):连接器自动更新时下载 /api/codex-link/pkg/codex-link-<latestVersion>.tgz 并核对它 */
  latestSha256: z.string().nullable(),
});
export type CodexLinkSettings = z.infer<typeof CodexLinkSettingsSchema>;
export const CodexLinkRedeemResultSchema = z.object({
  deviceId: z.string().uuid(),
  /** 电脑凭证:只在这里出现一次,连接器存在本机(只有本人可读的文件里) */
  deviceToken: z.string(),
  userName: z.string(),
  settings: CodexLinkSettingsSchema,
});
export type CodexLinkRedeemResult = z.infer<typeof CodexLinkRedeemResultSchema>;

export const CodexLinkHeartbeatSchema = ReportSchema.partial().extend({
  /** 正在跑的任务 */
  running: z.array(z.string().uuid()).max(20).default([]),
});
export type CodexLinkHeartbeatInput = z.input<typeof CodexLinkHeartbeatSchema>;
export const CodexLinkHeartbeatResultSchema = z.object({
  /** 平台已经不要了的任务(取消、超时),连接器停掉它们 */
  cancel: z.array(z.string().uuid()),
  settings: CodexLinkSettingsSchema,
});
export type CodexLinkHeartbeatResult = z.infer<typeof CodexLinkHeartbeatResultSchema>;

export const CodexLinkNextSchema = z.object({
  /** 每种任务现在还能接几个 */
  free: z.object({
    text: z.number().int().min(0).max(8),
    image: z.number().int().min(0).max(4),
    step: z.number().int().min(0).max(8),
  }),
});
export type CodexLinkNextInput = z.infer<typeof CodexLinkNextSchema>;

/** 文字任务(小秘书的一步也是这个形状):instructions 换掉 Codex 的系统提示,input 是正文,outputSchema 约束输出 */
export const CodexLinkTextPayloadSchema = z.object({
  instructions: z.string(),
  input: z.string(),
  outputSchema: z.record(z.string(), z.unknown()).nullable(),
});
export type CodexLinkTextPayload = z.infer<typeof CodexLinkTextPayloadSchema>;
/**
 * 出图任务交给连接器的内容(第三期):提示词、想要的尺寸(Codex 只认比例,按它说),参考图几张。
 * 参考图凭电脑凭证从 GET /api/codex-link/jobs/:id/refs/:n 取(n 从 0 起),图做好了 POST 到 /api/codex-link/jobs/:id/image。
 */
export const CodexLinkImagePayloadSchema = z.object({
  prompt: z.string(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  refs: z.number().int().min(0),
});
export type CodexLinkImagePayload = z.infer<typeof CodexLinkImagePayloadSchema>;
export const CodexLinkJobSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(CODEX_LINK_JOB_KIND),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  payload: z.union([CodexLinkTextPayloadSchema, CodexLinkImagePayloadSchema]),
  deadlineAt: z.string(),
});
export type CodexLinkJob = z.infer<typeof CodexLinkJobSchema>;
export const CodexLinkNextResultSchema = z.object({ job: CodexLinkJobSchema.nullable() });
export type CodexLinkNextResult = z.infer<typeof CodexLinkNextResultSchema>;

export const CodexLinkUsageSchema = z.object({
  inputTokens: z.number().int().min(0),
  cachedInputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  reasoningTokens: z.number().int().min(0),
});
export const CodexLinkResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    text: z.string().max(200_000),
    model: z.string().max(100),
    effort: z.string().max(30).nullable(),
    usage: CodexLinkUsageSchema.nullable(),
    ms: z.number().int().min(0),
  }),
  z.object({
    ok: z.literal(false),
    code: z.enum(CODEX_LINK_ERROR_CODES),
    message: z.string().max(2000),
  }),
]);
export type CodexLinkResultInput = z.infer<typeof CodexLinkResultSchema>;

/** 自带模型页右侧:本月交给电脑的任务统计和最近的任务 */
export const CodexLinkActivitySchema = z.object({
  month: z.object({
    text: z.number().int(),
    textAvgMs: z.number().int().nullable(),
    image: z.number().int(),
    imageAvgMs: z.number().int().nullable(),
    failed: z.number().int(),
    /** 没成功的按原因分(offline / timeout / quota / codex …) */
    failedBy: z.record(z.string(), z.number().int()),
  }),
  recent: z.array(z.object({
    id: z.string().uuid(),
    kind: z.enum(CODEX_LINK_JOB_KIND),
    skill: z.string(),
    project: z.object({ id: z.string().uuid(), title: z.string() }).nullable(),
    status: z.enum(["queued", "running", "done", "failed", "cancelled", "expired"]),
    errorCode: z.string().nullable(),
    ms: z.number().int().nullable(),
    createdAt: z.string(),
  })),
});
export type CodexLinkActivity = z.infer<typeof CodexLinkActivitySchema>;

/** 「我的 Codex」失败时可以改用的平台模型(这个技能现在默认的),和按常见用量估的点数(千分之一点) */
export const CodexLinkFallbackQuerySchema = z.object({ skill: z.string().min(1).max(80) });
export const CodexLinkFallbackSchema = z.object({
  model: z.object({ name: z.string(), estimateMpt: z.number().int().nullable(), estimateListMpt: z.number().int().nullable() }).nullable(),
});
export type CodexLinkFallback = z.infer<typeof CodexLinkFallbackSchema>;

const tag = "接入我的 Codex";
const ok = z.object({ ok: z.literal(true) });
export const codexLinkEndpoints = [
  defineEndpoint({ method: "GET", path: "/api/creator/codex-link/status", summary: "自带模型:能不能用、连着的电脑、设置", tag, auth: true, response: CodexLinkStatusSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/creator/codex-link/connect", summary: "生成连接口令和复制给 Codex 的那段话(10 分钟内有效、只能用一次)", tag, auth: true, response: CodexLinkConnectSchema, successStatus: 201 }),
  defineEndpoint({ method: "DELETE", path: "/api/creator/codex-link/device", summary: "断开连着的电脑(凭证立即失效,排队的任务取消)", tag, auth: true, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/creator/codex-link/activity", summary: "自带模型:本月交给电脑的任务统计和最近的任务", tag, auth: true, response: CodexLinkActivitySchema, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/creator/codex-link/fallback", summary: "「我的 Codex」失败时可改用的平台模型和预估点数", tag, auth: true, query: CodexLinkFallbackQuerySchema, response: CodexLinkFallbackSchema, successStatus: 200 }),
  defineEndpoint({ method: "PUT", path: "/api/creator/codex-link/prefs", summary: "改「自带模型」设置", tag, auth: true, body: CodexLinkPrefsPatchSchema, response: CodexLinkPrefsSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/codex-link/redeem", summary: "连接器:用连接口令换这台电脑的凭证", tag, auth: false, body: CodexLinkRedeemSchema, response: CodexLinkRedeemResultSchema, successStatus: 201 }),
  defineEndpoint({ method: "POST", path: "/api/codex-link/heartbeat", summary: "连接器:心跳(报电脑情况、正在跑的任务,拿要取消的任务)", tag, auth: false, body: CodexLinkHeartbeatSchema, response: CodexLinkHeartbeatResultSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/codex-link/jobs/next", summary: "连接器:长轮询领一个任务(最多挂 25 秒)", tag, auth: false, body: CodexLinkNextSchema, response: CodexLinkNextResultSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/codex-link/jobs/{id}/result", summary: "连接器:交任务结果", tag, auth: false, params: { id: z.uuid() }, body: CodexLinkResultSchema, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/codex-link/jobs/{id}/refs/{n}", summary: "连接器:取出图任务的第 n 张参考图(从 0 起,图片本身)", tag, auth: false, params: { id: z.uuid(), n: z.coerce.number().int().min(0).max(8) }, response: z.unknown(), successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/codex-link/jobs/{id}/image", summary: "连接器:交回出图结果(请求体是图片本身,模型、思考强度和用时在请求头)", tag, auth: false, params: { id: z.uuid() }, body: z.unknown(), response: ok, successStatus: 200 }),
  defineEndpoint({ method: "DELETE", path: "/api/codex-link/device", summary: "连接器:卸载时注销这台电脑", tag, auth: false, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/codex-link/pkg/{file}", summary: "连接器安装包(npm tarball)", tag, auth: false, params: { file: z.string() }, response: z.unknown(), successStatus: 200 }),
] as const;
