/**
 * 创作端点数与额度池的显示规则(ADR-085):额度池能用在哪、怎么排、什么时候重置或到期。
 * 顶栏点数胶囊、「我的额度」页和生成前选额度池共用。
 */
import { SKILL_CATALOG, SKILL_CATEGORY_LABEL, skillLabel, type CreditPool } from "@actiwave/api";
import { points } from "./usage-format";

/** 额度池在两个发起方里的用法(卡片上的小标签) */
export function poolUse(p: CreditPool): { text: string; tone: "wave" | "dream" | "grey" } {
  if (p.kind === "compensation") return { text: "最后使用", tone: "grey" };
  if (p.manualRank !== null && p.assistantRank !== null) return { text: "生成与小秘书", tone: "wave" };
  if (p.manualRank !== null) return { text: "生成", tone: "wave" };
  if (p.assistantRank !== null) return { text: "仅小秘书", tone: "dream" };
  return { text: "暂不可用", tone: "grey" };
}

/** 适用范围:整类都在的写类别名(「视频」),否则写技能名 */
export function poolScope(p: CreditPool): string {
  if (p.skills === null) return "全部功能 · 其他额度池不足时使用";
  const have = new Set(p.skills);
  const parts: string[] = [];
  const categories = [...new Set(SKILL_CATALOG.map((s) => s.category))];
  for (const c of categories) {
    const keys = SKILL_CATALOG.filter((s) => s.category === c).map((s) => s.key);
    const hit = keys.filter((k) => have.has(k));
    if (!hit.length) continue;
    if (hit.length === keys.length) parts.push(`全部${SKILL_CATEGORY_LABEL[c]}功能`);
    else parts.push(...hit.map(skillLabel));
  }
  const text = parts.length > 4 ? `${parts.slice(0, 4).join("、")} 等 ${parts.length} 项` : parts.join("、");
  return text || "无";
}

/** 「12-19 19:00」(本地时间) */
export function localStamp(iso: string): string {
  const d = new Date(iso);
  const date = d.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" }).replace(/\//g, "-");
  const time = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${date} ${time}`;
}

/** 重置或到期时间:套餐池「12-19 19:00 重置」,独立池「12-31 19:00 到期」,补偿池「长期有效」 */
export function poolWhen(p: CreditPool): string {
  if (!p.expiresAt) return "长期有效";
  return p.period ? `${localStamp(p.expiresAt)} 重置` : `${localStamp(p.expiresAt)} 到期`;
}

/** 一个发起方的挑池顺序(额度池名,按顺序) */
export function pickOrder(pools: CreditPool[], who: "manual" | "assistant"): string[] {
  const rank = (p: CreditPool) => (who === "manual" ? p.manualRank : p.assistantRank);
  const seen = new Set<string>();
  return pools
    .filter((p) => rank(p) !== null)
    .sort((a, b) => rank(a)! - rank(b)!)
    .map((p) => p.name)
    .filter((n) => (seen.has(n) ? false : (seen.add(n), true)));
}

/**
 * 侧栏「我的额度」后面的短写法:侧栏只有 210px,完整的大数会把名称挤掉。
 * 满一千点不带小数,满一万点写「万」,满一千万点写「亿」;一律向下取,不多报。
 */
export function shortPoints(mpt: number): string {
  if (mpt < 1_000_000) return points(mpt);
  if (mpt < 10_000_000) return `${Math.floor(mpt / 1000).toLocaleString("en-US")} 点`;
  if (mpt < 1_000_000_000) return `${Math.floor(mpt / 1_000_000) / 10}万 点`;
  if (mpt < 10_000_000_000) return `${Math.floor(mpt / 10_000_000)}万 点`;
  if (mpt < 1_000_000_000_000) return `${Math.floor(mpt / 10_000_000_000) / 10}亿 点`;
  return `${Math.floor(mpt / 100_000_000_000)}亿 点`;
}
