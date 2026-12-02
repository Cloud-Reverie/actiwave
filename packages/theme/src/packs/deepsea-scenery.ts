/**
 * 深海的回廊造型（ADR-067）：关键幕是带观察窗的舱壁、过场幕是舷窗（窗里都嵌首帧）、选项点是阀门手轮、结局是气闸舱门；
 * 点缀有海藻、礁石与锚、鱼群、水母。暂无底层全景位图，回廊背景仍是封面虚化。颜色一律语义色：
 * 暖色（accent）只给亮着的灯，其余都是冷色的钢与黄铜线。
 */
import type { Glyph, OrnamentShape, SceneryDecor, SceneryGraphics } from "../ornaments";
import { around, circle, ellipse, poly, polar, rect } from "./geo";

/** 一排铆钉：从 (x0, y) 到 (x1, y) 等距 n 颗 */
const rivetRow = (x0: number, x1: number, y: number, n: number) => Array.from({ length: n }, (_, i) => circle(x0 + ((x1 - x0) * i) / (n - 1), y, 1.6)).join("");
const rivetCol = (x: number, y0: number, y1: number, n: number) => Array.from({ length: n }, (_, i) => circle(x, y0 + ((y1 - y0) * i) / (n - 1), 1.6)).join("");

/**
 * 观察窗舱壁（原点为底座底部中心，约 250 宽）：铆接钢板、加厚的窗框、顶上一盏舱灯。
 * 观察窗占满舱壁（16:9），回廊里按 0.62 缩放后约 119 × 67，缩放 1 倍时首帧看得清。
 */
const bulkhead: OrnamentShape[] = [
  { d: rect(-128, -8, 256, 8), fill: "idle" },
  { d: "M-128,-8H128", stroke: "primary", width: 1, opacity: 0.7 },
  { d: poly([[-120, -8], [-120, -158], [-104, -174], [104, -174], [120, -158], [120, -8]]), fill: "stage-bg", stroke: "primary", width: 1.4 },
  { d: "M-120,-158H120", stroke: "idle", width: 1 },
  { d: rivetRow(-110, 110, -16, 12) + rivetRow(-94, 94, -166, 9), fill: "primary", opacity: 0.8 },
  { d: rect(-104, -148, 208, 124), fill: "frame-mat", stroke: "primary", width: 2 },
  { d: rect(-96, -140, 192, 108), fill: "primary-deep" },
  { d: rivetCol(-112, -146, -30, 6) + rivetCol(112, -146, -30, 6), fill: "primary-bright", opacity: 0.8 },
  { d: "M0,-174V-186M-8,-186H8", stroke: "primary", width: 1.6 },
  { d: circle(0, -192, 5), fill: "accent" },
  { d: circle(0, -192, 12), fill: "accent", opacity: 0.16 },
];

/** 舷窗圆心与窗半径：过场幕的首帧嵌在圆窗里 */
const PORT = { cy: -64, r: 40 };

/**
 * 舷窗（过场幕，原点为底座底部中心，约 100 宽）：立柱托着一圈带八颗螺栓的厚窗框，窗上一盏小舱灯；
 * 走过的窗框是黄铜、舱灯亮着（暖色），没走过的窗框暗、灯灭。
 */
const porthole = (lit: boolean): OrnamentShape[] => [
  ...(lit ? [{ d: circle(0, -123, 13), fill: "accent" as const, opacity: 0.16 }] : []),
  { d: poly([[-16, 0], [-10, -8], [10, -8], [16, 0]]), fill: "ink-dim" },
  { d: rect(-5, -18, 10, 10), fill: "idle" },
  { d: circle(0, PORT.cy, PORT.r + 8), fill: "frame-mat", stroke: lit ? "primary" : "idle", width: 2.4 },
  { d: circle(0, PORT.cy, PORT.r), fill: "primary-deep" },
  {
    d: around(8, (_, a) => {
      const [x, y] = polar(PORT.r + 4.5, a, [0, PORT.cy]);
      return circle(x, y, 2);
    }, 22.5),
    fill: lit ? "primary-bright" : "idle",
  },
  { d: `M0,${PORT.cy - PORT.r - 8}V-118`, stroke: "idle", width: 1.4 },
  { d: rect(-5, -128, 10, 10), fill: lit ? "accent" : "stage-bg", stroke: "idle", width: 1.2 },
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

/**
 * 结局气闸舱门（原点为底座底部中心，约 250 宽）：厚门框、八颗螺栓、顶上的手轮；门里嵌结局首帧。
 * 门窗 160 × 104，回廊里按 0.5 缩放后约 80 × 52。
 */
const door = poly([[-96, -24], [-96, -156], [-70, -182], [70, -182], [96, -156], [96, -24]]);
const hatch: OrnamentShape[] = [
  { d: rect(-128, -8, 256, 8), fill: "idle" },
  { d: poly([[-104, -8], [-92, -24], [92, -24], [104, -8]]), fill: "ink-dim", opacity: 0.7 },
  { d: door, fill: "stage-bg", stroke: "primary", width: 7 },
  { d: door, stroke: "primary-bright", width: 1, opacity: 0.6 },
  { d: rect(-80, -150, 160, 104), fill: "primary-deep", stroke: "primary", width: 1.6 },
  {
    d: [[-88, -36], [88, -36], [-88, -98], [88, -98], [-60, -166], [60, -166], [-20, -170], [20, -170]].map(([x, y]) => circle(x!, y!, 2.8)).join(""),
    fill: "stage-bg",
    stroke: "primary-bright",
    width: 0.9,
  },
  { d: circle(0, -198, 13), stroke: "primary", width: 2.6 },
  { d: "M-13,-198H13M0,-211V-185", stroke: "primary", width: 1.6 },
  { d: circle(0, -198, 3.2), fill: "accent" },
  { d: "M-104,-30h-14M104,-30h14", stroke: "primary", width: 2.2 },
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
  key: { shapes: bulkhead, window: { x: -96, y: -140, w: 192, h: 108 } },
  minorLit: { shapes: porthole(true) },
  minorDark: { shapes: porthole(false) },
  minorWindow: { x: -PORT.r, y: PORT.cy - PORT.r, w: PORT.r * 2, h: PORT.r * 2, round: true },
  choice: { shapes: valve },
  ending: { shapes: hatch, window: { x: -80, y: -150, w: 160, h: 104 } },
  decor: [
    { id: "kelp", glyph: kelp, layer: "ground", box: { x: -18, y: -110, w: 38, h: 113 } },
    { id: "reef", glyph: reef, layer: "ground", box: { x: -38, y: -66, w: 76, h: 66 } },
    { id: "shoal", glyph: shoal, layer: "sky", box: { x: -40, y: -18, w: 76, h: 32 } },
    { id: "jelly", glyph: jelly, layer: "sky", box: { x: -14, y: -18, w: 28, h: 48 } },
  ] satisfies SceneryDecor[],
};
