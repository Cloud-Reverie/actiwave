import { describe, expect, it } from "vitest";
import { EntityCard, Shot, type Graph } from "@actiwave/dsl";
import { BACKDROP_PROMPT_GUARD, BACKDROP_PROMPT_LIMIT, backdropPrompt, lineContext, lineShotOrder } from "./backdrop-prompt";

const base = {
  orientation: "landscape" as const,
  title: "上元灯楼",
  synopsis: "上元夜,一封没有署名的信把你引到灯楼下。",
  stylePrompt: "唐代青绿山水,夜色,灯火",
  lineTitle: "苏绾线",
  summaries: ["宫门外收到腰牌", "灯楼顶层见到林照"],
  scenes: [{ name: "宫门", visual: "朱红宫门,石狮" }, { name: "灯楼" }],
};

describe("画卷背景提示词(ADR-063 C9)", () => {
  it("横版:尺寸与留白要求、画风、故事、本线经过、地点都在,护栏在最后", () => {
    const p = backdropPrompt(base);
    expect(p).toContain("2048×576");
    expect(p).toContain("中间一条横向区域开阔");
    expect(p).toContain("画风:唐代青绿山水");
    expect(p).toContain("这条线的经过:宫门外收到腰牌;灯楼顶层见到林照");
    expect(p).toContain("主要地点:宫门(朱红宫门,石狮);灯楼");
    expect(p.endsWith(BACKDROP_PROMPT_GUARD)).toBe(true);
  });

  it("竖版换构图说明;空的段落不写;作者补充放在后面", () => {
    const p = backdropPrompt({ ...base, orientation: "portrait", synopsis: "", scenes: [], note: "雪夜" });
    expect(p).toContain("576×2048");
    expect(p).not.toContain("故事:");
    expect(p).not.toContain("主要地点");
    expect(p).toContain("作者补充:雪夜");
  });

  it("本线经过按连线顺序取分镜简介;地点只取拍描述里提到的,按第一次出现排", () => {
    const graph: Graph = {
      nodes: [{ id: "n0", kind: "start" }, { id: "n2", kind: "ending", shot: "tower" }, { id: "n1", kind: "shot", shot: "gate" }, { id: "nx", kind: "shot", shot: "lost" }],
      edges: [{ from: "n0", to: "n1" }, { from: "n1", to: "n2" }],
    };
    expect(lineShotOrder(graph)).toEqual(["gate", "tower", "lost"]);
    const shots = [
      Shot.parse({ id: "tower", title: "灯楼", beats: [{ id: "b2", description: "@灯楼 顶层" }] }),
      Shot.parse({ id: "gate", title: "宫门", summary: "宫门外收到腰牌", beats: [{ id: "b1", description: "@宫门 前灯火通明" }] }),
    ];
    const codex = [
      EntityCard.parse({ id: "tower_p", type: "scene", name: "灯楼", visual: { prompt: "高耸的木楼", slots: [] } }),
      EntityCard.parse({ id: "gate_p", type: "scene", name: "宫门", visual: { prompt: "", slots: [] } }),
      EntityCard.parse({ id: "river", type: "scene", name: "渭水", visual: { prompt: "", slots: [] } }),
      EntityCard.parse({ id: "su", type: "character", name: "苏绾", visual: { prompt: "", slots: [] } }),
    ];
    expect(lineContext(graph, shots, codex)).toEqual({
      summaries: ["宫门外收到腰牌", "灯楼"],
      scenes: [{ name: "宫门", visual: "" }, { name: "灯楼", visual: "高耸的木楼" }],
    });
  });

  it("再长也不超过渠道上限,护栏不被截掉", () => {
    const long = "很长的描述".repeat(500);
    const p = backdropPrompt({ ...base, stylePrompt: long, synopsis: long, summaries: Array(40).fill(long), note: long });
    expect(p.length).toBeLessThanOrEqual(BACKDROP_PROMPT_LIMIT);
    expect(p.endsWith(BACKDROP_PROMPT_GUARD)).toBe(true);
  });
});
