/**
 * 小秘书的浮动图标和浮层面板的位置(纯计算,不碰 DOM)。
 * 两种浮法:吸附屏幕边缘(edge,松手贴到左边或右边)和自由摆放(free,停在松手的地方)。
 * 竖直位置记成比例(0 = 顶栏下面最高处,1 = 最低处),自由摆放另记水平比例(0 = 最左,1 = 最右),窗口大小变了也落在同一相对位置。
 * 面板在图标旁边展开:图标在右半屏就往左开,在左半屏就往右开;图标在上半屏时面板顶部和图标对齐,在下半屏时底部对齐。
 */

export type FloatSide = "left" | "right";
/** 浮动图标怎么放:吸附屏幕边缘 / 自由摆放 */
export type FloatMode = "edge" | "free";
export interface FloatPos {
  side: FloatSide;
  /** 0..1 */
  y: number;
  /** 自由摆放时的水平位置 0..1;贴边时不用 */
  x?: number;
}
export interface Viewport {
  w: number;
  h: number;
  /** 顶栏底边(像素) */
  top: number;
  /** 底下要让出来的高度(手机的标签栏、安全区) */
  bottom?: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 浮动图标的直径 */
export const BUBBLE = 52;
/** 图标、面板离屏幕边的距离 */
export const EDGE = 16;
/** 面板和图标之间的空隙 */
export const GAP = 12;
export const PANEL_W = 400;
export const PANEL_MAX_H = 720;
/** 从顶栏往下拖过这么多才算拖出来 */
export const DROP_BELOW_HEADER = 12;

export const DEFAULT_FLOAT: FloatPos = { side: "right", y: 0.85 };

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const ratio = (v: number) => Math.round(v * 1000) / 1000;

/** 图标能放的竖直范围(左上角的 y) */
function track(vp: Viewport): { lo: number; hi: number } {
  const lo = vp.top + EDGE;
  const hi = vp.h - (vp.bottom ?? 0) - EDGE - BUBBLE;
  return { lo, hi: Math.max(lo, hi) };
}

/** 图标能放的水平范围(左上角的 x) */
function span(vp: Viewport): { lo: number; hi: number } {
  return { lo: EDGE, hi: Math.max(EDGE, vp.w - EDGE - BUBBLE) };
}

export function bubbleRect(pos: FloatPos, vp: Viewport, mode: FloatMode = "edge"): Rect {
  const { lo, hi } = track(vp);
  const h = span(vp);
  const x = mode === "free" && pos.x !== undefined ? Math.round(h.lo + clamp(pos.x, 0, 1) * (h.hi - h.lo)) : pos.side === "left" ? h.lo : h.hi;
  return { x, y: Math.round(lo + clamp(pos.y, 0, 1) * (hi - lo)), w: BUBBLE, h: BUBBLE };
}

/** 松手的位置(指针所在处是图标中心)换成浮动位置:贴边时只记左右和高度,自由摆放时连水平位置一起记(不出屏幕) */
export function dropPos(point: { x: number; y: number }, vp: Viewport, mode: FloatMode = "edge"): FloatPos {
  const { lo, hi } = track(vp);
  const side: FloatSide = point.x < vp.w / 2 ? "left" : "right";
  const y = hi === lo ? 0 : (clamp(point.y - BUBBLE / 2, lo, hi) - lo) / (hi - lo);
  if (mode === "edge") return { side, y: ratio(y) };
  const h = span(vp);
  const x = h.hi === h.lo ? 0 : (clamp(point.x - BUBBLE / 2, h.lo, h.hi) - h.lo) / (h.hi - h.lo);
  return { side, y: ratio(y), x: ratio(x) };
}

/** 指针在顶栏里(拖回去放回顶栏) */
export function inHeader(point: { y: number }, vp: Viewport): boolean {
  return point.y < vp.top;
}

/** 指针已经拖到顶栏下面够远(从顶栏拖出来变成浮动图标) */
export function belowHeader(point: { y: number }, vp: Viewport): boolean {
  return point.y > vp.top + DROP_BELOW_HEADER;
}

/** 浮层面板的位置和大小 */
export function panelRect(pos: FloatPos, vp: Viewport, mode: FloatMode = "edge"): Rect {
  const b = bubbleRect(pos, vp, mode);
  const w = Math.min(PANEL_W, vp.w - 2 * EDGE);
  const top = vp.top + EDGE;
  const bottom = vp.h - (vp.bottom ?? 0) - EDGE;
  const h = Math.max(240, Math.min(PANEL_MAX_H, bottom - top));
  // 图标在右半屏往左开,在左半屏往右开(自由摆放按图标中心算,贴边按贴的那一边)
  const right = mode === "free" ? b.x + BUBBLE / 2 >= vp.w / 2 : pos.side === "right";
  const x = right ? clamp(b.x - GAP - w, EDGE, vp.w - EDGE - w) : clamp(b.x + BUBBLE + GAP, EDGE, vp.w - EDGE - w);
  const anchored = pos.y <= 0.5 ? b.y : b.y + BUBBLE - h;
  return { x, y: Math.round(clamp(anchored, top, bottom - h)), w, h };
}

/** 图标放在哪:固定在顶栏 / 吸附屏幕边缘 / 自由摆放 */
export type Placement = "header" | FloatMode;

/**
 * 本机记的位置:读坏了就用默认。mode 是从顶栏拖出来时用哪种浮法(最近一次选的,默认吸附边缘)。
 * 以前只有「浮在页面上」一种(placement = float),按吸附边缘读。
 */
export function readFloatPlacement(raw: string | null): { placement: Placement; mode: FloatMode; pos: FloatPos } {
  try {
    const v = raw ? (JSON.parse(raw) as { placement?: unknown; mode?: unknown; side?: unknown; y?: unknown; x?: unknown }) : null;
    const placement: Placement = v?.placement === "free" ? "free" : v?.placement === "edge" || v?.placement === "float" ? "edge" : "header";
    const mode: FloatMode = placement !== "header" ? placement : v?.mode === "free" ? "free" : "edge";
    const side: FloatSide = v?.side === "left" ? "left" : "right";
    const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? clamp(n, 0, 1) : undefined);
    const y = num(v?.y) ?? DEFAULT_FLOAT.y;
    const x = num(v?.x);
    const pos = v && (v.side === "left" || v.side === "right") ? { side, y, ...(x !== undefined ? { x } : {}) } : DEFAULT_FLOAT;
    return { placement, mode, pos };
  } catch {
    return { placement: "header", mode: "edge", pos: DEFAULT_FLOAT };
  }
}
