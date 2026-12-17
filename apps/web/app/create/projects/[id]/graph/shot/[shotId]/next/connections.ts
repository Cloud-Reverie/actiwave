/**
 * 编辑弹层的右栏「连接」和页头 ← → 的顺序(方案「节点编辑弹层」):都从画布上的连线推出来,不另存。
 * - 连接按这个节点的端口分组,一条线一行;点一行跳到那个节点的弹层。
 * - 空着的口给出「接入」:节拍的触发口新建一张选择卡,选项口挑一镜去。
 * - ← → 在同一种节点之间切换:节拍按主轴顺序,出口 / 入口按画布上的顺序,引用的设定、变量按引用层顺序;选择和本镜属性不切换。
 */
import { sameNode, splitPortId, type CanvasEdge, type EditorId, type NodeRef, type ShotCanvas } from "@actiwave/canvas-model";
import { varKeyOf, type Shot } from "@actiwave/dsl";

export type ConnAdd =
  /** 节拍的触发口空着:新建一张接在这一拍后面的选择卡 */
  | { kind: "newChoice"; beat: string }
  /** 选项口空着:挑一镜作为去向 */
  | { kind: "pickShot"; choice: string; option: string };

export interface ConnRow {
  key: string;
  text: string;
  /** 行尾的小字(这条线是什么意思) */
  note?: string;
  /** 点这一行跳到哪个节点;缺省 = 不能跳 */
  target?: NodeRef;
}

export interface ConnGroup {
  key: string;
  title: string;
  rows: ConnRow[];
  /** 没有线时显示的话 */
  empty?: string;
  add?: ConnAdd;
}

/** 这个节点用哪种编辑器;画布上没有编辑器的节点返回 null */
export function editorOf(ref: NodeRef, shotId: string): EditorId | null {
  switch (ref.kind) {
    case "beat": return "beat";
    case "choice": return "choice";
    case "shot": return ref.id === shotId ? "shotProps" : "portal";
    case "entity": return "entityRef";
    case "variable": return "variableRef";
    default: return null;
  }
}

const clip = (text: string, n = 14) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 变量节点的显示名:实体变量写人物名(顾晚秋.trust),全局变量只写键 */
export function variableLabel(id: string, entityName?: (id: string) => string | undefined): string {
  const at = id.indexOf(".");
  if (at < 0) return id;
  const scope = id.slice(0, at);
  const key = id.slice(at + 1);
  return scope === "$global" ? key : `${entityName?.(scope) ?? scope}.${key}`;
}

/** 节点在弹层里的称呼 */
export function nodeLabel(ref: NodeRef, shot: Shot, canvas: ShotCanvas, entityName?: (id: string) => string | undefined): string {
  switch (ref.kind) {
    case "beat": {
      const i = shot.beats.findIndex((b) => b.id === ref.id);
      return i >= 0 ? `第 ${i + 1} 拍` : "节拍";
    }
    case "choice": {
      const card = shot.choices.find((c) => c.id === ref.id);
      const text = card ? clip(card.narration) : "";
      return text ? `选择 · ${text}` : "选择";
    }
    case "variable":
      return variableLabel(ref.id, entityName);
    case "shot":
      if (ref.id === shot.id) return "本镜";
      return canvas.nodes.find((n) => sameNode(n.ref, ref))?.label ?? ref.id;
    default:
      return canvas.nodes.find((n) => sameNode(n.ref, ref))?.label ?? ref.id;
  }
}

const touches = (e: CanvasEdge, ref: NodeRef, side: "from" | "to", port?: string) =>
  sameNode(e[side].node, ref) && (port === undefined || splitPortId(e[side].port).port === port);

export function connectionsOf(ref: NodeRef, shot: Shot, canvas: ShotCanvas, entityName?: (id: string) => string | undefined): ConnGroup[] {
  const label = (r: NodeRef) => nodeLabel(r, shot, canvas, entityName);
  const row = (e: CanvasEdge, side: "from" | "to", note?: string): ConnRow => {
    const target = e[side].node;
    return { key: e.id, text: label(target), target, ...(note ? { note } : {}) };
  };
  const edges = canvas.edges;
  switch (ref.kind) {
    case "beat": {
      const index = shot.beats.findIndex((b) => b.id === ref.id);
      const groups: ConnGroup[] = [];
      if (index === 0) {
        const rows = edges.filter((e) => touches(e, ref, "to", "entry")).map((e) => row(e, "from"));
        if (rows.length) groups.push({ key: "entry", title: "入口 · 从这些分镜过来", rows });
      }
      const trigger = edges.filter((e) => touches(e, ref, "from", "trigger")).map((e) => row(e, "to"));
      groups.push({ key: "trigger", title: "触发 · 播完弹出", rows: trigger, empty: "这一拍播完不弹选择", ...(trigger.length ? {} : { add: { kind: "newChoice", beat: ref.id } }) });
      const idle = edges.filter((e) => touches(e, ref, "from", "videoOut")).map((e) => row(e, "to", "待机画面"));
      groups.push({ key: "videoOut", title: "视频 · 当待机画面", rows: idle, empty: "没有选择拿它当待机画面" });
      const refs = edges.filter((e) => touches(e, ref, "to", "mention")).map((e) => row(e, "from"));
      if (refs.length) groups.push({ key: "mention", title: "设定 · 这一拍 @ 到的", rows: refs });
      if (index === shot.beats.length - 1) {
        const exits = edges.filter((e) => e.style === "judgment" && touches(e, { kind: "shot", id: shot.id }, "from")).map((e) => row(e, "to", "剧情分支里改"));
        if (exits.length) groups.push({ key: "out", title: "播完去向", rows: exits });
      }
      return groups;
    }
    case "choice": {
      const card = shot.choices.find((c) => c.id === ref.id);
      if (!card) return [];
      const groups: ConnGroup[] = [];
      groups.push({ key: "trigger", title: "触发 · 弹出时机", rows: edges.filter((e) => touches(e, ref, "to", "trigger")).map((e) => row(e, "from", "播完弹出")) });
      const idleRows = edges.filter((e) => touches(e, ref, "to", "idle")).map((e) => row(e, "from"));
      (card.idle?.clips ?? []).forEach((c, i) => {
        if ("asset" in c.src) idleRows.push({ key: `asset:${i}`, text: "素材库的视频" });
      });
      groups.push({ key: "idle", title: "待机画面", rows: idleRows, empty: "没有待机画面，等待时停在最后一帧" });
      card.options.forEach((o, i) => {
        const goto = edges.filter((e) => touches(e, ref, "from") && e.from.port === `option:${o.id}`).map((e) => row(e, "to", "去向"));
        const fx = edges.filter((e) => touches(e, ref, "from") && e.from.port === `effect:${o.id}`).map((e) => row(e, "to", "改变量"));
        groups.push({
          key: `option:${o.id}`,
          title: `选项 ${i + 1} · ${clip(o.label, 10)}`,
          rows: [...goto, ...fx],
          empty: o.revisit ? "问询：效果生效后回到这张卡" : "没接去向：选了顺序继续",
          ...(goto.length ? {} : { add: { kind: "pickShot", choice: card.id, option: o.id } }),
        });
      });
      return groups;
    }
    case "shot": {
      if (ref.id === shot.id) {
        const first = shot.beats[0] ? { kind: "beat" as const, id: shot.beats[0].id } : undefined;
        const entries = first ? edges.filter((e) => touches(e, first, "to", "entry")).map((e) => row(e, "from")) : [];
        const exits = edges
          .filter((e) => e.to.node.kind === "shot" && e.to.port === "in" && !sameNode(e.to.node, ref))
          .map((e) => row(e, "to", e.style === "judgment" ? "判定线" : `${label(e.from.node)}的选项`));
        return [
          { key: "in", title: "入口", rows: entries, empty: "没有分镜走到这一镜" },
          { key: "out", title: "去向", rows: exits, empty: "这一镜之后没有去向" },
        ];
      }
      const into = edges.filter((e) => touches(e, ref, "to", "in")).map((e) => row(e, "from", e.style === "judgment" ? "判定线" : "选了去这里"));
      const out = edges.filter((e) => touches(e, ref, "from", "out")).map((e) => row(e, "to", "从那一镜过来"));
      const groups: ConnGroup[] = [];
      if (into.length) groups.push({ key: "in", title: "本镜去这里", rows: into });
      if (out.length) groups.push({ key: "out", title: "那一镜来本镜", rows: out });
      return groups;
    }
    case "entity":
      return [{ key: "setting", title: "本镜里出现在", rows: edges.filter((e) => touches(e, ref, "from", "setting")).map((e) => row(e, "to")), empty: "本镜里没有用到" }];
    case "variable": {
      const rows = edges.filter((e) => touches(e, ref, "to", "write")).map((e) => {
        const option = splitPortId(e.from.port).option;
        const card = shot.choices.find((c) => c.id === e.from.node.id);
        const o = card?.options.find((x) => x.id === option);
        return row(e, "from", o ? `选项「${clip(o.label, 8)}」` : undefined);
      });
      if (shot.effects.some((fx) => varKeyOf(fx.entity, fx.key) === ref.id)) {
        rows.push({ key: "shot-effects", text: "进入本镜时", target: { kind: "shot", id: shot.id } });
      }
      return [{ key: "write", title: "本镜里在这些地方改它", rows, empty: "本镜里没有改它" }];
    }
    default:
      return [];
  }
}

/** 页头 ← → 切换的范围(含自己);只有自己或空列表时不显示 */
export function siblingsOf(ref: NodeRef, shot: Shot, canvas: ShotCanvas): NodeRef[] {
  switch (ref.kind) {
    case "beat":
      return shot.beats.map((b) => ({ kind: "beat", id: b.id }));
    case "shot": {
      if (ref.id === shot.id) return [];
      const me = canvas.nodes.find((n) => sameNode(n.ref, ref));
      if (!me) return [];
      return canvas.nodes.filter((n) => n.ref.kind === "shot" && n.band === me.band).sort((a, b) => a.order - b.order).map((n) => n.ref);
    }
    case "entity":
    case "variable":
      return canvas.nodes.filter((n) => n.ref.kind === ref.kind).sort((a, b) => a.order - b.order).map((n) => n.ref);
    default:
      return [];
  }
}
