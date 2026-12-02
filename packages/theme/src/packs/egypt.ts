/**
 * 古埃及：彩色方块饰带、睡莲团花与睡莲饰带、王名圈名牌。不使用圣甲虫、安卡等宗教符号。
 */
import { definePack, type OrnamentPaint, type OrnamentShape } from "../ornaments";
import { around, circle, petal, rect } from "./geo";
import { egyptStage } from "./egypt-stage";

const BLOCKS: OrnamentPaint[] = ["primary", "accent", "exit", "ink-dim"];

/** 角上的方块饰带：上沿 5 块、左沿 4 块，颜色循环 */
const blocks: OrnamentShape[] = (() => {
  const byPaint = new Map<OrnamentPaint, string>();
  const add = (paint: OrnamentPaint, d: string) => byPaint.set(paint, (byPaint.get(paint) ?? "") + d);
  for (let i = 0; i < 5; i++) add(BLOCKS[i % 4]!, rect(-9 + i * 6.4, -9, 5.4, 4.5));
  for (let i = 0; i < 4; i++) add(BLOCKS[(i + 1) % 4]!, rect(-9, -3.4 + i * 6.4, 4.5, 5.4));
  return [...byPaint].map(([fill, d]) => ({ d, fill, stroke: "stage-bg" as const, width: 0.6 }));
})();

/** 睡莲饰带：开花与花苞交替 */
const frieze = (() => {
  let flowers = "";
  let buds = "";
  let stems = "";
  for (let x = 30; x < 1230; x += 64) {
    stems += `M${x},690V648M${x + 32},690V662`;
    flowers += `M${x},650Q${x - 16},640 ${x - 19},618Q${x - 7},626 ${x},650Z`;
    flowers += `M${x},650Q${x - 7},630 ${x},612Q${x + 7},630 ${x},650Z`;
    flowers += `M${x},650Q${x + 16},640 ${x + 19},618Q${x + 7},626 ${x},650Z`;
    buds += `M${x + 32},662Q${x + 25},650 ${x + 32},636Q${x + 39},650 ${x + 32},662Z`;
  }
  let band = "";
  for (let x = 0; x < 1200; x += 24) band += rect(x, 692, 20, 8);
  return [
    { d: "M0,604H1200M0,608H1200", stroke: "ink" as const, width: 1, opacity: 0.12 },
    { d: stems, stroke: "exit" as const, width: 2, opacity: 0.18 },
    { d: flowers, fill: "primary" as const, opacity: 0.16 },
    { d: buds, fill: "accent" as const, opacity: 0.16 },
    { d: band, fill: "primary" as const, opacity: 0.14 },
  ];
})();

export const egyptPack = definePack({
  id: "egypt",
  name: "古埃及",
  // 2：加主题背景（ADR-068）
  version: 2,
  corner: { shapes: blocks },
  endings: {
    "egypt-lotus": {
      label: "睡莲团花",
      core: 9.5,
      shapes: [
        { d: around(8, (_, a) => petal(a, 9, 23, 5.5)), fill: "primary", stroke: "frame-mat", width: 1 },
        { d: around(8, (_, a) => petal(a, 9, 17, 4), 22.5), fill: "accent", stroke: "frame-mat", width: 0.8 },
        { d: circle(0, 0, 10.5), fill: "frame-mat", stroke: "ink-dim", width: 1 },
      ],
    },
  },
  textures: {
    "egypt-frieze": { label: "睡莲饰带", scene: { shapes: frieze } },
  },
  trackMark: {
    shapes: [
      { d: "M-9,0H9", stroke: "stage-bg", width: 5 },
      { d: "M-8,0H-1", stroke: "exit", width: 1.2 },
      { d: "M-1,0Q3,-4.5 8,0Q3,4.5 -1,0Z", fill: "primary", stroke: "stage-bg", width: 0.6 },
    ],
  },
  stage: egyptStage,
  // 壁画的分栏与王名圈：左栏菜单、2×2 选项，按钮与游戏内控件都是王名圈，面板用纸笺（莎草纸）
  kit: { title: "menu", subtitle: "box", choices: "grid", button: "cartouche", panel: "paper", ending: "seal", controls: "strip" },
  note: "取古埃及墓室壁画与建筑装饰。画面常以彩色方块带分隔区域；睡莲（蓝睡莲与白睡莲）的开花与花苞交替排成饰带，也常组成团花；椭圆的王名圈（cartouche）原用于圈写法老之名，这里借作名牌外形。未使用圣甲虫、安卡等宗教符号。全屏页背景是尼罗河畔的沙丘、远处的金字塔、棕榈与河上的三角帆船，太阳只画成圆盘，不画末端带手的阿顿日轮。",
  sources: [
    "Owen Jones, The Grammar of Ornament, 1856（「埃及纹样」章：睡莲饰带与彩色饰带）",
    "大都会艺术博物馆藏 Nina de Garis Davies 底比斯墓室壁画摹本（20 世纪初）",
  ],
});
