/**
 * 接入我的 Codex(ADR-092)创作端共用的文字:思考强度的叫法、本机运行的一行说明。
 * 思考强度的标识来自创作者 Codex 的 model/list(low / medium / high / xhigh / max),界面上用中文。
 */
/** 「我的 Codex · 文字」的模型标识(小秘书的一轮交给它时,一轮的 modelKey 是它) */
export const LOCAL_TEXT_MODEL_KEY = "codex-local-text";

const EFFORT_LABEL: Record<string, string> = { minimal: "最轻", low: "轻", medium: "中", high: "高", xhigh: "超高", max: "最高" };

export function effortLabel(effort: string | null | undefined): string {
  if (!effort) return "Codex 默认";
  return EFFORT_LABEL[effort] ?? effort;
}

/** 账本里一次本机调用的说明:「GPT-6.2 Sol · 中 · 林夏的 MacBook Pro」 */
export function localRunText(local: { device: string | null; model: string | null; effort: string | null }): string {
  return [local.model, local.effort ? effortLabel(local.effort) : null, local.device].filter(Boolean).join(" · ");
}

const OS_LABEL: Record<string, string> = { darwin: "macOS", win32: "Windows", linux: "Linux" };
export const osLabel = (os: string) => OS_LABEL[os] ?? os;

/** Codex account/read 的 planType;Pro 有两档,都叫 Pro */
const PLAN_LABEL: Record<string, string> = {
  free: "免费版", go: "Go", plus: "Plus", pro: "Pro", prolite: "Pro", team: "Team", business: "Business", enterprise: "Enterprise", edu: "Edu",
};
export function chatgptPlanLabel(planType: string | null): string {
  if (!planType) return "ChatGPT";
  return `ChatGPT ${PLAN_LABEL[planType] ?? planType.charAt(0).toUpperCase() + planType.slice(1)}`;
}
/** 免费套餐的 Codex 不能出图 */
export const canMakeImages = (planType: string | null) => !!planType && planType !== "free";

type ModelLike = { id: string; displayName: string; efforts: string[]; defaultEffort: string | null; isDefault: boolean };

/**
 * 一项设置实际会用的模型和思考强度(与服务端 pickModel 同一规则):创作者选的,或推荐的;
 * 不在这台电脑的模型列表里时用 Codex 自己的默认模型,强度不在该模型支持的范围里时交给 Codex 默认。
 * missing:创作者自己选过、现在电脑上没有了的模型(要提示)。
 */
export function effectiveChoice<M extends ModelLike>(models: M[], model: string | null, effort: string | null, recommended: { model: string; effort: string }) {
  const wanted = models.find((m) => m.id === (model ?? recommended.model)) ?? null;
  const used = wanted ?? models.find((m) => m.isDefault) ?? null;
  const e = effort ?? recommended.effort;
  return {
    model: used,
    effort: used && used.efforts.includes(e) ? e : null,
    missing: model && !wanted ? model : null,
  };
}
