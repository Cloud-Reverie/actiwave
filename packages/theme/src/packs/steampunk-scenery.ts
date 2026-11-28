/**
 * 蒸汽朋克的回廊造型（播放器皮肤 B4）：关键幕是锅炉厂房、过场幕是煤气路灯、选项点是阀门台、结局是钟楼车站；
 * 点缀有烟囱、半埋的齿轮、飞艇、蒸汽团。底层全景是位图（assets/steampunk/1/backdrop）。颜色一律语义色。
 */
import type { Glyph, OrnamentShape, SceneryDecor, SceneryGraphics } from "../ornaments";
import { around, circle, ellipse, gear, line, ngon, polar, rect } from "./geo";

const rivets = (y: number, x0: number, x1: number, step: number) => {
  let d = "";
  for (let x = x0; x <= x1; x += step) d += circle(x, y, 1.6);
  return d;
};

/** 锅炉厂房（原点为台基底部中心，约 200 宽）：山墙顶、两根烟囱、压力表、侧面齿轮；正面大窗嵌首帧 */
const boilerHouse: OrnamentShape[] = [
  { d: rect(-92, -10, 184, 10), fill: "idle" },
  { d: rect(-60, -150, 16, 52) + rect(44, -140, 14, 42), fill: "ink-dim" },
  { d: rect(-63, -156, 22, 7) + rect(41, -146, 20, 7), fill: "primary-deep", stroke: "primary", width: 1 },
  { d: rect(-74, -104, 148, 94), fill: "stage-bg", stroke: "primary-deep", width: 1.5 },
  { d: "M-74,-60H74M-74,-30H74", stroke: "primary-deep", width: 1, opacity: 0.6 },
  { d: "M-84,-104L0,-134L84,-104Z", fill: "plaque-bg", stroke: "primary", width: 1.4 },
  { d: rivets(-106, -70, 70, 14), fill: "primary" },
  { d: circle(0, -116, 9), fill: "frame-mat", stroke: "primary", width: 1.4 },
  { d: line([[0, -116], polar(7, -40, [0, -116])]), stroke: "accent", width: 1.4 },
  { d: rect(-54, -98, 108, 70), fill: "primary-deep" },
  { d: "M-74,-22H-96V-10M74,-40H92V-10", stroke: "primary", width: 4, opacity: 0.8 },
  { d: rect(-100, -16, 8, 6) + rect(88, -16, 8, 6), fill: "primary-bright" },
  { d: gear(10, 15, 12, [74, -76]), fill: "primary", stroke: "stage-bg", width: 1 },
  { d: circle(74, -76, 5), fill: "stage-bg" },
];

/** 煤气路灯（原点为灯座底部中心） */
const gasLamp = (lit: boolean): OrnamentShape[] => [
  ...(lit
    ? [
        { d: circle(0, -54, 30), fill: "primary-bright" as const, opacity: 0.1 },
        { d: circle(0, -54, 16), fill: "primary-bright" as const, opacity: 0.18 },
      ]
    : []),
  { d: rect(-10, -6, 20, 6), fill: "ink-dim" },
  { d: rect(-2.5, -46, 5, 40), fill: "ink-dim" },
  { d: "M-2.5,-30h-8v-4h8", fill: "ink-dim" },
  { d: rect(-8, -62, 16, 16), fill: lit ? "primary-bright" : "stage-bg", stroke: "idle", width: 1.5 },
  { d: "M0,-62V-46", stroke: "idle", width: 1 },
  { d: "M-11,-62L0,-70L11,-62Z", fill: "idle" },
  { d: circle(0, -72, 2.2), fill: "idle" },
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

/** 结局钟楼车站（原点为台基底部中心，约 190 宽）：车站正面 + 中央钟楼；拱门嵌结局首帧 */
const clockStation: OrnamentShape[] = [
  { d: rect(-94, -10, 188, 10), fill: "idle" },
  { d: rect(-84, -86, 168, 76), fill: "stage-bg", stroke: "primary-deep", width: 1.5 },
  { d: rect(-90, -94, 180, 9), fill: "primary-deep", stroke: "primary", width: 1 },
  { d: rivets(-89.5, -84, 84, 12), fill: "primary" },
  { d: rect(-74, -70, 18, 40) + rect(56, -70, 18, 40), fill: "primary-bright", opacity: 0.5 },
  { d: rect(-30, -150, 60, 56), fill: "stage-bg", stroke: "primary-deep", width: 1.5 },
  { d: "M-36,-150L0,-176L36,-150Z", fill: "plaque-bg", stroke: "primary", width: 1.4 },
  { d: "M0,-176v-10", stroke: "primary", width: 2 },
  { d: circle(0, -188, 3), fill: "primary" },
  { d: circle(0, -124, 18), fill: "frame-mat", stroke: "primary", width: 2 },
  { d: around(12, (_, a) => line([polar(14, a, [0, -124]), polar(16.5, a, [0, -124])])), stroke: "primary", width: 1 },
  { d: line([[0, -124], [0, -136]]) + line([[0, -124], [8, -120]]), stroke: "accent", width: 1.6 },
  { d: rect(-40, -92, 80, 4), fill: "primary" },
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
  key: { shapes: boilerHouse, window: { x: -50, y: -94, w: 100, h: 62 } },
  minorLit: { shapes: gasLamp(true) },
  minorDark: { shapes: gasLamp(false) },
  choice: { shapes: valve },
  ending: { shapes: clockStation, window: { x: -36, y: -84, w: 72, h: 66 } },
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
