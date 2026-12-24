/**
 * 鹦鹉螺：潜艇大客厅里的维多利亚装饰——舷窗外是青色的海，舱内是旧金色的卷草铜饰（ADR-072）。
 * 和「深海」同一个世界、不同的气质：深海是冷钢板与一盏灯，克制；鹦鹉螺是客厅，华丽一档——
 * 四角内凹的双线铭框、卷草角花、菱形饰钉，主操作填海青色。
 * 回廊造型与远景沿用深海（同一艘潜艇），颜色随本套色板；边饰、四角、底纹、名牌、结局章、标记是本套自己的。
 * 配色取自同事的主菜单设计稿（2026-12-09）：深青底、旧金线、海青主按钮。
 */
import { definePack, type Glyph, type OrnamentShape, type PackStage, type Tile } from "../ornaments";
import { deepseaScenery } from "./deepsea-scenery";
import { deepseaFar } from "./deepsea-stage";
import { around, circle, polar, poly } from "./geo";

/** 菱形：中心 (x, y)，对角线 s */
const lozenge = (x: number, y: number, s: number) => {
  const h = s / 2;
  return poly([[x, y - h], [x + h, y], [x, y + h], [x - h, y]]);
};

/** 名牌端饰：上下一对卷草夹着一颗菱形饰钉（名牌左端中点为原点、向左展开，按 26 高设计） */
const plateCap: OrnamentShape[] = [
  // 外圈一对大 C 形卷草，收进内圈的小卷，中间一颗菱形饰钉，上下各一粒铜珠
  { d: "M0,-11C-6.2,-11 -9.4,-7.2 -8.4,-3.4C-7.7,-0.8 -4.7,-1 -4.9,-3.1", stroke: "primary", width: 1.3 },
  { d: "M0,11C-6.2,11 -9.4,7.2 -8.4,3.4C-7.7,0.8 -4.7,1 -4.9,3.1", stroke: "primary", width: 1.3 },
  { d: "M0,-6C-2.8,-6 -3.6,-3.8 -2.7,-2.4M0,6C-2.8,6 -3.6,3.8 -2.7,2.4", stroke: "primary-deep", width: 0.9 },
  { d: circle(-9.2, -7.6, 1) + circle(-9.2, 7.6, 1), fill: "primary-bright" },
  { d: "M-7.5,0H-10", stroke: "primary", width: 1.1 },
  { d: lozenge(-13, 0, 6.5), fill: "primary", stroke: "primary-deep", width: 0.6 },
  { d: lozenge(-13, 0, 2.2), fill: "primary-bright" },
];

/** 结局章：舷窗式的铜圈、八颗菱形饰钉、四向指针（标准半径 18；章心 11 留给平台的播放三角） */
const shell: OrnamentShape[] = [
  { d: around(4, (_, a) => { const [x, y] = polar(22.5, a); return lozenge(x, y, 5); }), fill: "primary", stroke: "primary-deep", width: 0.5 },
  { d: circle(0, 0, 18), fill: "frame-mat", stroke: "primary", width: 1.4 },
  { d: circle(0, 0, 13.2), stroke: "primary-deep", width: 0.8 },
  { d: around(8, (_, a) => { const [x, y] = polar(15.6, a); return lozenge(x, y, 2.8); }, 22.5), fill: "primary-bright" },
];

/** 画框角花（标准画框 160 × 100 下）：两道金线、角上一颗菱形饰钉，两端各一个卷草 */
const frameCorner: OrnamentShape[] = [
  { d: "M-4,24V-4H24", stroke: "primary", width: 1.4 },
  { d: "M1,17V1H17", stroke: "primary-deep", width: 0.8 },
  { d: "M24,-4C30,-4 32,2 28,4.5C25,6 22.5,3 25,1.5", stroke: "primary", width: 1 },
  { d: "M-4,24C-4,30 2,32 4.5,28C6,25 3,22.5 1.5,25", stroke: "primary", width: 1 },
  { d: lozenge(-4, -4, 8), fill: "primary", stroke: "stage-bg", width: 0.6 },
  { d: circle(6, 6, 1.3), fill: "primary-bright" },
];

/** 边饰：贴边一道旧金线，隔一段一颗菱形饰钉；整条 10 像素高 */
const edge: Tile = {
  w: 64,
  h: 10,
  shapes: [
    { d: "M0,4H26M38,4H64", stroke: "primary", width: 1, opacity: 0.24 },
    { d: "M0,8.5H64", stroke: "primary-deep", width: 0.8, opacity: 0.24 },
    { d: lozenge(32, 4, 6), fill: "primary", opacity: 0.32 },
  ],
};

/** 屏幕四角：双线、卷草与角上的菱形，线都在离边 14 像素以内（按 150 的框计） */
const corner: Glyph = {
  shapes: [
    { d: "M5,150V5H150", stroke: "primary", width: 1.6, opacity: 0.38 },
    { d: "M12,108V12H108", stroke: "primary-deep", width: 1, opacity: 0.36 },
    { d: "M108,12C122,12 126,24 117,28C110,31 105,24 111,21M12,108C12,122 24,126 28,117C31,110 24,105 21,111", stroke: "primary", width: 1.2, opacity: 0.36 },
    { d: lozenge(6, 6, 13), fill: "primary", stroke: "stage-bg", width: 1, opacity: 0.5 },
    { d: lozenge(150, 5, 5) + lozenge(5, 150, 5), fill: "primary", opacity: 0.4 },
  ],
};

const stage: PackStage = {
  far: deepseaFar,
  // 舷窗外从上方斜下来的海光：青色光柱（设计稿的光从右上落进窗里）
  light: { x: 820, y: -80, r: 640, paint: "exit", strength: 0.13, rays: { count: 6, spread: 34, length: 860, width: 60 } },
  edge,
  corner,
};

/** 底纹「浮游微光」：比深海的海雪更稀、更亮一点的悬浮微粒，180 × 140 一格 */
const motes: Tile = {
  w: 180,
  h: 140,
  shapes: [
    { d: circle(22, 30, 1.1) + circle(118, 18, 0.9) + circle(150, 92, 1.2) + circle(64, 112, 0.9), fill: "ink", opacity: 0.14 },
    { d: circle(88, 62, 1.4) + circle(30, 86, 0.8) + circle(166, 40, 0.8), fill: "exit", opacity: 0.22 },
  ],
};

export const nautilusPack = definePack({
  id: "nautilus",
  // 新包从 2 起：主题背景（ADR-068）落地后的包都至少是 2，和既有各包对齐
  version: 2,
  name: "鹦鹉螺",
  // 名牌、端饰与面板角花画成抛光的铜件（金属渐变、倒角高光、投影）
  finish: "metal",
  // 西文用 Old Standard（19 世纪书籍的现代体），只覆盖拉丁字符，中文仍走主题字体栈
  playerFont: "old-standard",
  corner: { shapes: frameCorner },
  plaques: {
    "nautilus-plate": { label: "铜饰铭框", base: "notched", cap: { shapes: plateCap } },
  },
  endings: {
    "nautilus-porthole": { label: "铜圈舷窗", core: 11, shapes: shell },
  },
  markers: {
    "nautilus-compass": {
      label: "罗盘针",
      shapes: [
        { d: circle(0, 0, 6), fill: "frame-mat", stroke: "primary", width: 1.2 },
        { d: "M0,-8.5L1.9,0L0,8.5L-1.9,0Z", fill: "accent", stroke: "primary", width: 0.6 },
        { d: "M-8.5,0L0,1.5L8.5,0L0,-1.5Z", fill: "primary", opacity: 0.85 },
      ],
    },
  },
  textures: {
    "nautilus-motes": { label: "浮游微光", tile: motes },
  },
  trackMark: {
    shapes: [
      { d: "M-8,0H8", stroke: "stage-bg", width: 6 },
      { d: lozenge(0, 0, 7), fill: "primary", stroke: "primary-deep", width: 0.6 },
    ],
  },
  badges: {
    "nautilus-pearl": {
      label: "菱形饰钉",
      shapes: [
        { d: circle(0, 0, 6.5), fill: "stage-bg" },
        { d: lozenge(0, 0, 10), fill: "accent", stroke: "primary-bright", width: 0.8 },
      ],
    },
  },
  player: {
    // 位图素材按设计稿重绘的 2 倍图（来源见 assets/nautilus/sources.md）；主按钮用设计稿「继续」那块海青铭板
    plate: {
      plaque: "nautilus-plate",
      normal: "plate/normal.webp",
      active: "plate/active.webp",
      size: [666, 172],
      slice: [80, 128, 80, 128],
      primary: { file: "plate/primary.webp", size: [644, 196], slice: [92, 208, 92, 208] },
    },
    menuIcons: { gallery: "icons/gallery.webp", codex: "icons/codex.webp", ending: "icons/ending.webp" },
    roundButton: { normal: "round/normal.webp", active: "round/active.webp", icons: { settings: "icons/settings.webp", quit: "icons/quit.webp" } },
    progress: { track: "progress/track.webp", fill: "progress/fill.webp", milestone: "progress/milestone.webp", milestoneLit: "progress/milestone-lit.webp", trackSize: [1200, 40], cap: 48, fillHeight: 14 },
    panelFrame: { file: "panel/frame.webp", size: 512, slice: 128 },
    seal: { normal: "seal/normal.webp", lit: "seal/lit.webp", size: 256, glass: 124 },
    portraitFrame: { file: "portrait/frame.webp", size: [480, 640], opening: [40, 40, 399, 560] },
    slider: { knob: "slider/knob.webp", knobActive: "slider/knob-active.webp", size: 64 },
    chip: { normal: "chip/normal.webp", active: "chip/active.webp", size: [240, 88], slice: [32, 32, 32, 32] },
    tab: { normal: "tab/normal.webp", active: "tab/active.webp", size: [176, 112], slice: [32, 24, 32, 24] },
    controlIcons: { sound: "icons/sound.webp", soundOff: "icons/sound-off.webp", gallery: "icons/gallery-small.webp", codex: "icons/codex-small.webp", close: "icons/close.webp" },
    backdrop: { landscape: "backdrop/landscape.webp", portrait: "backdrop/portrait.webp" },
    chart: { zh: "map/zh.webp", en: "map/en.webp" },
    vessel: {
      shapes: [
        { d: "M-25,1C-20,-6 -6,-8 6,-8C17,-8 25,-4 29,0C25,5 17,8 6,8C-6,8 -20,7 -25,1Z", fill: "stage-bg", stroke: "primary", width: 1.5 },
        { d: "M-3,-8L0,-14H9L11,-8Z", fill: "stage-bg", stroke: "primary", width: 1.3 },
        { d: "M-24,1L-32,-7V9Z", fill: "primary" },
        { d: circle(17, -1, 2.9) + circle(7, -1, 1.6) + circle(1, -1, 1.6), fill: "ink" },
      ],
    },
    scenery: deepseaScenery,
    // 结局页背景：一扇大舷窗，外圈十六颗菱形饰钉
    endingMotif: {
      shapes: [
        { d: circle(0, 0, 282) + circle(0, 0, 240), stroke: "primary", width: 2 },
        { d: circle(0, 0, 226), stroke: "primary-deep", width: 1.2 },
        { d: around(16, (_, a) => { const [x, y] = polar(261, a); return lozenge(x, y, 14); }), fill: "primary" },
      ],
    },
    ambient: {
      count: 10,
      motion: "rise",
      glyph: { shapes: [{ d: circle(0, 0, 5.5), stroke: "ink", width: 1.1, opacity: 0.3 }, { d: circle(-1.8, -1.8, 1.2), fill: "ink", opacity: 0.3 }] },
    },
  },
  stage,
  kit: { title: "framed", subtitle: "box", choices: "card", button: "nautilus-plate", panel: "frame", badge: "nautilus-pearl", ending: "seal", controls: "strip", codex: "book" },
  note: "取十九世纪后期维多利亚室内装饰与凡尔纳笔下「鹦鹉螺号」大客厅的气质：黄铜与旧金的卷草饰、菱形饰钉、四角内凹的双线铭框，舷窗外是青色的海。纹样只取装饰外形，不对应任何具体作品的插图。",
  sources: [
    "Jules Verne, Vingt mille lieues sous les mers, J. Hetzel, 1869–1871（Alphonse de Neuville、Édouard Riou 插图）",
    "Owen Jones, The Grammar of Ornament, Day and Son, 1856",
    "Victoria and Albert Museum, British Galleries 1760–1900（维多利亚时期金属与室内装饰藏品）",
  ],
});
