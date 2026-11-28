import type { Graph } from "@actiwave/dsl";
import { describe, expect, it } from "vitest";
import { buildScrollModel, roadsOf, roadStyle, sceneRoles, scatterDecor, segmentHitsRect, type ChoiceEdge, type DecorKind } from "./index";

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

describe("scatterDecor（B2b）", () => {
  const model = buildScrollModel({ graph, choices, orientation: "lr" });
  const kinds: DecorKind[] = [
    { id: "pine", layer: "ground", box: { x: -50, y: -120, w: 100, h: 120 } },
    { id: "plum", layer: "ground", box: { x: -40, y: -30, w: 80, h: 60 } },
    { id: "cloud", layer: "sky", box: { x: -30, y: -15, w: 110, h: 20 } },
  ];
  const boxOf = (p: { id: string; x: number; y: number }) => {
    const k = kinds.find((k) => k.id === p.id)!.box;
    return { x: p.x + k.x, y: p.y + k.y, w: k.w, h: k.h };
  };
  const hit = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it("同一种子结果相同，换种子结果不同", () => {
    const a = scatterDecor(model, kinds, { seed: "work-1" });
    expect(a.length).toBeGreaterThan(0);
    expect(scatterDecor(model, kinds, { seed: "work-1" })).toEqual(a);
    expect(scatterDecor(model, kinds, { seed: "work-2" })).not.toEqual(a);
  });

  it("不压节点外框、轨道、选项点，点缀之间不重叠", () => {
    for (const seed of ["a", "b", "c", "d", "e"]) {
      const placed = scatterDecor(model, kinds, { seed, density: 1 });
      const boxes = placed.map(boxOf);
      for (const b of boxes) {
        for (const n of model.nodes) expect(hit(b, n.outline)).toBe(false);
        for (const d of model.choiceDots) expect(hit(b, { x: d.x - 16, y: d.y - 16, w: 32, h: 40 })).toBe(false);
        for (const t of model.tracks) for (let i = 1; i < t.points.length; i++) expect(segmentHitsRect(t.points[i - 1]!, t.points[i]!, b, 0)).toBe(false);
      }
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(hit(boxes[i]!, boxes[j]!)).toBe(false);
    }
  });

  it("天空点缀只在上部一带，数量受上限约束；没有种类时为空", () => {
    const placed = scatterDecor(model, kinds, { seed: "work-1", density: 1, max: 3 });
    expect(placed.length).toBeLessThanOrEqual(3);
    const top = model.bounds.y - 80;
    for (const p of scatterDecor(model, kinds, { seed: "work-1", density: 1 }).filter((p) => p.layer === "sky")) {
      expect(p.y).toBeLessThan(top + Math.max(120, (model.bounds.h + 80) * 0.3) + 180);
    }
    expect(scatterDecor(model, [], { seed: "x" })).toEqual([]);
  });
});
