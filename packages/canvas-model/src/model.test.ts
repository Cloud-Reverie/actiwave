import { describe, expect, it } from "vitest";
import { Shot, type Storyline } from "@actiwave/dsl";
import { formatNodeRef, parseNodeRef } from "./ids";
import { creatableIn, editableIn, formIn, LAYERS } from "./layers";
import { creatableFrom, portSpec, shotEdgeRule } from "./ports";
import { EDITORS, KINDS, NODE_KINDS } from "./kinds";
import { FIELDS, TARGET_KINDS } from "./fields";
import { shotCanvas } from "./project-shot";
import { shotIssues } from "./validate";
import { shotAssetUses } from "./assets";

describe("节点引用 种类:标识", () => {
  it("只在第一个冒号处分开;种类不认识、标识为空的不认", () => {
    expect(parseNodeRef("beat:b3")).toEqual({ kind: "beat", id: "b3" });
    expect(parseNodeRef("beat:old:id")).toEqual({ kind: "beat", id: "old:id" });
    expect(formatNodeRef({ kind: "choice", id: "c1" })).toBe("choice:c1");
    for (const bad of ["", "beat", "beat:", ":b3", "planet:b3", null, undefined]) expect(parseNodeRef(bad)).toBeUndefined();
  });
});

describe("目录与登记", () => {
  it("目录 13 行(开始 / 结局一行两种),编辑器 15 种,每个可翻译字段都登记在能改它的对象上", () => {
    expect(NODE_KINDS.length).toBe(14);
    expect(Object.keys(KINDS)).toEqual([...NODE_KINDS]);
    expect(Object.keys(EDITORS).length).toBe(15);
    const translatable = TARGET_KINDS.flatMap((t) => FIELDS[t].filter((f) => f.translatable).map((f) => `${t}.${f.field}`));
    expect(translatable).toEqual([
      "shot.title", "shot.summary", "shot.ending.hint", "shot.echoes",
      "beat.card", "line.text", "choice.narration", "option.label", "option.lockedHint",
    ]);
  });
});

describe("各层配置", () => {
  it("一处编辑:选择只在分镜层改,剧情里折叠;分镜在分镜层是只读传送门", () => {
    expect(formIn("shot", "choice")).toBe("full");
    expect(formIn("storyline", "choice")).toBe("collapsed");
    expect(editableIn("storyline", "choice")).toBe(false);
    expect(editableIn("shot", "shot")).toBe(false);
    expect(creatableIn("shot", "beat")).toBe(true);
    expect(creatableIn("shot", "entity")).toBe(false);
    expect(LAYERS.structure.create).toEqual(["cast", "storyline", "variable"]);
  });
});

describe("端口与连线规则", () => {
  it("类型相同、方向对、登记过的线才能连;还没开放的期次不能连", () => {
    expect(shotEdgeRule({ kind: "beat", port: "trigger" }, { kind: "choice", port: "trigger" })?.writes).toBe("剧本 choices[].anchorBeat");
    expect(shotEdgeRule({ kind: "choice", port: "option:o1" }, { kind: "shot", port: "in" })?.writes).toBe("剧本 options[].goto");
    expect(shotEdgeRule({ kind: "choice", port: "option" }, { kind: "shot", port: "in" })).toBeUndefined(); // 选项口要带选项 id
    expect(shotEdgeRule({ kind: "choice", port: "trigger" }, { kind: "beat", port: "trigger" })).toBeUndefined();
    expect(shotEdgeRule({ kind: "beat", port: "trigger" }, { kind: "shot", port: "in" })).toBeUndefined();
    expect(shotEdgeRule({ kind: "image", port: "image" }, { kind: "beat", port: "first" })?.writes).toBe("画布板 beats[].first");
    expect(shotEdgeRule({ kind: "entity", port: "portrait" }, { kind: "image", port: "refs" })?.phase).toBe("2A");
    expect(shotEdgeRule({ kind: "beat", port: "lastFrame" }, { kind: "beat", port: "first" })).toBeUndefined(); // 接续在第 3 期
    expect(shotEdgeRule({ kind: "beat", port: "lastFrame" }, { kind: "beat", port: "first" }, { includeLater: true })?.phase).toBe("3");
    expect(shotEdgeRule({ kind: "sound", port: "sound" }, { kind: "beat", port: "sound" })).toBeUndefined();
    expect(portSpec("choice", "idle")?.capacity).toBe(4);
  });

  it("从端口拖出来新建:只列类型匹配、本层允许新建的节点", () => {
    expect(creatableFrom({ kind: "beat", port: "trigger", dir: "out" }, LAYERS.shot.create)).toEqual(["choice"]);
    expect(creatableFrom({ kind: "choice", port: "idle", dir: "in" }, LAYERS.shot.create)).toEqual(["beat", "video"]);
    expect(creatableFrom({ kind: "beat", port: "first", dir: "in" }, LAYERS.shot.create)).toEqual(["image"]);
    expect(creatableFrom({ kind: "beat", port: "first", dir: "in" }, LAYERS.shot.create, { includeLater: true })).toEqual(["image", "beat"]);
  });
});

const codex = [
  { id: "aqing", name: "阿青", type: "character" as const },
  { id: "inn", name: "客栈", type: "scene" as const },
];

function project() {
  const s1 = Shot.parse({
    id: "s1", title: "雨夜",
    beats: [
      { id: "b1", description: "@阿青 推开 @客栈 的门", dialogue: [{ id: "l1", speaker: "阿青", text: "有人吗 @老板" }], card: { entity: "inn" } },
      { id: "b2", description: "灯亮" },
    ],
    choices: [{
      id: "c1", anchorBeat: "b2", narration: "怎么办",
      idle: { clips: [{ src: { beat: "b2" } }] },
      options: [
        { id: "o1", label: "留下", effects: [{ key: "trust", op: "add", value: 1 }] },
        { id: "o2", label: "离开", goto: "s2" },
      ],
    }],
    effects: [{ key: "visited", op: "set", value: true }],
  });
  const s0 = Shot.parse({ id: "s0", title: "开场", beats: [{ id: "bx" }] });
  const s2 = Shot.parse({ id: "s2", title: "街口", beats: [{ id: "by" }], choices: [{ id: "c9", anchorBeat: "by", options: [{ id: "p1", label: "回去", goto: "s1" }, { id: "p2", label: "走" }] }] });
  const line: Pick<Storyline, "id" | "graph"> = {
    id: "main",
    graph: {
      nodes: [{ id: "start", kind: "start" }, { id: "n0", kind: "shot", shot: "s0" }, { id: "n1", kind: "shot", shot: "s1" }, { id: "n2", kind: "shot", shot: "s2" }],
      edges: [{ from: "start", to: "n0" }, { from: "n0", to: "n1" }, { from: "n1", to: "n2" }],
    },
  };
  const variables = [
    { key: "trust", type: "number" as const, initial: 0 },
    { key: "visited", type: "boolean" as const, initial: false },
  ];
  return { s0, s1, s2, line, variables };
}

describe("剧本 → 分镜层的节点与连线", () => {
  it("主轴、选择、出口、入口、引用层;入口只读", () => {
    const { s0, s1, s2, line, variables } = project();
    const c = shotCanvas(s1, { shots: [s0, s1, s2], storylines: [line], codex, variables });
    const byBand = (band: string) => c.nodes.filter((n) => n.band === band).map((n) => `${n.ref.kind}:${n.ref.id}`);
    expect(byBand("axis")).toEqual(["beat:b1", "beat:b2"]);
    expect(byBand("interaction")).toEqual(["choice:c1"]);
    expect(byBand("exit")).toEqual(["shot:s2"]); // 有选择时出口来自选项,不画判定线
    expect(byBand("entry")).toEqual(["shot:s0"]); // s2 既是出口又是入口(选项跳回来),只画一个传送门
    expect(byBand("reference")).toEqual(["entity:aqing", "entity:inn", "variable:$global.trust", "variable:$global.visited"]);
    const edges = c.edges.map((e) => `${e.style} ${e.from.node.kind}:${e.from.node.id}/${e.from.port} -> ${e.to.node.kind}:${e.to.node.id}/${e.to.port}`);
    expect(edges.filter((e) => e.startsWith("axis "))).toEqual(["axis beat:b1/next -> beat:b2/prev"]); // 主轴上一拍接下一拍
    expect(edges).toContain("manual beat:b2/trigger -> choice:c1/trigger");
    expect(edges).toContain("manual beat:b2/videoOut -> choice:c1/idle");
    expect(edges).toContain("manual choice:c1/option:o2 -> shot:s2/in");
    expect(edges).toContain("manual choice:c1/effect:o1 -> variable:$global.trust/write");
    expect(edges).toContain("readonly shot:s0/out -> beat:b1/entry");
    expect(edges).toContain("readonly shot:s2/out -> beat:b1/entry");
    expect(c.nodes.find((n) => n.ref.kind === "shot" && n.ref.id === "s2")).toMatchObject({ label: "街口", readonly: true });
  });

  it("没有选择时,出口来自剧情的判定线", () => {
    const { s0, s1, s2, line, variables } = project();
    const c = shotCanvas(s0, { shots: [s0, s1, s2], storylines: [line], codex, variables });
    expect(c.nodes.filter((n) => n.band === "exit").map((n) => n.ref.id)).toEqual(["s1"]);
    expect(c.edges.find((e) => e.style === "judgment")).toMatchObject({ from: { node: { kind: "shot", id: "s0" } }, to: { node: { kind: "shot", id: "s1" } } });
    expect(c.edges.some((e) => e.style === "axis")).toBe(false); // 只有一拍,没有顺序线
  });

  it("主轴的顺序线跟着拍的顺序走", () => {
    const { s0, s1, s2, line, variables } = project();
    const swapped = { ...s1, beats: [...s1.beats].reverse() };
    const c = shotCanvas(swapped, { shots: [s0, swapped, s2], storylines: [line], codex, variables });
    const axis = c.edges.filter((e) => e.style === "axis").map((e) => `${e.from.node.id}/${e.from.port} -> ${e.to.node.id}/${e.to.port}`);
    expect(axis).toEqual(["b2/next -> b1/prev"]);
  });
});

describe("问题清单(不拦保存)", () => {
  it("@ 引用对不上、题卡不是人物、跳转目标不在、未声明的变量,标到节点和字段上", () => {
    const { s1, s2 } = project();
    const issues = shotIssues(s1, { codex, variables: [{ key: "trust", type: "number", initial: 0 }], shotIds: new Set(["s1", "s2"]) });
    const brief = issues.map((i) => `${i.level} ${i.node.kind}:${i.node.id} ${i.field ?? ""}${i.line ? `@${i.line}` : ""}`);
    expect(brief).toContain("issue beat:b1 card");
    expect(brief).toContain("issue beat:b1 text@l1");
    expect(brief).toContain("issue shot:s1 effects"); // visited 没声明
    expect(issues.find((i) => i.line === "l1")?.message).toContain("@老板");
    const gone = shotIssues(s2, { codex, variables: [], shotIds: new Set(["s2"]) });
    expect(gone).toEqual([expect.objectContaining({ node: { kind: "choice", id: "c9" }, field: "options.p1", level: "issue" })]);
  });
});

describe("分镜里引用素材的位置", () => {
  it("拍的视频和声音、台词配音、待机片段、回响配音、配乐各按位置报出来;拍引用的待机片段不算素材", () => {
    const shot = Shot.parse({
      id: "s1",
      beats: [
        { id: "ba", description: "", durationMs: 3000, video: { assetId: "v1" }, sound: { assetId: "s9" }, dialogue: [{ id: "l1", speaker: "旁白", text: "嗯", voice: { asset: { assetId: "a1" }, text: "嗯" } }] },
        { id: "bb", description: "", durationMs: 3000, video: null },
      ],
      choices: [{ id: "c1", anchorBeat: "ba", options: [{ id: "o1", label: "左" }, { id: "o2", label: "右" }], idle: { clips: [{ src: { beat: "ba" } }, { src: { asset: { assetId: "v2" } } }] } }],
      echoes: [{ speaker: "nemo", text: "我在", voice: { asset: { assetId: "a2" }, text: "我在" } }],
      bgm: { asset: { assetId: "m1" } },
    });
    expect(shotAssetUses(shot)).toEqual([
      { assetId: "v1", use: "video", at: "第 1 拍的视频" },
      { assetId: "s9", use: "sound", at: "第 1 拍的声音" },
      { assetId: "a1", use: "voice", at: "第 1 拍第 1 句的配音" },
      { assetId: "v2", use: "video", at: "第 1 个选择第 2 段待机片段" },
      { assetId: "a2", use: "voice", at: "第 1 条回响的配音" },
      { assetId: "m1", use: "bgm", at: "本镜配乐" },
    ]);
  });
});
