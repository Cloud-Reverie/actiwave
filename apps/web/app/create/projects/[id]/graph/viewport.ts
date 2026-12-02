/**
 * 剧情分支画布 · 视口(ADR-065):打开时的默认视图、「适应画布」、长卷概览条的几何。纯函数,页面与测试共用。
 * 坐标约定:box 是画布坐标(长卷模型的 bounds);size、insets 是屏幕像素;
 * Viewport 与 React Flow 一致——屏幕点 = 画布点 × zoom + (x, y)。
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Size {
  w: number;
  h: number;
}
/** 画布四边被平台控件占去的像素(标题、工具条、进度条、圆按钮) */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/** 长卷内容框:模型 bounds 外扩一圈(章节标记、选项文字略超出 bounds);视口计算与概览条共用 */
export const CONTENT_PAD = 40;
export function contentBox(bounds: Box): Box {
  return { x: bounds.x - CONTENT_PAD, y: bounds.y - CONTENT_PAD, w: bounds.w + 2 * CONTENT_PAD, h: bounds.h + 2 * CONTENT_PAD };
}

/** 整图入屏低于这个缩放时卡片已看不清:改为按高度适应、从开始横向浏览 */
export const READABLE_ZOOM = 0.5;
/** 横向浏览的缩放上限:宽屏上一屏约六列,卡片标题仍看得清 */
export const BROWSE_MAX_ZOOM = 0.75;
/** 平时的最小缩放(滚轮缩小的下限);长卷整图入屏需要更小时临时放宽 */
export const BASE_MIN_ZOOM = 0.15;
/** 整图入屏的放大上限(与 React Flow 默认的 maxZoom 一致,短剧情观感不变) */
export const FIT_MAX_ZOOM = 2;
/** 可用区域里再留的边距 */
const MARGIN = 20;

/** 可用区域(屏幕坐标):扣掉控件占位与边距 */
export function availableArea(size: Size, insets: Insets): Box {
  const x = insets.left + MARGIN;
  const y = insets.top + MARGIN;
  return { x, y, w: Math.max(1, size.w - x - insets.right - MARGIN), h: Math.max(1, size.h - y - insets.bottom - MARGIN) };
}

/** 整图放进可用区域所需的缩放(未夹取) */
export function fitZoom(box: Box, size: Size, insets: Insets): number {
  const area = availableArea(size, insets);
  return Math.min(area.w / Math.max(1, box.w), area.h / Math.max(1, box.h));
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 「适应画布」:整图入屏、在可用区域里居中 */
export function fitAllView(box: Box, size: Size, insets: Insets, maxZoom = FIT_MAX_ZOOM): Viewport {
  const area = availableArea(size, insets);
  const zoom = Math.min(maxZoom, fitZoom(box, size, insets));
  return {
    zoom,
    x: area.x + (area.w - box.w * zoom) / 2 - box.x * zoom,
    y: area.y + (area.h - box.h * zoom) / 2 - box.y * zoom,
  };
}

/**
 * 横向浏览:按高度适应并夹在可读范围,图的左端(开始)贴可用区域左边;
 * 放得下高度时上下居中,放不下时让开始所在的行居中。
 */
export function browseView(box: Box, size: Size, insets: Insets, startY?: number): Viewport {
  const area = availableArea(size, insets);
  const zoom = clamp(area.h / Math.max(1, box.h), READABLE_ZOOM, BROWSE_MAX_ZOOM);
  const fitsHeight = box.h * zoom <= area.h;
  return {
    zoom,
    x: area.x - box.x * zoom,
    y: fitsHeight || startY === undefined ? area.y + (area.h - box.h * zoom) / 2 - box.y * zoom : area.y + area.h / 2 - startY * zoom,
  };
}

/**
 * 打开画布时的视图:整图入屏看得清就整图入屏(短剧情不变),否则横向浏览。
 * reserveBottom:横向浏览时底部多出的概览条高度。
 */
export function defaultView(
  box: Box,
  size: Size,
  insets: Insets,
  opts: { startY?: number; reserveBottom?: number } = {},
): { mode: "fit" | "browse"; viewport: Viewport } {
  if (fitZoom(box, size, insets) >= READABLE_ZOOM) return { mode: "fit", viewport: fitAllView(box, size, insets) };
  const browseInsets = { ...insets, bottom: insets.bottom + (opts.reserveBottom ?? 0) };
  return { mode: "browse", viewport: browseView(box, size, browseInsets, opts.startY) };
}

/** 定位一章时的放大上限:一两幕的短章不放到两倍大 */
export const FOCUS_MAX_ZOOM = 1;

/**
 * 定位到一段(「只看本章」点选章节):这一段整段入屏看得清就整段居中(不超过 1 倍),
 * 否则按高度适应、这一段的开头贴左边横向浏览。长卷上概览条一直在,底部总是留位。
 */
export function focusView(box: Box, size: Size, insets: Insets, reserveBottom = 0): Viewport {
  const room = { ...insets, bottom: insets.bottom + reserveBottom };
  if (fitZoom(box, size, room) >= READABLE_ZOOM) return fitAllView(box, size, room, FOCUS_MAX_ZOOM);
  return browseView(box, size, room);
}

/** 最小缩放:平时 0.15;长卷整图入屏需要更小时放宽到刚好能看全(取两位小数,少触发重设) */
export function minZoomFor(box: Box, size: Size, insets: Insets): number {
  return Math.min(BASE_MIN_ZOOM, Math.floor(fitZoom(box, size, insets) * 0.95 * 100) / 100);
}

/** 视口在画布坐标里看到的范围 */
export function visibleBox(viewport: Viewport, size: Size): Box {
  return { x: -viewport.x / viewport.zoom, y: -viewport.y / viewport.zoom, w: size.w / viewport.zoom, h: size.h / viewport.zoom };
}

/** 整图都在视口里(概览条此时不出现) */
export function containsBox(outer: Box, inner: Box, tolerance = 1): boolean {
  return (
    inner.x >= outer.x - tolerance &&
    inner.y >= outer.y - tolerance &&
    inner.x + inner.w <= outer.x + outer.w + tolerance &&
    inner.y + inner.h <= outer.y + outer.h + tolerance
  );
}

/** 概览条的缩略比例与尺寸:整条长卷放进 maxW × maxH,保持比例 */
export function overviewScale(box: Box, maxW: number, maxH: number): { scale: number; w: number; h: number } {
  const scale = Math.min(maxW / Math.max(1, box.w), maxH / Math.max(1, box.h));
  return { scale, w: Math.max(1, Math.round(box.w * scale)), h: Math.max(1, Math.round(box.h * scale)) };
}

/** 让画布点 (cx, cy) 落在屏幕中央(保持缩放);只给 cx 时纵向不动 */
export function centerOn(viewport: Viewport, size: Size, cx: number, cy?: number): Viewport {
  return {
    zoom: viewport.zoom,
    x: size.w / 2 - cx * viewport.zoom,
    y: cy === undefined ? viewport.y : size.h / 2 - cy * viewport.zoom,
  };
}
