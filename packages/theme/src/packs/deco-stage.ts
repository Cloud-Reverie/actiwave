/**
 * 装饰艺术的主题背景（ADR-068）：夜里的都会天际线。
 * - 远景：后排一列退台式摩天楼，中间一座最高的，楼冠是层层收进的扇形拱、顶上一根尖针；
 *   楼身竖向的金线，天上几道流线型的速度线；预设底纹「日出放射」（前排楼群与放射线）画在远景之后
 * - 光：自上而下的三道金色射灯
 * - 边饰：V 形折线带；四角：三道层层收进的角线（垫底色盖住折线带的端头）、角上一把小扇
 * - 浮动：明灭的四角星芒（也用作选择时的氛围）
 * 取 20 世纪 20–30 年代的通用母题，不照搬某一座具体建筑的楼冠。
 */
import type { Glyph, OrnamentShape, PackStage, PlayerGraphics, Tile } from "../ornaments";
import { arc, circle, line, polar } from "./geo";

/** 退台楼：底宽 w、楼高 h，向上收进 steps 次，原点为底部中心 */
function setback(cx: number, base: number, w: number, h: number, steps: number): string {
  let d = `M${cx - w / 2},${base}`;
  const stepH = h / (steps + 1);
  let half = w / 2;
  let y = base;
  const right: string[] = [];
  for (let i = 0; i <= steps; i++) {
    y -= stepH;
    d += `V${y}`;
    right.unshift(`H${cx + half}V${y + stepH}`);
    if (i < steps) {
      half *= 0.74;
      d += `H${cx - half}`;
    }
  }
  return `${d}${right.join("")}Z`;
}

const BASE = 640;

/** 中间最高的楼：四段退台，顶层 290；楼冠是三层收进的半圆拱，顶上尖针 */
const TOP = 290;
const ARCHES = [28, 22, 16].map((r, i) => ({ r, cy: TOP - i * 12 }));
const crown =
  ARCHES.map(({ r, cy }) => `M${600 - r},${cy}A${r},${r} 0 0 1 ${600 + r},${cy}V${TOP}H${600 - r}Z`).join("") + `M597,252L600,150L603,252Z`;

const far: OrnamentShape[] = [
  // 后排楼群（前排在底纹里）
  {
    d:
      setback(260, BASE, 80, 260, 2) +
      setback(600, BASE, 140, BASE - TOP, 3) +
      setback(980, BASE, 90, 280, 2) +
      setback(760, BASE, 76, 240, 2) +
      setback(130, BASE, 60, 200, 1) +
      setback(1120, BASE, 70, 220, 1) +
      crown,
    fill: "idle",
    opacity: 0.4,
  },
  // 楼冠的拱线与楼身竖向金线
  { d: ARCHES.map(({ r, cy }) => arc(r - 5, 270, 450, [600, cy])).join(""), stroke: "primary", width: 1, opacity: 0.24 },
  { d: [566, 584, 600, 616, 634].map((x) => `M${x},${BASE}V${Math.abs(x - 600) < 20 ? TOP + 10 : 380}`).join("") + "M250,640V420M270,640V420M970,640V400M990,640V400", stroke: "primary", width: 0.8, opacity: 0.14 },
  // 流线型的速度线
  { d: "M60,230H300M100,244H330M140,258H290M880,180H1140M920,194H1160M960,208H1110", stroke: "primary", width: 1, opacity: 0.14 },
];

/** V 形折线带：上沿一道金线，下面一排 V 折 */
const edge: Tile = {
  w: 20,
  h: 12,
  shapes: [
    { d: "M0,1.5H20", stroke: "primary", width: 1.2, opacity: 0.34 },
    { d: "M0,10L5,4.5L10,10L15,4.5L20,10", stroke: "primary", width: 1, opacity: 0.28 },
  ],
};

/** 屏幕角：三道层层收进的角线（垫一块底色盖住折线带的端头），角上一把小扇 */
const corner: Glyph = {
  shapes: [
    { d: "M0,0H150V14H14V150H0Z", fill: "stage-bg", opacity: 0.85 },
    { d: "M4,150V4H150", stroke: "primary", width: 1.6, opacity: 0.4 },
    { d: "M8,120V8H120", stroke: "primary", width: 1, opacity: 0.34 },
    { d: "M12,90V12H90", stroke: "primary", width: 0.7, opacity: 0.28 },
    { d: "M12,12H30A18,18 0 0 1 12,30Z", fill: "accent", opacity: 0.3 },
    { d: [98, 113, 128, 143, 158, 173].map((a) => line([polar(20, a, [12, 12]), polar(34, a, [12, 12])])).join(""), stroke: "primary", width: 1, opacity: 0.3 },
  ],
};

export const decoStage: PackStage = {
  far: { shapes: far },
  light: { x: 600, y: -80, r: 640, paint: "primary", strength: 0.1, rays: { count: 3, spread: 26, length: 900, width: 70 } },
  edge,
  corner,
};

/** 明灭的四角星芒 */
export const decoAmbient: NonNullable<PlayerGraphics["ambient"]> = {
  count: 12,
  motion: "twinkle",
  glyph: {
    shapes: [
      { d: circle(0, 0, 5), fill: "primary", opacity: 0.12 },
      { d: "M0,-6L1.2,-1.2L6,0L1.2,1.2L0,6L-1.2,1.2L-6,0L-1.2,-1.2Z", fill: "primary-bright", opacity: 0.75 },
    ],
  },
};
