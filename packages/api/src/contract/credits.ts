/**
 * 点数、额度池与套餐契约(ADR-085)。点数一律是千分之一点(…Mpt,1 点 = 0.01 美元),
 * 折扣、售价系数、汇率是千分比(…Permille,1000 = ×1.00);成本是人民币毫元(…Milli)。
 * 后台 /api/admin/ai/{plans,pool-types,pick-orders,gifts,users/*,new-user,price-settings,fuse,changes};
 * 创作端 /api/creator/credits(顶栏点数、「我的额度」、生成前选额度池)。
 */
import { z } from "zod";
import { AI_FUSE_VALUES, AI_INITIATOR_VALUES, AI_POOL_PERIOD_VALUES, AI_POOL_SOURCE_VALUES, BUDGET_MODE_VALUES } from "@actiwave/db/enums";
import { FEATURE_CATALOG, FEATURE_KEYS } from "@actiwave/db/features";
import { defineEndpoint } from "./common";

export const PoolPeriodSchema = z.enum(AI_POOL_PERIOD_VALUES);
export type PoolPeriod = z.infer<typeof PoolPeriodSchema>;
export const InitiatorSchema = z.enum(AI_INITIATOR_VALUES);
export type Initiator = z.infer<typeof InitiatorSchema>;
export const PoolSourceSchema = z.enum(AI_POOL_SOURCE_VALUES);
export type PoolSource = z.infer<typeof PoolSourceSchema>;
export const FuseKindSchema = z.enum(AI_FUSE_VALUES);
export type FuseKind = z.infer<typeof FuseKindSchema>;

/** 折扣、系数(千分比) */
export const PermilleSchema = z.number().int().min(0).max(1000);
/** 点数(千分之一点),上限 10 亿点 */
const Mpt = z.number().int().min(0).max(1_000_000_000_000);
const Reason = z.string().trim().min(2, "请填写原因").max(500);
const Named = z.object({ id: z.string(), name: z.string() });

export const PERIOD_UNIT: Record<PoolPeriod, string> = { daily: "日", weekly: "周", monthly: "月" };
export const PERIOD_LABEL: Record<PoolPeriod, string> = { daily: "按天", weekly: "按周", monthly: "按月" };
export const POOL_SOURCE_LABEL: Record<PoolSource, string> = { plan: "套餐", gift: "赠送", purchase: "加购", event: "活动", compensation: "补偿" };
export const INITIATOR_LABEL: Record<Initiator, string> = { manual: "手动发起", assistant: "小秘书发起" };

/** 后台改动记录的一行 */
export const ConfigChangeSchema = z.object({
  id: z.string().uuid(),
  actor: Named.nullable(),
  target: z.string(),
  targetId: z.string().nullable(),
  summary: z.string(),
  reason: z.string(),
  affectedUsers: z.number().int(),
  affectedMpt: z.number().int(),
  createdAt: z.string(),
});
export type ConfigChange = z.infer<typeof ConfigChangeSchema>;

// ---------- 额度池类型 ----------

export const PoolTypeSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** compensation = 系统的常驻补偿池(不可修改、不可归档,挑池时固定排最后) */
  kind: z.enum(["normal", "compensation"]),
  /** 能用的技能;常驻补偿池为全部(空数组) */
  skills: z.array(z.string()),
  /** 限定模型;null = 不限,跟着技能走 */
  models: z.array(z.string()).nullable(),
  archivedAt: z.string().nullable(),
  /** 哪些套餐发它(每期点数、周期、折扣) */
  plans: z.array(z.object({ id: z.string().uuid(), name: z.string(), pointsMpt: z.number().int(), period: PoolPeriodSchema, discountPermille: z.number().int() })),
  /** 现在还没到期的份数(套餐发的 + 独立池) */
  activePools: z.number().int(),
  /** 现在还没到期的赠送这类独立池份数 */
  standalonePools: z.number().int(),
});
export type PoolType = z.infer<typeof PoolTypeSchema>;
export const PoolTypesSchema = z.object({
  items: z.array(PoolTypeSchema),
  /** 挑池顺序:发起方 → 额度池类型 id(常驻补偿池不在里面,固定排最后) */
  pickOrders: z.object({ manual: z.array(z.string().uuid()), assistant: z.array(z.string().uuid()) }),
});
export type PoolTypes = z.infer<typeof PoolTypesSchema>;
export const PoolTypeInputSchema = z.object({
  name: z.string().trim().min(1, "请填写名称").max(40),
  skills: z.array(z.string().min(1).max(100)).min(1, "至少选一个技能").max(100),
  models: z.array(z.string().min(1).max(64)).min(1, "至少选一个模型").max(100).nullable(),
});
export type PoolTypeInput = z.infer<typeof PoolTypeInputSchema>;
export const PickOrderInputSchema = z.object({ poolTypeIds: z.array(z.string().uuid()).max(100) });
export type PickOrderInput = z.infer<typeof PickOrderInputSchema>;

// ---------- 套餐 ----------

export const PlanPoolSchema = z.object({
  poolTypeId: z.string().uuid(),
  name: z.string(),
  /** 每人每期发多少点(界面上叫「额度计划」) */
  pointsMpt: z.number().int(),
  period: PoolPeriodSchema,
  discountPermille: z.number().int(),
  /** 今天所有人合计用掉的点数和成本 */
  todayMpt: z.number().int(),
  todayCostMilli: z.number().int(),
  /** 本期已经发出的份数 */
  issued: z.number().int(),
});
export type PlanPool = z.infer<typeof PlanPoolSchema>;
/** 套餐功能权限(ADR-092):清单在代码里,后台只能开关 */
export { FEATURE_CATALOG, FEATURE_KEYS, featureLabel } from "@actiwave/db/features";
export type { FeatureKey } from "@actiwave/db/features";
export const FeatureKeySchema = z.enum(FEATURE_KEYS);
export const FeatureInfoSchema = z.object({ key: z.string(), label: z.string(), description: z.string(), offEffect: z.string() });
export type FeatureInfo = z.infer<typeof FeatureInfoSchema>;

export const PlanSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  note: z.string(),
  discountPermille: z.number().int(),
  archivedAt: z.string().nullable(),
  members: z.number().int(),
  isNewUserDefault: z.boolean(),
  pools: z.array(PlanPoolSchema),
  /** 开着的功能(功能清单的 key) */
  features: z.array(z.string()),
});
export type PlanSummary = z.infer<typeof PlanSummarySchema>;
export const PlansSchema = z.object({
  items: z.array(PlanSummarySchema),
  /** 功能清单(代码定义) */
  featureCatalog: z.array(FeatureInfoSchema),
  /** 售价设置(估「额度用满时的成本」用) */
  usdRatePermille: z.number().int(),
  saleCoefficientPermille: z.number().int(),
});
export type Plans = z.infer<typeof PlansSchema>;

export const PlanMemberSchema = z.object({
  user: z.object({ id: z.string().uuid(), username: z.string(), nickname: z.string() }),
  joinedAt: z.string(),
  /** 今天每个额度池用掉的点数 */
  today: z.array(z.object({ poolTypeId: z.string().uuid(), name: z.string(), usedMpt: z.number().int() })),
  todayCostMilli: z.number().int(),
});
export type PlanMember = z.infer<typeof PlanMemberSchema>;
export const PlanDetailSchema = PlanSummarySchema.extend({
  members: z.number().int(),
  memberPage: z.object({ items: z.array(PlanMemberSchema), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() }),
  changes: z.array(ConfigChangeSchema),
  usdRatePermille: z.number().int(),
  saleCoefficientPermille: z.number().int(),
  featureCatalog: z.array(FeatureInfoSchema),
});
export type PlanDetail = z.infer<typeof PlanDetailSchema>;
export const PlanDetailQuerySchema = z.object({
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});
export type PlanDetailQuery = z.input<typeof PlanDetailQuerySchema>;

export const PlanPoolInputSchema = z.object({
  poolTypeId: z.string().uuid(),
  pointsMpt: Mpt,
  period: PoolPeriodSchema,
  discountPermille: PermilleSchema,
});
export type PlanPoolInput = z.infer<typeof PlanPoolInputSchema>;
export const PlanInputSchema = z.object({
  name: z.string().trim().min(1, "请填写名称").max(40),
  note: z.string().trim().max(200).default(""),
  discountPermille: PermilleSchema,
  pools: z.array(PlanPoolInputSchema).max(20),
  /** 开着的功能;不带 = 不开任何功能(新套餐默认都不开) */
  features: z.array(FeatureKeySchema).max(FEATURE_CATALOG.length).default([]),
});
export type PlanInput = z.input<typeof PlanInputSchema>;
export const PlanSaveSchema = PlanInputSchema.extend({ reason: Reason });
export type PlanSave = z.input<typeof PlanSaveSchema>;

/** 保存套餐前的预览:每个额度池怎么变、本期已发的每人怎么动、额度用满时每期的成本 */
export const PlanPreviewRowSchema = z.object({
  poolTypeId: z.string().uuid(),
  name: z.string(),
  change: z.enum(["add", "increase", "decrease", "remove", "period", "discount", "none"]),
  before: z.object({ pointsMpt: z.number().int(), period: PoolPeriodSchema, discountPermille: z.number().int() }).nullable(),
  after: z.object({ pointsMpt: z.number().int(), period: PoolPeriodSchema, discountPermille: z.number().int() }).nullable(),
  /** 本期已经发出的份数 */
  issued: z.number().int(),
  /** 本期每人加减多少点(减最低到 0,实际按各人余额算,这里是上限) */
  perUserMpt: z.number().int(),
  /** 本期合计加减多少点(按各人余额实算) */
  totalMpt: z.number().int(),
  /** 额度用满时每期的成本(人民币毫元,所有人) */
  costBeforeMilli: z.number().int(),
  costAfterMilli: z.number().int(),
});
export type PlanPreviewRow = z.infer<typeof PlanPreviewRowSchema>;
export const PlanPreviewSchema = z.object({
  members: z.number().int(),
  rows: z.array(PlanPreviewRowSchema),
  totalMpt: z.number().int(),
  /** 不动余额的改动(名称、备注、套餐折扣) */
  other: z.array(z.string()),
  /** 功能权限的变化;关掉时 connected = 这个套餐里现在连着的电脑台数(保存后会断开) */
  features: z.array(z.object({ key: z.string(), label: z.string(), change: z.enum(["on", "off"]), connected: z.number().int(), offEffect: z.string() })),
});
export type PlanPreview = z.infer<typeof PlanPreviewSchema>;

// ---------- 用户的额度池 ----------

/** 用户名下的一个额度池(创作端和后台都用) */
export const CreditPoolSchema = z.object({
  id: z.string().uuid(),
  poolTypeId: z.string().uuid(),
  name: z.string(),
  kind: z.enum(["normal", "compensation"]),
  source: PoolSourceSchema,
  balanceMpt: z.number().int(),
  grantedMpt: z.number().int(),
  discountPermille: z.number().int(),
  period: PoolPeriodSchema.nullable(),
  startsAt: z.string(),
  /** 到期(不含);null = 不过期 */
  expiresAt: z.string().nullable(),
  reason: z.string().nullable(),
  /** 能用的技能;null = 全部(常驻补偿池) */
  skills: z.array(z.string()).nullable(),
  models: z.array(z.string()).nullable(),
  /** 在两个发起方挑池顺序里的位置;null = 这一方不能用 */
  manualRank: z.number().int().nullable(),
  assistantRank: z.number().int().nullable(),
});
export type CreditPool = z.infer<typeof CreditPoolSchema>;
export const MyCreditsSchema = z.object({
  plan: z.object({ id: z.string().uuid(), name: z.string(), discountPermille: z.number().int() }).nullable(),
  pools: z.array(CreditPoolSchema),
  /** 能用于生成(手动发起能用的池子)和小秘书对话的点数合计(负数按 0) */
  generateMpt: z.number().int(),
  assistantMpt: z.number().int(),
  /** 套餐池下次重新发放的时间 */
  nextResetAt: z.string().nullable(),
});
export type MyCredits = z.infer<typeof MyCreditsSchema>;

export const UserCreditsSchema = MyCreditsSchema.extend({
  user: z.object({ id: z.string().uuid(), username: z.string(), nickname: z.string(), creator: z.boolean() }),
  planStartedAt: z.string().nullable(),
  changes: z.array(ConfigChangeSchema),
});
export type UserCredits = z.infer<typeof UserCreditsSchema>;

export const UserPlanInputSchema = z.object({
  userIds: z.array(z.string().uuid()).min(1).max(500),
  planId: z.string().uuid(),
  reason: Reason,
});
export type UserPlanInput = z.infer<typeof UserPlanInputSchema>;
export const UserPlanPreviewInputSchema = UserPlanInputSchema.omit({ reason: true });
export type UserPlanPreviewInput = z.infer<typeof UserPlanPreviewInputSchema>;
export const UserPlanPreviewSchema = z.object({
  users: z.number().int(),
  /** 已经在这个套餐里的人(不动) */
  unchanged: z.number().int(),
  rows: z.array(z.object({
    poolTypeId: z.string().uuid(),
    name: z.string(),
    /** both 两个套餐都有(按新点数补发或扣减差额);removed 新套餐没有(立刻作废);added 新套餐多出的(本期就发);kept 常驻补偿池不变 */
    change: z.enum(["both", "removed", "added", "kept"]),
    /** 一个人时:余额变化;多人时为合计 */
    beforeMpt: z.number().int().nullable(),
    afterMpt: z.number().int().nullable(),
    deltaMpt: z.number().int(),
    note: z.string(),
  })),
});
export type UserPlanPreview = z.infer<typeof UserPlanPreviewSchema>;
export const CompensationInputSchema = z.object({ pointsMpt: Mpt.min(1, "点数至少 0.001"), reason: Reason });
export type CompensationInput = z.infer<typeof CompensationInputSchema>;

// ---------- 赠送与补偿 ----------

export const GiftTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("users"), usernames: z.array(z.string().trim().min(1).max(64)).min(1).max(1000) }),
  z.object({ kind: z.literal("plan"), planId: z.string().uuid() }),
]);
export const GiftInputSchema = z.object({
  /** 额度池模板(能用的技能和限定模型跟着它) */
  poolTypeId: z.string().uuid(),
  target: GiftTargetSchema,
  pointsMpt: Mpt.min(1),
  /** 有效期(天);null = 不设 */
  expiresDays: z.number().int().min(1).max(3650).nullable(),
  discountPermille: PermilleSchema,
  reason: Reason,
});
export type GiftInput = z.infer<typeof GiftInputSchema>;
export const GiftPreviewInputSchema = GiftInputSchema.omit({ reason: true }).extend({ reason: z.string().max(500).optional() });
export const GiftPreviewSchema = z.object({
  users: z.array(z.object({ id: z.string().uuid(), username: z.string(), nickname: z.string() })),
  /** 认不出的用户名(标红) */
  unknown: z.array(z.string()),
  totalMpt: z.number().int(),
  /** 额度全部用完时最多多少成本(人民币毫元) */
  maxCostMilli: z.number().int(),
  expiresAt: z.string().nullable(),
});
export type GiftPreview = z.infer<typeof GiftPreviewSchema>;
export const GiftRowSchema = z.object({
  changeId: z.string().uuid(),
  poolType: Named,
  /** gift 赠送;compensation 管理员补偿;refund 未交付退还(原额度池已过期) */
  kind: z.enum(["gift", "compensation", "refund"]),
  users: z.number().int(),
  perUserMpt: z.number().int(),
  totalMpt: z.number().int(),
  usedMpt: z.number().int(),
  remainingMpt: z.number().int(),
  expiresAt: z.string().nullable(),
  discountPermille: z.number().int(),
  actor: Named.nullable(),
  reason: z.string(),
  /** 一个人时是谁 */
  userName: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type GiftRow = z.infer<typeof GiftRowSchema>;
export const GiftListSchema = z.object({ items: z.array(GiftRowSchema) });
export type GiftList = z.infer<typeof GiftListSchema>;

// ---------- 新用户配置、售价设置、保险丝 ----------

export const NewUserConfigSchema = z.object({
  planId: z.string().uuid().nullable(),
  /** 最近 30 天新开通的创作者、现在的创作者、没开通创作者的用户 */
  recentCreators: z.number().int(),
  creators: z.number().int(),
  others: z.number().int(),
  changes: z.array(ConfigChangeSchema),
});
export type NewUserConfig = z.infer<typeof NewUserConfigSchema>;
export const NewUserInputSchema = z.object({ planId: z.string().uuid(), reason: z.string().trim().max(500).default("") });
export type NewUserInput = z.input<typeof NewUserInputSchema>;

export const PriceSettingsSchema = z.object({
  saleCoefficientPermille: z.number().int().min(1).max(100_000),
  /** 1 美元折多少人民币(千分比,7000 = 7.000) */
  usdRatePermille: z.number().int().min(1000).max(100_000),
});
export type PriceSettings = z.infer<typeof PriceSettingsSchema>;

export const FuseItemSchema = z.object({
  initiator: InitiatorSchema,
  limitMilli: z.number().int(),
  spentMilli: z.number().int(),
  heldMilli: z.number().int(),
  unknownCount: z.number().int(),
});
export const FuseSchema = z.object({
  mode: z.enum(BUDGET_MODE_VALUES),
  alertNearLimit: z.boolean(),
  items: z.array(FuseItemSchema),
  inflightLimitMilli: z.number().int(),
  inflightHeldMilli: z.number().int(),
  inflightUnknownCount: z.number().int(),
  /** 在途的笔数:预占中(生成中)、取回中、待核对 */
  inflightCounts: z.object({ running: z.number().int(), retrieving: z.number().int(), pending: z.number().int() }),
  resetsAt: z.string(),
  trips: z.array(z.object({ day: z.string(), fuse: FuseKindSchema, limitMilli: z.number().int(), count: z.number().int(), firstAt: z.string(), lastAt: z.string() })),
  changes: z.array(ConfigChangeSchema),
});
export type FuseState = z.infer<typeof FuseSchema>;
const Limit = z.number().int().min(0).max(2_000_000_000);
export const FuseInputSchema = z.object({
  mode: z.enum(BUDGET_MODE_VALUES),
  manualDailyLimitMilli: Limit,
  assistantDailyLimitMilli: Limit,
  inflightLimitMilli: Limit,
  alertNearLimit: z.boolean(),
});
export type FuseInput = z.infer<typeof FuseInputSchema>;

const ok = z.object({ ok: z.boolean() });
const tag = "管理端";
export const creditEndpoints = [
  defineEndpoint({ method: "GET", path: "/api/creator/credits", summary: "我的点数:套餐、每个额度池的余额、折扣和到期时间", tag: "创作端", auth: true, response: MyCreditsSchema, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/plans", summary: "套餐总览:包含的额度池、每期点数、人数、今天的用量", tag, auth: true, response: PlansSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/plans", summary: "新建套餐", tag, auth: true, body: PlanSaveSchema, response: z.object({ id: z.string().uuid() }), successStatus: 201 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/plans/{id}", summary: "套餐详情:额度配置、套餐信息、人员、改动记录", tag, auth: true, params: { id: z.uuid() }, query: PlanDetailQuerySchema, response: PlanDetailSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/plans/{id}/preview", summary: "保存套餐前预览:影响多少人、本期每人怎么变、成本怎么变", tag, auth: true, params: { id: z.uuid() }, body: PlanInputSchema, response: PlanPreviewSchema, successStatus: 200 }),
  defineEndpoint({ method: "PUT", path: "/api/admin/ai/plans/{id}", summary: "保存套餐(所有改动同时生效,记一条改动)", tag, auth: true, params: { id: z.uuid() }, body: PlanSaveSchema, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/plans/{id}/archive", summary: "归档套餐(只能归档没人在用、不是新用户默认的)", tag, auth: true, params: { id: z.uuid() }, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/plans/{id}/restore", summary: "恢复归档的套餐", tag, auth: true, params: { id: z.uuid() }, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/pool-types", summary: "额度池(类型)和挑池顺序", tag, auth: true, response: PoolTypesSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/pool-types", summary: "新建额度池(默认加进两张挑池顺序)", tag, auth: true, body: PoolTypeInputSchema, response: z.object({ id: z.string().uuid() }), successStatus: 201 }),
  defineEndpoint({ method: "PATCH", path: "/api/admin/ai/pool-types/{id}", summary: "改额度池的名称、能用的技能、限定模型", tag, auth: true, params: { id: z.uuid() }, body: PoolTypeInputSchema, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/pool-types/{id}/archive", summary: "归档额度池(没有套餐包含、也没有未到期的才行)", tag, auth: true, params: { id: z.uuid() }, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/pool-types/{id}/restore", summary: "恢复归档的额度池(加回两张挑池顺序)", tag, auth: true, params: { id: z.uuid() }, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "PUT", path: "/api/admin/ai/pick-orders/{initiator}", summary: "改一个发起方的挑池顺序", tag, auth: true, params: { initiator: InitiatorSchema }, body: PickOrderInputSchema, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/gifts", summary: "赠送与补偿:每一次独立池发放", tag, auth: true, response: GiftListSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/gifts/preview", summary: "发放赠送前预览:人数、总点数、全部用完的最高成本", tag, auth: true, body: GiftPreviewInputSchema, response: GiftPreviewSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/gifts", summary: "发放赠送(每人一个独立池)", tag, auth: true, body: GiftInputSchema, response: z.object({ changeId: z.string().uuid(), users: z.number().int() }), successStatus: 201 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/gifts/{changeId}/revoke", summary: "收回一次赠送的剩余点数(已花掉的不追)", tag, auth: true, params: { changeId: z.uuid() }, body: z.object({ reason: Reason }), response: ok, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/users/{id}/credits", summary: "用户的套餐和额度池", tag, auth: true, params: { id: z.uuid() }, response: UserCreditsSchema, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/users/{id}/compensation", summary: "往用户的常驻补偿池加点", tag, auth: true, params: { id: z.uuid() }, body: CompensationInputSchema, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "POST", path: "/api/admin/ai/user-plans/preview", summary: "换套餐前预览", tag, auth: true, body: UserPlanPreviewInputSchema, response: UserPlanPreviewSchema, successStatus: 200 }),
  defineEndpoint({ method: "PUT", path: "/api/admin/ai/user-plans", summary: "给一个或一批用户换套餐(立即生效)", tag, auth: true, body: UserPlanInputSchema, response: z.object({ changed: z.number().int() }), successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/new-user", summary: "新用户配置:开通创作者时加入的套餐", tag, auth: true, response: NewUserConfigSchema, successStatus: 200 }),
  defineEndpoint({ method: "PUT", path: "/api/admin/ai/new-user", summary: "改新用户默认套餐(只影响之后开通的创作者)", tag, auth: true, body: NewUserInputSchema, response: ok, successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/price-settings", summary: "售价设置:平台默认售价系数、美元汇率", tag, auth: true, response: PriceSettingsSchema, successStatus: 200 }),
  defineEndpoint({ method: "PUT", path: "/api/admin/ai/price-settings", summary: "改售价设置(按系数定价的模型随之出新版售价)", tag, auth: true, body: PriceSettingsSchema, response: z.object({ ok: z.boolean(), repriced: z.number().int() }), successStatus: 200 }),
  defineEndpoint({ method: "GET", path: "/api/admin/ai/fuse", summary: "平台保险丝:模式、按发起方的每日成本上限、在途上限、触发记录", tag, auth: true, response: FuseSchema, successStatus: 200 }),
  defineEndpoint({ method: "PUT", path: "/api/admin/ai/fuse", summary: "改平台保险丝(立即生效,记一条改动)", tag, auth: true, body: FuseInputSchema, response: ok, successStatus: 200 }),
] as const;
