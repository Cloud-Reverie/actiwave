/**
 * 深海的回廊造型（ADR-067）：关键幕是带观察窗的舱壁（窗里嵌首帧）、过场幕是舱灯、选项点是阀门手轮、结局是气闸舱门；
 * 点缀有海藻、礁石与锚、鱼群、水母。暂无底层全景位图，回廊背景仍是封面虚化。颜色一律语义色：
 * 暖色（accent）只给亮着的灯，其余都是冷色的钢与黄铜线。
 */
import type { Glyph, OrnamentShape, SceneryDecor, SceneryGraphics } from "../ornaments";
import { around, circle, ellipse, poly, polar, rect } from "./geo";

/** 一排铆钉：从 (x0, y) 到 (x1, y) 等距 n 颗 */
const rivetRow = (x0: number, x1: number, y: number, n: number) => Array.from({ length: n }, (_, i) => circle(x0 + ((x1 - x0) * i) / (n - 1), y, 1.6)).join("");
const rivetCol = (x: number, y0: number, y1: number, n: number) => Array.from({ length: n }, (_, i) => circle(x, y0 + ((y1 - y0) * i) / (n - 1), 1.6)).join("");

/** 观察窗舱壁（原点为底座底部中心，约 200 宽）：铆接钢板、加厚的窗框、顶上一盏舱灯 */
const bulkhead: OrnamentShape[] = [
  { d: rect(-100, -8, 200, 8), fill: "idle" },
  { d: "M-100,-8H100", stroke: "primary", width: 1, opacity: 0.7 },
  { d: poly([[-86, -8], [-86, -112], [-70, -128], [70, -128], [86, -112], [86, -8]]), fill: "stage-bg", stroke: "primary", width: 1.4 },
  { d: "M-86,-28H86M-86,-112H86", stroke: "idle", width: 1 },
  { d: rivetRow(-78, 78, -18, 9) + rivetRow(-66, 66, -120, 7), fill: "primary", opacity: 0.8 },
  { d: rect(-64, -106, 128, 74), fill: "frame-mat", stroke: "primary", width: 2 },
  { d: rect(-56, -98, 112, 58), fill: "primary-deep" },
  { d: rivetCol(-60, -100, -38, 4) + rivetCol(60, -100, -38, 4), fill: "primary-bright", opacity: 0.8 },
  { d: "M0,-128V-140M-8,-140H8", stroke: "primary", width: 1.6 },
  { d: circle(0, -146, 5), fill: "accent" },
  { d: circle(0, -146, 12), fill: "accent", opacity: 0.16 },
];

/** 舱灯（原点为底座中心）：一根立柱挑着带护栏的灯罩；亮的才有暖色 */
const lamp = (lit: boolean): OrnamentShape[] => [
  ...(lit
    ? [
        { d: circle(0, -46, 26), fill: "accent" as const, opacity: 0.1 },
        { d: circle(0, -46, 14), fill: "accent" as const, opacity: 0.2 },
      ]
    : []),
  { d: poly([[-11, 0], [-6, -7], [6, -7], [11, 0]]), fill: "ink-dim" },
  { d: rect(-1.8, -34, 3.6, 27), fill: "ink-dim" },
  { d: rect(-8, -37, 16, 3.5) + rect(-6, -59, 12, 3.5), fill: "idle" },
  { d: rect(-6, -55.5, 12, 18.5), fill: lit ? "accent" : "stage-bg", stroke: "idle", width: 1.4 },
  { d: "M-2,-55.5V-37M2,-55.5V-37", stroke: "idle", width: 0.9 },
  { d: "M-3,-59Q0,-66 3,-59", stroke: "idle", width: 1.4 },
];

/** 阀门手轮（选项点）：立管上的六辐手轮 */
const valve: OrnamentShape[] = [
  { d: rect(-15, -2, 30, 5), fill: "ink-dim" },
  { d: rect(-3, -8, 6, 6), fill: "idle" },
  { d: circle(0, -19, 14), fill: "stage-bg" },
  { d: circle(0, -19, 12), fill: "frame-mat", stroke: "primary", width: 2.2 },
  { d: around(6, (_, a) => `M0,-19L${polar(12, a, [0, -19]).map((v) => v.toFixed(1)).join(",")}`), stroke: "primary", width: 1.4 },
  { d: circle(0, -19, 3), fill: "accent" },
];

/** 结局气闸舱门（原点为底座底部中心，约 190 宽）：厚门框、八颗螺栓、顶上的手轮；门里嵌结局首帧 */
const hatch: OrnamentShape[] = [
  { d: rect(-94, -8, 188, 8), fill: "idle" },
  { d: poly([[-72, -8], [-62, -22], [62, -22], [72, -8]]), fill: "ink-dim", opacity: 0.7 },
  { d: poly([[-66, -22], [-66, -100], [-46, -120], [46, -120], [66, -100], [66, -22]]), fill: "stage-bg", stroke: "primary", width: 6 },
  { d: poly([[-66, -22], [-66, -100], [-46, -120], [46, -120], [66, -100], [66, -22]]), stroke: "primary-bright", width: 1, opacity: 0.6 },
  { d: rect(-46, -104, 92, 70), fill: "primary-deep", stroke: "primary", width: 1.4 },
  { d: circle(-56, -30, 2.4) + circle(56, -30, 2.4) + circle(-56, -66, 2.4) + circle(56, -66, 2.4) + circle(-52, -100, 2.4) + circle(52, -100, 2.4) + circle(-20, -112, 2.4) + circle(20, -112, 2.4), fill: "stage-bg", stroke: "primary-bright", width: 0.8 },
  { d: circle(0, -134, 10), stroke: "primary", width: 2.2 },
  { d: "M-10,-134H10M0,-144V-120", stroke: "primary", width: 1.4 },
  { d: circle(0, -134, 2.6), fill: "accent" },
  { d: "M-82,-22h-10M82,-22h10", stroke: "primary", width: 2 },
];

/** 海藻：三条摆动的叶带 */
const kelp: Glyph = {
  shapes: [
    { d: "M-8,0Q-18,-30 -8,-56Q2,-82 -10,-110", stroke: "idle", width: 3.2, opacity: 0.9 },
    { d: "M2,0Q14,-26 4,-50Q-6,-74 6,-96", stroke: "idle", width: 2.6, opacity: 0.75 },
    { d: "M10,0Q4,-20 12,-40Q20,-58 12,-72", stroke: "idle", width: 2, opacity: 0.6 },
    { d: ellipse([0, 0], 16, 3), fill: "ink-dim", opacity: 0.6 },
  ],
};
/** 礁石与半埋的锚 */
const reef: Glyph = {
  shapes: [
    { d: poly([[-38, 0], [-30, -18], [-12, -26], [4, -16], [18, -22], [34, -8], [38, 0]]), fill: "ink-dim", opacity: 0.85 },
    { d: "M-30,-18L-12,-26L4,-16", stroke: "idle", width: 1, opacity: 0.8 },
    { d: "M16,-22V-58M8,-50H24", stroke: "primary", width: 2.2, opacity: 0.85 },
    { d: circle(16, -62, 4), stroke: "primary", width: 1.8, opacity: 0.85 },
    { d: "M2,-34Q16,-14 30,-34", stroke: "primary", width: 2.2, opacity: 0.85 },
  ],
};
/** 一条鱼：朝左游，原点在身体中心 */
const fish = (x: number, y: number, s: number) => `M${x - 9 * s},${y}Q${x},${y - 5 * s} ${x + 7 * s},${y}Q${x},${y + 5 * s} ${x - 9 * s},${y}ZM${x + 7 * s},${y}L${x + 12 * s},${y - 4 * s}V${y + 4 * s}Z`;
const shoal: Glyph = {
  shapes: [
    { d: fish(-22, -6, 1) + fish(4, 4, 1.1) + fish(24, -8, 0.8), fill: "idle", opacity: 0.85 },
    { d: fish(-6, -12, 0.7) + fish(-30, 8, 0.7), fill: "idle", opacity: 0.55 },
  ],
};
/** 水母：伞盖与几条触须 */
const jelly: Glyph = {
  shapes: [
    { d: "M-14,0Q-14,-18 0,-18Q14,-18 14,0Q7,-4 0,0Q-7,-4 -14,0Z", fill: "idle", stroke: "exit", width: 1, opacity: 0.8 },
    { d: "M-8,2Q-12,14 -7,26M-2,2Q-5,16 0,30M4,2Q8,14 3,24M10,1Q14,10 11,18", stroke: "exit", width: 0.9, opacity: 0.55 },
  ],
};

export const deepseaScenery: SceneryGraphics = {
  key: { shapes: bulkhead, window: { x: -56, y: -98, w: 112, h: 58 } },
  minorLit: { shapes: lamp(true) },
  minorDark: { shapes: lamp(false) },
  choice: { shapes: valve },
  ending: { shapes: hatch, window: { x: -46, y: -104, w: 92, h: 70 } },
  decor: [
    { id: "kelp", glyph: kelp, layer: "ground", box: { x: -18, y: -110, w: 38, h: 113 } },
    { id: "reef", glyph: reef, layer: "ground", box: { x: -38, y: -66, w: 76, h: 66 } },
    { id: "shoal", glyph: shoal, layer: "sky", box: { x: -40, y: -18, w: 76, h: 32 } },
    { id: "jelly", glyph: jelly, layer: "sky", box: { x: -14, y: -18, w: 28, h: 48 } },
  ] satisfies SceneryDecor[],
};
