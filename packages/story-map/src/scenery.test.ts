import type { Graph } from "@actiwave/dsl";
import { describe, expect, it } from "vitest";
import { buildScrollModel, roadsOf, roadStyle, sceneRoles, type ChoiceEdge } from "./index";

/** 开始 → 序幕 → 便利店（选择卡：地铁 / 雨里）；地铁按条件分两个结局；雨里 → 过场 → 结局 */
const graph: Graph = {
  nodes: [
    { id: "start", kind: "start" },
    { id: "intro", kind: "shot", shot: "s_intro" },
    { id: "shop", kind: "shot", shot: "s_shop" },
    { id: "metro", kind: "shot", shot: "s_metro" },
    { id: "rain", kind: "shot", shot: "s_rain" },
    { id: "walk", kind: "shot", shot: "s_walk" },
    { id: "home", kind: "ending", shot: "e_home" },
    { id: "dawn", kind: "ending", shot: "e_dawn" },
  ],
  edges: [
    { from: "start", to: "intro" },
    { from: "intro", to: "shop" },
    { from: "metro", to: "dawn" },
    { from: "metro", to: "home", guard: { var: "courage", op: "gte", value: 1 } },
    { from: "rain", to: "walk" },
    { from: "walk", to: "home" },
  ],
};
const choices: ChoiceEdge[] = [
  { id: "choice:a", from: "shop", to: "metro", label: "躲进地铁站" },
  { id: "choice:b", from: "shop", to: "rain", label: "冲进雨里" },
];

describe("sceneRoles（B2a）", () => {
  it("选择卡、条件分支、剧情线第一幕是关键幕，其余是过场幕；开始与结局保持原角色", () => {
    const roles = sceneRoles(graph, choices);
    expect(Object.fromEntries(roles)).toEqual({
      start: "start",
      intro: "key",
      shop: "key",
      metro: "key",
      rain: "minor",
      walk: "minor",
      home: "ending",
      dawn: "ending",
    });
  });

  it("只有一个去向的选择卡（单选项）不算分支，但有选择卡仍是关键幕", () => {
    const roles = sceneRoles(graph, [{ id: "choice:a", from: "rain", to: "walk", label: "继续走" }]);
    expect(roles.get("rain")).toBe("key");
  });

  it("同一输入结果相同", () => {
    expect([...sceneRoles(graph, choices)]).toEqual([...sceneRoles(graph, choices)]);
  });
});

describe("roadsOf（B2a）", () => {
  const walked = new Set(["choice:a"]);
  const model = buildScrollModel({ graph, choices, orientation: "lr", walked: (key) => walked.has(key) });

  it("走过的连线是石板路，其余是荒径；走不到的一律荒径", () => {
    const roads = new Map(roadsOf(model).map((r) => [r.id, r]));
    expect(roads.get("choice:a")?.style).toBe("walked");
    expect(roads.get("choice:b")?.style).toBe("wild");
    expect(roadStyle({ tier: "route", orphan: true })).toBe("wild");
  });

  it("长直段中间架桥，桥不压住任何节点；短段不架桥", () => {
    const stretched = { ...model, tracks: [{ ...model.tracks[0]!, points: [{ x: 0, y: -400 }, { x: 600, y: -400 }] }] };
    const [road] = roadsOf(stretched);
    expect(road!.bridges).toHaveLength(1);
    expect(road!.bridges[0]).toEqual({ a: { x: 252, y: -400 }, b: { x: 348, y: -400 } });
    const short = { ...model, tracks: [{ ...model.tracks[0]!, points: [{ x: 0, y: -400 }, { x: 200, y: -400 }] }] };
    expect(roadsOf(short)[0]!.bridges).toEqual([]);
    for (const road of roadsOf(model)) {
      for (const b of road.bridges) {
        for (const n of model.nodes) {
          const hit = b.a.x <= n.outline.x + n.outline.w && b.b.x >= n.outline.x && Math.min(b.a.y, b.b.y) <= n.outline.y + n.outline.h && Math.max(b.a.y, b.b.y) >= n.outline.y;
          expect(hit, `${road.id} 的桥压住 ${n.id}`).toBe(false);
        }
      }
    }
  });

  it("跨过节点的直段不架桥", () => {
    const n = model.nodes.find((x) => x.id === "shop")!;
    const y = n.center.y;
    const through = { ...model, tracks: [{ ...model.tracks[0]!, points: [{ x: n.center.x - 300, y }, { x: n.center.x + 300, y }] }] };
    expect(roadsOf(through)[0]!.bridges).toEqual([]);
  });
});
