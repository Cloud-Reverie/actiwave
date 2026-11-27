/**
 * 可达性（播放器皮肤执行计划 A6）：从开始节点沿图边与选择线能走到哪些节点。
 * 剧情回廊（buildScrollModel）和主菜单探索度共用同一套遍历，两边的「能走到」口径一致。
 */
import type { Graph } from "@actiwave/dsl";

export interface ReachLink {
  from: string;
  to: string;
}

/** 广度优先：返回可达节点与每个节点第一次被走到时经由的连线下标（用来回溯最短路线） */
export function reachFrom(start: string | undefined, links: readonly ReachLink[]): { reachable: Set<string>; via: Map<string, number> } {
  const outs = new Map<string, number[]>();
  links.forEach((e, i) => outs.set(e.from, [...(outs.get(e.from) ?? []), i]));
  const via = new Map<string, number>();
  const reachable = new Set<string>();
  if (!start) return { reachable, via };
  reachable.add(start);
  const queue = [start];
  for (let h = 0; h < queue.length; h++) {
    for (const i of outs.get(queue[h]!) ?? []) {
      const to = links[i]!.to;
      if (reachable.has(to)) continue;
      reachable.add(to);
      via.set(to, i);
      queue.push(to);
    }
  }
  return { reachable, via };
}

/**
 * 一张分支图里从开始可达的分镜 id（含结局分镜，不含开始节点）。
 * choices 是选择卡的跳转（节点 id 之间），与图边一起算；端点不在图里的忽略。
 */
export function reachableShots(graph: Graph, choices: readonly ReachLink[] = []): Set<string> {
  const ids = new Set(graph.nodes.map((n) => n.id));
  const links = [...graph.edges, ...choices.filter((c) => ids.has(c.from) && ids.has(c.to))];
  const start = graph.nodes.find((n) => n.kind === "start");
  const { reachable } = reachFrom(start?.id, links);
  const shots = new Set<string>();
  for (const n of graph.nodes) if (n.kind !== "start" && reachable.has(n.id)) shots.add(n.shot);
  return shots;
}
