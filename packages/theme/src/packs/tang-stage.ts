/**
 * 唐·宫阙的主题背景（ADR-068）：月夜的宫城。
 * - 远景：两重远山与山脚的雾带，左右各一座密檐方塔，天上几朵如意云、一行雁；
 *   预设底纹「宫阙」（殿顶剪影）画在远景之后，正好是宫城压在远山前面
 * - 光：右上方的满月（光源本体）与月晕，金色；回廊全景位图里自带月亮，有位图时让给位图
 * - 边饰：卷草纹一条；四角：双线角框、角上一朵小宝相花、线上两片卷叶
 * 颜色一律语义色；透明度压低，正文对比度由 packs.test 按预设配色核对。
 */
import type { Glyph, OrnamentShape, PackStage, Tile } from "../ornaments";
import { around, circle, petal, rect } from "./geo";

/** 密檐方塔：原点为塔基底部中心，n 层檐，底层宽 w，层高 h */
function pagoda(cx: number, base: number, n: number, w: number, h: number): string {
  let d = rect(cx - w * 0.42, base - h * 1.6, w * 0.84, h * 1.6);
  let y = base - h * 1.6;
  for (let i = 0; i < n; i++) {
    const half = (w / 2) * (1 - i * 0.07);
    // 檐口微微起翘
    d += `M${cx - half},${y}Q${cx - half * 0.6},${y - 3} ${cx - half * 0.5},${y - 5}H${cx + half * 0.5}Q${cx + half * 0.6},${y - 3} ${cx + half},${y}Z`;
    d += rect(cx - half * 0.62, y - h, half * 1.24, h - 5);
    y -= h;
  }
  return d + rect(cx - 1.5, y - h * 1.4, 3, h * 1.4);
}

/** 塔刹上的相轮 */
const rings = (cx: number, top: number, n: number) => Array.from({ length: n }, (_, i) => `M${cx - 5 + i * 0.6},${top + i * 5}H${cx + 5 - i * 0.6}`).join("");

/** 如意云：一道云尾托着三团云头，右端回卷 */
function cloud(x: number, y: number, r: number): string {
  return (
    `M${x - 3 * r},${y}H${x}` +
    `a${r},${r} 0 0 1 ${2 * r},0a${1.4 * r},${1.4 * r} 0 0 1 ${2.8 * r},0a${r},${r} 0 0 1 ${2 * r},0` +
    `a${0.7 * r},${0.7 * r} 0 1 1 ${-0.7 * r},${-0.7 * r}`
  );
}

/** 一只雁：两笔弧 */
const goose = (x: number, y: number) => `M${x - 7},${y - 3}Q${x - 3},${y - 4} ${x},${y}Q${x + 3},${y - 4} ${x + 7},${y - 3}`;

const far: OrnamentShape[] = [
  // 最远的一重山、近一重山、山脚的雾带（底色压住山脚，显出远近）
  { d: "M0,470C60,452 110,430 160,446S260,410 330,428S430,470 520,452S640,404 720,420S840,466 930,448S1060,400 1130,418S1190,440 1200,436V700H0Z", fill: "idle", opacity: 0.28 },
  { d: "M0,540C80,520 150,500 230,516S360,548 450,532S600,500 700,520S860,552 960,530S1120,504 1200,520V700H0Z", fill: "idle", opacity: 0.42 },
  { d: "M-20,566Q300,548 600,566T1220,560V600Q900,614 600,598T-20,604Z", fill: "stage-bg", opacity: 0.5 },
  // 左右两座塔，右边那座更远更淡
  { d: pagoda(118, 572, 7, 58, 22), fill: "idle", opacity: 0.6 },
  { d: rings(118, 572 - 22 * 1.6 - 22 * 7 - 22 * 1.4 + 4, 5), stroke: "primary", width: 1, opacity: 0.22 },
  { d: pagoda(1086, 548, 5, 40, 17), fill: "idle", opacity: 0.45 },
  // 如意云与雁行
  { d: cloud(770, 250, 9) + cloud(170, 214, 7) + cloud(930, 318, 6), stroke: "primary", width: 1.3, opacity: 0.2 },
  { d: goose(690, 176) + goose(712, 166) + goose(734, 158) + goose(708, 190), stroke: "ink", width: 1.1, opacity: 0.16 },
];

/** 卷草纹边饰：一道波状茎蔓，波峰各挑一片叶，下面一道细线 */
const edge: Tile = {
  w: 56,
  h: 12,
  shapes: [
    { d: "M0,6C4.7,1.5 9.3,1.5 14,6S23.3,10.5 28,6S37.3,1.5 42,6S51.3,10.5 56,6", stroke: "primary", width: 1, opacity: 0.3 },
    { d: "M7,3.4q3,-3.2 6,-1q-3,2 -6,1ZM35,3.4q3,-3.2 6,-1q-3,2 -6,1Z", fill: "primary", opacity: 0.32 },
    { d: "M0,11.3H56", stroke: "primary-deep", width: 0.8, opacity: 0.35 },
  ],
};

/**
 * 屏幕角：角上一朵小宝相花（垫一块底色，盖住上沿卷草带的端头），沿竖边一道双线与两片卷叶。
 * 上下两边已经有边饰带，四角只补竖边；线都在离边 12 像素以内（按 150 的框计）。
 */
const corner: Glyph = {
  shapes: [
    { d: circle(17, 17, 14), fill: "stage-bg", opacity: 0.85 },
    { d: "M4,32V150", stroke: "primary", width: 1.4, opacity: 0.4 },
    { d: "M9,32V108", stroke: "primary-deep", width: 0.8, opacity: 0.45 },
    { d: around(8, (_, a) => petal(a, 3, 10, 3.4, [17, 17])), fill: "primary", opacity: 0.36 },
    { d: circle(17, 17, 2.6), fill: "accent", opacity: 0.55 },
    { d: "M9,56q-6,8 0,16q4,-8 0,-16ZM9,84q-6,8 0,16q4,-8 0,-16Z", fill: "primary", opacity: 0.3 },
  ],
};

export const tangStage: PackStage = {
  far: { shapes: far },
  light: { x: 930, y: 180, r: 520, paint: "primary", strength: 0.13, disc: 42 },
  edge,
  corner,
};
