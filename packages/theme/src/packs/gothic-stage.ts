/**
 * 哥特彩窗的主题背景（ADR-068）：夜色里的大教堂与城镇。
 * - 远景：远处的山岗、两侧尖顶山墙的屋群、中间一座双塔立面（尖塔、玫瑰窗、三座尖拱门、两侧飞扶壁），
 *   窗里透出钴蓝与宝石红的玻璃色；尖塔顶是小球形尖饰，不用十字（与纹样包一致，只取建筑语言）
 *   预设底纹「铅条菱格」平铺在远景之后
 * - 光：自上而下的几道钴蓝光柱
 * - 边饰：一排小尖拱；四角：双线角框、角上一枚四叶饰
 * - 浮动：光里明灭的微尘（也用作选择时的氛围）
 */
import type { Glyph, OrnamentShape, PackStage, PlayerGraphics, Tile } from "../ornaments";
import { around, circle, line, polar, poly, rect, type Pt } from "./geo";

/** 环形扇块（玫瑰窗的一片玻璃）：圆心 c，半径 r0–r1，角度 a0–a1 */
function pane(c: Pt, r0: number, r1: number, a0: number, a1: number): string {
  const [p0, p1, p2, p3] = [polar(r0, a0, c), polar(r1, a0, c), polar(r1, a1, c), polar(r0, a1, c)].map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`);
  return `M${p0}L${p1}A${r1},${r1} 0 0 1 ${p2}L${p3}A${r0},${r0} 0 0 0 ${p0}Z`;
}

const quatrefoil = (cx: number, cy: number, r: number) =>
  circle(cx - r, cy, r) + circle(cx + r, cy, r) + circle(cx, cy - r, r) + circle(cx, cy + r, r);

/** 尖拱窗 / 门：底边 y，宽 w，直立部分高 h，拱高 w * 0.8 */
const lancet = (cx: number, y: number, w: number, h: number) =>
  `M${cx - w / 2},${y}V${y - h}Q${cx - w / 2},${y - h - w * 0.55} ${cx},${y - h - w * 0.8}Q${cx + w / 2},${y - h - w * 0.55} ${cx + w / 2},${y - h}V${y}Z`;

/** 两侧的屋群：尖顶山墙一间挨一间 */
function houses(x0: number, x1: number, base: number, seed: number): string {
  let d = "";
  let x = x0;
  let i = seed;
  while (x < x1) {
    const w = 34 + ((i * 37) % 26);
    const h = 30 + ((i * 53) % 34);
    d += poly([[x, base], [x, base - h], [x + w / 2, base - h - w * 0.6], [x + w, base - h], [x + w, base]]);
    x += w;
    i++;
  }
  return d;
}

const C = 600;
const BASE = 620;

const cathedral: OrnamentShape[] = [
  // 塔身、立面、山墙、尖塔
  { d: rect(C - 130, 300, 70, BASE - 300) + rect(C + 60, 300, 70, BASE - 300) + rect(C - 60, 400, 120, BASE - 400), fill: "idle", opacity: 0.56 },
  { d: poly([[C - 60, 400], [C, 330], [C + 60, 400]]), fill: "idle", opacity: 0.56 },
  { d: poly([[C - 134, 300], [C - 95, 168], [C - 56, 300]]) + poly([[C + 56, 300], [C + 95, 168], [C + 134, 300]]), fill: "idle", opacity: 0.56 },
  // 塔角的小尖塔与塔尖的球形尖饰
  {
    d: [C - 134, C - 60, C + 56, C + 130].map((x) => poly([[x, 300], [x + 2, 270], [x + 4, 300]])).join("") + circle(C - 95, 162, 4) + circle(C + 95, 162, 4) + circle(C, 326, 3),
    fill: "idle",
    opacity: 0.56,
  },
  // 飞扶壁与扶壁墩
  { d: "M470,470Q430,478 412,560M470,520Q440,528 426,580M730,470Q770,478 788,560M730,520Q760,528 774,580", stroke: "idle", width: 5, opacity: 0.55 },
  { d: rect(404, 540, 16, BASE - 540) + rect(780, 540, 16, BASE - 540), fill: "idle", opacity: 0.55 },
  // 玫瑰窗：钴蓝与宝石红相间的玻璃，外圈与窗棂
  { d: around(8, (_, a) => pane([C, 446], 9, 26, a + 2, a + 20)), fill: "primary", opacity: 0.2 },
  { d: around(8, (_, a) => pane([C, 446], 9, 26, a + 24, a + 43)), fill: "accent", opacity: 0.18 },
  { d: circle(C, 446, 28) + circle(C, 446, 9) + around(16, (_, a) => line([polar(9, a, [C, 446]), polar(28, a, [C, 446])])), stroke: "stage-bg", width: 1.2, opacity: 0.5 },
  // 塔上的尖拱窗（透出蓝光）与三座门
  { d: lancet(C - 95, 400, 18, 40) + lancet(C + 95, 400, 18, 40) + lancet(C - 95, 500, 22, 50) + lancet(C + 95, 500, 22, 50), fill: "primary", opacity: 0.18 },
  { d: lancet(C, BASE, 40, 36) + lancet(C - 95, BASE, 26, 22) + lancet(C + 95, BASE, 26, 22), fill: "stage-bg", opacity: 0.55 },
];

const far: OrnamentShape[] = [
  { d: "M0,600C200,570 400,585 600,575S1000,560 1200,585V700H0Z", fill: "idle", opacity: 0.24 },
  ...cathedral,
  { d: houses(-10, 404, BASE + 14, 1) + houses(796, 1210, BASE + 14, 5) + rect(-10, BASE + 14, 1220, 80), fill: "idle", opacity: 0.4 },
  // 几扇亮着的小窗
  { d: [60, 150, 262, 330, 860, 948, 1050, 1150].map((x, i) => rect(x, BASE - 8 - (i % 3) * 6, 5, 7)).join(""), fill: "primary-bright", opacity: 0.2 },
];

/** 一排小尖拱，拱心一点红 */
const edge: Tile = {
  w: 24,
  h: 12,
  shapes: [
    { d: "M0,11Q2,3 12,1Q22,3 24,11", stroke: "primary", width: 1, opacity: 0.28 },
    { d: "M0,11.4H24", stroke: "idle", width: 0.8, opacity: 0.7 },
    { d: circle(12, 6.5, 1.3), fill: "accent", opacity: 0.42 },
  ],
};

/** 屏幕角：角上一枚四叶饰（垫底色盖住尖拱带的端头），竖边一道线接上沿尖拱带的底线 */
const corner: Glyph = {
  shapes: [
    { d: circle(20, 20, 15), fill: "stage-bg", opacity: 0.85 },
    { d: "M11.4,34V150", stroke: "idle", width: 0.8, opacity: 0.8 },
    { d: "M4,34V120", stroke: "primary", width: 1.2, opacity: 0.36 },
    { d: quatrefoil(20, 20, 5.2), fill: "accent", opacity: 0.3 },
    { d: quatrefoil(20, 20, 5.2), stroke: "primary", width: 0.9, opacity: 0.42 },
    { d: circle(20, 20, 2.4), fill: "primary-bright", opacity: 0.5 },
    { d: circle(8, 64, 1.8) + circle(8, 96, 1.8) + circle(4, 132, 1.6), fill: "primary", opacity: 0.4 },
  ],
};

export const gothicStage: PackStage = {
  far: { shapes: far },
  light: { x: 440, y: -60, r: 640, paint: "primary", strength: 0.12, rays: { count: 5, spread: 30, length: 860, width: 54 } },
  edge,
  corner,
};

/** 光里明灭的微尘：一点亮芯带一圈淡晕 */
export const gothicAmbient: NonNullable<PlayerGraphics["ambient"]> = {
  count: 12,
  motion: "twinkle",
  glyph: {
    shapes: [
      { d: circle(0, 0, 6), fill: "primary", opacity: 0.14 },
      { d: "M0,-3.2L1,-1L3.2,0L1,1L0,3.2L-1,1L-3.2,0L-1,-1Z", fill: "primary-bright", opacity: 0.75 },
    ],
  },
};
