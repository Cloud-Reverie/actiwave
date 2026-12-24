import type { Graph } from "@actiwave/dsl";
import { describe, expect, it } from "vitest";
import { autoLayout, buildScrollModel, segmentHitsRect, type ScrollModel } from "./index";

/** 开始 → 灯火便利店 → 选项（躲进地铁站 / 冲进雨里）→ 两个结局；另有一个走不到的分镜 */
const graph: Graph = {
  nodes: [
    { id: "start", kind: "start" },
    { id: "shop", kind: "shot", shot: "s_shop" },
    { id: "metro", kind: "shot", shot: "s_metro" },
    { id: "rain", kind: "shot", shot: "s_rain" },
    { id: "home", kind: "ending", shot: "e_home" },
    { id: "dawn", kind: "ending", shot: "e_dawn" },
    { id: "lost", kind: "shot", shot: "s_lost" },
  ],
  edges: [
    { from: "start", to: "shop" },
    { from: "shop", to: "metro", label: "躲进地铁站" },
    { from: "shop", to: "rain", label: "冲进雨里" },
    { from: "metro", to: "dawn" },
    { from: "metro", to: "home", guard: { var: "courage", op: "gte", value: 1 } },
    { from: "rain", to: "home" },
    { from: "lost", to: "home" },
  ],
};

/** 每条轨道的中间段都不穿过任何节点（自身两端除外） */
function expectTracksAvoidNodes(model: ScrollModel<unknown>) {
  for (const t of model.tracks) {
    if (t.edgeIndex < 0) continue;
    for (let i = 1; i < t.points.length - 2; i++) {
      for (const n of model.nodes) {
        if (n.id === t.from || n.id === t.to) continue;
        expect(segmentHitsRect(t.points[i]!, t.points[i + 1]!, n.outline, 0), `${t.id} 穿过 ${n.id}`).toBe(false);
      }
    }
  }
}

describe("buildScrollModel · 横向（编辑视图）", () => {
  const model = buildScrollModel({
    graph,
    orientation: "lr",
    focus: "metro",
    status: (shotId) => ({ thumb: `${shotId}.jpg` }),
  });

  it("路线、出口、闲置三档", () => {
    expect(model.route).toEqual(["start", "shop", "metro"]);
    const tier = (id: string) => model.tracks.find((t) => t.id === id)!.tier;
    expect(tier("start->shop")).toBe("route");
    expect(tier("shop->metro")).toBe("route");
    expect(tier("metro->dawn")).toBe("exit");
    expect(tier("metro->home")).toBe("exit");
    expect(tier("shop->rain")).toBe("idle");
    expect(tier("rain->home")).toBe("idle");
    // 选项点主干取分支里的最高档
    expect(tier("shop:trunk")).toBe("route");
  });

  it("分叉处一个选项点；分支从选项点出发，共用竖向主干", () => {
    const shopDot = model.choiceDots.find((d) => d.node === "shop")!;
    expect(shopDot).toBeDefined();
    const shop = model.nodes.find((n) => n.id === "shop")!;
    expect(shopDot.y).toBe(shop.center.y);
    expect(shopDot.x).toBe(shop.rect.x + shop.rect.w + 34);
    const branches = model.tracks.filter((t) => t.from === "shop" && t.edgeIndex >= 0);
    expect(new Set(branches.map((t) => t.points[1]!.x)).size).toBe(1);
  });

  it("选项文字在分支上，条件闸给出守卫文字", () => {
    expect(model.tracks.find((t) => t.id === "shop->rain")!.label?.text).toBe("冲进雨里");
    expect(model.gates).toHaveLength(1);
    expect(model.gates[0]).toMatchObject({ edge: "metro->home", text: "courage ≥ 1", tier: "exit" });
  });

  it("条件闸不与选项文字挤在一起", () => {
    const g: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        { id: "b", kind: "shot", shot: "b" },
        { id: "c", kind: "ending", shot: "c" },
      ],
      edges: [
        { from: "start", to: "a" },
        { from: "a", to: "b", label: "血量尚存", guard: { var: "hp", op: "gte", value: 40 } },
        { from: "a", to: "c", label: "重伤", guard: { var: "hp", op: "lt", value: 40 } },
      ],
    };
    for (const orientation of ["lr", "tb"] as const) {
      const m = buildScrollModel({ graph: g, orientation });
      for (const gate of m.gates) {
        const label = m.tracks.find((t) => t.id === gate.edge)!.label!;
        // 水平段上的文字：与闸相距 ≥ 48 或闸文字改到下方；竖直段旁的文字：在闸下方且错开
        const apart =
          label.anchor === "start"
            ? label.y - gate.y >= 20
            : Math.hypot(gate.x - label.x, gate.y - (label.y + 8)) >= 48 || gate.textSide === "below";
        expect(apart, `${orientation} ${gate.edge}`).toBe(true);
        // 闸不贴着目标端口
        const end = m.tracks.find((t) => t.id === gate.edge)!.points.at(-1)!;
        expect(Math.hypot(gate.x - end.x, gate.y - end.y), `${orientation} ${gate.edge} 贴端口`).toBeGreaterThanOrEqual(24);
      }
    }
  });

  it("守卫的字多时往段尾挪，不压到起点那一幕底下；字少的差不多和闸对齐", () => {
    const g: Graph = {
      nodes: [
        { id: "start", kind: "start" },
        { id: "a", kind: "shot", shot: "a" },
        { id: "b", kind: "shot", shot: "b" },
        { id: "end", kind: "ending", shot: "end" },
      ],
      edges: [
        { from: "start", to: "a" },
        { from: "a", to: "b", guard: { visited: "ch_wreck", value: true } },
        { from: "b", to: "end", guard: { var: "hp", op: "gte", value: 4 } },
      ],
    };
    const m = buildScrollModel({
      graph: g,
      orientation: "lr",
      chapterTitle: () => "瓦尼科罗沉船",
      layout: { start: { x: 0, y: 0 }, a: { x: 300, y: 0 }, b: { x: 600, y: 0 }, end: { x: 900, y: 0 } },
    });
    const long = m.gates.find((x) => x.edge === "a->b")!;
    const from = m.tracks.find((t) => t.id === long.edge)!.points[0]!;
    expect(long).toMatchObject({ text: "去过「瓦尼科罗沉船」", textSide: "below" });
    // 10 个字约 120 宽，左边从起点的右边缘开始
    expect(long.textX! - 60).toBeGreaterThan(from.x);
    const short = m.gates.find((x) => x.edge === "b->end")!;
    expect(Math.abs((short.textX ?? short.x) - short.x)).toBeLessThan(8);
  });

  it("焦点放大一档，状态注入节点", () => {
    const metro = model.nodes.find((n) => n.id === "metro")!;
    expect(metro.focus).toBe(true);
    expect(metro.rect.w).toBe(184);
    expect(metro.status).toEqual({ thumb: "s_metro.jpg" });
    expect(model.nodes.find((n) => n.id === "shop")!.rect.w).toBe(160);
  });

  it("未接入：走不到的分镜单独列出，它的轨道标为 orphan", () => {
    expect(model.orphans).toEqual(["lost"]);
    expect(model.tracks.find((t) => t.from === "lost")!.orphan).toBe(true);
    expect(model.tracks.filter((t) => t.orphan)).toHaveLength(1);
  });

  it("自动布局：两个选项上下对称，走不到的分镜排在主图下方", () => {
    const layout = autoLayout(graph);
    expect(layout.metro!.y).toBe(-layout.rain!.y);
    expect(layout.lost!.y).toBeGreaterThan(Math.max(...["start", "shop", "metro", "rain", "home", "dawn"].map((id) => layout[id]!.y)));
  });

  it("轨道不穿过任何节点", () => expectTracksAvoidNodes(model));

  it("尊重已存的端点方位偏好", () => {
    const withPref = buildScrollModel({ graph, orientation: "lr", edgePrefs: { "metro->dawn": "t" } });
    const metro = withPref.nodes.find((n) => n.id === "metro")!;
    const track = withPref.tracks.find((t) => t.id === "metro->dawn")!;
    expect(track.points[0]).toEqual({ x: metro.center.x, y: metro.rect.y });
    // 另一条出边单独走，不再经过选项点
    expect(withPref.choiceDots.find((d) => d.node === "metro")).toBeUndefined();
  });
});

describe("buildScrollModel · 竖向（竖屏回廊）", () => {
  const model = buildScrollModel({ graph, orientation: "tb", focus: "rain" });

  it("从上往下，画框缩小，结局落在底部同一行", () => {
    const y = (id: string) => model.nodes.find((n) => n.id === id)!.center.y;
    expect(y("shop")).toBeGreaterThan(y("start"));
    expect(y("metro")).toBeGreaterThan(y("shop"));
    expect(y("home")).toBe(y("dawn"));
    expect(y("home")).toBeGreaterThan(y("metro"));
    expect(model.nodes.find((n) => n.id === "shop")!.rect).toMatchObject({ w: 120, h: 74 });
    expect(model.nodes.find((n) => n.id === "rain")!.rect).toMatchObject({ w: 132, h: 82 });
  });

  it("出端口在名牌下方，选项点在其正下方", () => {
    const shop = model.nodes.find((n) => n.id === "shop")!;
    const trunk = model.tracks.find((t) => t.id === "shop:trunk")!;
    expect(trunk.points[0]).toEqual({ x: shop.center.x, y: shop.rect.y + shop.rect.h + 28 });
    expect(model.choiceDots.find((d) => d.node === "shop")!.x).toBe(shop.center.x);
  });

  it("轨道不穿过任何节点", () => expectTracksAvoidNodes(model));
});

describe("性能", () => {
  it("200 个节点的长卷在 1 秒内建模，轨道不穿节点", () => {
    const nodes: Graph["nodes"] = [{ id: "start", kind: "start" }];
    const edges: Graph["edges"] = [];
    for (let i = 0; i < 200; i++) nodes.push({ id: `n${i}`, kind: i % 25 === 24 ? "ending" : "shot", shot: `s${i}` });
    edges.push({ from: "start", to: "n0" });
    for (let i = 0; i < 200; i++) {
      if (nodes[i + 1]!.kind === "ending") continue;
      if (i + 1 < 200) edges.push({ from: `n${i}`, to: `n${i + 1}`, label: "继续" });
      if (i + 7 < 200) edges.push({ from: `n${i}`, to: `n${i + 7}`, label: "跳过" });
    }
    const t0 = performance.now();
    const model = buildScrollModel({ graph: { nodes, edges }, orientation: "lr", focus: "n120" });
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(model.tracks.length).toBeGreaterThan(300);
    expect(model.route.at(-1)).toBe("n120");
  });
});

describe("不画出来的下一幕（章节路线）", () => {
  const graph: Graph = {
    nodes: [{ id: "start", kind: "start" }, { id: "a", kind: "shot", shot: "a" }, { id: "b", kind: "shot", shot: "b" }, { id: "c", kind: "ending", shot: "c" }],
    edges: [{ from: "start", to: "a" }, { from: "b", to: "c" }],
  };
  it("没有连线也算走得到，不多画轨道，前面的连线照样点亮", () => {
    expect(buildScrollModel({ graph, orientation: "lr" }).orphans).toEqual(["b", "c"]);
    const model = buildScrollModel({ graph, orientation: "lr", focus: "c", hops: [{ from: "a", to: "b" }, { from: "a", to: "gone" }] });
    expect(model.orphans).toEqual([]);
    expect(model.route).toEqual(["start", "a", "b", "c"]);
    expect(model.tracks.filter((t) => t.kind === "guard").map((t) => t.tier)).toEqual(["route", "route"]);
    expect(model.nodes.map((n) => n.rect.x)).toEqual([...model.nodes.map((n) => n.rect.x)].sort((x, y) => x - y));
  });
});

describe("选择线（选择卡选项）", () => {
  const g: Graph = {
    nodes: [
      { id: "start", kind: "start" },
      { id: "a", kind: "shot", shot: "a" },
      { id: "b", kind: "shot", shot: "b" },
      { id: "c", kind: "ending", shot: "c" },
    ],
    edges: [
      { from: "start", to: "a" },
      { from: "a", to: "c" },
    ],
  };
  const model = buildScrollModel({
    graph: g,
    orientation: "lr",
    focus: "b",
    choices: [
      { id: "choice:opt1", from: "a", to: "b", label: "跟上去" },
      { id: "choice:ghost", from: "a", to: "missing", label: "坏引用" },
    ],
  });

  it("与图边一起经过选项点，带选项文字，类型为 choice", () => {
    expect(model.choiceDots.map((d) => d.node)).toEqual(["a"]);
    const choice = model.tracks.find((t) => t.id === "choice:opt1")!;
    expect(choice).toMatchObject({ kind: "choice", edgeIndex: -1, label: { text: "跟上去" } });
    expect(model.tracks.find((t) => t.id === "a->c")!.kind).toBe("guard");
    expect(model.tracks.some((t) => t.id === "choice:ghost")).toBe(false);
  });

  it("只能经选项走到的分镜算可达，路线经过选择线", () => {
    expect(model.orphans).toEqual([]);
    expect(model.route).toEqual(["start", "a", "b"]);
    expect(model.tracks.find((t) => t.id === "choice:opt1")!.tier).toBe("route");
  });
});


describe("剧情回廊 · 走过的路", () => {
  it("给出 walked 时路线档 = 玩家走过的连线，没有出口档", () => {
    const walked = new Set(["start->shop", "shop->rain", "rain->home"]);
    const model = buildScrollModel({ graph, orientation: "tb", focus: "rain", walked: (k) => walked.has(k) });
    const tier = (id: string) => model.tracks.find((t) => t.id === id)!.tier;
    expect(tier("start->shop")).toBe("route");
    expect(tier("shop->rain")).toBe("route");
    expect(tier("rain->home")).toBe("route");
    expect(tier("shop->metro")).toBe("idle");
    expect(tier("metro->dawn")).toBe("idle");
    expect(tier("shop:trunk")).toBe("route");
    const onRoute = model.nodes.filter((n) => n.onRoute).map((n) => n.id).sort();
    expect(onRoute).toEqual(["home", "rain", "shop", "start"]);
  });
});
