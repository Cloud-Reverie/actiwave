/**
 * 分支图上的小工具：剧情回廊与主菜单探索度共用。
 */
import type { PlayBundle, PlayStoryline } from "@actiwave/runtime-core";
import type { ChoiceEdge } from "@actiwave/story-map";

type Graph = PlayStoryline["graph"];

export const nodeOfShot = (graph: Graph, shotId: string) =>
  graph.nodes.find((n) => (n.kind === "shot" || n.kind === "ending") && n.shot === shotId);

/**
 * 选择卡选项的跳转 → 选择线（与编辑器 `choice:${optionId}` 一致）。
 * gated：带出现条件的选项（ADR-057）对应的选择线 id，与守卫边一样，只经由它们到达的幕算未解锁。
 */
export function choiceEdgesOf(bundle: PlayBundle, graph: Graph): { edges: ChoiceEdge[]; gated: Set<string> } {
  const out: ChoiceEdge[] = [];
  const gated = new Set<string>();
  for (const node of graph.nodes) {
    if (node.kind !== "shot") continue;
    for (const card of bundle.shots[node.shot]?.choices ?? []) {
      for (const o of card.options) {
        const to = o.goto ? nodeOfShot(graph, o.goto) : undefined;
        if (to) out.push({ id: `choice:${o.id}`, from: node.id, to: to.id, label: o.label, ...(o.revisit ? { revisit: true } : {}) });
        if (to && o.condition) gated.add(`choice:${o.id}`);
      }
    }
  }
  return { edges: out, gated };
}

