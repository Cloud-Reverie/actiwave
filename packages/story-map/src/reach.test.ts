import type { Graph } from "@actiwave/dsl";
import { describe, expect, it } from "vitest";
import { buildScrollModel, reachableShots } from "./index";

const graph: Graph = {
  nodes: [
    { id: "start", kind: "start" },
    { id: "shop", kind: "shot", shot: "s_shop" },
    { id: "metro", kind: "shot", shot: "s_metro" },
    { id: "rain", kind: "shot", shot: "s_rain" },
    { id: "home", kind: "ending", shot: "e_home" },
    { id: "lost", kind: "shot", shot: "s_lost" },
    { id: "secret", kind: "shot", shot: "s_secret" },
  ],
  edges: [
    { from: "start", to: "shop" },
    { from: "shop", to: "metro" },
    { from: "metro", to: "home", guard: { var: "courage", op: "gte", value: 1 } },
    { from: "rain", to: "home" },
    { from: "lost", to: "home" },
  ],
};
/** 只能经选择卡到达的分镜 */
const choices = [{ id: "choice:o1", from: "shop", to: "rain", label: "冲进雨里" }];

describe("reachableShots", () => {
  it("沿图边与选择线可达的分镜（含结局，不含开始）；走不到的不算", () => {
    expect([...reachableShots(graph, choices)].sort()).toEqual(["e_home", "s_metro", "s_rain", "s_shop"]);
    expect(reachableShots(graph).has("s_rain")).toBe(false);
  });

  it("与剧情回廊的「未接入区」口径一致", () => {
    const model = buildScrollModel({ graph, choices, orientation: "lr" });
    const orphanShots = graph.nodes.filter((n) => model.orphans.includes(n.id) && n.kind !== "start").map((n) => (n as { shot: string }).shot);
    const reach = reachableShots(graph, choices);
    for (const s of orphanShots) expect(reach.has(s)).toBe(false);
    expect(reach.size).toBe(graph.nodes.length - 1 - orphanShots.length);
    expect(orphanShots).toEqual(["s_lost", "s_secret"]);
  });

  it("没有开始节点：什么都走不到", () => {
    expect(reachableShots({ nodes: graph.nodes.filter((n) => n.kind !== "start"), edges: [] }).size).toBe(0);
  });
});
