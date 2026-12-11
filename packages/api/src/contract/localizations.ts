import { z } from "zod";
import { LOCALIZATION_ORIGIN_VALUES } from "@actiwave/db/enums";
import { LangCode, ProjectLanguages, UNIT_FORM_VALUES, UNIT_GROUP_KIND_VALUES } from "@actiwave/dsl";
import { defineEndpoint, type EndpointDef } from "./common";

/**
 * 作品内容多语言(ADR-074):某种语言的译文读写。
 * 条目按 dsl localizationUnits 登记(原文一份,译文按条目位置 key 存);素材的语言版本 key = asset/<原资产 id>。
 * 结构、变量、存档不分语言;发布时把每种对玩家开放的语言做成发布包上的一层叠加。
 */

export const TranslationStatusSchema = z.enum(["done", "stale", "missing"]);
export const TranslationIssueSchema = z.object({ code: z.enum(["empty", "too_long", "mentions"]), message: z.string() });

/**
 * 一句译文的配音(ADR-074 第 4 期):生成后就记在译文上;matches = 生成时的译文与当前译文一致(不一致不播)。
 * pending 生成中;ready 可以播;failed 生成失败
 */
export const LocalizationVoiceStateSchema = z.object({
  assetId: z.uuid(),
  status: z.enum(["pending", "ready", "failed"]),
  matches: z.boolean(),
  url: z.string().nullable(),
  ms: z.number().int().nonnegative().optional(),
  error: z.string().optional(),
});
export type LocalizationVoiceState = z.infer<typeof LocalizationVoiceStateSchema>;

export const LocalizationUnitViewSchema = z.object({
  key: z.string(),
  /** 当前原文 */
  source: z.string(),
  form: z.enum(UNIT_FORM_VALUES),
  max: z.number().int().positive().optional(),
  group: z.object({ kind: z.enum(UNIT_GROUP_KIND_VALUES), id: z.string().optional() }),
  label: z.string(),
  speaker: z.string().optional(),
  /** 译文;没有为 null */
  value: z.string().nullable(),
  /** done 已译;stale 原文改过(译文仍会显示);missing 没译 */
  status: TranslationStatusSchema,
  /** 译文来自上一级语言(如 en-US 沿用 en 的) */
  from: LangCode.optional(),
  /** 原文已改时:翻译那会儿的原文(翻译页做前后对比) */
  was: z.string().optional(),
  origin: z.enum(LOCALIZATION_ORIGIN_VALUES).optional(),
  reviewed: z.boolean().optional(),
  issues: z.array(TranslationIssueSchema).optional(),
  /** 对白、回响、评语:说话人在音色表里的位置(实体 id 或 narrator);临时说话人没有音色,为 null */
  who: z.string().nullable().optional(),
  /** 对白、回响、评语:这句译文的配音;没生成过没有 */
  voice: LocalizationVoiceStateSchema.optional(),
});
export type LocalizationUnitView = z.infer<typeof LocalizationUnitViewSchema>;

/**
 * 这种语言的音色表里的一行(ADR-074 第 4 期):有台词的人物与旁白。
 * who = 实体 id 或 narrator(条目位置 voice/<who>);sourceVoice = 原文用的音色,做参考
 */
export const LocalizationSpeakerSchema = z.object({
  who: z.string(),
  name: z.string(),
  sourceVoice: z.string().nullable(),
  /** 这个人有几句台词(对白、回响、评语) */
  lines: z.number().int().nonnegative(),
});
export type LocalizationSpeaker = z.infer<typeof LocalizationSpeakerSchema>;

/** 素材的语言版本:原资产在这种语言里换成哪个资产;speech = 这个版本带说话声(跟随配音设置) */
export const LocalizationMediaSchema = z.object({ assetId: z.uuid(), variantAssetId: z.uuid(), speech: z.boolean() });
export type LocalizationMedia = z.infer<typeof LocalizationMediaSchema>;

export const LocalizationCountsSchema = z.object({
  total: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  stale: z.number().int().nonnegative(),
  missing: z.number().int().nonnegative(),
});
export type LocalizationCounts = z.infer<typeof LocalizationCountsSchema>;

/** 原文已删:条目没了、也没被别的条目认领的旧译文,翻译页可一键清理 */
export const LocalizationOrphanSchema = z.object({ key: z.string(), value: z.string(), source: z.string().nullable() });
export type LocalizationOrphan = z.infer<typeof LocalizationOrphanSchema>;

/** 玩家会看到、听到的素材(草稿试玩包里用到的资产),翻译页的「素材」一节据此提醒挂语言版本 */
export const PlayerAssetSchema = z.object({
  assetId: z.uuid(),
  kind: z.enum(["image", "video", "audio"]),
  name: z.string(),
  /** 预览地址(图组取首张) */
  url: z.string().nullable(),
  /** 用在哪(封面、标题图、某一幕、设定集某条) */
  where: z.array(z.string()),
});
export type PlayerAsset = z.infer<typeof PlayerAssetSchema>;

export const LocalizationViewSchema = z.object({
  lang: LangCode,
  languages: ProjectLanguages,
  units: z.array(LocalizationUnitViewSchema),
  media: z.array(LocalizationMediaSchema),
  counts: LocalizationCountsSchema,
  orphans: z.array(LocalizationOrphanSchema),
  /** 玩家会看到、听到的素材;草稿还组装不出试玩包时为 null */
  assets: z.array(PlayerAssetSchema).nullable(),
  /** 有台词的人物与旁白(音色表的行) */
  speakers: z.array(LocalizationSpeakerSchema),
  /** 这种语言的音色表:who → 音色 id(minimax:<voice_id>);上一级语言的也算(en-US 沿用 en) */
  voices: z.record(z.string(), z.string()),
  /** 已生成好、还没收进作品的配音条数;翻译页看到大于 0 就调 voices/settle */
  unsettled: z.number().int().nonnegative(),
});
export type LocalizationView = z.infer<typeof LocalizationViewSchema>;

export const LocalizationEntrySchema = z.object({
  /** 条目位置(dsl l10nKey);素材写 asset/<原资产 id>;音色写 voice/<实体 id 或 narrator> */
  key: z.string().min(1).max(300),
  /** 文字条目是译文,素材条目是语言版本资产 id,音色条目是音色 id;null 或空串 = 删掉这条 */
  value: z.string().max(6000).nullable(),
  /** 素材条目:这个版本带说话声 */
  speech: z.boolean().optional(),
  /** 缺省 human;AI 翻译写 ai */
  origin: z.enum(LOCALIZATION_ORIGIN_VALUES).optional(),
  reviewed: z.boolean().optional(),
  /** 这句译文是照哪句原文译的;缺省当前原文。导入外部译文时带上文件里的原文,原文对不上就标「原文已改」 */
  source: z.string().max(6000).optional(),
});
export type LocalizationEntry = z.infer<typeof LocalizationEntrySchema>;

export const LocalizationSaveSchema = z.object({ entries: z.array(LocalizationEntrySchema).min(1).max(2000) });
export type LocalizationSaveInput = z.infer<typeof LocalizationSaveSchema>;

export const LocalizationSaveResultSchema = z.object({
  saved: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  counts: LocalizationCountsSchema,
  /** 存下了但有问题的译文(超长、@ 引用对不上),翻译页标出来 */
  issues: z.array(TranslationIssueSchema.extend({ key: z.string() })),
});
export type LocalizationSaveResult = z.infer<typeof LocalizationSaveResultSchema>;

export const localizationGetEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/creator/projects/{id}/localizations/{lang}",
  summary: "某种语言的全部可译条目、译文与素材语言版本",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), lang: LangCode },
  response: LocalizationViewSchema,
  extraErrors: { 400: "这种语言没有加进作品", 404: "作品不存在(或不属于你)" },
});

export const localizationSaveEndpoint = defineEndpoint({
  method: "PUT",
  path: "/api/creator/projects/{id}/localizations/{lang}",
  summary: "写入或删掉某种语言的译文与素材语言版本(按条目合并,没列出的不动)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), lang: LangCode },
  body: LocalizationSaveSchema,
  response: LocalizationSaveResultSchema,
  successStatus: 200,
  extraErrors: { 400: "条目不存在、素材不合格或这种语言没有加进作品", 404: "作品不存在(或不属于你)" },
});

/**
 * AI 翻译一批(ADR-074 第 2 期):先译名字(作品名、设定集名字与别称、临时说话人)做词表,再按批译正文。
 * 一次请求只译一批并存下(AI 写的译文 origin=ai、未确认);创作端反复调用,remaining 为 0 时译完。
 * 人写的或人确认过的译文不动;AI 译的、原文后来改过的会重译。
 */
export const LocalizationAiResultSchema = z.object({
  /** names 这一批是名字;text 是正文;done 已经没有要译的了 */
  phase: z.enum(["names", "text", "done"]),
  /** 这一批存下了几条 */
  translated: z.number().int().nonnegative(),
  /** 还有几条要 AI 译 */
  remaining: z.number().int().nonnegative(),
  counts: LocalizationCountsSchema,
  /** 这一批里存下了但有问题的译文(超长、@ 引用对不上) */
  issues: z.array(TranslationIssueSchema.extend({ key: z.string() })),
});
export type LocalizationAiResult = z.infer<typeof LocalizationAiResultSchema>;

export const LocalizationAiRequestSchema = z.object({
  /** 只译(重译)这几条,不管有没有译过;缺省 = 下一批没译的 */
  keys: z.array(z.string().min(1).max(300)).min(1).max(40).optional(),
});
export type LocalizationAiRequest = z.infer<typeof LocalizationAiRequestSchema>;

export const localizationAiEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/localizations/{lang}/ai",
  summary: "AI 翻译下一批还没译的条目并存下(反复调用直到 remaining 为 0)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), lang: LangCode },
  body: LocalizationAiRequestSchema,
  response: LocalizationAiResultSchema,
  successStatus: 200,
  extraErrors: {
    400: "这种语言没有加进作品",
    404: "作品不存在(或不属于你)",
    409: "这部作品的这种语言正在翻译",
    429: "生成并发已满或额度用完",
    502: "模型没有给出可用的译文",
    503: "管理员尚未给翻译配置模型",
  },
});

export const LocalizationVoiceRequestSchema = z.object({
  /** 要配音的句子(对白、回响、评语的条目位置);译文须已存下,说话人须在这种语言的音色表里有音色 */
  keys: z.array(z.string().min(1).max(300)).min(1).max(100),
});
export type LocalizationVoiceRequest = z.infer<typeof LocalizationVoiceRequestSchema>;

export const LocalizationVoiceResultSchema = z.object({
  accepted: z.array(z.object({ key: z.string(), assetId: z.uuid() })),
});
export type LocalizationVoiceResult = z.infer<typeof LocalizationVoiceResultSchema>;

/**
 * 按句生成译文配音(ADR-074 第 4 期,同 ADR-058 的计费与路由):每句一个音频任务,整批同一事务受理,
 * 受理后配音立刻记在译文上(生成中);有一句不合格整批不受理并列出。
 */
export const localizationVoicesEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/localizations/{lang}/voices",
  summary: "按句生成某种语言的译文配音(整批受理)",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), lang: LangCode },
  body: LocalizationVoiceRequestSchema,
  response: LocalizationVoiceResultSchema,
  successStatus: 200,
  extraErrors: { 400: "句子没有译文、说话人没设这种语言的音色或这种语言没有加进作品", 404: "作品不存在(或不属于你)", 429: "额度用完", 503: "生成服务暂时不可用" },
});

export const LocalizationVoiceSettleResultSchema = z.object({ adopted: z.number().int().nonnegative() });
export type LocalizationVoiceSettleResult = z.infer<typeof LocalizationVoiceSettleResultSchema>;

/** 生成好的译文配音收进作品(采纳):翻译页看到 unsettled 大于 0 时调用;离开页面再回来也能补上 */
export const localizationVoiceSettleEndpoint = defineEndpoint({
  method: "POST",
  path: "/api/creator/projects/{id}/localizations/{lang}/voices/settle",
  summary: "把已生成好的译文配音收进作品",
  tag: "创作端",
  auth: true,
  params: { id: z.uuid(), lang: LangCode },
  response: LocalizationVoiceSettleResultSchema,
  successStatus: 200,
  extraErrors: { 400: "这种语言没有加进作品", 404: "作品不存在(或不属于你)" },
});

export const localizationEndpoints: EndpointDef[] = [
  localizationGetEndpoint,
  localizationSaveEndpoint,
  localizationAiEndpoint,
  localizationVoicesEndpoint,
  localizationVoiceSettleEndpoint,
];
