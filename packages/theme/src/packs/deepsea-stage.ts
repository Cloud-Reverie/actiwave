/**
 * 深海的主题背景（ADR-068）：舷窗外的夜海。
 * - 底纹「海雪」：海水里缓缓下沉的细小微粒，铺满全屏给出水的质感（textures["sea-snow"]）
 * - 远景：两道海床、礁石与海藻、一艘侧卧的沉船（桅杆折断）、中层一小群鱼
 * - 光：左上方水面透下来的冷光，几道光柱斜向下散开（潮色，不用暖色：暖黄只给亮着的灯）
 * - 边饰与四角：船壳的板缝、铆钉与六角螺栓，像从舱里往外看
 * 颜色一律语义色；透明度压低，正文对比度由 packs.test 按预设配色核对。
 */
import type { Glyph, OrnamentShape, PackStage, Tile } from "../ornaments";
import { circle, ellipse, line, ngon, poly } from "./geo";

/** 一条鱼：朝左游，原点在身体中心 */
const fish = (x: number, y: number, s: number) =>
  `M${x - 9 * s},${y}Q${x},${y - 5 * s} ${x + 7 * s},${y}Q${x},${y + 5 * s} ${x - 9 * s},${y}ZM${x + 7 * s},${y}L${x + 12 * s},${y - 4 * s}V${y + 4 * s}Z`;

/** 一串上浮的气泡：从 (x, y) 往上，越往上越大越稀 */
const bubbles = (x: number, y: number, n: number) =>
  Array.from({ length: n }, (_, i) => circle(x + (i % 2 ? 4 : -3) * (i / 2), y - i * 22 - i * i * 2, 2 + i * 0.7)).join("");

/** 海藻：一束从 (x, 底) 往上摆的叶带 */
const kelp = (x: number, base: number, h: number, lean: number) =>
  `M${x},${base}Q${x - 14 + lean},${base - h * 0.3} ${x + lean * 0.5},${base - h * 0.55}Q${x + 12 + lean},${base - h * 0.8} ${x + lean},${base - h}`;

const seabed: OrnamentShape[] = [
  // 远处的海床（更淡）与近处的海床
  { d: "M0,588C120,566 230,596 350,582S560,556 700,576S940,598 1060,572S1170,566 1200,576V700H0Z", fill: "idle", opacity: 0.32 },
  { d: "M0,640C150,618 270,650 430,630S700,608 860,634S1080,654 1200,628V700H0Z", fill: "idle", opacity: 0.55 },
  { d: "M0,640C150,618 270,650 430,630S700,608 860,634S1080,654 1200,628", stroke: "exit", width: 1, opacity: 0.14 },
];

/** 沉船：侧卧在远处海床上，船壳一排舷窗，两根折断的桅杆 */
const wreck: OrnamentShape[] = [
  { d: poly([[812, 584], [842, 546], [1030, 536], [1058, 570], [1040, 586]]), fill: "idle", opacity: 0.5 },
  { d: "M842,546L1030,536", stroke: "exit", width: 1, opacity: 0.16 },
  { d: [870, 900, 930, 960, 990].map((x) => circle(x, 560 - (x - 842) * 0.05, 3.2)).join(""), stroke: "exit", width: 1, opacity: 0.18 },
  { d: "M902,544L884,446M884,462L922,470M978,540L996,478", stroke: "idle", width: 4, opacity: 0.5 },
  { d: bubbles(986, 470, 6), stroke: "ink", width: 0.9, opacity: 0.12 },
];

/** 左侧的礁石与海藻 */
const reef: OrnamentShape[] = [
  { d: "M40,646Q62,604 104,612Q132,590 160,606Q188,598 206,640Z", fill: "idle", opacity: 0.6 },
  { d: kelp(118, 612, 150, 10) + kelp(140, 608, 190, -6) + kelp(164, 610, 120, 14), stroke: "idle", width: 3, opacity: 0.55 },
  { d: kelp(1130, 632, 110, -8) + kelp(1150, 630, 150, 6), stroke: "idle", width: 2.6, opacity: 0.45 },
];

/** 中层的一小群鱼 */
const shoal: OrnamentShape[] = [
  { d: fish(640, 360, 1.1) + fish(672, 372, 0.9) + fish(660, 344, 0.8) + fish(700, 356, 1) + fish(616, 380, 0.7), fill: "exit", opacity: 0.18 },
];

export const deepseaFar: Glyph = { shapes: [...seabed, ...wreck, ...reef, ...shoal] };

/** 舱壁板缝：贴着屏幕边的两道接缝与一颗铆钉；整条只占 10 像素，不压顶栏的字 */
const edge: Tile = {
  w: 48,
  h: 10,
  shapes: [
    { d: "M0,4H48", stroke: "primary", width: 1, opacity: 0.22 },
    { d: "M0,8.5H48", stroke: "primary-deep", width: 0.8, opacity: 0.25 },
    { d: circle(24, 4, 1.7), fill: "primary", opacity: 0.35 },
  ],
};

/**
 * 屏幕角上的舱壁：贴边两道板缝、外缝上一排铆钉、角上一颗六角螺栓。
 * 线都在离边 12 像素以内（按 150 的框计；实际随画面缩到 72～150），顶栏与角上的按钮压不到线。
 */
const corner: Glyph = {
  shapes: [
    { d: "M5,150V5H150", stroke: "primary", width: 1.8, opacity: 0.42 },
    { d: "M11,112V11H112", stroke: "primary-deep", width: 1, opacity: 0.4 },
    { d: [36, 60, 84, 108, 132].map((k) => circle(5, k, 1.7) + circle(k, 5, 1.7)).join(""), fill: "primary", opacity: 0.45 },
    { d: ngon(6, 6, [6, 6], 30), fill: "primary", stroke: "stage-bg", width: 1, opacity: 0.6 },
    { d: circle(6, 6, 1.9), fill: "stage-bg", opacity: 0.6 },
  ],
};

export const deepseaStage: PackStage = {
  far: deepseaFar,
  light: { x: 380, y: -60, r: 620, paint: "exit", strength: 0.12, rays: { count: 5, spread: 38, length: 820, width: 64 } },
  edge,
  corner,
};

/** 底纹「海雪」：海水里缓缓下沉的微粒，160 × 120 一格，错落几颗，满铺时看不出格子 */
export const seaSnow: Tile = {
  w: 160,
  h: 120,
  shapes: [
    { d: circle(18, 22, 1.2) + circle(96, 14, 0.9) + circle(132, 70, 1.3) + circle(54, 92, 1) + circle(110, 108, 0.8), fill: "ink", opacity: 0.16 },
    { d: circle(70, 48, 0.8) + circle(146, 30, 0.7) + circle(28, 74, 0.7), fill: "ink", opacity: 0.1 },
    { d: ellipse([84, 82], 2.2, 0.8, -30) + line([[8, 112], [10, 110]]), stroke: "exit", width: 0.6, opacity: 0.12 },
  ],
};
