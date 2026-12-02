/**
 * 浮世绘的主题背景（ADR-068）：海边的风景版画。
 * - 远景：一座戴雪的远山、左右两处岬角与松树、海平线上两只帆船、一行飞鸟；
 *   预设底纹「青海波浪带」（上方的霞、下方的浪）画在远景之后，浪头压住岬角的脚
 * - 光：远山右侧一轮红日（光源本体，朱色）与淡淡的日晕
 * - 边饰：版画的边线加一截霞；四角：双线角框、角上三道青海波弧与一方朱印
 * - 浮动：缓缓飘落的花瓣（也用作选择时的氛围）
 * 只取版画的构图语言（远山、松、帆、霞、青海波），不临摹任何一幅具体作品。
 */
import type { Glyph, OrnamentShape, PackStage, PlayerGraphics, Tile } from "../ornaments";
import { ellipse, rect } from "./geo";

/** 版画松：一道弯干，几层扁平的松冠 */
function pine(x: number, base: number, h: number, lean: number): { trunk: string; crowns: string } {
  const top = { x: x + lean, y: base - h };
  return {
    trunk: `M${x},${base}C${x + 10},${base - h * 0.4} ${x - 12 + lean * 0.4},${base - h * 0.7} ${top.x},${top.y}`,
    crowns:
      ellipse([top.x + 6, top.y + 2], 6, 26, 90) +
      ellipse([top.x - 14, top.y + h * 0.3], 5, 20, 90) +
      ellipse([top.x + 16, top.y + h * 0.42], 5, 18, 90),
  };
}

/** 帆船：船身与一面方帆 */
const boat = (x: number, y: number, s: number) => ({
  hull: `M${x - 14 * s},${y}H${x + 14 * s}L${x + 9 * s},${y + 5 * s}H${x - 9 * s}Z`,
  sail: rect(x - 8 * s, y - 24 * s, 16 * s, 20 * s),
  mast: `M${x},${y}V${y - 26 * s}`,
});

const bird = (x: number, y: number) => `M${x - 6},${y - 2}Q${x - 2},${y - 4} ${x},${y}Q${x + 2},${y - 4} ${x + 6},${y - 2}`;

const pines = [pine(1010, 548, 120, 10), pine(1080, 540, 150, -8), pine(140, 560, 96, 12)];
const boats = [boat(600, 574, 1), boat(712, 570, 0.75)];

const far: OrnamentShape[] = [
  // 远山（普鲁士蓝，淡）与山顶的雪
  { d: "M80,600C220,520 300,420 380,290Q405,252 430,250Q455,252 482,292C560,420 650,520 800,600Z", fill: "primary", opacity: 0.14 },
  { d: "M380,290Q405,252 430,250Q455,252 482,292L468,302L452,288L438,306L424,288L408,304L394,292Z", fill: "stage-bg", opacity: 0.85 },
  // 海平线
  { d: "M0,568H1200", stroke: "primary", width: 1, opacity: 0.16 },
  // 左右两处岬角
  { d: "M0,548C90,528 180,522 260,546S340,580 380,592V700H0Z", fill: "idle", opacity: 0.5 },
  { d: "M820,592C880,560 960,532 1060,532S1160,548 1200,540V700H820Z", fill: "idle", opacity: 0.5 },
  // 松
  { d: pines.map((p) => p.trunk).join(""), stroke: "ink", width: 3, opacity: 0.18 },
  { d: pines.map((p) => p.crowns).join(""), fill: "primary", opacity: 0.22 },
  // 帆船
  { d: boats.map((b) => b.hull).join(""), fill: "ink", opacity: 0.18 },
  { d: boats.map((b) => b.sail).join(""), fill: "idle", opacity: 0.55 },
  { d: boats.map((b) => b.sail + b.mast).join(""), stroke: "ink", width: 0.9, opacity: 0.16 },
  // 飞鸟
  { d: bird(700, 200) + bird(724, 214) + bird(682, 222) + bird(748, 196), stroke: "ink", width: 1.1, opacity: 0.16 },
];

/** 霞：两端圆头的横向云带 */
const kasumi = (x: number, y: number, w: number, h: number) =>
  `M${x + h / 2},${y}H${x + w - h / 2}A${h / 2},${h / 2} 0 0 1 ${x + w - h / 2},${y + h}H${x + h / 2}A${h / 2},${h / 2} 0 0 1 ${x + h / 2},${y}Z`;

/** 版画的边线，线下错落一截霞 */
const edge: Tile = {
  w: 72,
  h: 10,
  shapes: [
    { d: "M0,2.5H72", stroke: "primary", width: 1, opacity: 0.3 },
    { d: kasumi(6, 5, 40, 3.4), fill: "primary", opacity: 0.12 },
    { d: kasumi(54, 5.6, 12, 2.4), fill: "accent", opacity: 0.12 },
  ],
};

/** 青海波的四分之一：以屏幕角为圆心的三道弧 */
const quarterArcs = [14, 20, 26].map((r) => `M${4 + r},4A${r},${r} 0 0 1 4,${4 + r}`).join("");

/** 屏幕角：竖边一道边线接上沿的边线，角上垫一块底色、画三道青海波弧与一方朱印 */
const corner: Glyph = {
  shapes: [
    { d: "M0,0H32A32,32 0 0 1 0,32Z", fill: "stage-bg", opacity: 0.85 },
    { d: "M2.5,0V150", stroke: "primary", width: 1, opacity: 0.3 },
    { d: "M8,36V100", stroke: "primary", width: 0.7, opacity: 0.24 },
    { d: quarterArcs, stroke: "primary", width: 1, opacity: 0.32 },
    { d: rect(9, 9, 7, 7), fill: "accent", opacity: 0.4 },
  ],
};

export const ukiyoeStage: PackStage = {
  far: { shapes: far },
  light: { x: 860, y: 250, r: 380, paint: "accent", strength: 0.12, disc: 34 },
  edge,
  corner,
};

/** 飘落的花瓣 */
export const ukiyoeAmbient: NonNullable<PlayerGraphics["ambient"]> = {
  count: 12,
  motion: "fall",
  glyph: { shapes: [{ d: "M0,-6C4,-4 4,3 0,6C-4,3 -4,-4 0,-6Z", fill: "accent", opacity: 0.42 }] },
};
