import type { Graph } from "@actiwave/dsl";

/** 已存坐标：节点默认画框左上角（编辑器与发布包共用，ADR-016） */
export type LayoutMap = Record<string, { x: number; y: number }>;

/** 列距、行距沿用编辑器现值（ADR-040 吸附列中心） */
export const LAYER_GAP = 300;
export const SLOT_GAP = 170;

/** 拓扑深度（最长路径）；有环时迭代 n 轮后停止 */
export function computeDepth(graph: Graph): Map<string, number> {
  const depth = new Map<string, number>();
  for (let i = 0; i < graph.nodes.length; i++) {
    let changed = false;
    for (const e of graph.edges) {
      const d = (depth.get(e.from) ?? 0) + 1;
      if (d > (depth.get(e.to) ?? 0)) {
        depth.set(e.to, d);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return depth;
}

/**
 * 自动布局（缺少已存坐标时）：按深度分列，结局统一排在最右一列（规格 §3.3）；
 * 列内按父节点的平均行位排序，行距 SLOT_GAP，围绕开始点所在的行居中。
 * 走不到的节点排在主图下方。
 */
export function autoLayout(graph: Graph, reachable?: Set<string>): LayoutMap {
  const depth = computeDepth(graph);
  const isEnding = new Set(graph.nodes.filter((n) => n.kind === "ending").map((n) => n.id));
  const nonEndingMax = Math.max(0, ...graph.nodes.filter((n) => !isEnding.has(n.id)).map((n) => depth.get(n.id) ?? 0));
  const column = (id: string) => (isEnding.has(id) ? nonEndingMax + 1 : (depth.get(id) ?? 0));

  const parents = new Map<string, string[]>();
  for (const e of graph.edges) parents.set(e.to, [...(parents.get(e.to) ?? []), e.from]);

  const main = graph.nodes.filter((n) => !reachable || reachable.has(n.id));
  const columns = new Map<number, string[]>();
  for (const n of main) columns.set(column(n.id), [...(columns.get(column(n.id)) ?? []), n.id]);

  const row = new Map<string, number>();
  const layout: LayoutMap = {};
  for (const c of [...columns.keys()].sort((a, b) => a - b)) {
    const ids = columns.get(c)!;
    const order = ids.map((id, i) => {
      const ps = (parents.get(id) ?? []).filter((p) => row.has(p));
      const bary = ps.length ? ps.reduce((s, p) => s + row.get(p)!, 0) / ps.length : 0;
      return { id, bary, i };
    });
    order.sort((a, b) => a.bary - b.bary || a.i - b.i);
    const offset = (order.length - 1) / 2;
    const center = order.length ? order.reduce((s, o) => s + o.bary, 0) / order.length : 0;
    order.forEach((o, k) => {
      const r = Math.round(center) + (k - offset);
      row.set(o.id, r);
      layout[o.id] = { x: c * LAYER_GAP, y: r * SLOT_GAP };
    });
  }

  const bottom = Math.max(0, ...Object.values(layout).map((p) => p.y));
  graph.nodes
    .filter((n) => !layout[n.id])
    .forEach((n, i) => {
      layout[n.id] = { x: i * (LAYER_GAP / 2), y: bottom + 2 * SLOT_GAP };
    });
  return layout;
}
