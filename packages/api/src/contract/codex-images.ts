/**
 * 设定图契约(ADR-098):人物的定妆照和其他角度、场景的定场图、物品的本体图。
 * 出一张、补几个角度、一次给很多人定长相是同一个接口(CodexGenerate);先出好的那张自动用上,换哪张当场生效。
 */
import { z } from "zod";
import { CodexImagePrompt, EntityId, ModelKey } from "@actiwave/dsl";
import { defineEndpoint } from "./common";
import { AssetStatusSchema } from "./assets";

const Slot = z.string().min(1).max(32);

/** 出过的一张:图组里的一张带 variant(文件槽位) */
export const CodexCandidateSchema = z.object({
  assetId: z.string(),
  variant: z.string().nullable(),
  status: AssetStatusSchema,
  url: z.string().nullable(),
  error: z.string().nullable(),
  /** 在创作者自己的电脑上出的(我的 Codex) */
  local: z.boolean().optional(),
});
export type CodexCandidate = z.infer<typeof CodexCandidateSchema>;

export const CodexRoundSchema = z.object({ round: z.string(), createdAt: z.string(), candidates: z.array(CodexCandidateSchema) });
export type CodexRound = z.infer<typeof CodexRoundSchema>;

export const CodexSlotImagesSchema = z.object({
  /** anchor = 定妆照,其余是 visual.slots 里的格子 */
  slot: z.string(),
  /** 跟随档案时发出去的提示词(按现在的档案、画风和后台模板拼) */
  followText: z.string(),
  /** followText 的指纹:AI 写的提示词记着写的时候的那个,对不上就是档案已改 */
  basis: z.string(),
  /** 改过的提示词;跟随档案时为 null */
  prompt: CodexImagePrompt.nullable(),
  modelKey: z.string().nullable(),
  /** 一轮出几张 */
  count: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  /** 提示词字数上限(按会用的出图模型) */
  promptMax: z.number().int(),
  /** 出过的各轮(新→旧) */
  rounds: z.array(CodexRoundSchema),
});
export type CodexSlotImages = z.infer<typeof CodexSlotImagesSchema>;

/** 照着这张图画的分镜:哪一格的图、哪一镜、几拍 */
export const CodexImageUseSchema = z.object({ slot: z.string(), shotId: z.string(), title: z.string().nullable(), beats: z.number().int(), firstBeatId: z.string() });
export type CodexImageUse = z.infer<typeof CodexImageUseSchema>;

export const CodexImagesSchema = z.object({
  revision: z.number().int(),
  slots: z.array(CodexSlotImagesSchema),
  /** 首帧或视频会带上它的图当参考的拍,按格子和分镜合计 */
  uses: z.array(CodexImageUseSchema),
});
export type CodexImages = z.infer<typeof CodexImagesSchema>;

export const codexImagesEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/codex/{slug}/images",
  summary: "一个设定条目的各张图:出图设置、出过的各轮候选,以及哪些分镜照着它画",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: EntityId },
  response: CodexImagesSchema,
  successStatus: 200,
  extraErrors: { 404: "作品或实体卡不存在(或不属于你)" },
});

/** 一批最多几格(一格一轮) */
export const CODEX_BATCH_MAX = 200;

export const CodexGenerateSchema = z.object({
  /** 同一个键重发返回首次的结果 */
  idempotencyKey: z.string().min(8).max(64),
  items: z.array(z.object({ entity: EntityId, slot: Slot }).strict()).min(1).max(CODEX_BATCH_MAX),
  /** true = 只要汇总(哪些能出、约多少点),不受理 */
  preview: z.boolean().optional(),
  /** 这一批统一用的出图模型、每格出几张;不给 = 按各格自己的设置 */
  modelKey: ModelKey.optional(),
  count: z.number().int().min(1).max(4).optional(),
  /** 指定从哪种额度池扣(ADR-085);不给 = 按挑池顺序自动挑 */
  poolTypeId: z.string().uuid().optional(),
}).strict();
export type CodexGenerateInput = z.infer<typeof CodexGenerateSchema>;

export const CodexGenerateItemSchema = z.object({
  entity: z.string(),
  name: z.string(),
  slot: z.string(),
  /** 出不了的原因;能出时没有 */
  problem: z.string().optional(),
  /** 几张图 */
  amount: z.number().int(),
  estimateListMpt: z.number().int().nullable(),
  estimateMpt: z.number().int().nullable(),
  pool: z.object({ id: z.string().uuid(), name: z.string() }).nullable().optional(),
  local: z.boolean().optional(),
  model: z.string().optional(),
});
export type CodexGenerateItem = z.infer<typeof CodexGenerateItemSchema>;

export const CodexGenerateResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("summary"),
    items: z.array(CodexGenerateItemSchema),
    totalMpt: z.number().int(),
    totalListMpt: z.number().int(),
    /** 能用的额度池加起来还差多少点(> 0 时整批不受理) */
    shortMpt: z.number().int(),
    pools: z.array(z.object({ id: z.string().uuid(), name: z.string(), balanceMpt: z.number().int(), chargeMpt: z.number().int() })),
    options: z.array(z.object({ id: z.string().uuid(), name: z.string(), balanceMpt: z.number().int(), discountPermille: z.number().int() })),
    /** 在创作者自己电脑上出的那几张;没有时为 null */
    local: z.object({ amount: z.number().int(), device: z.string().nullable(), online: z.boolean() }).nullable(),
  }),
  z.object({
    status: z.literal("accepted"),
    replayed: z.boolean(),
    assetIds: z.array(z.string()),
    /** 出不了、这次跳过的 */
    skipped: z.array(z.object({ entity: z.string(), slot: z.string(), reason: z.string() })),
  }),
]);
export type CodexGenerateResult = z.infer<typeof CodexGenerateResultSchema>;

export const codexGenerateEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/codex/images",
  summary: "给设定条目出图:出一轮、补几个角度、一次给多个人物定长相;先要汇总(preview),再整批受理",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid() },
  body: CodexGenerateSchema,
  response: CodexGenerateResultSchema,
  successStatus: 200,
  extraErrors: { 400: "条目或格子不存在、重复,或者都出不了", 403: "个人额度不足(整批未受理)", 503: "生成服务不可用(整批未受理)" },
});

/** AI 写画面提示词:读档案和画风,写好直接存到这一格(停止用 /prompt-writes/{writeId}/cancel) */
export const CodexPromptWriteSchema = z.object({
  writeId: z.uuid(),
  slot: Slot,
  /** write = 按档案写(或重写);polish = 在自己写的那段上润色 */
  mode: z.enum(["write", "polish"]),
}).strict();
export type CodexPromptWriteInput = z.infer<typeof CodexPromptWriteSchema>;

export const CodexPromptWriteResultSchema = z.object({
  status: z.enum(["applied", "conflict", "cancelled"]),
  text: z.string().optional(),
  revision: z.number().int().optional(),
});
export type CodexPromptWriteResult = z.infer<typeof CodexPromptWriteResultSchema>;

export const codexPromptWriteEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/codex/{slug}/prompt-write",
  summary: "AI 写设定图的画面提示词:写好后由服务端存到这一格",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), slug: EntityId },
  body: CodexPromptWriteSchema,
  response: CodexPromptWriteResultSchema,
  successStatus: 200,
  extraErrors: { 400: "没有自己写的内容可润色", 404: "作品或实体卡不存在(或不属于你)" },
});

export const codexImageEndpoints = [codexImagesEndpoint, codexGenerateEndpoint, codexPromptWriteEndpoint] as const;
