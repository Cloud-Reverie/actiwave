/**
 * 剧本 → 分镜层画布上的节点与连线(第 1 期:主轴、选择、入口出口、引用层;画布板的图片节点和自动连线在第 2A 期)。
 * 节点按带排布,打开即整齐:主轴(节拍从左到右)、交互与出口(主轴右侧)、入口(最左)、引用层(设定、变量)。
 * 连线不另存,这里从字段推出来;只读的线(入口、引用)标出来,画布上不能改。
 * 入口线画到第一拍的 "entry"、引用线画到节拍的 "mention":这两个只是画线的落点,不是能连线的端口。
 */
import { displayVar, extractMentions, varKeyOf, type EntityCard, type Shot, type Storyline, type VariableDecl } from "@actiwave/dsl";
import type { NodeRef } from "./ids";

export type CanvasBand = "axis" | "interaction" | "exit" | "entry" | "reference";

export interface CanvasNode {
  ref: NodeRef;
  band: CanvasBand;
  /** 带内的顺序 */
  order: number;
  label: string;
  /** 只读:入口出口传送门、设定和变量的引用 */
  readonly: boolean;
}

export interface CanvasEdge {
  id: string;
  from: { node: NodeRef; port: string };
  to: { node: NodeRef; port: string };
  /** manual = 实线(存成字段);readonly = 入口(来自别的分镜);reference = 引用层的虚线;judgment = 剧情分支里的判定线(只在那一层改) */
  style: "manual" | "readonly" | "reference" | "judgment";
}

export interface ShotCanvasContext {
  /** 作品里所有分镜(入口要看别的分镜的选项去向;传送门要显示标题) */
  shots: ReadonlyArray<{ id: string; title?: string | null; choices?: ReadonlyArray<{ options: ReadonlyArray<{ goto?: string }> }> }>;
  storylines: ReadonlyArray<Pick<Storyline, "id" | "graph">>;
  codex: ReadonlyArray<Pick<EntityCard, "id" | "name" | "type">>;
  variables: readonly VariableDecl[];
}

export interface ShotCanvas {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

const ref = (kind: NodeRef["kind"], id: string): NodeRef => ({ kind, id });

export function shotCanvas(shot: Shot, ctx: ShotCanvasContext): ShotCanvas {
  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  const seen = new Set<string>();
  const titleOf = new Map(ctx.shots.map((s) => [s.id, s.title?.trim() || s.id]));
  const add = (n: CanvasNode): void => {
    const key = `${n.ref.kind}:${n.ref.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    nodes.push(n);
  };
  const edge = (e: Omit<CanvasEdge, "id">): void => {
    edges.push({ ...e, id: `${e.from.node.kind}:${e.from.node.id}/${e.from.port}->${e.to.node.kind}:${e.to.node.id}/${e.to.port}` });
  };

  // 主轴:节拍
  shot.beats.forEach((b, i) => add({ ref: ref("beat", b.id), band: "axis", order: i, label: `第 ${i + 1} 拍`, readonly: false }));

  // 交互与出口:选择卡接在锚定节拍之后,每个选项连到出口传送门、改的变量
  const exits: string[] = [];
  const varsTouched: Array<{ id: string; label: string }> = [];
  shot.choices.forEach((card, ci) => {
    const node = ref("choice", card.id);
    add({ ref: node, band: "interaction", order: ci, label: card.narration.trim() || "选择", readonly: false });
    edge({ from: { node: ref("beat", card.anchorBeat), port: "trigger" }, to: { node, port: "trigger" }, style: "manual" });
    for (const clip of card.idle?.clips ?? []) {
      if ("beat" in clip.src) edge({ from: { node: ref("beat", clip.src.beat), port: "videoOut" }, to: { node, port: "idle" }, style: "manual" });
    }
    for (const opt of card.options) {
      if (opt.goto) {
        if (!exits.includes(opt.goto)) exits.push(opt.goto);
        edge({ from: { node, port: `option:${opt.id}` }, to: { node: ref("shot", opt.goto), port: "in" }, style: "manual" });
      }
      for (const e of opt.effects) {
        const id = varKeyOf(e.entity, e.key);
        if (!varsTouched.some((v) => v.id === id)) varsTouched.push({ id, label: displayVar(e.entity, e.key) });
        edge({ from: { node, port: `effect:${opt.id}` }, to: { node: ref("variable", id), port: "write" }, style: "manual" });
      }
    }
  });

  // 没有选择时,出口来自剧情分支的判定线(只在那一层改)
  const graphNodeIds = new Map<string, Set<string>>(); // 剧情线 id → 引用这一镜的图节点 id
  for (const line of ctx.storylines) {
    const mine = new Set(line.graph.nodes.filter((n) => n.kind !== "start" && n.shot === shot.id).map((n) => n.id));
    if (mine.size) graphNodeIds.set(line.id, mine);
  }
  if (shot.choices.length === 0) {
    for (const line of ctx.storylines) {
      const mine = graphNodeIds.get(line.id);
      if (!mine) continue;
      const shotOfNode = new Map(line.graph.nodes.map((n) => [n.id, n.kind === "start" ? undefined : n.shot]));
      for (const e of line.graph.edges) {
        const target = mine.has(e.from) ? shotOfNode.get(e.to) : undefined;
        if (!target) continue;
        if (!exits.includes(target)) exits.push(target);
        edge({ from: { node: ref("shot", shot.id), port: "out" }, to: { node: ref("shot", target), port: "in" }, style: "judgment" });
      }
    }
  }
  exits.forEach((id, i) => add({ ref: ref("shot", id), band: "exit", order: i, label: titleOf.get(id) ?? id, readonly: true }));

  // 入口(最左,只读):哪些分镜、哪些选项会走到这一镜
  const entries: string[] = [];
  for (const other of ctx.shots) {
    if (other.id === shot.id) continue;
    if (other.choices?.some((c) => c.options.some((o) => o.goto === shot.id)) && !entries.includes(other.id)) entries.push(other.id);
  }
  for (const line of ctx.storylines) {
    const mine = graphNodeIds.get(line.id);
    if (!mine) continue;
    const shotOfNode = new Map(line.graph.nodes.map((n) => [n.id, n.kind === "start" ? undefined : n.shot]));
    for (const e of line.graph.edges) {
      const from = mine.has(e.to) ? shotOfNode.get(e.from) : undefined;
      if (from && from !== shot.id && !entries.includes(from)) entries.push(from);
    }
  }
  entries.forEach((id, i) => {
    // 既是入口又是出口的分镜(来回跳)只画一个传送门,放在出口带
    if (!seen.has(`shot:${id}`)) add({ ref: ref("shot", id), band: "entry", order: i, label: titleOf.get(id) ?? id, readonly: true });
    edge({ from: { node: ref("shot", id), port: "out" }, to: { node: ref("beat", shot.beats[0]!.id), port: "entry" }, style: "readonly" });
  });

  // 引用层:本镜 @ 到的设定、题卡人物、选项改动的变量和进入时效果
  const entityOf = new Map<string, Pick<EntityCard, "id" | "name" | "type">>();
  for (const c of ctx.codex) { entityOf.set(c.id, c); entityOf.set(c.name, c); }
  let refOrder = 0;
  const entityRef = (token: string, beatId: string): void => {
    const ent = entityOf.get(token);
    if (!ent) return;
    add({ ref: ref("entity", ent.id), band: "reference", order: refOrder++, label: ent.name, readonly: true });
    const id = `entity:${ent.id}/setting->beat:${beatId}/mention`;
    if (!edges.some((e) => e.id === id)) edge({ from: { node: ref("entity", ent.id), port: "setting" }, to: { node: ref("beat", beatId), port: "mention" }, style: "reference" });
  };
  for (const b of shot.beats) {
    for (const t of extractMentions(b.description)) entityRef(t, b.id);
    for (const l of b.dialogue) {
      for (const t of extractMentions(l.speaker)) entityRef(t, b.id);
      if (entityOf.has(l.speaker)) entityRef(l.speaker, b.id);
    }
    if (b.card) entityRef(b.card.entity, b.id);
  }
  for (const e of shot.effects) {
    const id = varKeyOf(e.entity, e.key);
    if (!varsTouched.some((v) => v.id === id)) varsTouched.push({ id, label: displayVar(e.entity, e.key) });
  }
  for (const v of varsTouched) add({ ref: ref("variable", v.id), band: "reference", order: refOrder++, label: v.label, readonly: true });

  return { nodes, edges };
}
