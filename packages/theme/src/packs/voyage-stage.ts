/**
 * 大航海的主题背景（ADR-068）：海图上画出的海岸与船。
 * - 远景：按海图画法的左侧海岸（岸线排线、小山包符号、一座小城堡）、右侧一座小岛、两艘卡拉克帆船；
 *   预设底纹「恒向线海图」（两组放射的恒向线与底部浪纹）画在远景之后
 * - 光：右上方低垂的太阳（光源本体）与日晕，朱色（浅色底上不画光柱，光柱在亮底上像手电筒的光锥）
 * - 边饰：黑白相间的分度尺；四角：分度边框沿两边延伸、角上一颗八角星
 * 取 14–16 世纪海图的绘制语言，不临摹某一幅具体的海图。
 */
import type { Glyph, OrnamentShape, PackStage, Tile } from "../ornaments";
import { around, circle, poly, polar, rect, type Pt } from "./geo";

/** 卡拉克帆船：船身、两根桅、鼓起的方帆、桅顶小旗；原点在船身吃水线中点 */
function carrack(x: number, y: number, s: number): { hull: string; sails: string; rig: string; flags: string } {
  const p = (dx: number, dy: number) => `${x + dx * s},${y + dy * s}`;
  const sail = (cx: number, top: number, w: number, h: number) =>
    `M${p(cx - w / 2, top)}Q${p(cx, top - 3)} ${p(cx + w / 2, top)}Q${p(cx + w / 2 + 4, top + h / 2)} ${p(cx + w / 2, top + h)}Q${p(cx, top + h + 4)} ${p(cx - w / 2, top + h)}Q${p(cx - w / 2 + 4, top + h / 2)} ${p(cx - w / 2, top)}Z`;
  return {
    hull: `M${p(-42, -8)}Q${p(-38, 8)} ${p(-22, 10)}H${p(26, 10)}Q${p(40, 6)} ${p(46, -10)}L${p(30, -4)}H${p(-30, -4)}Z`,
    sails: sail(-12, -52, 26, 22) + sail(-12, -78, 20, 18) + sail(16, -44, 22, 20),
    rig: `M${p(-12, -4)}V${y - 96 * s}M${p(16, -4)}V${y - 66 * s}M${p(-42, -8)}L${p(-58, -22)}`,
    flags: `M${p(-12, -96)}l${10 * s},${3 * s}l${-10 * s},${3 * s}ZM${p(16, -66)}l${8 * s},${2.5 * s}l${-8 * s},${2.5 * s}Z`,
  };
}

/** 海图上的小山包符号 */
const hill = (x: number, y: number) => `M${x},${y}q10,-12 20,0`;

/** 岸线排线：沿岸一排短线（海图上表示岸边的晕线） */
const hatch = (pts: Pt[]) => pts.map(([x, y]) => `M${x},${y}l8,4`).join("");

/** 两艘船避开画面正中（那里常压着卡片与文字）：大的刚驶出左边港口，小的在右边小岛旁 */
const ships = [carrack(330, 566, 0.9), carrack(890, 560, 0.6)];

const far: OrnamentShape[] = [
  // 左侧海岸与右侧小岛
  { d: "M0,430C60,440 110,470 150,500S230,540 250,560S200,604 120,606H0Z", fill: "idle", opacity: 0.45 },
  { d: "M960,566C990,544 1050,538 1090,550S1150,568 1130,580H970Z", fill: "idle", opacity: 0.45 },
  { d: hatch([[150, 500], [178, 516], [204, 530], [230, 546], [246, 562], [236, 582], [210, 596], [976, 562], [1004, 550], [1034, 544], [1066, 546], [1100, 554]]), stroke: "ink", width: 0.9, opacity: 0.14 },
  { d: hill(30, 470) + hill(64, 496) + hill(20, 532) + hill(92, 538) + hill(40, 568) + hill(1030, 568), stroke: "ink", width: 1, opacity: 0.16 },
  // 岸上的小城堡（海图上标港口的画法）
  { d: rect(96, 520, 14, 18) + rect(112, 526, 10, 12) + "M94,520l9,-10l9,10Z", fill: "ink", opacity: 0.12 },
  // 两艘卡拉克
  { d: ships.map((s) => s.hull).join(""), fill: "ink", opacity: 0.16 },
  { d: ships.map((s) => s.sails).join(""), fill: "stage-bg", opacity: 0.75 },
  { d: ships.map((s) => s.sails + s.rig).join(""), stroke: "ink", width: 0.9, opacity: 0.18 },
  { d: ships.map((s) => s.flags).join(""), fill: "accent", opacity: 0.3 },
];

/** 分度尺：两道细线，中间黑白相间 */
const edge: Tile = {
  w: 24,
  h: 8,
  shapes: [
    { d: "M0,1H24M0,7H24", stroke: "ink", width: 0.8, opacity: 0.25 },
    { d: rect(0, 2, 12, 4), fill: "ink", opacity: 0.2 },
  ],
};

/** 八角星：主方位长、间方位短 */
const star = (c: Pt) => poly(Array.from({ length: 16 }, (_, i) => polar(i % 2 ? 2.6 : i % 4 ? 8 : 13, i * 22.5, c)));

/** 屏幕角：分度尺沿竖边接上沿那条（线与黑块对齐），角上一颗八角星 */
const corner: Glyph = {
  shapes: [
    { d: "M1,0V150M7,8V150", stroke: "ink", width: 0.8, opacity: 0.25 },
    { d: [8, 32, 56, 80, 104, 128].map((k) => rect(2, k, 4, 12)).join(""), fill: "ink", opacity: 0.2 },
    { d: star([30, 30]), fill: "primary", opacity: 0.35 },
    { d: circle(30, 30, 2.2), fill: "accent", opacity: 0.5 },
    { d: around(4, (_, a) => `M${polar(16, a + 45, [30, 30]).join(",")}L${polar(19, a + 45, [30, 30]).join(",")}`), stroke: "primary", width: 0.8, opacity: 0.3 },
  ],
};

export const voyageStage: PackStage = {
  far: { shapes: far },
  light: { x: 1010, y: 220, r: 420, paint: "accent", strength: 0.12, disc: 30 },
  edge,
  corner,
};
