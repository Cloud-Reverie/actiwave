/**
 * 未来科技的主题背景（ADR-068）：轨道下的巨型城市。
 * - 远景：右上角一颗行星的边缘、斜穿天空的一道轨道环、高低错落的塔楼（中间一座带环形平台的尖塔）、
 *   几扇琥珀色的灯窗、一条高架轨道、两架拖着光迹的飞行器；预设底纹「电路走线」平铺在远景之后
 * - 光：自上而下的一片青色天光；回廊全景位图自带天空，有位图时让给位图
 * - 边饰：HUD 刻度尺；四角：取景框角标（垫底色盖住刻度尺的端头）、几道短刻度
 * 原创造型，不对应任何影视或游戏作品（与纹样包一致）。
 */
import type { Glyph, OrnamentShape, PackStage, Tile } from "../ornaments";
import { circle, ellipse, rect } from "./geo";

/** 塔楼：[左, 宽, 顶]，底都落在 BASE */
const BASE = 620;
const TOWERS: [number, number, number][] = [
  [-10, 70, 470], [52, 44, 400], [100, 60, 500], [150, 36, 430], [196, 70, 480], [270, 40, 380], [318, 64, 450],
  [388, 50, 410], [444, 70, 470], [520, 40, 360], [660, 40, 370], [706, 66, 440], [778, 46, 400], [830, 72, 480],
  [908, 38, 390], [952, 66, 460], [1024, 44, 420], [1074, 70, 490], [1150, 60, 430],
];

/** 中间的尖塔：塔身收分、环形平台、天线 */
const spire =
  `M574,${BASE}L582,330L594,250H606L618,330L626,${BASE}Z` + ellipse([600, 300], 7, 46, 90) + "M598,250V170H602V250Z";

/** 塔顶的斜切角与几扇灯窗 */
const chamfers = TOWERS.filter((_, i) => i % 3 === 0).map(([x, w, top]) => `M${x},${top}L${x + w * 0.3},${top - 14}H${x + w}V${top}Z`).join("");
const windows = TOWERS.flatMap(([x, w, top], i) => [rect(x + w * 0.3, top + 30 + (i % 4) * 22, 4, 6), rect(x + w * 0.6, top + 74 + (i % 3) * 18, 4, 6)]).join("");

const far: OrnamentShape[] = [
  // 行星边缘与轨道环
  { d: circle(1080, -280, 520), fill: "idle", opacity: 0.3 },
  { d: "M560,-52A520,520 0 0 0 1200,186", stroke: "primary", width: 1.5, opacity: 0.22 },
  { d: ellipse([600, 250], 46, 760, 98), stroke: "primary", width: 1, opacity: 0.14 },
  // 塔楼
  { d: TOWERS.map(([x, w, top]) => rect(x, top, w, BASE - top)).join("") + chamfers + spire + rect(-10, BASE, 1220, 80), fill: "idle", opacity: 0.62 },
  { d: TOWERS.filter((_, i) => i % 2 === 0).map(([x, w, top]) => `M${x + w / 2},${top}v-24`).join(""), stroke: "idle", width: 1.2, opacity: 0.62 },
  { d: windows, fill: "accent", opacity: 0.26 },
  { d: ellipse([600, 300], 7, 46, 90), stroke: "primary", width: 1, opacity: 0.3 },
  // 高架轨道
  { d: "M0,556H1200", stroke: "primary", width: 2, opacity: 0.2 },
  { d: [80, 240, 400, 800, 960, 1120].map((x) => rect(x - 2, 556, 4, BASE - 556)).join(""), fill: "primary", opacity: 0.14 },
  // 飞行器与光迹
  { d: rect(300, 300, 14, 3) + rect(860, 236, 10, 2.4), fill: "accent", opacity: 0.32 },
  { d: "M232,302H298M806,237H858", stroke: "primary", width: 1, opacity: 0.18 },
];

/** HUD 刻度尺：一道基线，长短刻度，中间一点琥珀 */
const edge: Tile = {
  w: 40,
  h: 10,
  shapes: [
    { d: "M0,1.5H40", stroke: "primary", width: 1, opacity: 0.3 },
    { d: "M0,1.5V7M10,1.5V4.5M20,1.5V5.5M30,1.5V4.5", stroke: "primary", width: 0.8, opacity: 0.3 },
    { d: rect(19, 7.5, 2, 2), fill: "accent", opacity: 0.4 },
  ],
};

/** 屏幕角：取景框角标（底色垫底，盖住刻度尺的端头），竖边几道短刻度 */
const corner: Glyph = {
  shapes: [
    { d: rect(0, 0, 96, 12) + rect(0, 0, 12, 96), fill: "stage-bg", opacity: 0.85 },
    { d: "M4,90V4H90", stroke: "primary", width: 2, opacity: 0.45 },
    { d: "M10,40V10H40", stroke: "primary", width: 0.8, opacity: 0.3 },
    { d: rect(14, 14, 4, 4), fill: "accent", opacity: 0.5 },
    { d: "M4,104H10M4,114H8M4,124H8M4,134H8M4,144H10", stroke: "primary", width: 0.8, opacity: 0.3 },
  ],
};

export const futureStage: PackStage = {
  far: { shapes: far },
  light: { x: 600, y: -100, r: 720, paint: "primary", strength: 0.1 },
  edge,
  corner,
};
