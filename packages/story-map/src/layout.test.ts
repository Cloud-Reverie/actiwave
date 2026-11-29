import type { Graph } from "@actiwave/dsl";
import { describe, expect, it } from "vitest";
import { autoLayout, buildScrollModel, computeDepth, LAYER_GAP, layoutStory, SLOT_GAP, type ChoiceEdge } from "./index";

/**
 * 与线上《海底两万里·改编》同形状的长剧情（36 个节点）：
 * 开始 → 6 镜直链 → 2 选 → 汇合 → 4 镜 → 2 选 → 汇合 → 13 镜 → 3 选 → 3 个结局。
 * 连线全是无文字的顺序线，分叉全靠选择卡的跳转（选择线）。
 */
function longScroll(): { graph: Graph; choices: ChoiceEdge[] } {
  const nodes: Graph["nodes"] = [{ id: "start", kind: "start" }];
  const edges: Graph["edges"] = [];
  const choices: ChoiceEdge[] = [];
  let n = 0;
  const shot = () => {
    const id = `s${++n}`;
    nodes.push({ id, kind: "shot", shot: id });
    return id;
  };
  const chain = (from: string, count: number) => {
    let prev = from;
    for (let i = 0; i < count; i++) {
      const id = shot();
      edges.push({ from: prev, to: id });
      prev = id;
    }
    return prev;
  };
  const fork = (from: string, ways: number) => {
    const branches: string[] = [];
    for (let k = 0; k < ways; k++) {
      const id = shot();
      choices.push({ id: `choice:${from}-${k}`, from, to: id, label: `选项 ${k + 1}` });
      branches.push(id);
    }
    return branches;
  };
  const merge = (branches: string[]) => {
    const id = shot();
    for (const b of branches) edges.push({ from: b, to: id });
    return id;
  };
  let tail = chain("start", 6);
  tail = chain(merge(fork(tail, 2)), 4);
  tail = chain(merge(fork(tail, 2)), 13);
  fork(tail, 3).forEach((b, k) => {
    nodes.push({ id: `end${k}`, kind: "ending", shot: `end${k}` });
    edges.push({ from: b, to: `end${k}` });
  });
  return { graph: { nodes, edges }, choices };
}

const rowsOf = (pos: Record<string, { y: number }>) => new Set(Object.values(pos).map((p) => p.y / SLOT_GAP));
const colsOf = (pos: Record<string, { x: number }>) => new Set(Object.values(pos).map((p) => p.x / LAYER_GAP));

describe("layoutStory · 长剧情排成一条横带", () => {
  const { graph, choices } = longScroll();

  it("36 个节点：30 列、不超过 3 行，主线在第 0 行", () => {
    expect(graph.nodes).toHaveLength(36);
    const { pos, orphans } = layoutStory(graph, { choices });
    expect(orphans.size).toBe(0);
    expect(colsOf(pos).size).toBe(30);
    expect(rowsOf(pos).size).toBeLessThanOrEqual(3);
    for (const id of ["start", "s1", "s6", "s9", "s13", "s16", "s29"]) expect(pos[id]!.y, id).toBe(0);
    // 每个节点各占一格，没有叠卡
    const cells = new Set(Object.values(pos).map((p) => `${p.x},${p.y}`));
    expect(cells.size).toBe(36);
  });

  it("不传选择线就是旧口径：选择点之后的节点都成了走不到的", () => {
    const { orphans } = layoutStory(graph);
    expect(orphans.size).toBe(29);
  });

  it("走不到的节点排在主图下方成片，不再一镜一行", () => {
    const { pos } = layoutStory(graph);
    const mainBottom = Math.max(...["start", "s1", "s6"].map((id) => pos[id]!.y));
    const orphanYs = ["s10", "s11", "s12", "s13"].map((id) => pos[id]!.y);
    expect(Math.min(...orphanYs)).toBeGreaterThan(mainBottom);
    // 直链里的几镜同一行
    expect(new Set(orphanYs).size).toBe(1);
  });

  it("剧情回廊兜底与编辑器同一套坐标", () => {
    const model = buildScrollModel({ graph, choices, orientation: "lr" });
    const expected = layoutStory(graph, { choices }).pos;
    for (const node of model.nodes) {
      expect(node.center.x - 80, node.id).toBe(expected[node.id]!.x);
      expect(node.center.y - 50, node.id).toBe(expected[node.id]!.y);
    }
    expect(model.orphans).toEqual([]);
  });
});

describe("layoutStory · 深度", () => {
  const g: Graph = {
    nodes: [
      { id: "start", kind: "start" },
      { id: "a", kind: "shot", shot: "a" },
      { id: "b", kind: "shot", shot: "b" },
      { id: "c", kind: "ending", shot: "c" },
    ],
    edges: [
      { from: "start", to: "a" },
      { from: "b", to: "c" },
    ],
  };

  it("选择线参与深度：只靠选项跳到的分镜接在发问那一镜后面", () => {
    const depth = computeDepth(g, [{ id: "choice:x", from: "a", to: "b", label: "跟上去" }]);
    expect([depth.get("a"), depth.get("b"), depth.get("c")]).toEqual([1, 2, 3]);
    const { pos, orphans } = layoutStory(g, { choices: [{ id: "choice:x", from: "a", to: "b", label: "跟上去" }] });
    expect(orphans.size).toBe(0);
    expect(pos.b!.x).toBe(2 * LAYER_GAP);
  });

  it("成环的线不参与深度，算法必然结束", () => {
    const loop: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        { id: "b", kind: "shot", shot: "b" },
        { id: "c", kind: "shot", shot: "c" },
        { id: "x", kind: "shot", shot: "x" },
        { id: "y", kind: "shot", shot: "y" },
      ],
      edges: [
        { from: "start", to: "a" },
        { from: "a", to: "b" },
        { from: "b", to: "c" },
        { from: "c", to: "a", label: "再来一次" },
        // 走不到的一片自己也成环
        { from: "x", to: "y" },
        { from: "y", to: "x" },
      ],
    };
    const { depth, pos, orphans } = layoutStory(loop, { choices: [{ id: "choice:back", from: "c", to: "b", label: "回去" }] });
    expect([depth.get("a"), depth.get("b"), depth.get("c")]).toEqual([1, 2, 3]);
    expect(orphans).toEqual(new Set(["x", "y"]));
    expect([depth.get("x"), depth.get("y")]).toEqual([0, 1]);
    expect(Object.keys(pos)).toHaveLength(6);
  });

  it("问询线（回跳）不参与深度：问回前面的分镜不把它往后推", () => {
    const g2: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        { id: "b", kind: "shot", shot: "b" },
        { id: "c", kind: "shot", shot: "c" },
        { id: "q", kind: "shot", shot: "q" },
      ],
      edges: [
        { from: "start", to: "a" },
        { from: "a", to: "b" },
        { from: "b", to: "c" },
      ],
    };
    const choices: ChoiceEdge[] = [
      { id: "choice:ask-a", from: "c", to: "a", label: "↺ 再问一遍", revisit: true },
      { id: "choice:ask-q", from: "b", to: "q", label: "↺ 那是什么", revisit: true },
    ];
    const { depth, pos, orphans } = layoutStory(g2, { choices });
    expect(depth.get("a")).toBe(1);
    // 只能经问询到达的那一镜：接在发问那一镜后一列、下方一行；主线仍是直线
    expect(orphans.size).toBe(0);
    expect(depth.get("q")).toBe(3);
    expect(pos.q!.y).toBe(SLOT_GAP);
    expect([pos.a!.y, pos.b!.y, pos.c!.y]).toEqual([0, 0, 0]);
  });
});

describe("layoutStory · 行", () => {
  it("无文字顺序线同行；带文字或条件的单出边上下错开", () => {
    const g: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        { id: "b", kind: "shot", shot: "b" },
        { id: "c", kind: "shot", shot: "c" },
        { id: "d", kind: "shot", shot: "d" },
      ],
      edges: [
        { from: "start", to: "a" },
        { from: "a", to: "b" },
        { from: "b", to: "c", label: "继续" },
        { from: "c", to: "d", guard: { var: "hp", op: "gt", value: 0 } },
      ],
    };
    const { pos } = layoutStory(g);
    expect([pos.start!.y, pos.a!.y, pos.b!.y]).toEqual([0, 0, 0]);
    expect(pos.c!.y).not.toBe(pos.b!.y);
    expect(pos.d!.y).not.toBe(pos.c!.y);
  });

  it("分叉上下对称：两支 ±1；三支中间那支走直线", () => {
    const g: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        ...["p", "q", "r", "s", "t"].map((id) => ({ id, kind: "shot" as const, shot: id })),
      ],
      edges: [{ from: "start", to: "a" }],
    };
    const two = layoutStory(g, {
      choices: [
        { id: "choice:1", from: "a", to: "p", label: "上" },
        { id: "choice:2", from: "a", to: "q", label: "下" },
      ],
    }).pos;
    expect([two.p!.y, two.q!.y]).toEqual([-SLOT_GAP, SLOT_GAP]);
    const three = layoutStory(g, {
      choices: ["r", "s", "t"].map((to, k) => ({ id: `choice:${k}`, from: "a", to, label: `选项 ${k}` })),
    }).pos;
    expect([three.r!.y, three.s!.y, three.t!.y]).toEqual([-SLOT_GAP, 0, SLOT_GAP]);
  });

  it("汇合点回到主线那一行（父节点行位的中位数）", () => {
    const g: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        { id: "up", kind: "shot", shot: "up" },
        { id: "down", kind: "shot", shot: "down" },
        { id: "longer", kind: "shot", shot: "longer" },
        { id: "m", kind: "shot", shot: "m" },
      ],
      edges: [
        { from: "start", to: "a" },
        { from: "a", to: "up", label: "向上" },
        { from: "a", to: "down", label: "向下" },
        { from: "down", to: "longer" },
        { from: "up", to: "m" },
        { from: "longer", to: "m" },
      ],
    };
    const { pos, depth } = layoutStory(g);
    expect(depth.get("m")).toBe(4);
    expect(pos.m!.y).toBe(0);
  });

  it("手调过的出发方位优先：上出 → 上一行", () => {
    const g: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
      ],
      edges: [{ from: "start", to: "a" }],
    };
    expect(layoutStory(g, { prefs: { "start->a": "t" } }).pos.a!.y).toBe(-SLOT_GAP);
  });

  it("只整理上下：保留给定列位，只重排 y", () => {
    const { graph, choices } = longScroll();
    const columns = Object.fromEntries(graph.nodes.map((n, i) => [n.id, (i % 5) * LAYER_GAP]));
    const { pos } = layoutStory(graph, { choices, columns });
    for (const n of graph.nodes) expect(pos[n.id]!.x).toBe(columns[n.id]);
    // 挤在同一列的节点各占一行，不叠卡
    expect(new Set(Object.values(pos).map((p) => `${p.x},${p.y}`)).size).toBe(36);
  });

  it("tail：分章画卷的卷尾出口排在最右一列之后", () => {
    const g: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        { id: "exit", kind: "ending", shot: "exit" },
        { id: "b", kind: "shot", shot: "b" },
        { id: "c", kind: "shot", shot: "c" },
      ],
      edges: [
        { from: "start", to: "a" },
        { from: "a", to: "exit", label: "去下一章" },
        { from: "a", to: "b", label: "留下" },
        { from: "b", to: "c" },
      ],
    };
    const { pos } = layoutStory(g, { tail: ["exit"] });
    expect(pos.exit!.x).toBe(4 * LAYER_GAP);
    expect(pos.c!.x).toBe(3 * LAYER_GAP);
  });

  it("结局留在自己的列，不再统一挪到最右（早死结局不拉出横穿全图的长轨道）", () => {
    const g: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        { id: "dead", kind: "ending", shot: "dead" },
        { id: "b", kind: "shot", shot: "b" },
        { id: "c", kind: "shot", shot: "c" },
        { id: "end", kind: "ending", shot: "end" },
      ],
      edges: [
        { from: "start", to: "a" },
        { from: "a", to: "dead", label: "放弃" },
        { from: "a", to: "b", label: "坚持" },
        { from: "b", to: "c" },
        { from: "c", to: "end" },
      ],
    };
    const layout = autoLayout(g);
    expect(layout.dead!.x).toBe(2 * LAYER_GAP);
    expect(layout.end!.x).toBe(4 * LAYER_GAP);
  });
});

/**
 * 长主线挂很多坏结局：开始 → 主链 m1…mN（无文字顺序线），每 every 镜一个险关，
 * 险关用选择线分出「闯过去」（到下一镜）与一两个坏结局小支；末尾 3 个真结局。
 * deathFirst：险关里「选错」的选项排在「闯过去」前面（作者写选项的顺序不该影响主线）。
 */
function deathChain(len: number, every: number, opts: { beats?: 1 | 2; deathFirst?: boolean } = {}) {
  const nodes: Graph["nodes"] = [{ id: "start", kind: "start" }];
  const edges: Graph["edges"] = [{ from: "start", to: "m1" }];
  const choices: ChoiceEdge[] = [];
  const deaths: Array<{ parent: string; ending: string; first: string }> = [];
  for (let i = 1; i <= len; i++) nodes.push({ id: `m${i}`, kind: "shot", shot: `m${i}` });
  for (let i = 1; i < len; i++) {
    if (i % every !== 0) {
      edges.push({ from: `m${i}`, to: `m${i + 1}` });
      continue;
    }
    const go: ChoiceEdge = { id: `choice:m${i}-go`, from: `m${i}`, to: `m${i + 1}`, label: "闯过去" };
    const bad: ChoiceEdge[] = [];
    const count = (i / every) % 2 === 0 ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const ending = `d${i}-${k}`;
      nodes.push({ id: ending, kind: "ending", shot: ending });
      let first = ending;
      if (opts.beats === 2) {
        first = `b${i}-${k}`;
        nodes.push({ id: first, kind: "shot", shot: first });
        edges.push({ from: first, to: ending });
      }
      bad.push({ id: `choice:m${i}-bad${k}`, from: `m${i}`, to: first, label: "选错" });
      deaths.push({ parent: `m${i}`, ending, first });
    }
    choices.push(...(opts.deathFirst ? [...bad, go] : [go, ...bad]));
  }
  for (let k = 0; k < 3; k++) {
    nodes.push({ id: `true${k}`, kind: "ending", shot: `true${k}` });
    choices.push({ id: `choice:m${len}-end${k}`, from: `m${len}`, to: `true${k}`, label: `真结局 ${k + 1}` });
  }
  return { graph: { nodes, edges } as Graph, choices, deaths };
}

describe("layoutStory · 长主线挂坏结局", () => {
  const rowsOf = (pos: Record<string, { x: number; y: number }>) => new Set(Object.values(pos).map((p) => p.y / SLOT_GAP));
  const noOverlap = (pos: Record<string, { x: number; y: number }>) =>
    new Set(Object.values(pos).map((p) => `${p.x},${p.y}`)).size === Object.keys(pos).length;

  it("24 镜主链、每 3 镜一个险关：主线始终在第 0 行，坏结局在父节点下一列、挂在两旁", () => {
    const { graph, choices, deaths } = deathChain(24, 3);
    const { pos } = layoutStory(graph, { choices });
    for (let i = 1; i <= 24; i++) expect(pos[`m${i}`]).toEqual({ x: i * LAYER_GAP, y: 0 });
    for (const d of deaths) {
      expect(pos[d.ending]!.x).toBe(pos[d.parent]!.x + LAYER_GAP);
      expect(pos[d.ending]!.y).not.toBe(0);
    }
    // 一个坏结局挂下方；两个时第二个挂上方
    expect(pos["d3-0"]!.y).toBe(SLOT_GAP);
    expect(pos["d6-0"]!.y).toBe(SLOT_GAP);
    expect(pos["d6-1"]!.y).toBe(-SLOT_GAP);
    expect(noOverlap(pos)).toBe(true);
    // 末尾的真结局走得一样远，照旧上下对称展开、排在最右
    expect(["true0", "true1", "true2"].map((id) => pos[id])).toEqual([
      { x: 25 * LAYER_GAP, y: -SLOT_GAP },
      { x: 25 * LAYER_GAP, y: 0 },
      { x: 25 * LAYER_GAP, y: SLOT_GAP },
    ]);
  });

  it("高度不随坏结局数量增长：每镜都是险关（30 多个坏结局）仍只占 3 行", () => {
    const sparse = deathChain(24, 6);
    const dense = deathChain(24, 1);
    expect(dense.deaths.length).toBeGreaterThan(30);
    const a = layoutStory(sparse.graph, { choices: sparse.choices }).pos;
    const b = layoutStory(dense.graph, { choices: dense.choices }).pos;
    expect([...rowsOf(a)].sort()).toEqual([-1, 0, 1]);
    expect([...rowsOf(b)].sort()).toEqual([-1, 0, 1]);
    expect(noOverlap(b)).toBe(true);
  });

  it("选项顺序不影响主线：「选错」写在「闯过去」前面也一样", () => {
    const { graph, choices } = deathChain(24, 1, { deathFirst: true });
    const { pos } = layoutStory(graph, { choices });
    for (let i = 1; i <= 24; i++) expect(pos[`m${i}`]!.y).toBe(0);
    expect(noOverlap(pos)).toBe(true);
  });

  it("两拍的坏结局（一镜 + 结局）：每镜都是险关时也不超过 4 行、不压主线；隔得开时整条挂在下一行", () => {
    const { graph, choices, deaths } = deathChain(24, 1, { beats: 2 });
    const { pos } = layoutStory(graph, { choices });
    for (let i = 1; i <= 24; i++) expect(pos[`m${i}`]!.y).toBe(0);
    for (const d of deaths) {
      expect(pos[d.first]!.x).toBe(pos[d.parent]!.x + LAYER_GAP);
      expect(pos[d.ending]!.x).toBe(pos[d.parent]!.x + 2 * LAYER_GAP);
    }
    const rows = rowsOf(pos);
    expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(3);
    expect(noOverlap(pos)).toBe(true);
    // 险关隔得开时，两拍小支整条挂在下一行
    const loose = deathChain(24, 3, { beats: 2 });
    const p = layoutStory(loose.graph, { choices: loose.choices }).pos;
    expect([p["b3-0"]!.y, p["d3-0"]!.y]).toEqual([SLOT_GAP, SLOT_GAP]);
  });

  it("走得一样远时：不再汇合的认后面内容多的为主干（末尾险关），会汇合的仍对称展开", () => {
    // 末尾险关：主线只剩一镜加三个真结局，坏结局小支也是两拍，一样远
    const tail: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "m1", kind: "shot", shot: "m1" },
        { id: "m2", kind: "shot", shot: "m2" },
        { id: "b", kind: "shot", shot: "b" },
        { id: "d", kind: "ending", shot: "d" },
        ...[0, 1, 2].map((k) => ({ id: `t${k}`, kind: "ending" as const, shot: `t${k}` })),
      ],
      edges: [
        { from: "start", to: "m1" },
        { from: "b", to: "d" },
      ],
    };
    const tailChoices: ChoiceEdge[] = [
      { id: "choice:bad", from: "m1", to: "b", label: "选错" },
      { id: "choice:go", from: "m1", to: "m2", label: "闯过去" },
      ...[0, 1, 2].map((k) => ({ id: `choice:t${k}`, from: "m2", to: `t${k}`, label: `真结局 ${k + 1}` })),
    ];
    const a = layoutStory(tail, { choices: tailChoices }).pos;
    expect([a.m1!.y, a.m2!.y, a.t1!.y]).toEqual([0, 0, 0]);
    expect([a.b!.y, a.d!.y]).toEqual([SLOT_GAP, SLOT_GAP]);
    // 两支一样远、最后汇合到同一个结局：并列的选项，上下对称
    const merge: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        { id: "b", kind: "shot", shot: "b" },
        { id: "x", kind: "ending", shot: "x" },
        { id: "y", kind: "ending", shot: "y" },
      ],
      edges: [
        { from: "start", to: "a", label: "甲" },
        { from: "start", to: "b", label: "乙" },
        { from: "a", to: "x" },
        { from: "a", to: "y" },
        { from: "b", to: "y" },
      ],
    };
    const m = layoutStory(merge).pos;
    expect(m.a!.y).toBe(-m.b!.y);
    expect(m.a!.y).not.toBe(0);
  });

  it("剧情回廊兜底同一口径：坏结局不堆到最右一列", () => {
    const { graph, choices, deaths } = deathChain(24, 3);
    const layout = autoLayout(graph, { choices });
    const right = Math.max(...Object.values(layout).map((p) => p.x));
    for (const d of deaths) expect(layout[d.ending]!.x).toBeLessThan(right);
  });
});
