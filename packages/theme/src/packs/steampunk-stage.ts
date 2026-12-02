/**
 * 蒸汽朋克的主题背景（ADR-068）：煤烟里的工业城。
 * - 远景：厂房锯齿屋顶、几根冒烟的烟囱、带格架的储气罐、钟楼、低矮的货栈，天上一艘飞艇；
 *   预设底纹「黄铜管道」（底部横管、立管、压力表、角上大齿轮）画在远景之后
 * - 光：煤烟里一轮昏黄的太阳（光源本体）；回廊全景位图自带天空，有位图时让给位图
 * - 边饰：一根带法兰的黄铜管；四角：角上四分之一个齿轮、铆钉角铁
 * 维多利亚时代的工业外形，不对应任何具体作品（与纹样包一致）。
 */
import type { Glyph, OrnamentShape, PackStage, Tile } from "../ornaments";
import { circle, ellipse, gear, line, polar, poly, rect } from "./geo";

/** 一缕烟：几团挤在一起、越飘越大的烟，连成一片往右上散开 */
const smoke = (x: number, y: number) =>
  [0, 1, 2, 3, 4, 5].map((i) => circle(x + i * 15 + i * i * 2.4, y - i * 11, 11 + i * 3.6)).join("");

/** 钟楼：塔身、四坡顶、钟面 */
const TOWER = { x: 1010, top: 360 };

const far: OrnamentShape[] = [
  // 货栈与厂房
  { d: rect(-10, 540, 180, 80) + rect(150, 560, 120, 60) + "M380,600V520L420,490V520L460,490V520L500,490V520L540,490V520L580,490V520L620,520V600Z", fill: "idle", opacity: 0.5 },
  // 烟囱（带帽口）
  { d: rect(296, 330, 22, 280) + rect(292, 322, 30, 10) + rect(342, 380, 18, 230) + rect(338, 372, 26, 10) + rect(858, 300, 24, 310) + rect(854, 292, 32, 10), fill: "idle", opacity: 0.58 },
  // 储气罐：罐身与格架
  { d: rect(690, 470, 120, 140) + ellipse([750, 470], 12, 60, 90), fill: "idle", opacity: 0.45 },
  { d: [690, 720, 750, 780, 810].map((x) => `M${x},470V610`).join("") + "M690,470L720,540L750,470L780,540L810,470M690,540L720,610L750,540L780,610L810,540", stroke: "exit", width: 1, opacity: 0.22 },
  // 钟楼
  { d: rect(TOWER.x - 30, TOWER.top, 60, 620 - TOWER.top) + poly([[TOWER.x - 38, TOWER.top], [TOWER.x, TOWER.top - 60], [TOWER.x + 38, TOWER.top]]), fill: "idle", opacity: 0.58 },
  { d: circle(TOWER.x, TOWER.top + 36, 18), fill: "stage-bg", stroke: "primary", width: 2, opacity: 0.4 },
  { d: line([[TOWER.x, TOWER.top + 36], polar(12, -30, [TOWER.x, TOWER.top + 36])]) + line([[TOWER.x, TOWER.top + 36], polar(8, 70, [TOWER.x, TOWER.top + 36])]), stroke: "primary", width: 1.4, opacity: 0.32 },
  // 右侧低矮的厂房
  { d: rect(1050, 540, 160, 80) + "M1060,540L1100,512L1140,540Z", fill: "idle", opacity: 0.5 },
  // 烟（浅色，压在暗底上）
  { d: smoke(307, 314) + smoke(870, 284) + smoke(351, 364), fill: "ink", opacity: 0.045 },
  // 飞艇：气囊、骨架线、吊舱、尾翼
  { d: ellipse([780, 180], 22, 92, 90), fill: "idle", opacity: 0.55 },
  { d: "M700,180H860M720,166Q780,158 840,166M720,194Q780,202 840,194", stroke: "exit", width: 1, opacity: 0.22 },
  { d: rect(760, 205, 40, 10) + poly([[688, 180], [668, 160], [676, 180], [668, 200]]), fill: "idle", opacity: 0.62 },
  { d: "M770,202V205M790,202V205", stroke: "idle", width: 1.2, opacity: 0.62 },
];

/** 一根黄铜管：管身、高光、管中段一对法兰与螺栓 */
const edge: Tile = {
  w: 96,
  h: 12,
  shapes: [
    { d: "M0,5.5H96", stroke: "primary-deep", width: 5, opacity: 0.32 },
    { d: "M0,4H96", stroke: "primary", width: 0.8, opacity: 0.3 },
    { d: rect(44, 0.5, 3, 10) + rect(49, 0.5, 3, 10), fill: "primary", opacity: 0.36 },
    { d: circle(48, 2.4, 0.9) + circle(48, 8.6, 0.9), fill: "primary-bright", opacity: 0.3 },
  ],
};

/** 屏幕角：四分之一个齿轮卡在角上（压住上沿黄铜管的端头），铆钉角铁沿竖边 */
const corner: Glyph = {
  shapes: [
    { d: circle(0, 0, 36), fill: "stage-bg", opacity: 0.85 },
    { d: gear(16, 34, 28), fill: "primary", opacity: 0.2 },
    { d: circle(0, 0, 13), fill: "stage-bg", opacity: 0.6 },
    { d: "M4,36V150", stroke: "primary", width: 2.2, opacity: 0.36 },
    { d: "M10,40V96", stroke: "primary-deep", width: 1, opacity: 0.45 },
    { d: [52, 76, 100, 124, 148].map((k) => circle(4, k, 1.6)).join(""), fill: "primary", opacity: 0.45 },
  ],
};

export const steampunkStage: PackStage = {
  far: { shapes: far },
  light: { x: 540, y: 170, r: 480, paint: "primary", strength: 0.12, disc: 36 },
  edge,
  corner,
};
