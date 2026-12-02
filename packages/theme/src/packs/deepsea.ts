/**
 * 深海：十九世纪铁甲舰与潜水器具——铆接钢板、舷窗、铜盔、防风灯（ADR-067）。
 * 克制为先：没有上沿中饰，图形只有板缝、螺栓与圆窗；结局章是一盏灯，选择时有气泡缓缓上浮。
 * 回廊造型在 deepsea-scenery.ts，主题背景（远景、光、边饰）在 deepsea-stage.ts；全景底图（位图）还没做。
 */
import { definePack, type OrnamentShape } from "../ornaments";
import { deepseaScenery } from "./deepsea-scenery";
import { deepseaStage, seaSnow } from "./deepsea-stage";
import { around, circle, line, ngon, polar, rect } from "./geo";

/** 钢板接缝：横缝上一排铆钉 */
const hull = (() => {
  let rivets = "";
  for (const y of [548, 636]) for (let x = 30; x < 1200; x += 46) rivets += circle(x, y, 2.2);
  let seams = "";
  for (const x of [210, 640, 1010]) seams += line([[x, 540], [x, 700]]);
  return [
    { d: "M0,540H1200M0,628H1200", stroke: "primary" as const, width: 1.2, opacity: 0.16 },
    { d: seams, stroke: "primary" as const, width: 1, opacity: 0.1 },
    { d: rivets, fill: "primary" as const, opacity: 0.2 },
    // 远处一扇舷窗
    { d: circle(980, 300, 70) + circle(980, 300, 56), stroke: "ink" as const, width: 1.4, opacity: 0.07 },
    { d: around(8, (_, a) => circle(...polar(63, a, [980, 300]), 2.4), 22.5), fill: "ink" as const, opacity: 0.09 },
  ];
})();

/** 防风灯：玻璃罩就是章心（平台的播放三角画在里面），外面是提梁、灯帽、护圈与灯座 */
const lamp: OrnamentShape[] = [
  { d: "M-8,-19C-8,-29 8,-29 8,-19", stroke: "primary", width: 1.4 },
  { d: rect(-6, -21.5, 12, 4.5), fill: "primary", stroke: "primary-deep", width: 0.8 },
  { d: circle(0, 0, 16), fill: "frame-mat", stroke: "primary", width: 1.4 },
  { d: "M-16,0H-19.5M16,0H19.5", stroke: "primary", width: 1.4 },
  { d: rect(-10, 15.5, 20, 5.5), fill: "primary", stroke: "primary-deep", width: 0.8 },
];

export const deepseaPack = definePack({
  id: "deepsea",
  // 2：加主题背景（ADR-068），预设底纹换成海雪
  // 3：回廊过场幕改成嵌首帧的舷窗，观察窗与舱门窗加大（ADR-061 补充，2026-12-02）
  version: 3,
  name: "深海",
  corner: {
    shapes: [
      // 两道板缝 + 角上的六角螺栓，两端各一颗铆钉
      { d: "M-5,18V-5H18", stroke: "primary", width: 1.4 },
      { d: "M-1,14V-1H14", stroke: "primary-deep", width: 0.8 },
      { d: ngon(6, 3.2, [-5, -5], 30), fill: "primary", stroke: "stage-bg", width: 0.8 },
      { d: circle(-5, 11, 1.2) + circle(11, -5, 1.2), fill: "primary-bright" },
    ],
  },
  plaques: {
    "sea-plate": {
      label: "舷窗铭牌",
      base: "plank",
      cap: {
        shapes: [
          { d: circle(-5, 0, 5.2), fill: "plaque-bg", stroke: "plaque-line", width: 1.2 },
          { d: circle(-5, 0, 2.3), fill: "primary" },
        ],
      },
    },
  },
  endings: {
    "sea-lamp": { label: "防风灯", core: 11, shapes: lamp },
  },
  markers: {
    "sea-helmet": {
      label: "铜盔",
      shapes: [
        { d: circle(0, -1.5, 6.5), fill: "frame-mat", stroke: "primary", width: 1.4 },
        { d: circle(0, -1.5, 3), fill: "accent", stroke: "primary", width: 0.9 },
        { d: "M-6,5.5H6L7.5,8.5H-7.5Z", fill: "primary", stroke: "primary-deep", width: 0.6 },
      ],
    },
  },
  textures: {
    "sea-hull": { label: "铆接船壳", scene: { shapes: hull } },
    "sea-snow": { label: "海雪", tile: seaSnow },
  },
  trackMark: {
    shapes: [
      { d: "M-8,0H8", stroke: "stage-bg", width: 6 },
      { d: circle(-4, 0, 1.5) + circle(4, 0, 1.5), fill: "primary" },
    ],
  },
  badges: {
    "sea-bubble": {
      label: "气泡",
      shapes: [
        { d: circle(0, 0, 6), fill: "stage-bg" },
        { d: circle(0, 0, 4.8), fill: "accent", stroke: "primary-bright", width: 0.6 },
        { d: circle(-1.5, -1.5, 1.2), fill: "stage-bg" },
      ],
    },
  },
  player: {
    scenery: deepseaScenery,
    // 结局页背景：一扇大舷窗，八个螺栓
    endingMotif: {
      shapes: [
        { d: circle(0, 0, 280) + circle(0, 0, 236), stroke: "primary", width: 2 },
        { d: around(8, (_, a) => circle(...polar(258, a), 9), 22.5), stroke: "primary", width: 2 },
      ],
    },
    ambient: {
      count: 12,
      motion: "rise",
      glyph: { shapes: [{ d: circle(0, 0, 6), stroke: "ink", width: 1.2, opacity: 0.3 }, { d: circle(-2, -2, 1.3), fill: "ink", opacity: 0.3 }] },
    },
  },
  stage: deepseaStage,
  kit: { title: "menu", subtitle: "strip", choices: "grid", button: "sea-plate", panel: "frame", badge: "sea-bubble", ending: "seal", controls: "strip", codex: "sidebar" },
  note: "取十九世纪中后期铁甲舰与潜水器具的外观：铆钉连接的钢板与板缝、带螺栓的圆形舷窗、标准潜水服的铜头盔、船上的防风煤油灯。儒勒·凡尔纳 1870 年前后出版的《海底两万里》及其初版插图把这套形象带进了大众想象。纹样只取器物的外形，不对应任何具体作品。",
  sources: [
    "Jules Verne, Vingt mille lieues sous les mers, J. Hetzel, 1869–1871（Alphonse de Neuville、Édouard Riou 插图）",
    "Robert H. Davis, Deep Diving and Submarine Operations, Siebe, Gorman & Co.",
    "HMS Warrior（1860，铁壳装甲舰），朴次茅斯历史船坞藏",
  ],
});
