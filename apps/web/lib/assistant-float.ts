/**
 * 小秘书的浮动图标和浮层面板的位置(纯计算,不碰 DOM)。
 * 图标贴在屏幕左边或右边,竖直位置记成比例(0 = 顶栏下面最高处,1 = 最低处),窗口大小变了也落在同一相对位置。
 * 面板在图标旁边展开:图标在右边就往左开,在左边就往右开;图标在上半屏时面板顶部和图标对齐,在下半屏时底部对齐。
 */

export type FloatSide = "left" | "right";
export interface FloatPos {
  side: FloatSide;
  /** 0..1 */
  y: number;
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

/** 图标能放的竖直范围(左上角的 y) */
function track(vp: Viewport): { lo: number; hi: number } {
  const lo = vp.top + EDGE;
  const hi = vp.h - (vp.bottom ?? 0) - EDGE - BUBBLE;
  return { lo, hi: Math.max(lo, hi) };
}

export function bubbleRect(pos: FloatPos, vp: Viewport): Rect {
  const { lo, hi } = track(vp);
  const x = pos.side === "left" ? EDGE : vp.w - EDGE - BUBBLE;
  return { x, y: Math.round(lo + clamp(pos.y, 0, 1) * (hi - lo)), w: BUBBLE, h: BUBBLE };
}

/** 松手的位置(指针所在处是图标中心)换成贴边位置 */
export function dropPos(point: { x: number; y: number }, vp: Viewport): FloatPos {
  const { lo, hi } = track(vp);
  const side: FloatSide = point.x < vp.w / 2 ? "left" : "right";
  const y = hi === lo ? 0 : (clamp(point.y - BUBBLE / 2, lo, hi) - lo) / (hi - lo);
  return { side, y: Math.round(y * 1000) / 1000 };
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
export function panelRect(pos: FloatPos, vp: Viewport): Rect {
  const b = bubbleRect(pos, vp);
  const w = Math.min(PANEL_W, vp.w - 2 * EDGE);
  const top = vp.top + EDGE;
  const bottom = vp.h - (vp.bottom ?? 0) - EDGE;
  const h = Math.max(240, Math.min(PANEL_MAX_H, bottom - top));
  const x = pos.side === "right" ? clamp(b.x - GAP - w, EDGE, vp.w - EDGE - w) : clamp(b.x + BUBBLE + GAP, EDGE, vp.w - EDGE - w);
  const anchored = pos.y <= 0.5 ? b.y : b.y + BUBBLE - h;
  return { x, y: Math.round(clamp(anchored, top, bottom - h)), w, h };
}

/** 本机记的浮动位置:读坏了就用默认 */
export function readFloatPlacement(raw: string | null): { placement: "header" | "float"; pos: FloatPos } {
  try {
    const v = raw ? (JSON.parse(raw) as { placement?: unknown; side?: unknown; y?: unknown }) : null;
    const placement = v?.placement === "float" ? "float" : "header";
    const side: FloatSide = v?.side === "left" ? "left" : "right";
    const y = typeof v?.y === "number" && Number.isFinite(v.y) ? clamp(v.y, 0, 1) : DEFAULT_FLOAT.y;
    return { placement, pos: v && (v.side === "left" || v.side === "right") ? { side, y } : DEFAULT_FLOAT };
  } catch {
    return { placement: "header", pos: DEFAULT_FLOAT };
  }
}
