/**
 * 古埃及的主题背景（ADR-068）：尼罗河畔的沙漠。
 * - 远景：两重沙丘、右侧三座远处的金字塔、左侧一丛棕榈、河上一只三角帆船（felucca）、几只燕子；
 *   预设底纹「睡莲饰带」在远景之后，饰带压在画面最下沿
 * - 光：左上方的太阳（光源本体）与日晕，红玉髓色；只是阳光，不画带手的日轮等宗教图像
 * - 边饰：壁画分栏的彩色方块带；四角：沿竖边的一列彩色方块、角上一朵睡莲团花
 * 不使用圣甲虫、安卡、荷鲁斯之眼等宗教符号（与纹样包一致）。
 */
import type { Glyph, OrnamentPaint, OrnamentShape, PackStage, Tile } from "../ornaments";
import { around, circle, petal, poly, rect } from "./geo";

/** 金字塔：受光面与背光面 */
function pyramid(cx: number, base: number, half: number, h: number): { lit: string; shade: string } {
  return {
    lit: poly([[cx - half, base], [cx, base - h], [cx + half, base]]),
    shade: poly([[cx, base - h], [cx + half, base], [cx + half * 0.2, base]]),
  };
}

/** 棕榈：一道微弯的干，冠上五片下垂的羽叶 */
function palm(x: number, base: number, h: number, lean: number): { trunk: string; fronds: string } {
  const top: [number, number] = [x + lean, base - h];
  const frond = (dx: number, dy: number) => `M${top[0]},${top[1]}q${dx * 0.5},${-Math.abs(dx) * 0.25 + dy} ${dx},${dy + 8}`;
  return {
    trunk: `M${x},${base}Q${x + lean * 0.2 + 6},${base - h / 2} ${top[0]},${top[1]}`,
    fronds: frond(-34, -6) + frond(-22, 4) + frond(30, -4) + frond(20, 6) + frond(4, -10),
  };
}

const pyramids = [pyramid(820, 540, 120, 150), pyramid(990, 536, 88, 110), pyramid(1100, 538, 52, 66)];
const palms = [palm(110, 586, 120, 10), palm(150, 590, 96, -8), palm(64, 592, 80, 6)];
const swallow = (x: number, y: number) => `M${x - 6},${y - 3}L${x},${y}L${x + 6},${y - 3}`;

const far: OrnamentShape[] = [
  // 两重沙丘
  { d: "M0,520C160,500 300,488 440,500S700,526 840,508S1080,486 1200,498V700H0Z", fill: "idle", opacity: 0.32 },
  { d: pyramids.map((p) => p.lit).join(""), fill: "idle", opacity: 0.6 },
  { d: pyramids.map((p) => p.shade).join(""), fill: "ink", opacity: 0.07 },
  { d: "M0,560C140,540 260,520 380,536S600,566 720,552S940,520 1060,530S1170,548 1200,544V700H0Z", fill: "idle", opacity: 0.45 },
  // 河与三角帆船
  { d: "M0,590C200,584 400,594 600,588S1000,584 1200,590", stroke: "primary", width: 1.2, opacity: 0.18 },
  { d: "M500,588H546L538,594H508Z", fill: "ink", opacity: 0.16 },
  { d: "M523,586L519,526L552,582Z", fill: "stage-bg", opacity: 0.7 },
  { d: "M523,588V524M523,586L519,526L552,582", stroke: "ink", width: 0.9, opacity: 0.16 },
  // 棕榈
  { d: palms.map((p) => p.trunk).join(""), stroke: "ink", width: 3, opacity: 0.14 },
  { d: palms.map((p) => p.fronds).join(""), stroke: "primary", width: 2.4, opacity: 0.22 },
  // 燕子
  { d: swallow(640, 230) + swallow(662, 216) + swallow(686, 236), stroke: "ink", width: 1.1, opacity: 0.15 },
];

/** 壁画分栏的彩色方块带：四色循环，下面一道细线 */
const BLOCKS: OrnamentPaint[] = ["primary", "accent", "exit", "ink-dim"];
const edge: Tile = {
  w: 32,
  h: 8,
  shapes: [
    ...BLOCKS.map((paint, i): OrnamentShape => ({ d: rect(i * 8 + 0.5, 0.5, 7, 5.5), fill: paint, opacity: 0.3 })),
    { d: "M0,7.3H32", stroke: "ink", width: 0.8, opacity: 0.2 },
  ],
};

/** 竖边上的一列方块（上边已经有边饰带，四角只补竖边），角上一朵睡莲团花 */
const column = (k: number) =>
  Array.from({ length: 12 }, (_, i) => i)
    .filter((i) => i % 4 === k)
    .map((i) => rect(0.5, 14 + i * 10, 5.5, 8.5))
    .join("");

const corner: Glyph = {
  shapes: [
    ...BLOCKS.map((paint, k): OrnamentShape => ({ d: column(k), fill: paint, opacity: 0.3 })),
    { d: "M7.3,14V134", stroke: "ink", width: 0.8, opacity: 0.2 },
    { d: around(8, (_, a) => petal(a, 3.5, 11, 3.4, [20, 22])), fill: "primary", opacity: 0.34 },
    { d: around(8, (_, a) => petal(a, 3.5, 8, 2.4, [20, 22]), 22.5), fill: "accent", opacity: 0.3 },
    { d: circle(20, 22, 3), fill: "stage-bg", stroke: "ink-dim", width: 0.8, opacity: 0.6 },
  ],
};

export const egyptStage: PackStage = {
  far: { shapes: far },
  light: { x: 300, y: 130, r: 460, paint: "accent", strength: 0.12, disc: 36 },
  edge,
  corner,
};
