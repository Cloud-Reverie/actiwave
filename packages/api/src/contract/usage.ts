/**
 * 用量与对账契约(ADR-084):账本 c_ai_ledger 一次调用一行,按天汇总 c_ai_usage_daily。
 * 后台 /api/admin/ai/usage/*:总览、报表、明细与调用详情、待核对与核对、渠道月度对账(账单接口自动读取 + 手填)。
 * 创作端:/api/creator/usage(我的用量明细)、/api/creator/projects/{id}/ai-spend(作品的 AI 花费)。
 * 金额一律人民币毫元(…Milli);和渠道账单对的是渠道币种微元(…Micro);点数是千分之一点(…Mpt,ADR-085)。界面不出 token。
 * 创作端只出点数,不出成本和渠道。
 */
import { z } from "zod";
import { AI_CALL_ORIGIN_VALUES, AI_LEDGER_STATUS_VALUES, LLM_MODALITY_VALUES } from "@actiwave/db/enums";
import { defineEndpoint } from "./common";
import { CurrencySchema } from "./price-table";

export const LedgerStatusSchema = z.enum(AI_LEDGER_STATUS_VALUES);
export type LedgerStatus = z.infer<typeof LedgerStatusSchema>;
export const CallOriginSchema = z.enum(AI_CALL_ORIGIN_VALUES);
export type CallOrigin = z.infer<typeof CallOriginSchema>;

/**
 * 给人看的状态:账本状态再细一层。held 拆成「生成中」(running)和「取回中」(retrieving:渠道已出结果、产物还在取);
 * 其余同账本:settled 已结算、released 已释放(没扣)、needs_reconciliation 待核对、undelivered 未交付(已退回)
 */
export const USAGE_STATES = ["running", "retrieving", "settled", "released", "needs_reconciliation", "undelivered"] as const;
export const UsageStateSchema = z.enum(USAGE_STATES);
export type UsageState = z.infer<typeof UsageStateSchema>;

const Named = z.object({ id: z.string().uuid(), name: z.string() });

/** 明细的一行 */
export const LedgerEntrySchema = z.object({
  id: z.string().uuid(),
  /** 调用记录 id(迁移来的旧流水没有) */
  callId: z.string().uuid().nullable(),
  acceptedAt: z.string(),
  settledAt: z.string().nullable(),
  payer: Named.nullable(),
  project: z.object({ id: z.string().uuid(), title: z.string() }).nullable(),
  skill: z.string(),
  kind: z.enum(LLM_MODALITY_VALUES),
  modelKey: z.string().nullable(),
  /** 模型显示名(模型删了退回上游模型名) */
  modelName: z.string(),
  channel: Named.nullable(),
  origin: CallOriginSchema,
  originRef: z.string().nullable(),
  status: LedgerStatusSchema,
  state: UsageStateSchema,
  /** 预估成本(预占按它) */
  estimatedMilli: z.number().int().nullable(),
  /** 实际成本(结算、未交付、取回中已知时) */
  costMilli: z.number().int().nullable(),
  /** 渠道没收下、换过模型 */
  switched: z.boolean(),
  /** 规格摘要(「720p · 5 秒」「1 张」「1,204 字」) */
  spec: z.string().nullable(),
  reason: z.string().nullable(),
  /** 扣点的额度池(类型名;平台发起的和旧账为空) */
  pool: Named.nullable(),
  /** 标价点数、预占点数、实扣点数(千分之一点) */
  listMpt: z.number().int().nullable(),
  heldMpt: z.number().int().nullable(),
  chargedMpt: z.number().int().nullable(),
  /** 折扣(千分比):模型 × 额度池 × 套餐 */
  discountPermille: z.number().int(),
  /** 在创作者自己电脑上跑的(ADR-092,标「自带」,0 点):哪台电脑、实际用的 Codex 模型和思考强度(还没结束时为 null) */
  local: z.object({
    device: z.string().nullable(), model: z.string().nullable(), effort: z.string().nullable(),
    /** 用时(毫秒)、电脑的系统、连接器和 Codex 的版本(第五期起记) */
    ms: z.number().int().nullable(), os: z.string().nullable(), link: z.string().nullable(), codex: z.string().nullable(),
  }).nullable(),
});
export type LedgerEntry = z.infer<typeof LedgerEntrySchema>;

export const LedgerAdjustmentSchema = z.object({
  id: z.string().uuid(),
  actor: Named.nullable(),
  outcome: LedgerStatusSchema,
  previousStatus: LedgerStatusSchema,
  previousMilli: z.number().int().nullable(),
  costMilli: z.number().int(),
  reason: z.string(),
  createdAt: z.string(),
});
export type LedgerAdjustment = z.infer<typeof LedgerAdjustmentSchema>;

/** 调用详情(明细的侧边面板) */
export const LedgerDetailSchema = LedgerEntrySchema.extend({
  initiator: Named.nullable(),
  upstream: z.string(),
  callStatus: z.string().nullable(),
  vendorTaskId: z.string().nullable(),
  /** 渠道没收下、被换掉的模型(显示名) */
  triedModels: z.array(z.string()),
  currency: CurrencySchema.nullable(),
  costMicro: z.number().int().nullable(),
  costVersion: z.string().nullable(),
  /** 成本按什么算的(「59,592 视频 token × ¥49 / 百万」这类一句话) */
  costBasis: z.string().nullable(),
  mode: z.enum(["shadow", "enforce"]),
  wouldReject: z.boolean(),
  error: z.string().nullable(),
  adjustments: z.array(LedgerAdjustmentSchema),
});
export type LedgerDetail = z.infer<typeof LedgerDetailSchema>;

export const LedgerQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  skill: z.string().max(100).optional(),
  modelKey: z.string().max(100).optional(),
  origin: CallOriginSchema.optional(),
  /** 来源编号:批次键、小秘书的某一轮(审计页链过来) */
  originRef: z.string().max(100).optional(),
  state: UsageStateSchema.optional(),
  channelId: z.uuid().optional(),
  payerId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(1000).default(50),
});
export type LedgerQuery = z.input<typeof LedgerQuerySchema>;
export const LedgerPageSchema = z.object({ items: z.array(LedgerEntrySchema), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() });
export type LedgerPage = z.infer<typeof LedgerPageSchema>;

/** 技能类别(报表的堆叠色块):文本、图片、视频、配音、小秘书 */
const CategoryMilli = z.object({ text: z.number().int(), image: z.number().int(), video: z.number().int(), voice: z.number().int(), assistant: z.number().int() });
export type CategoryMilli = z.infer<typeof CategoryMilli>;

/** 报表的一组(按技能、模型、渠道、创作者或作品) */
export const UsageGroupRowSchema = z.object({
  key: z.string(),
  name: z.string(),
  /** 副标题:技能键、渠道名这类 */
  sub: z.string().nullable(),
  calls: z.number().int(),
  failed: z.number().int(),
  costMilli: z.number().int(),
  /** 实扣点数 */
  chargedMpt: z.number().int(),
  undeliveredMilli: z.number().int(),
  /** 按发起方拆的成本 */
  manualMilli: z.number().int(),
  batchMilli: z.number().int(),
  assistantMilli: z.number().int(),
});
export type UsageGroupRow = z.infer<typeof UsageGroupRowSchema>;
export const USAGE_GROUPS = ["skill", "model", "channel", "payer", "project", "pool"] as const;
export type UsageGroup = (typeof USAGE_GROUPS)[number];

export const UsageAlertSchema = z.object({
  kind: z.enum(["undelivered", "channel", "user", "pending", "fuse"]),
  level: z.enum(["danger", "warning"]),
  text: z.string(),
  /** 点「查看」去哪(后台站内路径) */
  href: z.string().nullable(),
});
export type UsageAlert = z.infer<typeof UsageAlertSchema>;

const PeriodTotals = z.object({ costMilli: z.number().int(), calls: z.number().int(), undeliveredMilli: z.number().int(), chargedMpt: z.number().int() });
const FuseToday = z.object({ limitMilli: z.number().int(), usedMilli: z.number().int() });

/** 「用量与对账」首页 */
export const UsageOverviewSchema = z.object({
  /** 汇总表最近一次重算的时间 */
  asOf: z.string().nullable(),
  /** 今天:合计,以及两道按发起方的保险丝(已用 = 已结算 + 未交付 + 预占中) */
  today: PeriodTotals.extend({ manual: FuseToday, assistant: FuseToday }),
  month: PeriodTotals.extend({ creators: z.number().int() }),
  inflight: z.object({ heldMilli: z.number().int(), limitMilli: z.number().int(), mode: z.enum(["shadow", "enforce"]),
    running: z.number().int(), retrieving: z.number().int(), pending: z.number().int() }),
  alerts: z.array(UsageAlertSchema),
  /** 近 30 天每天的成本,按技能类别拆 */
  daily: z.array(z.object({ day: z.string(), costMilli: z.number().int(), byCategory: CategoryMilli })),
  /** 本月按模型(首页底部的表;其他维度去报表页) */
  byModel: z.array(UsageGroupRowSchema),
  /** 本月按额度池类型 */
  byPool: z.array(UsageGroupRowSchema),
});
export type UsageOverview = z.infer<typeof UsageOverviewSchema>;

export const UsageReportQuerySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  bucket: z.enum(["day", "week", "month"]).default("day"),
  group: z.enum(USAGE_GROUPS).default("skill"),
  channelId: z.uuid().optional(),
  origin: CallOriginSchema.optional(),
});
export type UsageReportQuery = z.input<typeof UsageReportQuerySchema>;
export const UsageReportSchema = z.object({
  asOf: z.string().nullable(),
  totals: z.object({ costMilli: z.number().int(), chargedMpt: z.number().int(), calls: z.number().int(), failed: z.number().int(), creators: z.number().int(),
    /** 上一个同样长度的区间的成本(算环比) */
    previousCostMilli: z.number().int() }),
  series: z.array(z.object({ bucket: z.string(), costMilli: z.number().int(), byCategory: CategoryMilli })),
  rows: z.array(UsageGroupRowSchema),
});
export type UsageReport = z.infer<typeof UsageReportSchema>;

/** 待核对的一行 */
export const PendingCallSchema = LedgerEntrySchema.extend({
  vendorTaskId: z.string().nullable(),
  callStatus: z.string().nullable(),
  error: z.string().nullable(),
});
export type PendingCall = z.infer<typeof PendingCallSchema>;
export const PendingListSchema = z.object({ items: z.array(PendingCallSchema), heldMilli: z.number().int(), heldMpt: z.number().int(), oldest: z.string().nullable() });
export type PendingList = z.infer<typeof PendingListSchema>;

/** 人工核对:settled 渠道已成功按实际成本结算;released 渠道没扣费(成本记 0);undelivered 渠道扣了费但拿不到产物 */
export const ReconcileInputSchema = z.object({
  outcome: z.enum(["settled", "released", "undelivered"]),
  costMilli: z.number().int().min(0).max(2_000_000_000),
  reason: z.string().trim().min(3).max(1000),
  idempotencyKey: z.uuid(),
});
export type ReconcileInput = z.infer<typeof ReconcileInputSchema>;

/** 渠道月度对账的一行 */
export const ChannelBillRowSchema = z.object({
  channel: Named,
  vendor: z.string(),
  currency: CurrencySchema,
  /** 这个渠道有账单接口(每天自动读取) */
  billApi: z.boolean(),
  billReadAt: z.string().nullable(),
  billError: z.string().nullable(),
  /** 平台记录的成本(渠道币种微元,含未交付) */
  recordedMicro: z.number().int(),
  undeliveredMicro: z.number().int(),
  calls: z.number().int(),
  /** 渠道账单金额:自动读取的按日合计,手填的是月度金额;都没有为 null */
  billMicro: z.number().int().nullable(),
  billSource: z.enum(["api", "manual"]).nullable(),
  /** 自动读取的账单最晚到哪天 */
  billThrough: z.string().nullable(),
  balancedAt: z.string().nullable(),
  note: z.string().nullable(),
});
export type ChannelBillRow = z.infer<typeof ChannelBillRowSchema>;
export const ChannelBillsSchema = z.object({
  month: z.string(),
  rows: z.array(ChannelBillRowSchema),
  undelivered: z.array(LedgerEntrySchema),
});
export type ChannelBills = z.infer<typeof ChannelBillsSchema>;
export const ChannelMonthInputSchema = z.object({
  /** 手填的账单金额(渠道币种微元);null = 清掉 */
  billMicro: z.number().int().min(0).max(1e15).nullable().optional(),
  balanced: z.boolean().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});
export type ChannelMonthInput = z.infer<typeof ChannelMonthInputSchema>;
export const BillRefreshResultSchema = z.object({ channels: z.array(z.object({ channel: Named, rows: z.number().int(), error: z.string().nullable() })) });
export type BillRefreshResult = z.infer<typeof BillRefreshResultSchema>;

/** 创作端:我的用量明细 */
export const MyUsageQuerySchema = z.object({
  days: z.coerce.number().int().refine((d) => [1, 7, 30, 90].includes(d), "只支持 1、7、30、90 天").default(7),
  type: z.enum(["all", "generation", "text", "assistant", "credits"]).default("all"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type MyUsageQuery = z.input<typeof MyUsageQuerySchema>;
/** 创作者看到的一次调用:只有点数,没有成本和渠道 */
export const MyUsageEntrySchema = LedgerEntrySchema.omit({ payer: true, channel: true, reason: true, estimatedMilli: true, costMilli: true });
export type MyUsageEntry = z.infer<typeof MyUsageEntrySchema>;
/** 点数的发放与调整(套餐每期发放、赠送、补偿、退还进常驻补偿池、后台加减) */
export const CreditEventSchema = z.object({
  at: z.string(),
  kind: z.enum(["plan", "gift", "compensation", "refund", "adjust", "revoke"]),
  /** 「每日发放」「平台补偿」这类 */
  label: z.string(),
  /** 套餐名、原因 */
  sub: z.string().nullable(),
  pool: Named,
  amountMpt: z.number().int(),
});
export type CreditEvent = z.infer<typeof CreditEventSchema>;
export const MyUsageSchema = z.object({
  items: z.array(MyUsageEntrySchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** 这段时间的发放与调整(第一页带上,按时间倒序) */
  events: z.array(CreditEventSchema),
  /** 这段时间的合计:已扣、预占中、已退回(未交付)的点数 */
  usedMpt: z.number().int(),
  heldMpt: z.number().int(),
  refundedMpt: z.number().int(),
});
export type MyUsage = z.infer<typeof MyUsageSchema>;

/** 创作端:作品的 AI 花费(按功能拆,点数) */
export const WorkSpendSchema = z.object({
  usedMpt: z.number().int(),
  heldMpt: z.number().int(),
  calls: z.number().int(),
  bySkill: z.array(z.object({ skill: z.string(), calls: z.number().int(), usedMpt: z.number().int() })),
  /** 已扣点数按额度池(类型)拆 */
  byPool: z.array(z.object({ id: z.string(), name: z.string(), kind: z.enum(["normal", "compensation"]), usedMpt: z.number().int() })),
  undelivered: z.object({ calls: z.number().int(), refundedMpt: z.number().int() }),
});
export type WorkSpend = z.infer<typeof WorkSpendSchema>;

/** 任务队列每行的花费(一个任务可能有多次调用:图组的每个槽位、重试) */
export const TaskSpendSchema = z.object({
  state: UsageStateSchema,
  /** 还在预占的点数 */
  heldMpt: z.number().int(),
  /** 已扣的点数 */
  usedMpt: z.number().int(),
  /** 未交付退回的点数(成本照记,不向创作者收) */
  refundedMpt: z.number().int(),
  switched: z.boolean(),
  /** 扣点的额度池(类型名;多次调用时取最后一次的);平台发起的为空 */
  pool: z.string().nullable(),
});
export type TaskSpend = z.infer<typeof TaskSpendSchema>;

/**
 * 模型编辑页的「对照渠道账单」(ADR-085):这个模型这个月在渠道账单里的合计和渠道报的单价,对照平台记录的成本。
 * 金额是渠道币种的微元;文本模型的分项单价是每百万 token 的折后价(可一键填进成本价),视频只给核对用的折合单价。
 */
export const ModelBillSchema = z.object({
  month: z.string(),
  /** 渠道有账单接口(每天自动读取) */
  billApi: z.boolean(),
  billReadAt: z.string().nullable(),
  billError: z.string().nullable(),
  /** 账单最晚到哪天;这个月账单里没有这个模型为 null */
  through: z.string().nullable(),
  bill: z
    .object({
      requests: z.number().int(),
      inputTokens: z.number().int(),
      outputTokens: z.number().int(),
      cachedTokens: z.number().int(),
      /** 渠道报的用量和单位(视频:token 或 video_tier) */
      usage: z.number(),
      usageUnit: z.string(),
      originalMicro: z.number().int(),
      settledMicro: z.number().int(),
      /** 文本模型的分项单价(折后,每百万 token) */
      unitPrices: z
        .object({ input: z.number().int().optional(), output: z.number().int().optional(), cacheRead: z.number().int().optional(), cacheWrite: z.number().int().optional() })
        .nullable(),
      /** 按档计价的视频:渠道单价和规格文字(如「/秒 2k」) */
      mediaUnit: z.object({ micro: z.number().int(), spec: z.string() }).nullable(),
    })
    .nullable(),
  /** 平台记录的这个模型同月的调用数和成本(渠道币种微元,按北京时间归月) */
  recorded: z.object({ calls: z.number().int(), costMicro: z.number().int() }),
});
export type ModelBill = z.infer<typeof ModelBillSchema>;

/** 年月(北京时间的账单月) */
export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "月份格式为 YYYY-MM");

const adminTag = "管理端";
export const usageEndpoints = [
  defineEndpoint({ method: "GET", path: "/api/admin/ai/usage/overview", summary: "用量与对账首页:今日、本月、在途、提醒、近 30 天走势、本月按模型", tag: adminTag, auth: true, response: UsageOverviewSchema, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/usage/report", summary: "报表:按日/周/月和技能、模型、渠道、创作者、作品拆开的成本、调用数、失败率", tag: adminTag, auth: true, query: UsageReportQuerySchema, response: UsageReportSchema, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/usage/ledger", summary: "账本明细(可筛选、翻页)", tag: adminTag, auth: true, query: LedgerQuerySchema, response: LedgerPageSchema, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/usage/ledger/{id}", summary: "一次调用的详情(模型、渠道、任务号、计价、核对记录)", tag: adminTag, auth: true, params: { id: z.uuid() }, response: LedgerDetailSchema, successStatus: 200, extraErrors: { 404: "账本记录不存在" } }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/usage/pending", summary: "待核对:结果不明的调用,以及预占超过 30 分钟还没结束的", tag: adminTag, auth: true, response: PendingListSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/usage/pending/{callId}", summary: "核对一次调用(只调账本,不重放生成)", tag: adminTag, auth: true, params: { callId: z.uuid() }, body: ReconcileInputSchema, response: LedgerAdjustmentSchema, successStatus: 200, extraErrors: { 404: "账本记录不存在", 409: "幂等键已用于其他核对" } }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/usage/bills", summary: "渠道月度对账:平台记录的成本和渠道账单", tag: adminTag, auth: true, query: z.object({ month: MonthSchema }), response: ChannelBillsSchema, successStatus: 200 }),
  defineEndpoint({ method: "PUT", path: "/api/admin/ai/usage/bills/{channelId}/{month}", summary: "填渠道账单金额、标记已对平", tag: adminTag, auth: true, params: { channelId: z.uuid(), month: MonthSchema }, body: ChannelMonthInputSchema, response: z.object({ ok: z.boolean() }), successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/usage/bills/models/{key}", summary: "一个模型这个月的渠道账单和渠道单价(模型编辑页对照用)", tag: adminTag, auth: true, params: { key: z.string() }, query: z.object({ month: MonthSchema }), response: ModelBillSchema, successStatus: 200, extraErrors: { 404: "模型不存在" } }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/usage/bills/refresh", summary: "立即读取有账单接口的渠道的账单(本月和上月)", tag: adminTag, auth: true, response: BillRefreshResultSchema, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/creator/usage", summary: "我的用量明细", tag: "创作端", auth: true, query: MyUsageQuerySchema, response: MyUsageSchema, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/creator/projects/{id}/ai-spend", summary: "作品的 AI 花费(按功能拆)", tag: "创作端", auth: true, params: { id: z.uuid() }, query: z.object({ days: z.coerce.number().int().min(0).max(3650).default(0) }), response: WorkSpendSchema, successStatus: 200, extraErrors: { 404: "作品不存在" } }),
] as const;
