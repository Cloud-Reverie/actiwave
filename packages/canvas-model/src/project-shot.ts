/**
 * 剧本 + 画布板 → 分镜层画布上的节点与连线。
 * 节点按带排布,打开即整齐:主轴(节拍从左到右)、交互与出口(主轴右侧)、入口(最左)、引用层(设定、变量)、
 * 画面带(第 2A 期:接到各拍首帧、尾帧、参考口的图片节点,排在那一拍正上方;喂给它们的图跟着排)、
 * 草稿(没接到任何一拍的图片节点,自己记位置)。
 * 指定成片(第 2B 期):拍上的 Beat.video 画成接在「指定成片」口上的视频节点(id 由拍 id 推出),排在这一拍的画面带最后;
 * 画布板上的视频节点是还没指定给哪一拍的草稿。
 * 连线不另存,这里从字段推出来;只读的线(入口、引用)标出来,画布上不能改;自动连线(人物参考)是虚线,不存。
 * 主轴上相邻两拍之间画一条顺序线(上一拍的 "next" → 下一拍的 "prev"),跟着拍的顺序走,不能删也不能连。
 * 入口线画到第一拍的 "entry"、引用线画到节拍的 "mention":这几个只是画线的落点,不是能连线的端口。
 */
import {
  displayVar,
  extractMentions,
  varKeyOf,
  type BoardSrc,
  type BoardXY,
  type EntityCard,
  type Shot,
  type Storyline,
  type VariableDecl,
} from "@actiwave/dsl";
import type { NodeRef } from "./ids";
import type { ShotDoc } from "./doc";
import { autoRefOf } from "./board-auto";
import { wiredVideoNodeId } from "./video";

export type CanvasBand = "axis" | "interaction" | "exit" | "entry" | "reference" | "image" | "draft";

export interface CanvasNode {
  ref: NodeRef;
  band: CanvasBand;
  /** 带内的顺序 */
  order: number;
  label: string;
  /** 只读:入口出口传送门、设定和变量的引用 */
  readonly: boolean;
  /** 画面带:排在哪一拍上方、在那一拍的图里排第几 */
  anchor?: { beat: string; rank: number };
  /** 草稿:自己记的位置(没有就排在默认的草稿区) */
  at?: BoardXY;
  /** 引用层的设定:有画面连线从它出去(关掉引用层也要留着) */
  wired?: boolean;
}

export interface CanvasEdge {
  id: string;
  from: { node: NodeRef; port: string };
  to: { node: NodeRef; port: string };
  /**
   * manual = 实线(存成字段);readonly = 入口(来自别的分镜);reference = 引用层的虚线;judgment = 剧情分支里的判定线(只在那一层改);
   * auto = 自动接上的人物参考(虚线标「自动」,不存,可以固定或移除);axis = 主轴上一拍接下一拍的顺序线(由拍的顺序推出,拖动节拍调顺序)
   */
  style: "manual" | "readonly" | "reference" | "judgment" | "auto" | "axis";
  /** 画面连线的来源(断线、标琥珀色时用) */
  src?: BoardSrc;
}

export interface ShotCanvasContext {
  /** 作品里所有分镜(入口要看别的分镜的选项去向;传送门要显示标题) */
  shots: ReadonlyArray<{ id: string; title?: string | null; choices?: ReadonlyArray<{ options: ReadonlyArray<{ goto?: string }> }> }>;
  storylines: ReadonlyArray<Pick<Storyline, "id" | "graph">>;
  /** 给了 visual 的设定才算得出自动接上的人物参考 */
  codex: ReadonlyArray<Pick<EntityCard, "id" | "name" | "type"> & { visual?: EntityCard["visual"] }>;
  variables: readonly VariableDecl[];
}

export interface ShotCanvas {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

const ref = (kind: NodeRef["kind"], id: string): NodeRef => ({ kind, id });

const PORT_RANK = { first: 0, last: 1, refs: 2 } as const;

export function shotCanvas(shot: Shot | ShotDoc, ctx: ShotCanvasContext): ShotCanvas {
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

  // 主轴:节拍,相邻两拍连一条顺序线
  shot.beats.forEach((b, i) => {
    add({ ref: ref("beat", b.id), band: "axis", order: i, label: `第 ${i + 1} 拍`, readonly: false });
    const prev = shot.beats[i - 1];
    if (prev) edge({ from: { node: ref("beat", prev.id), port: "next" }, to: { node: ref("beat", b.id), port: "prev" }, style: "axis" });
  });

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

  // 画面带和草稿:画布板上的图片节点。接到某一拍画面口上的排在那一拍上方(接了几拍的排在最前面那一拍),
  // 喂给它们的图(接在 AI 图片节点参考口上的)跟着排在同一拍;其余是草稿
  const entityOf = new Map<string, Pick<EntityCard, "id" | "name" | "type">>();
  for (const c of ctx.codex) { entityOf.set(c.id, c); entityOf.set(c.name, c); }
  let refOrder = 0;
  const wiredEntities: string[] = [];
  const board = "board" in shot ? shot.board : undefined;
  if (board && board.nodes.length + board.beats.length > 0) {
    const imageNodes = board.nodes.filter((n) => n.kind !== "video");
    const known = new Set(imageNodes.map((n) => n.id));
    const anchorOf = new Map<string, { beat: string; rank: number }>();
    const srcFrom = (src: BoardSrc): { node: NodeRef; port: string } | undefined => {
      if ("node" in src) return known.has(src.node) ? { node: ref("image", src.node), port: "image" } : undefined;
      if ("entity" in src) {
        if (!entityOf.has(src.entity)) return undefined;
        if (!wiredEntities.includes(src.entity)) wiredEntities.push(src.entity);
        return { node: ref("entity", src.entity), port: "portrait" };
      }
      return undefined; // 上一拍末帧:第 3 期
    };
    const wire = (src: BoardSrc, to: { node: NodeRef; port: string }, style: CanvasEdge["style"] = "manual") => {
      const from = srcFrom(src);
      if (from) edge({ from, to, style, src });
    };
    // 各拍的首帧、尾帧、参考口
    shot.beats.forEach((b, bi) => {
      const entry = board.beats.find((x) => x.beatId === b.id);
      if (!entry) return;
      const to = (port: keyof typeof PORT_RANK) => ({ node: ref("beat", b.id), port });
      const take = (src: BoardSrc, rank: number) => {
        if ("node" in src && known.has(src.node) && !anchorOf.has(src.node)) anchorOf.set(src.node, { beat: b.id, rank: bi * 1000 + rank });
      };
      if (entry.first) { wire(entry.first, to("first")); take(entry.first, PORT_RANK.first); }
      if (entry.last) { wire(entry.last, to("last")); take(entry.last, PORT_RANK.last); }
      entry.refs?.forEach((r, i) => { wire(r, to("refs")); take(r, PORT_RANK.refs + i); });
    });
    // AI 图片节点的参考口(手动接的;没接的话自动接上的人物参考)
    const codexWithVisual = ctx.codex.filter((c): c is typeof c & { visual: EntityCard["visual"] } => c.visual !== undefined);
    for (const n of imageNodes) {
      if (n.kind !== "imageAi") continue;
      const to = { node: ref("image", n.id), port: "refs" };
      for (const r of n.refs ?? []) wire(r, to);
      if (codexWithVisual.length > 0) {
        const auto = autoRefOf(shot as ShotDoc, n, codexWithVisual);
        if (auto) wire(auto, to, "auto");
      }
    }
    // 喂给已排进画面带的 AI 图片节点的图,跟着排在同一拍(一层层往上找,不绕圈)
    for (let changed = true; changed; ) {
      changed = false;
      for (const n of imageNodes) {
        const a = anchorOf.get(n.id);
        if (!a || n.kind !== "imageAi") continue;
        (n.refs ?? []).forEach((r, i) => {
          if ("node" in r && known.has(r.node) && !anchorOf.has(r.node)) {
            anchorOf.set(r.node, { beat: a.beat, rank: a.rank + 0.01 * (i + 1) });
            changed = true;
          }
        });
      }
    }
    const beatNo = new Map(shot.beats.map((b, i) => [b.id, i + 1]));
    imageNodes.forEach((n, i) => {
      const owner = n.kind === "imageAi" && n.owner && beatNo.has(n.owner.beatId) ? n.owner : undefined;
      const label = n.kind === "imageAi"
        ? owner ? `第 ${beatNo.get(owner.beatId)} 拍${owner.when === "end" ? "结束时" : "开始时"}` : "AI 图"
        : "图片";
      const anchor = anchorOf.get(n.id);
      add(
        anchor
          ? { ref: ref("image", n.id), band: "image", order: anchor.rank, label, readonly: false, anchor }
          : { ref: ref("image", n.id), band: "draft", order: i, label, readonly: false, ...(n.at ? { at: n.at } : {}) },
      );
    });
  }

  // 指定成片:拍上指定的视频接在「指定成片」口上,排在这一拍画面带的最后;画布板上的视频节点是草稿
  shot.beats.forEach((b, bi) => {
    if (!b.video) return;
    const node = ref("video", wiredVideoNodeId(b.id));
    const rank = bi * 1000 + 900;
    add({ ref: node, band: "image", order: rank, label: `第 ${bi + 1} 拍 · 指定成片`, readonly: false, anchor: { beat: b.id, rank } });
    edge({ from: { node, port: "video" }, to: { node: ref("beat", b.id), port: "video" }, style: "manual" });
  });
  (board?.nodes ?? []).forEach((n, i) => {
    if (n.kind !== "video") return;
    add({ ref: ref("video", n.id), band: "draft", order: board!.nodes.length + i, label: "视频", readonly: false, ...(n.at ? { at: n.at } : {}) });
  });

  // 引用层:本镜 @ 到的设定、题卡人物、选项改动的变量和进入时效果;画面口上接着的设定图也在这一层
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
  for (const id of wiredEntities) {
    const ent = entityOf.get(id)!;
    add({ ref: ref("entity", ent.id), band: "reference", order: refOrder++, label: ent.name, readonly: true });
  }
  for (const n of nodes) if (n.ref.kind === "entity" && wiredEntities.includes(n.ref.id)) n.wired = true;
  for (const e of shot.effects) {
    const id = varKeyOf(e.entity, e.key);
    if (!varsTouched.some((v) => v.id === id)) varsTouched.push({ id, label: displayVar(e.entity, e.key) });
  }
  for (const v of varsTouched) add({ ref: ref("variable", v.id), band: "reference", order: refOrder++, label: v.label, readonly: true });

  return { nodes, edges };
}
