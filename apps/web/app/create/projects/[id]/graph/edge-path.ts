/**
 * 选择线路径生成(ADR-023 修订):按「源方位 × 目标方位」分类,每类专用曲线。
 * 判定线不走此模块(交互稳定,保持标准贝塞尔)。
 *
 * 分类与形态:
 * - 上上/下下(同侧垂直):单段 U 环,弧带在两卡上方/下方——卡身不占该半平面,永不穿卡;
 * - 左左/右右(同侧水平):两卡竖直投影不相交(上下错开)→ 单段 U(侧带空旷);
 *   否则单段 U 会横穿卡身 → 两段绕环(出卡水平 → 安全走廊平移 → 水平入卡,切线连续);
 * - 左出右进/右出左进(对峙回跳):两段绕环,同上形态;
 * - 其余(右出左进正向/垂直混搭):返回 null,调用方回落标准贝塞尔。
 * 纯几何函数,不依赖 React Flow;锚点坐标 + 两端所属卡的矩形即全部输入。
 */

export type Side = "l" | "r" | "t" | "b";

export interface RoutingRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RoutingEnd {
  x: number;
  y: number;
  side: Side;
  rect: RoutingRect;
}

/** 同侧 U 环的最小外推(弧度下限;太小会被拉平) */
const SAME_SIDE_MIN_EXT = 90;
/** 绕环走廊与卡缘的余量 */
const LOOP_CLEAR = 40;
/** 绕环出/入锚的水平延伸 */
const LOOP_K = 56;
/** 判定两卡竖直投影是否相交的余量(留出视觉间隙) */
const OVERLAP_MARGIN = 24;

const f = (v: number) => Math.round(v * 100) / 100;

/** 绕环走廊:两卡上缘之上/下缘之下,取离锚点中点更近的一侧 */
function corridorY(src: RoutingEnd, dst: RoutingEnd): number {
  const top = Math.min(src.rect.y, dst.rect.y) - LOOP_CLEAR;
  const bottom = Math.max(src.rect.y + src.rect.h, dst.rect.y + dst.rect.h) + LOOP_CLEAR;
  const midY = (src.y + dst.y) / 2;
  return Math.abs(midY - top) <= Math.abs(bottom - midY) ? top : bottom;
}

/** 两卡竖直投影是否相交(同侧水平对的 U 环会不会扫过卡身) */
function verticalSpansOverlap(a: RoutingRect, b: RoutingRect): boolean {
  const m = OVERLAP_MARGIN;
  return a.y - m < b.y + b.h && b.y - m < a.y + a.h;
}

/** 绕环两段:出卡水平 → 走廊平移 → 水平入卡,seg 间 G1 连续。
 *  控制点延伸随几何缩放:落差越大延伸越长(否则钩子又窄又尖);
 *  对峙形(dirS≠dirD)入段上升必须落在**源锚外侧**(kD ≥ 锚距+余量),否则上升段与出口段交叠自交叉。 */
function loopPath(src: RoutingEnd, dst: RoutingEnd, dirS: number, dirD: number): string {
  const { x: sx, y: sy } = src;
  const { x: tx, y: ty } = dst;
  const cy = corridorY(src, dst);
  const drop = (Math.abs(cy - sy) + Math.abs(cy - ty)) / 2;
  const kS = Math.max(LOOP_K, drop * 0.7);
  const kD = dirS !== dirD ? Math.max(LOOP_K, Math.abs(tx - sx) + LOOP_CLEAR) : Math.max(LOOP_K, drop * 0.7);
  const ex = sx + dirS * kS;
  const ix = tx + dirD * kD;
  const mx = (ex + ix) / 2;
  const s = (ix - mx) / 2; // 续接段起始控制点,方向与 seg1 末端切线一致
  return [
    `M ${f(sx)},${f(sy)}`,
    `C ${f(ex)},${f(sy)} ${f(ex)},${f(cy)} ${f(mx)},${f(cy)}`,
    `C ${f(mx + s)},${f(cy)} ${f(ix)},${f(ty)} ${f(tx)},${f(ty)}`,
  ].join(" ");
}

/** 返回自定义路径;null = 无专用形态,调用方回落标准贝塞尔(正向对进/垂直混搭) */
export function edgePath(src: RoutingEnd, dst: RoutingEnd): string | null {
  const { side: ss, x: sx, y: sy } = src;
  const { side: ds, x: tx, y: ty } = dst;

  // 同侧:上上/下下——单段 U,弧带在卡的上方/下方空带
  if (ss === ds && (ss === "t" || ss === "b")) {
    const dir = ss === "t" ? -1 : 1;
    const off = Math.max(SAME_SIDE_MIN_EXT, Math.abs(sx - tx) * 0.5);
    return `M ${f(sx)},${f(sy)} C ${f(sx)},${f(sy + dir * off)} ${f(tx)},${f(ty + dir * off)} ${f(tx)},${f(ty)}`;
  }

  // 同侧:左左/右右——竖直投影不相交(上下错开)才单段 U;否则绕环
  if (ss === ds && (ss === "l" || ss === "r")) {
    const dir = ss === "l" ? -1 : 1;
    if (!verticalSpansOverlap(src.rect, dst.rect)) {
      const off = Math.max(SAME_SIDE_MIN_EXT, Math.abs(sy - ty) * 0.5);
      return `M ${f(sx)},${f(sy)} C ${f(sx + dir * off)},${f(sy)} ${f(tx + dir * off)},${f(ty)} ${f(tx)},${f(ty)}`;
    }
    return loopPath(src, dst, dir, dir);
  }

  // 对峙回跳:仅左出右进(源向左出、目标从右入,行进方向反排)需要绕环;
  // 右出左进是标准正向对进(行进同向),走默认贝塞尔
  if (ss === "l" && ds === "r") {
    return loopPath(src, dst, -1, 1);
  }

  return null;
}
