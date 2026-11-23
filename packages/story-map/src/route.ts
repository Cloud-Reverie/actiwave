/**
 * 正交轨道路由（规格 §3.3）：出端口 → 水平 / 垂直段 → 圆角 → … → 入端口，转角半径 12。
 * 做法：两端先沿各自法线伸出一小段，再在少量候选折线（1–3 个折点，经过中线或绕行走廊）里
 * 挑一条不穿过任何节点、不原路折返、长度与折点数最少的。纯几何，不依赖渲染。
 */

export type Side = "l" | "r" | "t" | "b";

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 轨道端点：坐标、朝向（离开 / 进入节点的那一侧）、所属节点矩形 */
export interface End extends Point {
  side: Side;
  rect: Rect;
}

export interface RouteOptions {
  /** 其他需要避开的节点矩形 */
  obstacles?: Rect[];
  /** 端点伸出段长度 */
  stub?: number;
  /** 绕行走廊与节点的间距 */
  clear?: number;
  /** 偏好的竖向折线 x（同一选项点的分支共用竖向主干） */
  preferX?: number;
  /** 偏好的横向折线 y（竖屏 TB 时分支共用横向主干） */
  preferY?: number;
}

export const NORMAL: Record<Side, Point> = {
  l: { x: -1, y: 0 },
  r: { x: 1, y: 0 },
  t: { x: 0, y: -1 },
  b: { x: 0, y: 1 },
};

const BEND_COST = 36;
const HIT_MARGIN = 6;

const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;

/** 去掉重复点与共线中间点 */
export function simplify(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    if (out.length && same(out[out.length - 1]!, p)) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2]!;
      const b = out[out.length - 1]!;
      const collinear = (Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - p.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - p.y) < 0.5);
      const forward = (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) >= 0;
      if (collinear && forward) out.pop();
    }
    out.push(p);
  }
  return out;
}

function direction(a: Point, b: Point): Point {
  return { x: Math.sign(Math.round(b.x - a.x)), y: Math.sign(Math.round(b.y - a.y)) };
}

/** 轴对齐线段是否穿过矩形内部（矩形外扩 margin） */
export function segmentHitsRect(a: Point, b: Point, r: Rect, margin = HIT_MARGIN): boolean {
  const x0 = r.x - margin;
  const x1 = r.x + r.w + margin;
  const y0 = r.y - margin;
  const y1 = r.y + r.h + margin;
  if (Math.abs(a.y - b.y) < 0.5) {
    if (a.y <= y0 || a.y >= y1) return false;
    return Math.max(a.x, b.x) > x0 && Math.min(a.x, b.x) < x1;
  }
  if (a.x <= x0 || a.x >= x1) return false;
  return Math.max(a.y, b.y) > y0 && Math.min(a.y, b.y) < y1;
}

export function pathLength(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.abs(points[i]!.x - points[i - 1]!.x) + Math.abs(points[i]!.y - points[i - 1]!.y);
  return total;
}

/** 正交折线：首末两段是伸出段，其余全部轴对齐 */
export function routeOrthogonal(src: End, dst: End, options: RouteOptions = {}): Point[] {
  const stub = options.stub ?? 20;
  const clear = options.clear ?? 28;
  const obstacles = options.obstacles ?? [];
  const ns = NORMAL[src.side];
  const nd = NORMAL[dst.side];
  const S = { x: src.x + ns.x * stub, y: src.y + ns.y * stub };
  const T = { x: dst.x + nd.x * stub, y: dst.y + nd.y * stub };

  const all = [src.rect, dst.rect, ...obstacles];
  const minX = Math.min(...all.map((r) => r.x)) - clear;
  const maxX = Math.max(...all.map((r) => r.x + r.w)) + clear;
  const minY = Math.min(...all.map((r) => r.y)) - clear;
  const maxY = Math.max(...all.map((r) => r.y + r.h)) + clear;
  const localTop = Math.min(src.rect.y, dst.rect.y) - clear;
  const localBottom = Math.max(src.rect.y + src.rect.h, dst.rect.y + dst.rect.h) + clear;
  const localLeft = Math.min(src.rect.x, dst.rect.x) - clear;
  const localRight = Math.max(src.rect.x + src.rect.w, dst.rect.x + dst.rect.w) + clear;

  const xs = uniq([S.x, T.x, (S.x + T.x) / 2, localLeft, localRight, minX, maxX, ...(options.preferX !== undefined ? [options.preferX] : [])]);
  const ys = uniq([S.y, T.y, (S.y + T.y) / 2, localTop, localBottom, minY, maxY, ...(options.preferY !== undefined ? [options.preferY] : [])]);

  const middles: Point[][] = [[{ x: T.x, y: S.y }], [{ x: S.x, y: T.y }]];
  for (const x of xs) middles.push([{ x, y: S.y }, { x, y: T.y }]);
  for (const y of ys) middles.push([{ x: S.x, y }, { x: T.x, y }]);
  for (const x of xs)
    for (const y of ys) {
      middles.push([{ x: S.x, y }, { x, y }, { x, y: T.y }]);
      middles.push([{ x, y: S.y }, { x, y }, { x: T.x, y }]);
    }

  const score = (points: Point[], obstacleSet: Rect[]): number | null => {
    // 不能原路折返（180° 掉头），伸出段方向必须保持
    for (let i = 2; i < points.length; i++) {
      const d1 = direction(points[i - 2]!, points[i - 1]!);
      const d2 = direction(points[i - 1]!, points[i]!);
      if (d1.x === -d2.x && d1.y === -d2.y && (d1.x !== 0 || d1.y !== 0)) return null;
    }
    // 中间段（不含两端伸出段）不穿任何节点
    for (let i = 1; i < points.length - 2; i++) {
      for (const r of obstacleSet) if (segmentHitsRect(points[i]!, points[i + 1]!, r)) return null;
    }
    let cost = pathLength(points) + (points.length - 2) * BEND_COST;
    // 共用主干只在确实需要转向时奖励；同高 / 同列直达时走直线
    if (options.preferX !== undefined && Math.abs(S.y - T.y) > 0.5 && points.some((p, i) => i > 0 && i < points.length - 1 && Math.abs(p.x - options.preferX!) < 0.5)) cost -= 400;
    if (options.preferY !== undefined && Math.abs(S.x - T.x) > 0.5 && points.some((p, i) => i > 0 && i < points.length - 1 && Math.abs(p.y - options.preferY!) < 0.5)) cost -= 400;
    return cost;
  };

  for (const obstacleSet of [all, [src.rect, dst.rect], []]) {
    let best: Point[] | null = null;
    let bestCost = Infinity;
    for (const mid of middles) {
      const points = simplify([src, S, ...mid, T, dst]);
      const cost = score(points, obstacleSet);
      if (cost !== null && cost < bestCost) {
        best = points;
        bestCost = cost;
      }
    }
    if (best) return best.map(({ x, y }) => ({ x: round(x), y: round(y) }));
  }
  return [src, S, T, dst].map(({ x, y }) => ({ x: round(x), y: round(y) }));
}

const round = (v: number) => Math.round(v * 100) / 100;
const uniq = (values: number[]) => [...new Set(values.map(round))];

/** 折线 → SVG 路径，内部拐点用半径 r 的圆弧 */
export function roundedPath(points: Point[], radius = 12): string {
  if (points.length === 0) return "";
  let d = `M ${round(points[0]!.x)},${round(points[0]!.y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i - 1]!;
    const c = points[i]!;
    const n = points[i + 1]!;
    const len1 = Math.hypot(c.x - p.x, c.y - p.y);
    const len2 = Math.hypot(n.x - c.x, n.y - c.y);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r < 0.5) {
      d += ` L ${round(c.x)},${round(c.y)}`;
      continue;
    }
    const d1 = { x: (c.x - p.x) / len1, y: (c.y - p.y) / len1 };
    const d2 = { x: (n.x - c.x) / len2, y: (n.y - c.y) / len2 };
    const sweep = d1.x * d2.y - d1.y * d2.x > 0 ? 1 : 0;
    d += ` L ${round(c.x - d1.x * r)},${round(c.y - d1.y * r)} A ${round(r)} ${round(r)} 0 0 ${sweep} ${round(c.x + d2.x * r)},${round(c.y + d2.y * r)}`;
  }
  const last = points[points.length - 1]!;
  return `${d} L ${round(last.x)},${round(last.y)}`;
}

/** 沿折线走 distance 后的位置 */
export function pointAt(points: Point[], distance: number): Point {
  let left = distance;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (left <= len && len > 0) return { x: a.x + ((b.x - a.x) * left) / len, y: a.y + ((b.y - a.y) * left) / len };
    left -= len;
  }
  return points[points.length - 1] ?? { x: 0, y: 0 };
}
