/**
 * 套餐功能权限(ADR-092):代码里定义的功能清单,和技能清单一样不进库;
 * 后台在套餐详情里给某个套餐打开,c_ai_plan_features 存「哪个套餐开了哪个功能」。
 * 新功能、新套餐默认都不开;用户只能通过所在套餐拿到功能,没有按人单开。
 */
export interface FeatureCatalogEntry {
  key: string;
  /** 后台显示的名字 */
  label: string;
  /** 后台开关下面的一句说明 */
  description: string;
  /** 关掉时会发生什么(后台确认框里说) */
  offEffect: string;
}

export const FEATURE_CATALOG = [
  {
    key: "codex.local",
    label: "自带模型 · 我电脑上的 Codex",
    description: "创作者可以把自己电脑上的 Codex(用自己的 ChatGPT 账号登录)接进来写文字、出图,只给自己的作品用,不扣点数。",
    offEffect: "这个套餐里已经连上的电脑会马上断开,排队中的任务会取消;作品里选过「我的 Codex」的地方显示「(已停用)」,不会自动换成别的模型。",
  },
] as const satisfies readonly FeatureCatalogEntry[];

export type FeatureKey = (typeof FEATURE_CATALOG)[number]["key"];
export const FEATURE_KEYS = FEATURE_CATALOG.map((f) => f.key) as [FeatureKey, ...FeatureKey[]];

export function featureLabel(key: string): string {
  return FEATURE_CATALOG.find((f) => f.key === key)?.label ?? key;
}
