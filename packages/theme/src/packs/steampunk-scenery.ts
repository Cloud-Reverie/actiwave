/**
 * 蒸汽朋克的回廊造型（播放器皮肤 B4）：关键幕是锅炉厂房、过场幕是压力表（表盘嵌首帧）、选项点是阀门台、结局是钟楼车站；
 * 点缀有烟囱、半埋的齿轮、飞艇、蒸汽团。底层全景是位图（assets/steampunk/<版本>/backdrop）。颜色一律语义色。
 */
import type { Glyph, OrnamentShape, SceneryDecor, SceneryGraphics } from "../ornaments";
import { around, circle, ellipse, gear, line, ngon, polar, rect } from "./geo";

const rivets = (y: number, x0: number, x1: number, step: number) => {
  let d = "";
  for (let x = x0; x <= x1; x += step) d += circle(x, y, 1.6);
  return d;
};

/**
 * 锅炉厂房（原点为台基底部中心，约 250 宽）：山墙顶、两根烟囱、压力表、侧面齿轮；正面大窗嵌首帧
 * （16:9，回廊里按 0.62 缩放后约 119 × 67）。
 */
const boilerHouse: OrnamentShape[] = [
  { d: rect(-128, -10, 256, 10), fill: "idle" },
  { d: rect(-84, -180, 18, 34) + rect(66, -172, 16, 26), fill: "ink-dim" },
  { d: rect(-87, -186, 24, 6) + rect(63, -178, 22, 6), fill: "primary-deep", stroke: "primary", width: 1 },
  { d: rect(-106, -146, 212, 136), fill: "stage-bg", stroke: "primary-deep", width: 1.5 },
  { d: "M-106,-20H106", stroke: "primary-deep", width: 1, opacity: 0.6 },
  { d: "M-118,-146L0,-178L118,-146Z", fill: "plaque-bg", stroke: "primary", width: 1.4 },
  { d: rivets(-148, -100, 100, 14), fill: "primary" },
  { d: circle(0, -159, 8), fill: "frame-mat", stroke: "primary", width: 1.4 },
  { d: line([[0, -159], polar(6, -40, [0, -159])]), stroke: "accent", width: 1.4 },
  { d: rect(-96, -138, 192, 108), fill: "primary-deep" },
  { d: "M-106,-26H-122V-10M106,-60H120V-10", stroke: "primary", width: 4, opacity: 0.8 },
  { d: rect(-126, -16, 8, 6) + rect(116, -16, 8, 6), fill: "primary-bright" },
  { d: gear(10, 15, 12, [106, -104]), fill: "primary", stroke: "stage-bg", width: 1 },
  { d: circle(106, -104, 5), fill: "stage-bg" },
];

/** 压力表的圆心与表盘玻璃半径：过场幕的首帧嵌在表盘里 */
const GAUGE = { cy: -68, r: 38 };

/**
 * 压力表（过场幕，原点为管座底部中心，约 100 宽）：立管托着黄铜表壳，一圈刻度与六颗铆钉，顶上一盏小气灯；
 * 表盘玻璃里嵌这一幕的首帧。走过的表壳是黄铜、气灯亮，没走过的表壳暗、灯灭。
 */
const gauge = (lit: boolean): OrnamentShape[] => [
  ...(lit ? [{ d: circle(0, GAUGE.cy, GAUGE.r + 20), fill: "primary-bright" as const, opacity: 0.1 }] : []),
  { d: rect(-14, -6, 28, 6), fill: "ink-dim" },
  { d: rect(-4, -22, 8, 16), fill: "ink-dim" },
  { d: rect(-9, -24, 18, 4), fill: "primary-deep" },
  { d: circle(0, GAUGE.cy, GAUGE.r + 10), fill: "frame-mat", stroke: lit ? "primary" : "idle", width: 2.6 },
  { d: around(24, (_, a) => line([polar(GAUGE.r + 2, a, [0, GAUGE.cy]), polar(GAUGE.r + (a % 45 === 0 ? 6 : 4), a, [0, GAUGE.cy])])), stroke: lit ? "primary-bright" : "idle", width: 1 },
  { d: circle(0, GAUGE.cy, GAUGE.r), fill: "primary-deep" },
  {
    d: around(6, (_, a) => {
      const [x, y] = polar(GAUGE.r + 8, a, [0, GAUGE.cy]);
      return circle(x, y, 1.8);
    }, 30),
    fill: lit ? "primary" : "idle",
  },
  { d: `M0,${GAUGE.cy - GAUGE.r - 10}V-122`, stroke: "idle", width: 1.4 },
  { d: rect(-5, -132, 10, 10), fill: lit ? "primary-bright" : "stage-bg", stroke: "idle", width: 1.2 },
];

/** 阀门台：底座 + 立管 + 手轮 */
const valve: OrnamentShape[] = [
  { d: rect(-16, -2, 32, 6), fill: "ink-dim" },
  { d: rect(-3, -12, 6, 10), fill: "primary-deep" },
  { d: circle(0, -22, 13), stroke: "stage-bg", width: 5 },
  { d: circle(0, -22, 13), stroke: "accent", width: 2.6 },
  { d: around(4, (_, a) => line([polar(3, a, [0, -22]), polar(12, a, [0, -22])]), 45), stroke: "accent", width: 1.8 },
  { d: circle(0, -22, 3.2), fill: "primary-bright" },
];

/**
 * 结局钟楼车站（原点为台基底部中心，约 250 宽）：车站正面 + 中央钟楼；候车大厅的玻璃窗嵌结局首帧
 * （160 × 104，回廊里按 0.5 缩放后约 80 × 52）。
 */
const clockStation: OrnamentShape[] = [
  { d: rect(-128, -10, 256, 10), fill: "idle" },
  { d: rect(-112, -132, 224, 122), fill: "stage-bg", stroke: "primary-deep", width: 1.5 },
  { d: rect(-118, -140, 236, 9), fill: "primary-deep", stroke: "primary", width: 1 },
  { d: rivets(-135.5, -112, 112, 14), fill: "primary" },
  { d: rect(-106, -112, 16, 64) + rect(90, -112, 16, 64), fill: "primary-bright", opacity: 0.5 },
  { d: rect(-30, -190, 60, 50), fill: "stage-bg", stroke: "primary-deep", width: 1.5 },
  { d: "M-36,-190L0,-214L36,-190Z", fill: "plaque-bg", stroke: "primary", width: 1.4 },
  { d: "M0,-214v-9", stroke: "primary", width: 2 },
  { d: circle(0, -226, 3), fill: "primary" },
  { d: circle(0, -165, 18), fill: "frame-mat", stroke: "primary", width: 2 },
  { d: around(12, (_, a) => line([polar(14, a, [0, -165]), polar(16.5, a, [0, -165])])), stroke: "primary", width: 1 },
  { d: line([[0, -165], [0, -177]]) + line([[0, -165], [8, -161]]), stroke: "accent", width: 1.6 },
];

const smokestack: Glyph = {
  shapes: [
    { d: rect(-9, -110, 18, 110), fill: "ink-dim", opacity: 0.85 },
    { d: rect(-12, -116, 24, 8), fill: "primary-deep", stroke: "primary", width: 1, opacity: 0.85 },
    { d: "M-9,-80H9M-9,-50H9M-9,-20H9", stroke: "primary-deep", width: 1.4, opacity: 0.7 },
    { d: circle(4, -130, 10) + circle(18, -142, 13) + circle(36, -150, 10), fill: "ink", opacity: 0.08 },
  ],
};
const halfGears: Glyph = {
  shapes: [
    { d: gear(14, 36, 30, [-20, 0]), fill: "primary-deep", opacity: 0.85 },
    { d: circle(-20, 0, 12), fill: "stage-bg" },
    { d: gear(10, 22, 18, [28, -4]), fill: "primary", opacity: 0.6 },
    { d: circle(28, -4, 7), fill: "stage-bg" },
    { d: rect(-62, 0, 120, 10), fill: "stage-bg" },
  ],
};
const airship: Glyph = {
  shapes: [
    { d: ellipse([0, 0], 44, 13), fill: "ink-dim", stroke: "primary", width: 1, opacity: 0.8 },
    { d: "M-30,-6H30M-34,2H34", stroke: "primary", width: 0.8, opacity: 0.5 },
    { d: "M44,0l10,-9v18Z", fill: "ink-dim", opacity: 0.8 },
    { d: "M-12,13v6M12,13v6", stroke: "idle", width: 1 },
    { d: rect(-14, 19, 28, 7), fill: "primary-deep", opacity: 0.85 },
    { d: circle(-50, 0, 4), stroke: "primary", width: 1, opacity: 0.7 },
  ],
};
const steamPuff: Glyph = {
  shapes: [{ d: circle(0, 0, 12) + circle(16, -6, 15) + circle(36, -2, 12) + circle(52, 2, 8), fill: "ink", opacity: 0.07 }],
};

export const steamScenery: SceneryGraphics = {
  key: { shapes: boilerHouse, window: { x: -96, y: -138, w: 192, h: 108 } },
  minorLit: { shapes: gauge(true) },
  minorDark: { shapes: gauge(false) },
  minorWindow: { x: -GAUGE.r, y: GAUGE.cy - GAUGE.r, w: GAUGE.r * 2, h: GAUGE.r * 2, round: true },
  choice: { shapes: valve },
  ending: { shapes: clockStation, window: { x: -80, y: -128, w: 160, h: 104 } },
  decor: [
    { id: "smokestack", glyph: smokestack, layer: "ground", box: { x: -12, y: -164, w: 62, h: 164 } },
    { id: "gears", glyph: halfGears, layer: "ground", box: { x: -62, y: -36, w: 120, h: 46 } },
    { id: "airship", glyph: airship, layer: "sky", box: { x: -54, y: -14, w: 110, h: 40 } },
    { id: "steam", glyph: steamPuff, layer: "sky", box: { x: -12, y: -21, w: 72, h: 33 } },
  ] satisfies SceneryDecor[],
};

/** 结局页背景：大齿轮环 + 辐条 */
export const steamEndingMotif: Glyph = {
  shapes: [
    { d: gear(28, 280, 258), stroke: "primary", width: 2 },
    { d: circle(0, 0, 220) + circle(0, 0, 90), stroke: "primary", width: 2 },
    { d: around(6, (_, a) => line([polar(90, a), polar(220, a)])), stroke: "primary", width: 6 },
  ],
};

/** 选择时的氛围：缓缓上飘的蒸汽 */
export const steamAmbient = {
  count: 10,
  motion: "rise" as const,
  glyph: { shapes: [{ d: circle(0, 0, 8) + circle(6, -3, 6), fill: "ink" as const, opacity: 0.16 }] },
};

/** 新内容角标：六角螺母 */
export const steamRivet: Glyph = {
  shapes: [
    { d: ngon(6, 6, [0, 0], 30), fill: "stage-bg" },
    { d: ngon(6, 5, [0, 0], 30), fill: "accent", stroke: "primary-bright", width: 0.6 },
    { d: circle(0, 0, 1.8), fill: "stage-bg" },
  ],
};
