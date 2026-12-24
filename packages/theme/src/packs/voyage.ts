/**
 * 大航海：波特兰海图的罗盘玫瑰、恒向线、制图飘带与分度边框。
 */
import { definePack, type OrnamentShape } from "../ornaments";
import { around, circle, line, needle, polar, rect } from "./geo";
import { voyageStage } from "./voyage-stage";

const compass: OrnamentShape[] = [
  { d: circle(0, 0, 23), fill: "frame-mat", stroke: "ink-dim", width: 0.8 },
  { d: circle(0, 0, 20), stroke: "ink-dim", width: 0.5 },
  { d: around(8, (_, a) => needle(a, 13, 2.6), 22.5), fill: "exit" },
  { d: around(4, (_, a) => needle(a, 17, 3.6, -1), 45), fill: "accent" },
  { d: around(4, (_, a) => needle(a, 17, 3.6, 1), 45), fill: "primary-deep" },
  { d: around(4, (_, a) => needle(a, 23, 4.4, -1)), fill: "primary" },
  { d: around(4, (_, a) => needle(a, 23, 4.4, 1)), fill: "primary-deep" },
  { d: around(4, (_, a) => needle(a, 23, 4.4)), stroke: "stage-bg", width: 0.5 },
];

const chart = (() => {
  const rays = (c: [number, number]) => around(16, (_, a) => line([c, polar(1100, a, c)]));
  let waves = "";
  for (let y = 600; y < 700; y += 18) for (let x = (y / 18) % 2 ? 0 : 30; x < 1200; x += 60) waves += `M${x},${y}q7,-6 14,0t14,0`;
  return [
    { d: rays([330, 340]), stroke: "accent" as const, width: 1, opacity: 0.1 },
    { d: rays([900, 380]), stroke: "primary" as const, width: 1, opacity: 0.1 },
    { d: circle(330, 340, 34) + circle(900, 380, 34), stroke: "ink" as const, width: 1, opacity: 0.12 },
    { d: waves, stroke: "primary" as const, width: 1.2, opacity: 0.14 },
  ];
})();

/** 分度边框：两道线之间黑白相间 */
const graticule: OrnamentShape[] = (() => {
  let dark = "";
  for (let i = 0; i < 4; i++) {
    if (i % 2 === 0) dark += rect(-8 + i * 7.5, -8, 7.5, 4) + rect(-8, -8 + i * 7.5, 4, 7.5);
  }
  return [
    { d: "M-8,24V-8H24M-4,24V-4H24", stroke: "ink", width: 0.8 },
    { d: dark, fill: "ink" },
  ];
})();

export const voyagePack = definePack({
  id: "voyage",
  name: "大航海",
  // 2：加主题背景（ADR-068）
  version: 2,
  corner: { shapes: graticule },
  endings: {
    "voyage-compass": { label: "罗盘玫瑰", core: 7.5, shapes: compass },
  },
  markers: {
    "voyage-anchor": {
      label: "锚",
      shapes: [
        { d: circle(0, -6, 1.9) + "M0,-4V6.5M-4,-1.6H4M-6.5,1.5Q-6,7 0,7Q6,7 6.5,1.5", stroke: "primary", width: 1.4 },
        { d: "M-7.8,3.2L-6.5,1L-5,3.2ZM7.8,3.2L6.5,1L5,3.2Z", fill: "primary" },
      ],
    },
  },
  textures: {
    "voyage-chart": { label: "恒向线海图", scene: { shapes: chart } },
  },
  trackMark: {
    shapes: [
      { d: "M-8,0H8", stroke: "stage-bg", width: 6 },
      { d: "M-7,0C-7,-5 -1,-5 0,0S7,5 7,0S1,-5 0,0S-7,5 -7,0", stroke: "primary", width: 1.2 },
    ],
  },
  // 地图式选路页上玩家所在处：一艘鼓满帆的小帆船
  player: {
    vessel: {
      shapes: [
        { d: "M-22,5H22L16,14H-15Z", fill: "stage-bg", stroke: "primary", width: 1.5 },
        { d: "M-6,5V-15M8,5V-12", stroke: "primary", width: 1.3 },
        { d: "M-5,-14C4,-12 5,-3 -5,1ZM9,-11C17,-9 18,-2 9,2Z", fill: "ink" },
        { d: "M-6,-15L-13,-12.5L-6,-10.5Z", fill: "accent" },
      ],
    },
  },
  stage: voyageStage,
  // 摊开的海图：左栏菜单、贴底字幕条、横排选项，制图飘带按钮，面板是卷起的海图
  kit: { title: "menu", subtitle: "strip", choices: "row", button: "ribbon", panel: "scroll", ending: "seal" },
  note: "取 14–16 世纪航海图（波特兰海图）的绘制语言：从罗盘玫瑰放射出的恒向线、羊皮纸底色、制图飘带与黑白分度边框。罗盘玫瑰以 4 个主方位、4 个间方位与 8 个次间方位组成星形，是这一时期海图的通行画法。全屏页背景按海图画法画海岸：岸线排线、小山包符号与表示港口的小城堡，海上是卡拉克帆船。",
  sources: [
    "Tony Campbell, “Portolan Charts from the Late Thirteenth Century to 1500”, in J. B. Harley, David Woodward (eds.), The History of Cartography, Vol. 1, University of Chicago Press, 1987",
    "美国国会图书馆地理与地图部，波特兰海图藏品（Portolan Charts）",
  ],
});
