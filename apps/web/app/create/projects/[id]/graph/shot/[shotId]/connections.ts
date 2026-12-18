/**
 * 编辑弹层的右栏「连接」和页头 ← → 的顺序(方案「节点编辑弹层」):都从画布上的连线推出来,不另存。
 * - 连接按这个节点的端口分组,一条线一行;点一行跳到那个节点的弹层。
 * - 空着的口给出「接入」:节拍的触发口新建一张选择卡,选项口挑一镜去,画面口(首帧、尾帧、参考图)弹出和画布上一样的接入菜单。
 * - 节拍的「指定成片」一组(第 2B 期)写出现在的状态,下面四个操作:上传视频、从素材库选、不放视频、恢复用生成的视频。
 * - ← → 在同一种节点之间切换:节拍按主轴顺序,出口 / 入口按画布上的顺序,引用的设定、变量按引用层顺序,
 *   图片节点、视频节点各按画面带再草稿的顺序;选择和本镜属性不切换。
 */
import {
  beatVideoState,
  sameNode,
  splitPortId,
  videoNodeAsset,
  wiredVideoBeat,
  type BeatVideoState,
  type CanvasEdge,
  type EditorId,
  type ImagePortRef,
  type NodeRef,
  type ShotCanvas,
  type ShotDoc,
} from "@actiwave/canvas-model";
import type { AssetRef } from "@actiwave/dsl";
import { varKeyOf, type Shot, type ShotBoard } from "@actiwave/dsl";

export type ConnAdd =
  /** 节拍的触发口空着:新建一张接在这一拍后面的选择卡 */
  | { kind: "newChoice"; beat: string }
  /** 选项口空着:挑一镜作为去向 */
  | { kind: "pickShot"; choice: string; option: string }
  /** 画面口还能再接:弹出接入菜单(上传、素材库、AI 生成、设定图) */
  | { kind: "imagePort"; port: ImagePortRef };

/** 连接栏和称呼要用到的名字,以及哪些画面口还能接 */
export interface ConnContext {
  entityName?: (id: string) => string | undefined;
  /** 文件图片节点在素材库里的名字 */
  imageName?: (nodeId: string) => string | undefined;
  /** 这个画面口还能接(口亮着、没满);缺省 = 都不给「接入」 */
  canAddImage?: (port: ImagePortRef) => boolean;
  /** 素材库里这段视频的名字 */
  videoName?: (ref: AssetRef) => string | undefined;
}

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
  /** 节拍的「指定成片」一组:现在的状态(弹层在下面给出四个操作) */
  video?: { beat: string; state: BeatVideoState["kind"] };
}

const boardOf = (shot: Shot): ShotBoard | undefined => ("board" in shot ? (shot as ShotDoc).board : undefined);

/** 这个节点用哪种编辑器;画布上没有编辑器的节点(声音等后面几期的)返回 null */
export function editorOf(ref: NodeRef, shot: Shot): EditorId | null {
  switch (ref.kind) {
    case "beat": return "beat";
    case "choice": return "choice";
    case "shot": return ref.id === shot.id ? "shotProps" : "portal";
    case "entity": return "entityRef";
    case "variable": return "variableRef";
    case "image": {
      const node = boardOf(shot)?.nodes.find((n) => n.id === ref.id);
      return node?.kind === "imageAi" ? "imageAi" : node?.kind === "image" ? "imageFile" : null;
    }
    case "video": return "board" in shot && videoNodeAsset(shot as ShotDoc, ref.id) ? "video" : null;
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
export function nodeLabel(ref: NodeRef, shot: Shot, canvas: ShotCanvas, ctx: ConnContext = {}): string {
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
      return variableLabel(ref.id, ctx.entityName);
    case "image": {
      const label = canvas.nodes.find((n) => sameNode(n.ref, ref))?.label;
      const node = boardOf(shot)?.nodes.find((n) => n.id === ref.id);
      if (node?.kind === "image") return ctx.imageName?.(ref.id) ?? label ?? "图片";
      return label && label !== "AI 图" ? `AI 图 · ${label}` : "AI 图";
    }
    case "shot":
      if (ref.id === shot.id) return "本镜";
      return canvas.nodes.find((n) => sameNode(n.ref, ref))?.label ?? ref.id;
    case "video": {
      const beatId = wiredVideoBeat(ref.id);
      if (beatId !== undefined) {
        const i = shot.beats.findIndex((b) => b.id === beatId);
        return i >= 0 ? `第 ${i + 1} 拍 · 指定成片` : "指定成片";
      }
      const asset = "board" in shot ? videoNodeAsset(shot as ShotDoc, ref.id) : undefined;
      return (asset && ctx.videoName?.(asset)) ?? "视频";
    }
    default:
      return canvas.nodes.find((n) => sameNode(n.ref, ref))?.label ?? ref.id;
  }
}

const touches = (e: CanvasEdge, ref: NodeRef, side: "from" | "to", port?: string) =>
  sameNode(e[side].node, ref) && (port === undefined || splitPortId(e[side].port).port === port);

const IMAGE_PORT_GROUP: Record<"first" | "last" | "refs", { title: string; empty: string }> = {
  first: { title: "首帧 · 这一拍从这张图开始", empty: "没接首帧" },
  last: { title: "尾帧 · 这一拍落在这张图", empty: "没接尾帧" },
  refs: { title: "参考图 · 出视频时参考", empty: "没接参考图" },
};
const TARGET_PORT_NOTE: Record<string, string> = { first: "首帧", last: "尾帧", refs: "参考图" };

export function connectionsOf(ref: NodeRef, shot: Shot, canvas: ShotCanvas, ctx: ConnContext = {}): ConnGroup[] {
  const label = (r: NodeRef) => nodeLabel(r, shot, canvas, ctx);
  const row = (e: CanvasEdge, side: "from" | "to", note?: string): ConnRow => {
    const target = e[side].node;
    return { key: e.id, text: label(target), target, ...(note ? { note } : {}) };
  };
  const hasBoard = boardOf(shot) !== undefined;
  /** 接到画面口的线:自动接上的标「自动」 */
  const imageRow = (e: CanvasEdge): ConnRow => row(e, "from", e.style === "auto" ? "自动" : undefined);
  /** 从一张图出去的线:接到哪一拍的哪个口,或者哪个 AI 图片节点的参考口 */
  const outRow = (e: CanvasEdge): ConnRow => {
    const port = splitPortId(e.to.port).port;
    return { key: e.id, text: label(e.to.node), target: e.to.node, note: e.to.node.kind === "image" ? "当参考图" : (TARGET_PORT_NOTE[port] ?? port) };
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
      if (hasBoard) {
        for (const port of ["first", "last", "refs"] as const) {
          const rows = edges.filter((e) => touches(e, ref, "to", port)).map(imageRow);
          const target: ImagePortRef = { beat: ref.id, port };
          groups.push({ key: `image:${port}`, title: IMAGE_PORT_GROUP[port].title, rows, empty: IMAGE_PORT_GROUP[port].empty, ...(ctx.canAddImage?.(target) ? { add: { kind: "imagePort", port: target } } : {}) });
        }
      }
      // 指定成片:接着的视频(点它跳到那个节点)、用最新生成的视频、不放视频
      const beat = shot.beats[index];
      if (beat) {
        const state = beatVideoState(beat);
        const rows = edges.filter((e) => touches(e, ref, "to", "video")).map((e): ConnRow => {
          const name = state.kind === "asset" ? ctx.videoName?.(state.asset) : undefined;
          return { key: e.id, text: name ?? "指定的视频", target: e.from.node, note: "在播" };
        });
        groups.push({
          key: "video",
          title: "指定成片 · 这一拍直接播的视频",
          rows,
          empty: state.kind === "none" ? "不放视频" : "没指定：播这一拍最新生成好的视频",
          video: { beat: beat.id, state: state.kind },
        });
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
    case "entity": {
      const groups: ConnGroup[] = [{ key: "setting", title: "本镜里出现在", rows: edges.filter((e) => touches(e, ref, "from", "setting")).map((e) => row(e, "to")), empty: "本镜里没有用到" }];
      const out = edges.filter((e) => touches(e, ref, "from", "portrait")).map(outRow);
      if (out.length) groups.push({ key: "portrait", title: "设定图 · 接到", rows: out });
      return groups;
    }
    case "image": {
      const node = boardOf(shot)?.nodes.find((n) => n.id === ref.id);
      if (!node) return [];
      const groups: ConnGroup[] = [];
      if (node.kind === "imageAi") {
        const rows = edges.filter((e) => touches(e, ref, "to", "refs")).map(imageRow);
        const target: ImagePortRef = { node: ref.id, port: "refs" };
        groups.push({ key: "refs", title: "参考图 · 出这张图时参考", rows, empty: "没接参考图", ...(ctx.canAddImage?.(target) ? { add: { kind: "imagePort", port: target } } : {}) });
      }
      groups.push({ key: "image", title: "画面 · 接到", rows: edges.filter((e) => touches(e, ref, "from", "image")).map(outRow), empty: "还没接到哪里，是一张草稿" });
      return groups;
    }
    case "video": {
      const rows = edges.filter((e) => touches(e, ref, "from", "video")).map((e): ConnRow => ({ key: e.id, text: label(e.to.node), target: e.to.node, note: "指定成片" }));
      return [{ key: "video", title: "视频 · 接到", rows, empty: "还没指定给哪一拍，是一段草稿。拖到节拍的「指定成片」口上就用它" }];
    }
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
    case "image":
    case "video": {
      // 画面带(按拍和口的顺序)在前,草稿在后
      const rank = (band: string) => (band === "image" ? 0 : 1);
      return canvas.nodes.filter((n) => n.ref.kind === ref.kind).sort((a, b) => rank(a.band) - rank(b.band) || a.order - b.order).map((n) => n.ref);
    }
    default:
      return [];
  }
}
