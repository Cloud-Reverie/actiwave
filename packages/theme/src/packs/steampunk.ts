/**
 * 蒸汽朋克：铆钉角铁、齿轮、压力表、黄铜管道。
 * 播放器（B4）：海报式主菜单、铭牌字幕条、宫格选项、铭牌按钮、铆钉画框面板、螺母角标、打字机铅字（Special Elite）；
 * 回廊里关键幕是锅炉厂房、过场幕是煤气路灯、选项点是阀门台、结局是钟楼车站（steampunk-scenery.ts）。
 */
import { definePack } from "../ornaments";
import { around, circle, dot, gear, line, ngon, poly, polar, rect } from "./geo";
import { steamAmbient, steamEndingMotif, steamRivet, steamScenery } from "./steampunk-scenery";
import { steampunkExit } from "./chapter-exits";
import { steampunkStage } from "./steampunk-stage";

const pipes = (() => {
  // 底部横管 + 两根立管与弯头 + 法兰 + 压力表 + 角落大齿轮
  const body = "M0,622H1200V640H0Z M172,470H190V622H172Z M972,500H990V622H972Z M172,470Q172,452 190,452H260V470H190Z M972,500Q972,482 990,482H1060V500H990Z";
  let flanges = "";
  for (const x of [80, 300, 520, 760, 1100]) flanges += rect(x - 4, 616, 8, 30);
  flanges += rect(166, 540, 30, 8) + rect(966, 560, 30, 8);
  return [
    { d: gear(18, 96, 84, [1110, 720]) + gear(12, 64, 55, [60, 720]), fill: "ink" as const, opacity: 0.06 },
    { d: circle(1110, 720, 40) + circle(60, 720, 26), fill: "stage-bg" as const, opacity: 0.6 },
    { d: body, fill: "primary" as const, opacity: 0.12 },
    { d: flanges, fill: "primary" as const, opacity: 0.2 },
    { d: circle(640, 600, 26), fill: "stage-bg" as const, stroke: "primary" as const, width: 3, opacity: 0.35 },
    { d: around(9, (_, a) => line([polar(20, a, [640, 600]), polar(24, a, [640, 600])]), -120) + line([[640, 600], polar(18, 40, [640, 600])]), stroke: "primary" as const, width: 2, opacity: 0.35 },
  ];
})();

export const steampunkPack = definePack({
  id: "steampunk",
  name: "蒸汽朋克",
  // 2：加主题背景（ADR-068）
  // 3：回廊关键幕与结局的窗加大，过场幕改成嵌首帧的压力表（ADR-061 补充，2026-12-02）
  version: 3,
  corner: {
    shapes: [
      { d: poly([[-7, -7], [17, -7], [17, -1.5], [-1.5, -1.5], [-1.5, 17], [-7, 17]]), fill: "primary", stroke: "stage-bg", width: 0.8 },
      { d: circle(-4.3, -4.3, 1.4) + circle(13, -4.3, 1.4) + circle(-4.3, 13, 1.4), fill: "primary-deep", stroke: "primary-bright", width: 0.5 },
    ],
  },
  crest: {
    shapes: [
      { d: gear(8, 6.2, 4.6, [0, -1]), fill: "primary", stroke: "stage-bg", width: 0.8 },
      { d: circle(0, -1, 1.7), fill: "stage-bg" },
    ],
  },
  plaques: {
    "steam-plate": {
      label: "铆钉铭牌",
      base: "plank",
      cap: {
        shapes: [
          { d: ngon(6, 5, [-4.5, 0], 30), fill: "primary", stroke: "stage-bg", width: 0.8 },
          { d: circle(-4.5, 0, 1.6), fill: "primary-deep" },
        ],
      },
    },
  },
  endings: {
    "steam-gear": {
      label: "齿轮",
      core: 10,
      shapes: [
        { d: gear(12, 23.5, 19.5), fill: "primary", stroke: "primary-deep", width: 0.8 },
        { d: circle(0, 0, 15.5), fill: "frame-mat", stroke: "primary-deep", width: 1 },
        { d: around(6, (_, a) => dot(12.8, a + 30, 1.6)), fill: "primary", stroke: "primary-deep", width: 0.5 },
      ],
    },
  },
  markers: {
    "steam-gauge": {
      label: "压力表",
      shapes: [
        { d: circle(0, 0, 7.5), fill: "frame-mat", stroke: "primary", width: 1.4 },
        { d: around(7, (_, a) => line([polar(5, a), polar(6.6, a)]), -135), stroke: "primary", width: 0.8 },
        { d: line([[0, 0], polar(5.4, 40)]), stroke: "accent", width: 1.3 },
        { d: circle(0, 0, 1.2), fill: "primary" },
      ],
    },
  },
  textures: {
    "steam-pipes": { label: "黄铜管道", scene: { shapes: pipes } },
  },
  trackMark: {
    shapes: [
      { d: rect(-6, -4.5, 12, 9), fill: "primary", stroke: "stage-bg", width: 0.8 },
      { d: "M-3,-4.5V4.5M3,-4.5V4.5", stroke: "primary-deep", width: 0.8 },
    ],
  },
  badges: { "steam-rivet": { label: "螺母", ...steamRivet } },
  playerFont: "special-elite",
  player: {
    scenery: { ...steamScenery, exit: steampunkExit },
    backdrop: { landscape: "backdrop/landscape.webp", portrait: "backdrop/portrait.webp" },
    endingMotif: steamEndingMotif,
    ambient: steamAmbient,
  },
  stage: steampunkStage,
  kit: { title: "poster", subtitle: "strip", choices: "grid", button: "steam-plate", panel: "frame", badge: "steam-rivet", ending: "seal", controls: "strip" },
  note: "蒸汽朋克是科幻的一个类型，1987 年由作家 K. W. Jeter 命名，想象蒸汽动力时代延续下去的技术美学：黄铜与铜绿、铆钉钢板、齿轮、管道与压力表。这里的纹样取自维多利亚时代锅炉与机械的外观，不对应任何具体作品。",
  sources: [
    "Jeff VanderMeer, S. J. Chambers, The Steampunk Bible, Abrams Image, 2011",
    "K. W. Jeter 1987 年致《Locus》杂志的信（steampunk 一词的出处）",
  ],
});
