/**
 * 分镜画布的排布(ADR-080):节点按带摆,打开即整齐,不存坐标。纯函数,页面与测试共用。
 * - 入口(只读传送门)在最左一列;主轴是节拍,从左到右一行,卡片宽度按时长伸缩(方向 B 的时间线);
 * - 选择卡:锚在最后一拍的接在主轴右边(剧情往右走),锚在中间某拍的放在那一拍正下方;
 * - 出口传送门在最右一列;引用层(设定、变量)是最下面一条;
 * - 画面带(第 2A 期):接到各拍画面口的图片节点排在那一拍正上方,一行放不下往上叠;
 * - 草稿(没接到拍上的图片节点)放在自己记的位置,没记过的排在画面带上面一行。
 * 坐标是画布坐标(左上角),尺寸是卡片的大小;卡片内容超出时由卡片自己截断。
 */
import type { CanvasNode, NodeRef } from "@actiwave/canvas-model";
import { formatNodeRef } from "@actiwave/canvas-model";

export const NODE_SIZE = {
  /** 节拍的宽度按时长算(beatWidth),这里是默认 */
  beat: { w: 280, h: 150 },
  choice: { w: 264, h: 150 },
  portal: { w: 188, h: 64 },
  reference: { w: 168, h: 52 },
  image: { w: 160, h: 122 },
} as const;

const GAP_X = 72;
const GAP_Y = 64;
/** 引用层离上面的内容再远一点,读起来是另一层 */
const REFERENCE_GAP = 96;
const REFERENCE_GAP_X = 20;
/** 画面带离主轴、图与图之间 */
const IMAGE_GAP_Y = 56;
const IMAGE_GAP = 12;
const IMAGE_ROW_GAP = 16;
/** 没记位置的草稿离画面带 */
const DRAFT_GAP_Y = 72;

/** 节拍卡宽度:2 秒 220,每多一秒宽 20,最宽 400 */
export function beatWidth(durationMs: number | undefined): number {
  if (!durationMs || !Number.isFinite(durationMs)) return NODE_SIZE.beat.w;
  return Math.round(Math.max(220, Math.min(400, 180 + (durationMs / 1000) * 20)));
}

export interface PlacedNode {
  key: string;
  node: CanvasNode;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function sizeOf(node: CanvasNode, optionCount = 2): { w: number; h: number } {
  switch (node.band) {
    case "axis": return NODE_SIZE.beat;
    case "interaction": return { w: NODE_SIZE.choice.w, h: 92 + optionCount * 26 };
    case "entry":
    case "exit": return NODE_SIZE.portal;
    case "reference": return NODE_SIZE.reference;
    case "image":
    case "draft": return NODE_SIZE.image;
  }
}

export interface LayoutInput {
  nodes: readonly CanvasNode[];
  /** 选择卡 id → 锚定的拍 id */
  anchors: ReadonlyMap<string, string>;
  /** 选择卡 id → 选项个数(卡片高度) */
  optionCounts?: ReadonlyMap<string, number>;
  /** 拍 id → 时长(卡片宽度) */
  durations?: ReadonlyMap<string, number>;
}

export function layoutShot({ nodes, anchors, optionCounts, durations }: LayoutInput): PlacedNode[] {
  const byBand = (band: CanvasNode["band"]) => nodes.filter((n) => n.band === band).sort((a, b) => a.order - b.order);
  const entries = byBand("entry");
  const beats = byBand("axis");
  const choices = byBand("interaction");
  const exits = byBand("exit");
  const refs = byBand("reference");
  const images = byBand("image");
  const drafts = byBand("draft");
  const out: PlacedNode[] = [];
  const place = (node: CanvasNode, x: number, y: number) => {
    const size = node.band === "axis" ? { w: beatWidth(durations?.get(node.ref.id)), h: NODE_SIZE.beat.h } : sizeOf(node, optionCounts?.get(node.ref.id));
    const p = { key: formatNodeRef(node.ref), node, x, y, ...size };
    out.push(p);
    return p;
  };

  // 入口一列,竖着居中对齐主轴
  const axisY = 0;
  const entryX = 0;
  const axisX = entries.length > 0 ? NODE_SIZE.portal.w + GAP_X : 0;
  const entryTotal = entries.length * NODE_SIZE.portal.h + Math.max(0, entries.length - 1) * 16;
  let ey = axisY + (NODE_SIZE.beat.h - entryTotal) / 2;
  for (const e of entries) {
    place(e, entryX, Math.round(ey));
    ey += NODE_SIZE.portal.h + 16;
  }

  // 主轴
  const beatX = new Map<string, number>();
  const beatW = new Map<string, number>();
  let x = axisX;
  for (const b of beats) {
    const p = place(b, x, axisY);
    beatX.set(b.ref.id, x);
    beatW.set(b.ref.id, p.w);
    x += p.w + GAP_X;
  }
  const lastBeat = beats[beats.length - 1]?.ref.id;
  let right = beats.length > 0 ? x - GAP_X : axisX;
  let bottom = axisY + NODE_SIZE.beat.h;

  // 选择:锚在最后一拍的接在右边,其余放在锚定那一拍下面
  let tailY = axisY;
  const tailX = right + GAP_X;
  let tailUsed = false;
  for (const c of choices) {
    const anchor = anchors.get(c.ref.id);
    const ax = anchor !== undefined ? beatX.get(anchor) : undefined;
    if (anchor === undefined || anchor === lastBeat || ax === undefined) {
      const p = place(c, tailX, tailY);
      tailY += p.h + 24;
      tailUsed = true;
      right = Math.max(right, p.x + p.w);
    } else {
      const p = place(c, Math.round(ax + ((beatW.get(anchor) ?? NODE_SIZE.beat.w) - NODE_SIZE.choice.w) / 2), axisY + NODE_SIZE.beat.h + GAP_Y);
      bottom = Math.max(bottom, p.y + p.h);
    }
  }
  if (tailUsed) bottom = Math.max(bottom, tailY - 24);

  // 出口一列
  const exitX = right + GAP_X;
  const exitTotal = exits.length * NODE_SIZE.portal.h + Math.max(0, exits.length - 1) * 16;
  let xy = axisY + Math.max(0, (Math.min(bottom - axisY, NODE_SIZE.beat.h) - exitTotal) / 2);
  for (const e of exits) {
    const p = place(e, exitX, Math.round(xy));
    xy += NODE_SIZE.portal.h + 16;
    bottom = Math.max(bottom, p.y + p.h);
  }

  // 引用层:最下面一条,从主轴起点排开
  const refY = bottom + REFERENCE_GAP;
  refs.forEach((r, i) => place(r, axisX + i * (NODE_SIZE.reference.w + REFERENCE_GAP_X), refY));

  // 画面带:每一拍上方一组,一行能放几张看这一拍有多宽(最少一张),放不下往上叠
  const img = NODE_SIZE.image;
  let top = axisY;
  const groups = new Map<string, CanvasNode[]>();
  for (const n of images) {
    const beat = n.anchor?.beat;
    if (beat === undefined || !beatX.has(beat)) continue;
    groups.set(beat, [...(groups.get(beat) ?? []), n]);
  }
  for (const [beat, list] of groups) {
    const bx = beatX.get(beat)!;
    const bw = beatW.get(beat) ?? NODE_SIZE.beat.w;
    const perRow = Math.max(1, Math.floor((bw + GAP_X - IMAGE_GAP) / (img.w + IMAGE_GAP)));
    list.forEach((n, i) => {
      const row = Math.floor(i / perRow);
      const inRow = Math.min(perRow, list.length - row * perRow);
      const rowW = inRow * img.w + (inRow - 1) * IMAGE_GAP;
      const x0 = bx + (bw - rowW) / 2;
      const y = axisY - IMAGE_GAP_Y - img.h - row * (img.h + IMAGE_ROW_GAP);
      place(n, Math.round(x0 + (i % perRow) * (img.w + IMAGE_GAP)), y);
      top = Math.min(top, y);
    });
  }

  // 草稿:记了位置的放回原处;没记的排在画面带上面一行
  let shelf = 0;
  for (const d of drafts) {
    if (d.at) place(d, Math.round(d.at.x), Math.round(d.at.y));
    else place(d, axisX + shelf++ * (img.w + REFERENCE_GAP_X), top - DRAFT_GAP_Y - img.h);
  }
  return out;
}

/** 键盘 ← → 在主轴上换拍、Tab 在节点间走:按阅读顺序(入口、主轴、选择、出口、引用、画面带、草稿) */
export function readingOrder(placed: readonly PlacedNode[]): NodeRef[] {
  const band = { entry: 0, axis: 1, interaction: 2, exit: 3, reference: 4, image: 5, draft: 6 } as const;
  return [...placed].sort((a, b) => band[a.node.band] - band[b.node.band] || a.node.order - b.node.order).map((p) => p.node.ref);
}
