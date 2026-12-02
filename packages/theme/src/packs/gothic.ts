/**
 * 哥特彩窗：尖拱、四叶饰、玫瑰窗与铅条菱格。只取建筑与工艺语言，不用宗教人物与十字。
 */
import { definePack, type OrnamentShape } from "../ornaments";
import { around, circle, dot, line, polar, wedge } from "./geo";
import { gothicStage, gothicAmbient } from "./gothic-stage";

const quatrefoil = (cx: number, cy: number, r: number) =>
  circle(cx - r, cy, r) + circle(cx + r, cy, r) + circle(cx, cy - r, r) + circle(cx, cy + r, r);

const rose: OrnamentShape[] = [
  { d: circle(0, 0, 23.5), fill: "frame-mat", stroke: "primary", width: 1.6 },
  { d: around(6, (_, a) => wedge(11, 21, a + 1, a + 29)), fill: "primary", opacity: 0.9 },
  { d: around(6, (_, a) => wedge(11, 21, a + 31, a + 59)), fill: "accent", opacity: 0.9 },
  { d: circle(0, 0, 21) + circle(0, 0, 11) + around(12, (_, a) => line([polar(11, a), polar(21, a)])), stroke: "stage-bg", width: 1.4 },
  { d: around(12, (_, a) => dot(16, a + 15, 2.2)), fill: "primary-bright", opacity: 0.85 },
];

export const gothicPack = definePack({
  id: "gothic-glass",
  name: "哥特彩窗",
  // 2：加主题背景（ADR-068）
  version: 2,
  corner: {
    shapes: [
      { d: quatrefoil(-7, -7, 3.2), fill: "accent", stroke: "stage-bg", width: 1.2 },
      { d: circle(-7, -7, 1.6), fill: "primary-bright" },
    ],
  },
  endings: {
    "gothic-rose": { label: "玫瑰窗", core: 9.5, shapes: rose },
  },
  markers: {
    "gothic-quatrefoil": {
      label: "四叶饰",
      shapes: [
        { d: quatrefoil(0, 0, 3.6), fill: "accent", stroke: "stage-bg", width: 1 },
        { d: circle(0, 0, 2), fill: "primary-bright" },
      ],
    },
  },
  textures: {
    "gothic-came": {
      label: "铅条菱格",
      tile: {
        w: 28,
        h: 40,
        shapes: [
          { d: "M14,0L28,20L14,40L0,20Z", fill: "primary", opacity: 0.07 },
          { d: "M0,0L14,20L0,40M28,0L14,20L28,40", stroke: "ink-dim", width: 1, opacity: 0.2 },
        ],
      },
    },
  },
  trackMark: {
    shapes: [
      { d: circle(0, 0, 6), fill: "stage-bg" },
      { d: quatrefoil(0, 0, 2.4), stroke: "primary", width: 1 },
    ],
  },
  stage: gothicStage,
  player: { ambient: gothicAmbient },
  // 彩窗前的手抄本：整幅封面、无框大字、2×2 选项，飘带按钮，面板用尖角画框
  kit: { title: "poster", subtitle: "caption", choices: "grid", button: "ribbon", panel: "frame", ending: "seal" },
  note: "取 12–13 世纪哥特式大教堂彩色玻璃窗的构成：彩色玻璃片以铅条（lead came）嵌合，钴蓝与宝石红是这一时期最典型的玻璃色；尖拱、四叶饰与圆形玫瑰窗来自同期建筑的石质窗棂。只取建筑与工艺语言，不使用宗教人物与十字。全屏页背景是双塔立面、玫瑰窗与飞扶壁的剪影，塔顶用球形尖饰代替十字。",
  sources: [
    "The Metropolitan Museum of Art, Heilbrunn Timeline of Art History: “Stained Glass in Medieval Europe”",
    "沙特尔主教座堂（12–13 世纪彩窗与玫瑰窗），联合国教科文组织世界遗产",
    "Owen Jones, The Grammar of Ornament, 1856（「中世纪纹样」章）",
  ],
});
