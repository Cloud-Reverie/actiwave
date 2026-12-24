/**
 * 地图式选路页的几何（ADR-097）：底图怎么摆、两处之间的线怎么弯、介绍卡放哪边。
 * 纯函数，选路页、回廊的路线图和创作端拖地点用同一套，三处画出来一致（创作端从 `@actiwave/runtime-react/route-map` 引）。
 * 位置都是占底图宽高的比例（0–1）；线画在 1280 × 720 的坐标里，随底图缩放。
 */
import type { MapSpot, RouteLeg } from "@actiwave/runtime-core";

/** 底图按 16:9 摆；尺寸不同的图裁切铺满 */
export const MAP_W = 1280;
export const MAP_H = 720;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface Size {
  width: number;
  height: number;
}
/** 各处离屏幕四边至少留多少（标题、按钮、地点圆章占的地方） */
export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** 地图式选路页的留边：标题、按钮、圆章和名牌占的地方 */
export const MAP_MARGIN: Margins = { top: 120, right: 100, bottom: 100, left: 100 };
export const MAP_MARGIN_COMPACT: Margins = { top: 96, right: 84, bottom: 74, left: 84 };

/** 一个方向上：底图多长、从哪开始。放得下时铺满并尽量不挪，放不下时缩到放得下 */
function axis(view: number, full: number, from: number, to: number, before: number, after: number): number {
  const lo = view - full;
  // 让 from、to 两头都落在留边以内的范围
  const low = before - from * full;
  const high = view - after - to * full;
  const middle = lo / 2;
  const want = low > high ? (low + high) / 2 : Math.min(high, Math.max(low, middle));
  return lo < 0 ? Math.min(0, Math.max(lo, want)) : middle;
}

/**
 * 底图在画面上的位置：先铺满画面（多出来的裁掉），裁的时候往有地点的一边挪；
 * 地点散得太开、怎么挪都有露不出来的，就缩小到放得下，空出来的边由调用方垫底色。
 */
export function mapPlane(stage: Size, spots: readonly MapSpot[], margin: Margins): Box {
  const cover = Math.max(stage.width / MAP_W, stage.height / MAP_H);
  const xs = spots.map((p) => p.x);
  const ys = spots.map((p) => p.y);
  const [x0, x1, y0, y1] = spots.length ? [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] : [0.5, 0.5, 0.5, 0.5];
  // 裁掉一部分以后，露在外面的地点至少要留得住一半的留边
  const fits = (k: number) => {
    const w = MAP_W * k;
    const h = MAP_H * k;
    const spanX = (x1 - x0) * w + (w > stage.width + 0.5 ? (margin.left + margin.right) / 2 : 0);
    const spanY = (y1 - y0) * h + (h > stage.height + 0.5 ? (margin.top + margin.bottom) / 2 : 0);
    return spanX <= stage.width + 0.5 && spanY <= stage.height + 0.5;
  };
  const contain = Math.min(stage.width / MAP_W, stage.height / MAP_H);
  let scale = cover;
  while (!fits(scale) && scale > contain) scale = Math.max(contain, scale * 0.97);
  const width = MAP_W * scale;
  const height = MAP_H * scale;
  return { left: axis(stage.width, width, x0, x1, margin.left, margin.right), top: axis(stage.height, height, y0, y1, margin.top, margin.bottom), width, height };
}

/** 一处在画面上的位置 */
export const onPlane = (plane: Box, p: MapSpot) => ({ x: plane.left + p.x * plane.width, y: plane.top + p.y * plane.height });

/** 创作者给这一段配的弯折点，按走的方向排好；没配时为空 */
export function legVia(legs: readonly RouteLeg[] | undefined, from: string, to: string): MapSpot[] {
  const leg = legs?.find((l) => (l.from === from && l.to === to) || (l.from === to && l.to === from));
  if (!leg) return [];
  return leg.from === from ? leg.via : [...leg.via].reverse();
}

const px = (p: MapSpot) => ({ x: p.x * MAP_W, y: p.y * MAP_H });
const n = (v: number) => Math.round(v * 10) / 10;

/** 没配弯折点的一段：往上拱一点的弧，拱起来的高度随长度走；两头几乎上下对齐时往右拱 */
export function arcVia(a: MapSpot, b: MapSpot): MapSpot {
  const [p, q] = [px(a), px(b)];
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const length = Math.hypot(dx, dy) || 1;
  const lift = Math.min(90, length * 0.14);
  // 垂直于连线、朝上的一侧
  let [nx, ny] = [dy / length, -dx / length];
  if (ny > 0 || (Math.abs(ny) < 0.2 && nx < 0)) [nx, ny] = [-nx, -ny];
  return { x: ((p.x + q.x) / 2 + nx * lift) / MAP_W, y: ((p.y + q.y) / 2 + ny * lift) / MAP_H };
}

/** 两处之间的线（SVG path，MAP_W × MAP_H 坐标）：依次平滑经过各个弯折点（Catmull-Rom） */
export function legPath(a: MapSpot, b: MapSpot, via: readonly MapSpot[] = []): string {
  const points = [a, ...(via.length ? via : [arcVia(a, b)]), b].map(px);
  const ends = [points[0]!, ...points, points[points.length - 1]!];
  let d = `M${n(points[0]!.x)},${n(points[0]!.y)}`;
  for (let i = 1; i < ends.length - 2; i++) {
    const [p0, p1, p2, p3] = [ends[i - 1]!, ends[i]!, ends[i + 1]!, ends[i + 2]!];
    d += `C${n(p1.x + (p2.x - p0.x) / 6)},${n(p1.y + (p2.y - p0.y) / 6)} ${n(p2.x - (p3.x - p1.x) / 6)},${n(p2.y - (p3.y - p1.y) / 6)} ${n(p2.x)},${n(p2.y)}`;
  }
  return d;
}

/** legPath 画的线上，每两个点之间正中的位置（创作端在这里加弯折点） */
export function legMiddles(points: readonly MapSpot[]): MapSpot[] {
  return points.slice(1).map((p2, i) => {
    const p1 = points[i]!;
    const p0 = points[i - 1] ?? p1;
    const p3 = points[i + 2] ?? p2;
    const at = (k: "x" | "y") => (9 * (p1[k] + p2[k]) - p0[k] - p3[k]) / 16;
    return { x: at("x"), y: at("y") };
  });
}

/**
 * 介绍卡放在地点的哪一边：两边都放得下时，放在挡住别的地点少的一边，一样多就放空得多的一边；
 * 上下跟着地点走，不出画面。
 */
export function cardBox(stage: Size, at: { x: number; y: number }, card: Size, gap: number, margin: Margins, others: ReadonlyArray<{ x: number; y: number }> = []): { left: number; top: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const top = clamp(at.y - card.height / 2, margin.top, Math.max(margin.top, stage.height - margin.bottom - card.height));
  const side = (right: boolean) => {
    const left = right ? at.x + gap : at.x - gap - card.width;
    const room = right ? stage.width - margin.right - left : at.x - gap - margin.left;
    // 圆章和名牌露出半个也算挡住
    const covers = others.filter((o) => o.x > left - 40 && o.x < left + card.width + 40 && o.y > top - 60 && o.y < top + card.height + 40).length;
    return { left, room, fits: room >= card.width, covers };
  };
  const [l, r] = [side(false), side(true)];
  const right = l.fits !== r.fits ? r.fits : l.covers !== r.covers ? r.covers < l.covers : r.room >= l.room;
  return { left: clamp((right ? r : l).left, margin.left, Math.max(margin.left, stage.width - margin.right - card.width)), top };
}

/** 一局里先后走过的各处，两两相连；没放上图的跳过去接着连 */
export function walkedLegs(chapters: readonly string[], spots: ReadonlyMap<string, MapSpot>): Array<{ from: string; to: string }> {
  const on = chapters.filter((c) => spots.has(c));
  return on.slice(1).map((to, i) => ({ from: on[i]!, to }));
}

/** 没有地图时的示意图：按连线一层一层从左到右排，同一层上下均匀分开；没连上的排在最后一层 */
export function layeredSpots(chapters: readonly string[], links: ReadonlyArray<{ from: string; to: string }>): Map<string, MapSpot> {
  const known = new Set(chapters);
  const lines = links.filter((l) => known.has(l.from) && known.has(l.to) && l.from !== l.to);
  const entered = new Set(lines.map((l) => l.to));
  const depth = new Map(chapters.filter((c) => !entered.has(c) && lines.some((l) => l.from === c)).map((c) => [c, 0]));
  // 最长路径定层；轮数封顶，连成圈也停得下来
  for (let round = 0; round < chapters.length; round++) {
    for (const l of lines) {
      const from = depth.get(l.from);
      if (from !== undefined && from + 1 > (depth.get(l.to) ?? -1) && from + 1 < chapters.length) depth.set(l.to, from + 1);
    }
  }
  const deepest = Math.max(0, ...depth.values());
  const loose = lines.length ? deepest + 1 : 0;
  const layers = new Map<number, string[]>();
  for (const c of chapters) {
    const d = depth.get(c) ?? loose;
    layers.set(d, [...(layers.get(d) ?? []), c]);
  }
  const columns = [...layers.keys()].sort((a, b) => a - b);
  const out = new Map<string, MapSpot>();
  columns.forEach((d, i) => {
    const list = layers.get(d)!;
    list.forEach((c, k) => out.set(c, { x: columns.length === 1 ? 0.5 : 0.1 + (0.8 * i) / (columns.length - 1), y: 0.2 + (0.6 * (k + 0.5)) / list.length }));
  });
  return out;
}
