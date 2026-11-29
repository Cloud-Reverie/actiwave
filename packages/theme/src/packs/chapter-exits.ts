/**
 * 回廊分章画卷的章节出口（ADR-064 E6，设计稿「章节出口 · 各纹样包」）：画在每章画卷的卷尾，
 * 连到别章的连线都汇到这里。以造型底部中心为原点、向上展开，约 170 宽、150～170 高；
 * plaque 是写「第三章」的牌匾位置，ink 是牌匾上文字的语义色。没进过的章由渲染端置灰并加锁。
 */
import type { SceneryExit } from "../ornaments";
import { circle, rect } from "./geo";

/** 唐·宫阙：牌坊（两柱、两重檐、红底匾额） */
export const tangExit: SceneryExit = {
  shapes: [
    { d: "M-66,0H-36M36,0H66", stroke: "primary", width: 2 },
    { d: rect(-60, -118, 12, 118) + rect(48, -118, 12, 118), fill: "primary-deep", stroke: "primary", width: 1 },
    { d: "M-48,-54H48", stroke: "primary", width: 1.2 },
    { d: "M-60,-108Q0,-120 60,-108L52,-100Q0,-110 -52,-100Z", fill: "plaque-bg", stroke: "primary", width: 1.2 },
    { d: "M-82,-128Q0,-146 82,-128L72,-118Q0,-132 -72,-118Z", fill: "plaque-bg", stroke: "primary", width: 1.4 },
    { d: rect(-38, -94, 76, 30), fill: "accent", stroke: "primary-bright", width: 1.2 },
  ],
  plaque: { x: -38, y: -94, w: 76, h: 30 },
  ink: "on-accent",
};

const BOLTS: [number, number][] = [
  [0, -150], [0, -18], [-66, -84], [66, -84], [-47, -131], [47, -131], [-47, -37], [47, -37],
];

/** 蒸汽朋克：舱门（铆钉圈、转轮），牌匾在门下 */
export const steampunkExit: SceneryExit = {
  shapes: [
    { d: circle(0, -84, 72), fill: "plaque-bg", stroke: "primary", width: 3 },
    { d: circle(0, -84, 60), fill: "stage-bg", stroke: "primary-bright", width: 1.2 },
    { d: BOLTS.map(([x, y]) => circle(x, y, 3)).join(""), fill: "primary-bright" },
    { d: circle(0, -84, 26), stroke: "primary-bright", width: 5 },
    { d: "M0,-110V-58M-26,-84H26M-18,-102L18,-66M18,-102L-18,-66", stroke: "primary", width: 3 },
    { d: circle(0, -84, 8), fill: "accent", stroke: "primary-bright", width: 1.5 },
    { d: rect(-44, -16, 88, 20), fill: "plaque-bg", stroke: "primary", width: 1.2 },
  ],
  plaque: { x: -44, y: -16, w: 88, h: 20 },
  ink: "primary-bright",
};

/** 未来科技：光闸（六边形框、竖向光束、指向箭头），编号写在框下 */
export const futureExit: SceneryExit = {
  shapes: [
    { d: "M-40,-156H40L82,-84L40,-12H-40L-82,-84Z", fill: "primary", opacity: 0.08 },
    { d: "M-40,-156H40L82,-84L40,-12H-40L-82,-84Z", stroke: "primary", width: 2 },
    { d: "M-30,-140H30L62,-84L30,-28H-30L-62,-84Z", stroke: "exit", width: 1.2, opacity: 0.8 },
    { d: rect(-4, -126, 8, 84), fill: "primary", opacity: 0.9 },
    { d: rect(-20, -114, 4, 60) + rect(16, -114, 4, 60), fill: "primary", opacity: 0.5 },
    { d: "M50,-94l10,10-10,10", stroke: "accent", width: 2 },
    { d: rect(-44, -8, 88, 18), fill: "stage-bg", stroke: "primary", width: 1 },
  ],
  plaque: { x: -44, y: -8, w: 88, h: 18 },
  ink: "primary",
};
