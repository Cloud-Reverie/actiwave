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

// ---------- 默认贝塞尔避卡采样 + 圆角绕行路由(混搭方位的通用兜底,ADR-023 修订) ----------

const SIDE_NORMAL: Record<Side, { x: number; y: number }> = {
  l: { x: -1, y: 0 },
  r: { x: 1, y: 0 },
  t: { x: 0, y: -1 },
  b: { x: 0, y: 1 },
};

/** 与 React Flow getBezierPath 同公式的控制点(仅用于穿卡采样;渲染仍由组件回落 getBezierPath) */
function bezierPoints(
  src: RoutingEnd,
  dst: RoutingEnd,
): { p0: { x: number; y: number }; c1: { x: number; y: number }; c2: { x: number; y: number }; p3: { x: number; y: number } } {
  const nS = SIDE_NORMAL[src.side];
  const nD = SIDE_NORMAL[dst.side];
  const dx = Math.abs(dst.x - src.x);
  const dy = Math.abs(dst.y - src.y);
  const curv = 0.25;
  const c1 = {
    x: src.x + nS.x * curv * (nS.x !== 0 ? dx : dy),
    y: src.y + nS.y * curv * (nS.y !== 0 ? dy : dx),
  };
  const c2 = {
    x: dst.x + nD.x * curv * (nD.x !== 0 ? dx : dy),
    y: dst.y + nD.y * curv * (nD.y !== 0 ? dy : dx),
  };
  return { p0: src, c1, c2, p3: dst };
}

type BezierPts = { p0: { x: number; y: number }; c1: { x: number; y: number }; c2: { x: number; y: number }; p3: { x: number; y: number } };

/** 混搭方位的放大贝塞尔:两端控制点沿各自**外法线**延伸(右出上入=c2 在目标顶锚上方,
 *  从上向下入锚,绝不从卡身内侧接近),base 随 scale 放大使曲线向卡外张开绕开卡片 */
function scaledBezierPoints(src: RoutingEnd, dst: RoutingEnd, scale: number): BezierPts {
  const nS = SIDE_NORMAL[src.side];
  const nD = SIDE_NORMAL[dst.side];
  const base = Math.max(72, 0.35 * Math.hypot(dst.x - src.x, dst.y - src.y)) * scale;
  return {
    p0: src,
    c1: { x: src.x + nS.x * base, y: src.y + nS.y * base },
    c2: { x: dst.x + nD.x * base, y: dst.y + nD.y * base },
    p3: dst,
  };
}

function cubicPath(src: RoutingEnd, c1: { x: number; y: number }, c2: { x: number; y: number }, dst: RoutingEnd): string {
  return `M ${f(src.x)},${f(src.y)} C ${f(c1.x)},${f(c1.y)} ${f(c2.x)},${f(c2.y)} ${f(dst.x)},${f(dst.y)}`;
}

/** 贝塞尔采样 25 点:任一点落入膨胀矩形即穿卡;但锚点近旁(≤48px)的采样豁免——
 *  贴边离开/进入卡片的头部线段天然在膨胀矩形内,不是穿越。 */
function bezierHitsCards(
  bez: { p0: { x: number; y: number }; c1: { x: number; y: number }; c2: { x: number; y: number }; p3: { x: number; y: number } },
  rects: RoutingRect[],
  src: RoutingEnd,
  dst: RoutingEnd,
): boolean {
  const MARGIN = 10;
  const NEAR = 48;
  const { p0, c1, c2, p3 } = bez;
  for (let i = 1; i < 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    const x = u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x;
    const y = u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y;
    if (Math.hypot(x - src.x, y - src.y) <= NEAR || Math.hypot(x - dst.x, y - dst.y) <= NEAR) continue;
    for (const r of rects) {
      if (x > r.x - MARGIN && x < r.x + r.w + MARGIN && y > r.y - MARGIN && y < r.y + r.h + MARGIN) return true;
    }
  }
  return false;
}

/** 折线圆角化:每个内部拐点用二次贝塞尔做 r 半径圆角,直角变圆滑弯 */
function roundedChain(points: { x: number; y: number }[], radius = 26): string {
  let d = `M ${f(points[0]!.x)},${f(points[0]!.y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i - 1]!;
    const c = points[i]!;
    const n = points[i + 1]!;
    const len1 = Math.hypot(c.x - p.x, c.y - p.y);
    const len2 = Math.hypot(n.x - c.x, n.y - c.y);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    const d1 = { x: (c.x - p.x) / len1, y: (c.y - p.y) / len1 };
    const d2 = { x: (n.x - c.x) / len2, y: (n.y - c.y) / len2 };
    const a = { x: c.x - d1.x * r, y: c.y - d1.y * r };
    const b = { x: c.x + d2.x * r, y: c.y + d2.y * r };
    d += ` L ${f(a.x)},${f(a.y)} Q ${f(c.x)},${f(c.y)} ${f(b.x)},${f(b.y)}`;
  }
  const last = points[points.length - 1]!;
  d += ` L ${f(last.x)},${f(last.y)}`;
  return d;
}

/** 通用圆角绕行:沿源锚法线出 → 走安全走廊 → 沿目标锚法线入,折点圆角化。
 *  走廊固定取**目标进入侧**之外(目标从底缘入=下方走廊、从顶缘入=上方走廊……):
 *  走廊必然在目标卡进入缘之外,入口段不反向、不穿卡;出口段沿源法线出,亦在源卡之外。 */
function roundedOrthogonal(src: RoutingEnd, dst: RoutingEnd): string {
  const nS = SIDE_NORMAL[src.side];
  const nD = SIDE_NORMAL[dst.side];
  const K = 48;
  const S = { x: src.x + nS.x * K, y: src.y + nS.y * K };
  const T = { x: dst.x + nD.x * K, y: dst.y + nD.y * K };
  // 目标进入侧走廊
  const corridor =
    dst.side === "b"
      ? { axis: "h" as const, at: Math.max(src.rect.y + src.rect.h, dst.rect.y + dst.rect.h) + LOOP_CLEAR }
      : dst.side === "t"
        ? { axis: "h" as const, at: Math.min(src.rect.y, dst.rect.y) - LOOP_CLEAR }
        : dst.side === "l"
          ? { axis: "v" as const, at: Math.min(src.rect.x, dst.rect.x) - LOOP_CLEAR }
          : { axis: "v" as const, at: Math.max(src.rect.x + src.rect.w, dst.rect.x + dst.rect.w) + LOOP_CLEAR };

  const chain: { x: number; y: number }[] = [src, S];
  if (corridor.axis === "h") {
    const Y = corridor.at;
    if (Math.abs(S.y - Y) > 0.5) chain.push({ x: S.x, y: Y });
    chain.push({ x: T.x, y: Y });
    if (Math.abs(T.y - Y) > 0.5) chain.push(T);
  } else {
    const X = corridor.at;
    if (Math.abs(S.x - X) > 0.5) chain.push({ x: X, y: S.y });
    chain.push({ x: X, y: T.y });
    if (Math.abs(T.x - X) > 0.5) chain.push(T);
  }
  chain.push(dst);
  // 去重相邻重复点
  const dedup = chain.filter((p, i) => i === 0 || Math.hypot(p.x - chain[i - 1]!.x, p.y - chain[i - 1]!.y) > 0.5);
  return roundedChain(dedup);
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

/** 返回自定义路径;null = 无专用形态,调用方回落标准贝塞尔(正向对进/垂直混搭)。
 *  回落前先做**避卡采样**:默认贝塞尔若穿过任一端点卡(含余量),改走圆角绕行路由。 */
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

  // 右出左进且目标在源左侧(反向位置):标准 90 度绕行——
  // 右出 → 上 → 左(两卡上缘外的走廊) → 下(目标左缘外) → 右入,全程在两卡矩形之外
  if (ss === "r" && ds === "l" && dst.x + dst.rect.w < src.x) {
    const S = { x: src.x + 48, y: sy };
    const upY = Math.min(src.rect.y, dst.rect.y) - LOOP_CLEAR;
    const leftX = dst.rect.x - LOOP_CLEAR;
    const chain = [
      { x: sx, y: sy },
      S,
      { x: S.x, y: upY },
      { x: leftX, y: upY },
      { x: leftX, y: ty },
      { x: tx, y: ty },
    ];
    return roundedChain(chain);
  }

  // 垂直出 + 水平入(上出左入/右入、下出左入/右入):直接弯过去——
  // 沿源法线竖直走到源外走廊高度,平移到下落竖腿(必须在目标**入口缘外侧**:
  // ds=l → 目标左缘之左;ds=r → 目标右缘与源卡之间),竖直下落/上升后水平短入目标锚。
  // 无缝隙(下落竖腿放不进卡外空带)则交由通用绕行兜底。
  if ((ss === "t" || ss === "b") && (ds === "l" || ds === "r")) {
    const Y = ss === "t" ? src.rect.y - LOOP_CLEAR : src.rect.y + src.rect.h + LOOP_CLEAR;
    let descendX: number | null = null;
    if (ds === "l") {
      descendX = dst.rect.x - LOOP_CLEAR;
    } else if (dst.rect.x + dst.rect.w + 12 < src.rect.x - 12) {
      descendX = (dst.rect.x + dst.rect.w + src.rect.x) / 2;
    }
    if (descendX !== null) {
      const chain = [
        { x: sx, y: sy },
        { x: sx, y: Y },
        { x: descendX, y: Y },
        { x: descendX, y: ty },
        { x: tx, y: ty },
      ];
      const dedup = chain.filter((p, i) => i === 0 || Math.hypot(p.x - chain[i - 1]!.x, p.y - chain[i - 1]!.y) > 0.5);
      return roundedChain(dedup);
    }
  }

  // 垂直反排(下出上进/上出下进,目标在源的反侧且入口朝向源):从目标卡外侧绕行
  if ((ss === "b" && ds === "t") || (ss === "t" && ds === "b")) {
    const dirDown = ss === "b" ? 1 : -1;
    const wrapX = Math.min(src.rect.x, dst.rect.x) - LOOP_CLEAR;
    const S = { x: sx, y: sy + dirDown * LOOP_K };
    const T = { x: tx, y: ty + (ds === "t" ? -LOOP_K : LOOP_K) };
    const chain = [
      { x: sx, y: sy },
      S,
      { x: wrapX, y: S.y },
      { x: wrapX, y: T.y },
      T,
      { x: tx, y: ty },
    ];
    const dedup = chain.filter((p, i) => i === 0 || Math.hypot(p.x - chain[i - 1]!.x, p.y - chain[i - 1]!.y) > 0.5);
    return roundedChain(dedup);
  }

  // 默认贝塞尔 + 避卡:混搭方位天然是单段贝塞尔(源端沿法线出/目标端沿法线入),
  // 穿卡的原因只是控制点延伸不足——按倍数放大两端法线控制点直到采样绕开卡片;
  // 放大到顶仍穿卡才兜底圆角绕行。净空则返回 null 回落标准贝塞尔。
  const bez = bezierPoints(src, dst);
  if (!bezierHitsCards(bez, [src.rect, dst.rect], src, dst)) return null;
  for (const scale of [1.8, 2.8, 4.2, 6]) {
    const pts = scaledBezierPoints(src, dst, scale);
    if (!bezierHitsCards(pts, [src.rect, dst.rect], src, dst)) return cubicPath(src, pts.c1, pts.c2, dst);
  }
  return roundedOrthogonal(src, dst);
}
