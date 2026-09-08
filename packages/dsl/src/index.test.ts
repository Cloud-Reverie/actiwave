import { describe, expect, it } from "vitest";
import {
  Project,
  Beat,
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
        { id: "n_good", kind: "ending", shot: "s_end_good" },
        { id: "n_bad", kind: "ending", shot: "s_end_bad" },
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
        beats: [
          {
            durationMs: 4000,
            description: "@office 外滩晨雾,@主角 接到委托信",
            shotSize: "中景",
            cameraMove: "推",
            lighting: "晨光斜照",
            dialogue: [{ speaker: "主角", text: "这案子,接了。" }],
            sfx: "远处汽笛",
          },
          { durationMs: 2000, description: "@主角 沉思", shotSize: "特写", cameraMove: "固定" },
        ],
        effects: [{ key: "affinity", op: "add", value: 5 }],
      },
      {
        id: "s_end_good",
        title: "真相大白",
        intent: "好结局:晨光落地。",
        beats: [{ durationMs: 3000, description: "@主角 推开事务所的门,晨光散尽雾气。", shotSize: "全景", cameraMove: "固定", lighting: "晨光", dialogue: [{ speaker: "旁白", text: "雾散了。" }], sfx: "" }],
        effects: [],
      },
      {
        id: "s_end_bad",
        title: "遗憾离场",
        intent: "坏结局:人没入雾中。",
        beats: [{ durationMs: 3000, description: "@主角 的背影消失在雾巷深处。", shotSize: "远景", cameraMove: "拉", lighting: "", dialogue: [], sfx: "" }],
        effects: [],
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

  it("@ 引用不存在的实体 → 拒", () => {
    const p = validProject();
    p.shots[0]!.beats[0]!.description = "@ghost 现身,@主角 后退";
    p.shots[0]!.beats[0]!.dialogue = [{ speaker: "旁白", text: "雾中传来 @ghost 的低语" }];
    const issues = validateProject(p);
    expect(issues.filter((i) => i.message.includes("不在设定集中")).length).toBeGreaterThanOrEqual(2);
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

  it("ending 引用不存在的分镜 / 结局有出边 / 分镜被双节点引用 → 各自报错", () => {
    const p = validProject();
    p.graph.nodes.push({ id: "n_x", kind: "ending", shot: "s_ghost" });
    p.graph.edges.push({ from: "n_bad", to: "n_s1", label: "结局回流" });
    p.graph.nodes.push({ id: "n_s1b", kind: "shot", shot: "s1" });
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes('分镜 "s_ghost" 不存在'))).toBe(true);
    expect(issues.some((i) => i.message.includes("结局节点不能有出边"))).toBe(true);
    expect(issues.some((i) => i.message.includes("只能挂一个图节点"))).toBe(true);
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

describe("BeatVideoPrompt(ADR-026)", () => {
  const full = {
    id: "b1",
    durationMs: 3000,
    description: "测试",
    shotSize: "特写",
    cameraMove: "推",
    lighting: "冷光",
    dialogue: [],
    sfx: "心跳",
    videoprompt: {
      shotPrompt: "分镜提示词文本",
      motionPrompt: "运动提示词文本",
      origin: "template",
      edited: false,
    },
  };

  it("带 videoprompt 的拍往返保留快照", () => {
    const beat = Beat.parse(full);
    expect(beat.videoprompt).toEqual(full.videoprompt);
  });

  it("旧 doc(无 videoprompt)parse 通过,字段缺省 undefined(零迁移)", () => {
    const { videoprompt: _drop, ...legacy } = full;
    const beat = Beat.parse(legacy);
    expect(beat.videoprompt).toBeUndefined();
    expect(beat.shotSize).toBe("特写");
  });

  it("strict:videoprompt 内未知字段拒绝", () => {
    expect(() =>
      Beat.parse({ ...full, videoprompt: { ...full.videoprompt, extra: 1 } }),
    ).toThrow();
  });

  it("origin 受控枚举,非法值拒绝", () => {
    expect(() =>
      Beat.parse({ ...full, videoprompt: { ...full.videoprompt, origin: "gpt" } }),
    ).toThrow();
  });
});
