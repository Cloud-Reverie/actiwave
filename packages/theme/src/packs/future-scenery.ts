/**
 * 未来科技的回廊造型（播放器皮肤 B4）：关键幕是数据塔（大屏嵌首帧）、过场幕是全息圆屏（也嵌首帧）、选项点是六角节点台、结局是星门；
 * 点缀有天线塔、雷达碟、卫星、无人机。底层全景是位图（assets/future-tech/<版本>/backdrop）。颜色一律语义色。
 */
import type { Glyph, OrnamentShape, SceneryDecor, SceneryGraphics } from "../ornaments";
import { arc, around, circle, line, ngon, poly, polar, rect } from "./geo";

/**
 * 数据塔（原点为平台底部中心，约 250 宽）：梯形机身、顶部桅杆、两侧灯带；大屏嵌首帧
 * （16:9，回廊里按 0.62 缩放后约 119 × 67）。
 */
const dataTower: OrnamentShape[] = [
  { d: rect(-128, -8, 256, 8), fill: "idle" },
  { d: "M-128,-8H128", stroke: "primary", width: 1, opacity: 0.7 },
  { d: poly([[-116, -8], [-104, -150], [104, -150], [116, -8]]), fill: "stage-bg", stroke: "primary", width: 1.4 },
  { d: poly([[-50, -150], [-38, -170], [38, -170], [50, -150]]), fill: "frame-mat", stroke: "primary", width: 1.2 },
  { d: "M0,-170V-186M-10,-180H10", stroke: "primary", width: 1.6 },
  { d: circle(0, -189, 3), fill: "accent" },
  { d: rect(-96, -142, 192, 108), fill: "primary-deep" },
  { d: "M-104,-24V-120M104,-24V-120", stroke: "primary-bright", width: 2.4, opacity: 0.8 },
  { d: rect(-24, -28, 48, 8), fill: "frame-mat", stroke: "primary", width: 0.8 },
  { d: "M-18,-24h6M-8,-24h6M2,-24h6M12,-24h6", stroke: "accent", width: 1.6 },
  { d: "M-104,-150l-8,-6M104,-150l8,-6", stroke: "primary", width: 1.2 },
];

/** 全息圆屏的圆心与屏幕半径：过场幕的首帧嵌在圆屏里 */
const HOLO = { cy: -66, r: 38 };

/**
 * 全息圆屏（过场幕，原点为底座底部中心，约 100 宽）：投影座托着一块圆屏，外圈四段取景弧与一圈刻度，顶上一点信号灯；
 * 圆屏里嵌这一幕的首帧。走过的弧线发亮、信号灯亮，没走过的暗。
 */
const holo = (lit: boolean): OrnamentShape[] => [
  ...(lit ? [{ d: circle(0, HOLO.cy, HOLO.r + 20), fill: "primary-bright" as const, opacity: 0.1 }] : []),
  { d: poly([[-14, 0], [-8, -8], [8, -8], [14, 0]]), fill: "ink-dim" },
  { d: rect(-2, -20, 4, 12), fill: "ink-dim" },
  { d: "M-16,-22H16", stroke: lit ? "primary-bright" : "idle", width: 2 },
  { d: circle(0, HOLO.cy, HOLO.r + 5), fill: "frame-mat", stroke: lit ? "primary" : "idle", width: 1.4 },
  { d: circle(0, HOLO.cy, HOLO.r), fill: "primary-deep" },
  { d: around(4, (_, a) => arc(HOLO.r + 10, a - 30, a + 30, [0, HOLO.cy]), 45), stroke: lit ? "primary-bright" : "idle", width: 2.2 },
  { d: around(4, (_, a) => line([polar(HOLO.r + 7, a, [0, HOLO.cy]), polar(HOLO.r + 13, a, [0, HOLO.cy])])), stroke: lit ? "primary" : "idle", width: 1.2 },
  { d: circle(0, HOLO.cy - HOLO.r - 18, 3), fill: lit ? "accent" : "idle" },
];

/** 六角节点台 */
const hexPad: OrnamentShape[] = [
  { d: rect(-16, -2, 32, 5), fill: "ink-dim" },
  { d: ngon(6, 15, [0, -17], 30), fill: "stage-bg" },
  { d: ngon(6, 13, [0, -17], 30), fill: "frame-mat", stroke: "primary", width: 1.6 },
  { d: "M-5,-22L2,-17L-5,-12M1,-22L8,-17L1,-12", stroke: "accent", width: 1.8 },
];

/**
 * 结局星门（原点为平台底部中心，约 250 宽）：拱形门框 + 环形刻度；门里嵌结局首帧
 * （160 × 104，回廊里按 0.5 缩放后约 80 × 52）。
 */
const GATE: [number, number] = [0, -100];
const gateFrame = arc(100, -90, 90, GATE) + "M-100,-100V-24M100,-100V-24";
const stargate: OrnamentShape[] = [
  { d: rect(-128, -8, 256, 8), fill: "idle" },
  { d: poly([[-112, -8], [-100, -24], [100, -24], [112, -8]]), fill: "ink-dim", opacity: 0.7 },
  { d: gateFrame, stroke: "stage-bg", width: 14 },
  { d: gateFrame, stroke: "primary", width: 7, opacity: 0.85 },
  { d: [-80, -60, -40, -20, 0, 20, 40, 60, 80].map((a) => line([polar(88, a, GATE), polar(93, a, GATE)])).join(""), stroke: "primary-bright", width: 1.2 },
  { d: [0, -50, 50].map((a, i) => circle(...polar(100, a, GATE), i ? 3 : 4)).join(""), fill: "accent" },
  { d: "M-110,-24h-12M110,-24h12", stroke: "primary", width: 2 },
];

const antenna: Glyph = {
  shapes: [
    { d: poly([[-16, 0], [-2, -130], [2, -130], [16, 0]]), stroke: "idle", width: 1.4, opacity: 0.9 },
    { d: "M-13,-24L11,-48M-10,-48L9,-72M-7,-72L6,-96M13,-24L-11,-48M10,-48L-9,-72M7,-72L-6,-96", stroke: "idle", width: 0.9, opacity: 0.7 },
    { d: circle(0, -134, 3.5), fill: "accent" },
    { d: circle(0, -134, 9), fill: "accent", opacity: 0.18 },
  ],
};
const dish: Glyph = {
  shapes: [
    { d: rect(-6, -30, 12, 30), fill: "ink-dim", opacity: 0.85 },
    { d: "M-36,-58Q0,-18 30,-62", stroke: "primary", width: 2, opacity: 0.8 },
    { d: "M-36,-58Q0,-18 30,-62Q-4,-48 -36,-58Z", fill: "ink-dim", opacity: 0.75 },
    { d: "M-3,-44L16,-78", stroke: "idle", width: 1.2 },
    { d: circle(16, -80, 2.6), fill: "primary-bright" },
  ],
};
const satellite: Glyph = {
  shapes: [
    { d: rect(-8, -6, 16, 12), fill: "ink-dim", stroke: "primary", width: 1, opacity: 0.85 },
    { d: rect(-42, -5, 30, 10) + rect(12, -5, 30, 10), fill: "primary-deep", opacity: 0.8 },
    { d: "M-34,-5V5M-26,-5V5M-18,-5V5M20,-5V5M28,-5V5M36,-5V5M-12,0H-8M8,0H12", stroke: "primary", width: 0.8, opacity: 0.7 },
  ],
};
const drone: Glyph = {
  shapes: [
    { d: "M-16,-6L16,6M-16,6L16,-6", stroke: "idle", width: 1.6, opacity: 0.85 },
    { d: "M-24,-6H-8M8,-6H24M-24,6H-8M8,6H24", stroke: "idle", width: 1, opacity: 0.7 },
    { d: rect(-6, -4, 12, 8), fill: "ink-dim" },
    { d: circle(0, 5, 1.8), fill: "accent" },
  ],
};

export const futureScenery: SceneryGraphics = {
  key: { shapes: dataTower, window: { x: -96, y: -142, w: 192, h: 108 } },
  minorLit: { shapes: holo(true) },
  minorDark: { shapes: holo(false) },
  minorWindow: { x: -HOLO.r, y: HOLO.cy - HOLO.r, w: HOLO.r * 2, h: HOLO.r * 2, round: true },
  choice: { shapes: hexPad },
  ending: { shapes: stargate, window: { x: -80, y: -138, w: 160, h: 104 } },
  decor: [
    { id: "antenna", glyph: antenna, layer: "ground", box: { x: -16, y: -143, w: 32, h: 143 } },
    { id: "dish", glyph: dish, layer: "ground", box: { x: -36, y: -84, w: 66, h: 84 } },
    { id: "satellite", glyph: satellite, layer: "sky", box: { x: -42, y: -6, w: 84, h: 12 } },
    { id: "drone", glyph: drone, layer: "sky", box: { x: -24, y: -8, w: 48, h: 16 } },
  ] satisfies SceneryDecor[],
};

/** 结局页背景：同心瞄准环与刻度 */
export const futureEndingMotif: Glyph = {
  shapes: [
    { d: circle(0, 0, 270) + circle(0, 0, 150), stroke: "primary", width: 2 },
    { d: around(4, (_, a) => arc(210, a + 10, a + 80)), stroke: "primary", width: 4 },
    { d: around(72, (i, a) => line([polar(270, a), polar(i % 6 ? 258 : 246, a)])), stroke: "primary", width: 1.5 },
    { d: "M-300,0H-170M170,0H300M0,-300V-170M0,170V300", stroke: "primary", width: 2 },
  ],
};

/** 选择时的氛围：原地明灭的数据点 */
export const futureAmbient = {
  count: 16,
  motion: "twinkle" as const,
  glyph: {
    shapes: [
      { d: poly([[0, -5], [5, 0], [0, 5], [-5, 0]]), fill: "primary-bright" as const, opacity: 0.85 },
      { d: circle(0, 0, 8), fill: "primary" as const, opacity: 0.15 },
    ],
  },
};

/** 新内容角标：菱形信号点 */
export const futureBlip: Glyph = {
  shapes: [
    { d: poly([[0, -7], [7, 0], [0, 7], [-7, 0]]), fill: "stage-bg" },
    { d: poly([[0, -5.5], [5.5, 0], [0, 5.5], [-5.5, 0]]), fill: "accent" },
    { d: circle(0, 0, 1.6), fill: "stage-bg" },
  ],
};
