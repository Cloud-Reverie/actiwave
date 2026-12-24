import { STOP_BOX, type Pos } from "./route-view";

/**
 * 章节路线图上一条线怎么走(ADR-097)。平常是一条左右拉开的曲线;跳过一列的线可能正好从别的章的卡片底下
 * 穿过去,看着像接在那张卡上,这时改从挡路的卡片上方或下方绕。
 */
export interface LinkPath {
  path: string;
  /** 线的中间,断开的按钮放这里 */
  x: number;
  y: number;
}

/** 卡片外面多让出一点;上方还要让开开启条件的小标签 */
const CLEAR = 8;
const LANE = { above: 30, below: 18, side: 14 };

type Curve = [Pos, Pos, Pos, Pos];
const curve = (a: Pos, b: Pos): Curve => {
  const pull = b.x >= a.x ? (b.x - a.x) / 2 : 6.25 * Math.sqrt(a.x - b.x);
  return [a, { x: a.x + pull, y: a.y }, { x: b.x - pull, y: b.y }, b];
};
const at = ([a, b, c, d]: Curve, t: number): Pos => {
  const u = 1 - t;
  const mix = (k: "x" | "y") => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k];
  return { x: mix("x"), y: mix("y") };
};
const hits = (c: Curve, box: Pos): boolean => {
  for (let i = 1; i < 32; i++) {
    const p = at(c, i / 32);
    if (p.x > box.x - CLEAR && p.x < box.x + STOP_BOX.w + CLEAR && p.y > box.y - CLEAR && p.y < box.y + STOP_BOX.h + CLEAR) return true;
  }
  return false;
};
const text = (c: Curve): string => `C${c.slice(1).map((p) => `${p.x},${p.y}`).join(" ")}`;

/** others 是起点、终点以外各站卡片的左上角。绕不开时照平常画 */
export function linkPath(from: Pos, to: Pos, others: readonly Pos[]): LinkPath {
  const straight = curve(from, to);
  const plain = { path: `M${from.x},${from.y} ${text(straight)}`, ...at(straight, 0.5) };
  const inWay = to.x > from.x ? others.filter((b) => hits(straight, b)) : [];
  if (!inWay.length) return plain;
  const left = Math.min(...inWay.map((b) => b.x)) - LANE.side;
  const right = Math.max(...inWay.map((b) => b.x + STOP_BOX.w)) + LANE.side;
  if (left <= from.x || right >= to.x) return plain;
  const between = others.filter((b) => b.x < right && b.x + STOP_BOX.w > left);
  const lanes = between.flatMap((b) => [b.y - LANE.above, b.y + STOP_BOX.h + LANE.below]).sort((a, b) => Math.abs(a - from.y) + Math.abs(a - to.y) - Math.abs(b - from.y) - Math.abs(b - to.y));
  for (const y of lanes) {
    const parts = [curve(from, { x: left, y }), curve({ x: left, y }, { x: right, y }), curve({ x: right, y }, to)];
    if (others.some((b) => parts.some((c) => hits(c, b)))) continue;
    return { path: `M${from.x},${from.y} ${text(parts[0]!)} L${right},${y} ${text(parts[2]!)}`, x: (left + right) / 2, y };
  }
  return plain;
}
