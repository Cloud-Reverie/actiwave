import { describe, expect, it } from "vitest";
import {
  Project,
  SCHEMA_VERSION,
  collectConditionVars,
  ensureEdgeOrder,
  validateGraph,
  validateProject,
  type Project as ProjectT,
} from "./index";

/** 最小合法项目:start→shot→ending,hp 变量驱动分叉 */
function validProject(): ProjectT {
  return Project.parse({
    schemaVersion: SCHEMA_VERSION,
    meta: { title: "测试之作", tags: [] },
    premise: "民国上海,悬疑基调。",
    style: { prompt: "水彩手绘,暖色调" },
    variables: [
      { key: "hp", type: "number", initial: 100, min: 0, max: 100 },
      { key: "affinity", type: "number", initial: 0 },
      { key: "sawClue", type: "boolean", initial: false },
    ],
    codex: [
      {
        id: "hero",
        type: "character",
        name: "主角",
        profile: "谨慎的侦探,说话简短。",
        visual: { prompt: "青年男性,风衣", slots: [{ slot: "front", asset: { assetId: "ast_hero_1" } }] },
      },
      {
        id: "office",
        type: "scene",
        name: "事务所",
        visual: { prompt: "老式办公室,木质书桌", slots: [] },
      },
    ],
    graph: {
      nodes: [
        { id: "n_start", kind: "start" },
        { id: "n_s1", kind: "shot", shot: "s1" },
        { id: "n_good", kind: "ending", label: "真相大白" },
        { id: "n_bad", kind: "ending", label: "遗憾离场" },
      ],
      edges: [
        { from: "n_start", to: "n_s1" },
        { from: "n_s1", to: "n_good", guard: { all: [{ var: "hp", op: "gte", value: 20 }, { var: "sawClue", op: "eq", value: true }] } },
        { from: "n_s1", to: "n_bad", label: "兜底" },
      ],
    },
    shots: [
      {
        id: "s1",
        title: "开场",
        intent: "建立世界观,主角接到委托。",
        scene: "office",
        characters: ["hero"],
        beats: [
          { kind: "bg", scene: "office" },
          { kind: "sprite", character: "hero" },
          { kind: "line", character: "hero", text: "这案子,接了。" },
          { kind: "choice", options: [{ text: "查看线索", effects: [{ key: "sawClue", op: "set", value: true }] }] },
          { kind: "shot", prompt: "主角抬头,窗外霓虹", durationMs: 4000, scene: "office", characters: ["hero"] },
        ],
        effects: [{ key: "affinity", op: "add", value: 5 }],
      },
    ],
  }) as ProjectT;
}

describe("dsl schema v1", () => {
  it("最小合法项目:parse + validate 全通过", () => {
    const p = validProject();
    expect(validateProject(p)).toEqual([]);
  });

  it("schemaVersion 不符 → parse 拒绝", () => {
    const p = validProject() as unknown as Record<string, unknown>;
    expect(() => Project.parse({ ...p, schemaVersion: 99 })).toThrow();
  });

  it("守卫引用未声明变量 → validate 报悬空引用", () => {
    const p = validProject();
    (p.graph.edges[1]!.guard as { all: Array<{ var: string }> }).all[0]!.var = "mana";
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes("mana"))).toBe(true);
  });

  it("类型不匹配:number 守卫配字符串值 → 拒", () => {
    const p = validProject();
    const leaf = (p.graph.edges[1]!.guard as { all: Array<{ value: unknown }> }).all[0]!;
    leaf.value = "高";
    expect(validateProject(p).some((i) => i.message.includes("类型"))).toBe(true);
  });

  it("gt 用于 boolean 变量 → 拒", () => {
    const p = validProject();
    (p.graph.edges[1]!.guard as { all: Array<{ var: string; op: string; value: unknown }> }).all[0] = {
      var: "sawClue", op: "gt", value: true,
    };
    expect(validateProject(p).some((i) => i.message.includes("仅适用于 number"))).toBe(true);
  });

  it("add 用于 boolean 变量(效果) → 拒", () => {
    const p = validProject();
    p.shots[0]!.effects[0] = { key: "sawClue", op: "add", value: 1 };
    expect(validateProject(p).some((i) => i.message.includes("add 仅适用"))).toBe(true);
  });

  it("分镜引用不存在的场景/角色 → 拒", () => {
    const p = validProject();
    p.shots[0]!.scene = "ghost_house";
    p.shots[0]!.characters = ["ghost"];
    const issues = validateProject(p);
    expect(issues.filter((i) => i.message.includes("不在设定集")).length).toBeGreaterThanOrEqual(2);
  });

  it("缺 start / 缺 ending / 自环 / 悬空节点引用 → 各自报错", () => {
    const p = validProject();
    p.graph.nodes = p.graph.nodes.filter((n) => n.kind !== "start" && n.kind !== "ending");
    p.graph.edges.push({ from: "n_s1", to: "n_s1", label: "自环" });
    p.graph.edges.push({ from: "ghost", to: "n_s1" });
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes("start"))).toBe(true);
    expect(issues.some((i) => i.message.includes("ending"))).toBe(true);
    expect(issues.some((i) => i.message.includes("自环"))).toBe(true);
    expect(issues.some((i) => i.message.includes("from 节点"))).toBe(true);
  });

  it("守卫边排在兜底边之后 → 拒(求值序规则)", () => {
    const p = validProject();
    // 原 [start→s1, s1→good(守卫), s1→bad(兜底)] 合法;把守卫边挪到兜底边之后 → 非法
    p.graph.edges = [p.graph.edges[0]!, p.graph.edges[2]!, p.graph.edges[1]!];
    expect(validateProject(p).some((i) => i.message.includes("永不命中"))).toBe(true);
  });

  it("变量重复声明 / initial 类型不符 / min>max → 拒", () => {
    const p = validProject();
    p.variables.push({ key: "hp", type: "number", initial: 0 });
    p.variables.push({ key: "weird", type: "number", initial: "0" } as never);
    p.variables.push({ key: "range", type: "number", initial: 5, min: 10, max: 3 });
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes("重复声明"))).toBe(true);
    expect(issues.some((i) => i.message.includes("initial 类型"))).toBe(true);
    expect(issues.some((i) => i.message.includes("min(10) > max(3)"))).toBe(true);
  });
});

describe("validateGraph(画布保存路径)", () => {
  it("合法图 + 正确上下文 → 通过", () => {
    const p = validProject();
    expect(
      validateGraph(p.graph, { variables: p.variables, shotIds: new Set(p.shots.map((s) => s.id)) }),
    ).toEqual([]);
  });

  it("shot 节点引用不存在的分镜 / 守卫引用未声明变量 → 各自报错", () => {
    const p = validProject();
    const g = structuredClone(p.graph);
    g.nodes.push({ id: "n_s9", kind: "shot", shot: "s9" });
    g.edges.push({ from: "n_s1", to: "n_bad", guard: { var: "mana", op: "gte", value: 1 } });
    const issues = validateGraph(g, { variables: p.variables, shotIds: new Set(["s1"]) });
    expect(issues.some((i) => i.message.includes('分镜 "s9" 不存在'))).toBe(true);
    expect(issues.some((i) => i.message.includes('未声明的变量 "mana"'))).toBe(true);
  });
});

describe("ensureEdgeOrder", () => {
  it("守卫边排前、无守卫兜底边殿后(同源求值序)", () => {
    const edges = ensureEdgeOrder([
      { from: "a", to: "b" },
      { from: "a", to: "c", guard: { var: "hp", op: "gte", value: 1 } },
      { from: "a", to: "d" },
    ]);
    expect(edges.map((e) => e.to)).toEqual(["c", "b", "d"]);
  });
});

describe("collectConditionVars(变量引用计数)", () => {
  it("递归收集且/或/非,按出现次数累计", () => {
    const names = collectConditionVars({
      all: [
        { var: "trust", op: "gte", value: 2 },
        { any: [{ var: "trust", op: "eq", value: 1 }, { not: { var: "seen_key", op: "eq", value: true } }] },
      ],
    });
    expect(names.sort()).toEqual(["seen_key", "trust", "trust"]);
  });

  it("单叶子返回单元素", () => {
    expect(collectConditionVars({ var: "hp", op: "lt", value: 3 })).toEqual(["hp"]);
  });
});
