/**
 * 纹样几何小工具：只产出 SVG 路径字符串。角度以度为单位，0° 指向正上方、顺时针为正。
 */
export type Pt = [number, number];

const f = (n: number) => String(Math.round(n * 100) / 100);
const p = ([x, y]: Pt) => `${f(x)},${f(y)}`;

export function polar(r: number, deg: number, [cx, cy]: Pt = [0, 0]): Pt {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

export const circle = (cx: number, cy: number, r: number) =>
  `M${f(cx - r)},${f(cy)}a${f(r)},${f(r)} 0 1 0 ${f(2 * r)},0a${f(r)},${f(r)} 0 1 0 ${f(-2 * r)},0Z`;

/**
 * 椭圆：中心 c，长轴半长 ry 沿 deg 方向（0° 指向正上方），短轴半长 rx。
 * 用两段弧画闭合路径，旋转写在弧参数里，不需要 transform。
 */
export function ellipse(c: Pt, rx: number, ry: number, deg = 0): string {
  const [dx, dy] = polar(ry, deg);
  const a = `A${f(rx)},${f(ry)} ${f(deg)} 1 0`;
  return `M${p([c[0] + dx, c[1] + dy])}${a} ${p([c[0] - dx, c[1] - dy])}${a} ${p([c[0] + dx, c[1] + dy])}Z`;
}

export const poly = (pts: Pt[]) => `M${pts.map(p).join("L")}Z`;
export const line = (pts: Pt[]) => `M${pts.map(p).join("L")}`;
export const rect = (x: number, y: number, w: number, h: number) => `M${f(x)},${f(y)}h${f(w)}v${f(h)}h${f(-w)}Z`;

/** 均匀 n 份，每份调用 fn(i, 角度) 并拼接 */
export const around = (n: number, fn: (i: number, deg: number) => string, offset = 0) =>
  Array.from({ length: n }, (_, i) => fn(i, offset + (360 / n) * i)).join("");

/** 尖头花瓣：从半径 r0 到 r1，中段半宽 w */
export function petal(deg: number, r0: number, r1: number, w: number, c: Pt = [0, 0]): string {
  const rm = (r0 + r1) / 2;
  const dw = (Math.atan2(w, rm) * 180) / Math.PI;
  return `M${p(polar(r0, deg, c))}Q${p(polar(rm, deg - dw * 1.6, c))} ${p(polar(r1, deg, c))}Q${p(polar(rm, deg + dw * 1.6, c))} ${p(polar(r0, deg, c))}Z`;
}

/** 菱形尖角（罗盘方位针）：中心到 r 的尖，根部半宽 w；side 取一侧（-1 左、1 右）或整根（0） */
export function needle(deg: number, r: number, w: number, side: -1 | 0 | 1 = 0): string {
  const tip = polar(r, deg);
  const l = polar(w, deg - 90);
  const rr = polar(w, deg + 90);
  if (side === -1) return poly([[0, 0], l, tip]);
  if (side === 1) return poly([[0, 0], tip, rr]);
  return poly([[0, 0], l, tip, rr]);
}

/** 环形扇块：半径 r0–r1，角度 a0–a1 */
export function wedge(r0: number, r1: number, a0: number, a1: number): string {
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${p(polar(r0, a0))}L${p(polar(r1, a0))}A${f(r1)},${f(r1)} 0 ${large} 1 ${p(polar(r1, a1))}L${p(polar(r0, a1))}A${f(r0)},${f(r0)} 0 ${large} 0 ${p(polar(r0, a0))}Z`;
}

/** 圆弧（不闭合），角度 a0 → a1 顺时针 */
export function arc(r: number, a0: number, a1: number, c: Pt = [0, 0]): string {
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${p(polar(r, a0, c))}A${f(r)},${f(r)} 0 ${large} 1 ${p(polar(r, a1, c))}`;
}

/** 齿轮外形：n 齿，齿顶半径 ro、齿根半径 ri */
export function gear(n: number, ro: number, ri: number, c: Pt = [0, 0]): string {
  const step = 360 / n;
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = i * step;
    pts.push(polar(ri, a - step * 0.5, c), polar(ri, a - step * 0.28, c), polar(ro, a - step * 0.18, c), polar(ro, a + step * 0.18, c), polar(ri, a + step * 0.28, c));
  }
  return poly(pts);
}

/** 正 n 边形 */
export const ngon = (n: number, r: number, c: Pt = [0, 0], offset = 0) =>
  poly(Array.from({ length: n }, (_, i) => polar(r, offset + (360 / n) * i, c)));

/** 上半圆（开口朝下），圆心 (cx, cy) */
export const upperHalf = (cx: number, cy: number, r: number) => `M${f(cx - r)},${f(cy)}A${f(r)},${f(r)} 0 0 1 ${f(cx + r)},${f(cy)}`;

/** 极坐标处的小圆 */
export const dot = (r: number, deg: number, size: number, c: Pt = [0, 0]) => {
  const [x, y] = polar(r, deg, c);
  return circle(x, y, size);
};
