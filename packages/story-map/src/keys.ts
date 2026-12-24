import type { Condition } from "@actiwave/dsl";

/**
 * 稳定边 key：唯一 from→to 对无后缀；重复对按出现序加 #k。
 * 不用数组序号——边数组会被重排，序号 key 会漂移；同一逻辑边在重排前后 key 恒定。
 * 已存的端点方位偏好（edgePrefs / targetEdgePrefs）以这个 key 为索引。
 */
export function stableEdgeKeys(edges: ReadonlyArray<{ from: string; to: string }>): string[] {
  const count = new Map<string, number>();
  const total = new Map<string, number>();
  for (const e of edges) {
    const pair = `${e.from}->${e.to}`;
    total.set(pair, (total.get(pair) ?? 0) + 1);
  }
  return edges.map((e) => {
    const pair = `${e.from}->${e.to}`;
    const k = count.get(pair) ?? 0;
    count.set(pair, k + 1);
    return (total.get(pair) ?? 1) > 1 ? `${pair}#${k}` : pair;
  });
}

const OP_SYMBOL: Record<string, string> = { eq: "=", ne: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤" };

/** 守卫条件 → 人类可读（创作端条件闸文字；玩家端只给提示，不显示变量） */
export function conditionText(c: Condition, chapterTitle?: (id: string) => string | undefined): string {
  const sub = (x: Condition) => conditionText(x, chapterTitle);
  if (c.all) return c.all.map(sub).join(" 且 ");
  if (c.any) return c.any.map(sub).join(" 或 ");
  if (c.not) return `非(${sub(c.not)})`;
  if (c.visited) return `${c.value === false ? "没" : ""}去过「${chapterTitle?.(c.visited) ?? c.visited}」`;
  const value = typeof c.value === "boolean" ? (c.value ? "真" : "假") : c.value;
  return `${c.var} ${OP_SYMBOL[c.op ?? ""] ?? c.op} ${value}`;
}
