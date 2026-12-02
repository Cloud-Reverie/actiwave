/**
 * 唐·宫阙的回廊中层结局殿宇与上层点缀（播放器皮肤 B2）。底层全景是位图（assets/tang-palace/1/backdrop）。
 * 按设计稿「剧情回廊 · 唐·宫阙画卷」描成矢量，颜色一律语义色。
 */
import type { Glyph, OrnamentShape, SceneryDecor } from "../ornaments";
import { circle, ellipse, rect } from "./geo";

const f = (n: number) => String(Math.round(n * 100) / 100);

/** 如意云：起点 (x, y)，宽约 58 × s，后面拖一道云尾 */
function cloud(x: number, y: number, s = 1): string {
  const k = (n: number) => f(n * s);
  return `M${f(x)},${f(y)}c${k(-2)},${k(-14)} ${k(16)},${k(-18)} ${k(20)},${k(-6)}c${k(2)},${k(-12)} ${k(20)},${k(-12)} ${k(20)},${k(2)}c${k(4)},${k(-10)} ${k(20)},${k(-8)} ${k(18)},${k(4)}Z`;
}
const cloudTail = (x: number, y: number, s = 1, len = 90) => `M${f(x + 58 * s)},${f(y)}h${f(len)}`;

/**
 * 结局殿宇（中层，原点为台基底部中心，约 290 宽）：单层庑殿、宽台基、两侧宫灯；殿门开满三间，嵌结局首帧
 * （160 × 104，回廊里按 0.5 缩放后约 80 × 52）。
 */
const hallRoof =
  "M-140,-137C-95.2,-141 -77,-155 -64,-181H64C77,-155 95.2,-141 140,-137L146,-147C134,-141 128,-141 124,-142H-124C-128,-141 -134,-141 -146,-147Z";
const endingHallShapes: OrnamentShape[] = [
  { d: rect(-128, -10, 256, 10), fill: "idle" },
  { d: rect(-116, -20, 232, 10), fill: "ink-dim", opacity: 0.55 },
  { d: rect(-36, -10, 72, 10), fill: "ink-dim", opacity: 0.8 },
  { d: "M-116,-20H116", stroke: "primary", width: 1, opacity: 0.6 },
  { d: rect(-96, -132, 192, 112), fill: "stage-bg" },
  { d: rect(-101, -132, 9, 112) + rect(92, -132, 9, 112), fill: "accent" },
  { d: rect(-108, -141, 216, 9), fill: "primary-deep" },
  { d: "M-108,-141H108", stroke: "primary", width: 1 },
  { d: hallRoof, fill: "plaque-bg", stroke: "primary", width: 1.2 },
  { d: "M-64,-181H64", stroke: "primary", width: 3 },
  { d: "M-64,-181q-9,-7 -5,-18q5,2 5,9M64,-181q9,-7 5,-18q-5,2 -5,9", stroke: "primary", width: 2 },
  { d: rect(-28, -170, 56, 17), fill: "accent", stroke: "primary-bright", width: 1 },
  { d: "M-128,-140v8M128,-140v8", stroke: "primary", width: 1 },
  { d: ellipse([-128, -124], 5, 7) + ellipse([128, -124], 5, 7), fill: "accent" },
  { d: circle(-128, -124, 2) + circle(128, -124, 2), fill: "primary-bright" },
];
export const tangEndingHall: Glyph & { window: { x: number; y: number; w: number; h: number } } = {
  shapes: endingHallShapes,
  window: { x: -80, y: -128, w: 160, h: 104 },
};

// ---------- 上层点缀（原点为落地点或中心） ----------

const pine: Glyph = {
  shapes: [
    { d: "M0,0C-4,-30 6,-60 -2,-96C-6,-110 4,-120 10,-128", stroke: "stage-bg", width: 7 },
    { d: "M-2,-60C-20,-66 -36,-64 -50,-72M2,-92C22,-96 36,-92 48,-100", stroke: "stage-bg", width: 4 },
    { d: ellipse([-50, -76], 9, 30, 90) + ellipse([48, -104], 9, 32, 90) + ellipse([8, -132], 11, 36, 90) + ellipse([-14, -110], 8, 24, 90), fill: "primary-deep", opacity: 0.7 },
    { d: ellipse([-50, -80], 5, 24, 90) + ellipse([48, -108], 5, 26, 90) + ellipse([8, -137], 6, 28, 90), fill: "idle", opacity: 0.9 },
  ],
};
const willow: Glyph = {
  shapes: [
    { d: "M0,0C2,-30 -4,-60 6,-90", stroke: "stage-bg", width: 6 },
    {
      d: "M6,-90C-20,-92 -36,-70 -40,-30M6,-90C-10,-90 -22,-60 -24,-20M6,-90C0,-80 -6,-50 -8,-10M6,-90C24,-92 40,-70 44,-30M6,-90C20,-86 28,-60 30,-18M6,-90C14,-80 16,-50 16,-6M6,-90C-30,-96 -50,-80 -56,-50M6,-90C34,-98 54,-80 60,-48",
      stroke: "idle",
      width: 1.6,
      opacity: 0.9,
    },
  ],
};
const cranes: Glyph = {
  shapes: [{ d: "M-40,0q10,-7 20,0q10,-7 20,0M10,-18q7,-5 14,0q7,-5 14,0M30,10q6,-4 12,0q6,-4 12,0", stroke: "ink", width: 1.6, opacity: 0.7 }],
};
const skyLantern: Glyph = {
  shapes: [
    { d: circle(0, 0, 16), fill: "primary-bright", opacity: 0.14 },
    { d: ellipse([0, 0], 6, 8), fill: "primary-bright", opacity: 0.85 },
    { d: "M-4,6h8", stroke: "accent", width: 1.2 },
  ],
};
const plum: Glyph = {
  shapes: [
    { d: "M0,0C-30,8 -50,24 -90,22M-40,12C-50,0 -54,-10 -64,-16M-70,22C-74,36 -80,44 -92,50", stroke: "stage-bg", width: 4 },
    { d: circle(-64, -16, 5) + circle(-90, 22, 5) + circle(-92, 50, 4.5) + circle(-20, 6, 5) + circle(-48, 16, 4), fill: "accent", opacity: 0.75 },
    { d: circle(-64, -16, 1.4) + circle(-90, 22, 1.4) + circle(-20, 6, 1.4), fill: "primary-bright" },
  ],
};
const ruyiCloud: Glyph = {
  shapes: [
    { d: cloud(-29, 0), fill: "ink", opacity: 0.08 },
    { d: cloud(-29, 0) + "M-25,-4c0,-6 8,-6 8,0c0,3 -4,3 -4,0.5" + cloudTail(-29, 0, 1, 60), stroke: "primary", width: 1.2, opacity: 0.4 },
  ],
};

/** 点缀：ground 落在地面（树），sky 飘在空中；box 为相对原点的外接框，散布时用来避让 */
export const tangDecor: SceneryDecor[] = [
  { id: "pine", glyph: pine, layer: "ground", box: { x: -62, y: -148, w: 112, h: 150 } },
  { id: "willow", glyph: willow, layer: "ground", box: { x: -56, y: -96, w: 116, h: 96 } },
  { id: "plum", glyph: plum, layer: "ground", box: { x: -97, y: -22, w: 100, h: 78 } },
  { id: "cloud", glyph: ruyiCloud, layer: "sky", box: { x: -31, y: -18, w: 120, h: 20 } },
  { id: "cranes", glyph: cranes, layer: "sky", box: { x: -40, y: -22, w: 94, h: 32 } },
  { id: "sky-lantern", glyph: skyLantern, layer: "sky", box: { x: -16, y: -16, w: 32, h: 32 } },
];
