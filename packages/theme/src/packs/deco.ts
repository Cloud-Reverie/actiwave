/**
 * 装饰艺术：阶梯退台、放射日芒、扇形、V 形折线；黑、金与翡翠绿。
 */
import { definePack, type OrnamentShape } from "../ornaments";
import { around, line, ngon, polar } from "./geo";
import { decoStage, decoAmbient } from "./deco-stage";

const sunburst: OrnamentShape[] = [
  { d: around(24, (i, a) => line([polar(11.5, a), polar(i % 2 ? 18 : 23.5, a)])), stroke: "primary", width: 1.1 },
  { d: ngon(8, 24.5, [0, 0], 22.5), stroke: "primary", width: 0.6, opacity: 0.7 },
  { d: "M0,0m-11.5,0a11.5,11.5 0 1 0 23,0a11.5,11.5 0 1 0 -23,0", stroke: "primary", width: 1.4 },
];

const sunrise = (() => {
  const c: [number, number] = [600, 780];
  let rays = "";
  for (let i = 0; i < 18; i++) {
    const a0 = -84 + i * 9.4;
    rays += `M${c[0]},${c[1]}L${polar(1400, a0, c).join(",")}L${polar(1400, a0 + 4.2, c).join(",")}Z`;
  }
  // 退台式楼群剪影
  const towers =
    "M0,700V600H60V560H90V520H120V560H150V600H190V640H230V700Z" +
    "M300,700V610H340V540H360V470H380V430H400V470H420V540H440V610H480V700Z" +
    "M760,700V620H800V560H820V500H840V450H850V420H860V450H870V500H890V560H910V620H950V700Z" +
    "M1020,700V590H1060V550H1100V590H1140V630H1200V700Z";
  return [
    { d: rays, fill: "primary" as const, opacity: 0.035 },
    { d: towers, fill: "ink" as const, opacity: 0.05 },
    { d: "M0,700H1200", stroke: "primary" as const, width: 2, opacity: 0.2 },
  ];
})();

export const decoPack = definePack({
  id: "art-deco",
  name: "装饰艺术",
  // 2：加主题背景（ADR-068）
  version: 2,
  corner: {
    shapes: [
      { d: "M-3,20V-3H20", stroke: "primary", width: 1.4 },
      { d: "M-7,13V-7H13", stroke: "primary", width: 1 },
      { d: "M-11,6V-11H6", stroke: "primary", width: 0.8 },
      { d: "M-11,-14L-8,-11L-11,-8L-14,-11Z", fill: "accent" },
    ],
  },
  crest: {
    shapes: [
      { d: around(9, (_, a) => line([polar(3.5, a), polar(7.5, a)]), -80), stroke: "primary", width: 1 },
      { d: "M-3.5,0A3.5,3.5 0 0 1 3.5,0Z", fill: "primary" },
    ],
  },
  plaques: {
    "deco-tiered": {
      label: "阶梯名牌",
      base: "plank",
      cap: {
        shapes: [
          { d: "M0,-9L-4,-9L-4,-5L-8,-5L-8,5L-4,5L-4,9L0,9", fill: "plaque-bg", stroke: "plaque-line", width: 1 },
          { d: "M-6,-2.5V2.5", stroke: "primary", width: 1.2 },
        ],
      },
    },
  },
  endings: {
    "deco-sunburst": { label: "日芒", core: 10, shapes: sunburst },
  },
  markers: {
    "deco-diamond": {
      label: "菱形",
      shapes: [
        { d: "M0,-8L8,0L0,8L-8,0Z", fill: "primary", stroke: "stage-bg", width: 0.8 },
        { d: "M0,-3.5L3.5,0L0,3.5L-3.5,0Z", fill: "accent" },
      ],
    },
  },
  textures: {
    "deco-sunrise": { label: "日出放射", scene: { shapes: sunrise } },
  },
  trackMark: {
    shapes: [
      { d: "M-9,0H9", stroke: "stage-bg", width: 8 },
      { d: "M-6,-5L-1,0L-6,5M0,-5L5,0L0,5", stroke: "primary", width: 1.4 },
    ],
  },
  stage: decoStage,
  player: { ambient: decoAmbient },
  // 爵士年代的海报与霓虹招牌：整幅封面、贴底字幕条、横排选项，游戏内控件连成一条阶梯铭牌
  kit: { title: "poster", subtitle: "strip", choices: "row", button: "deco-tiered", panel: "frame", ending: "seal", controls: "strip" },
  note: "取 20 世纪 20–30 年代的装饰艺术风格，得名于 1925 年巴黎「国际现代装饰与工业艺术博览会」。阶梯退台（呼应当时摩天楼的退台造型）、放射日芒、扇形与 V 形折线是代表母题，常用黑、金与翡翠绿。",
  sources: [
    "Charlotte Benton, Tim Benton, Ghislaine Wood (eds.), Art Deco 1910–1939, V&A Publications, 2003",
    "克莱斯勒大厦（1930）尖顶的放射拱饰",
  ],
});
