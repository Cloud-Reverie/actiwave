/**
 * 回廊中层造型（播放器皮肤 B2a）：给长卷模型的节点分配造型角色、给轨道分配道路样式。
 * 纯函数，只看分支结构与几何；画成什么样由纹样包决定（runtime-react 的回廊）。
 *
 * - 节点：有选择卡（选项分出两条以上去向）或条件分支的幕、剧情线的第一幕是关键幕（建筑），其余幕是过场幕（小造型）；
 *   开始点、结局保持各自的角色。章节出口要等第三期的章节，现在没有。
 * - 道路：走过的路（路线档）与没走过的路（其余）；轨道里足够长、两端之间没有节点的直段，中间一截画成桥。
 */
import type { ChoiceEdge, ScrollModel, Track } from "./model";
import { segmentHitsRect, type Point, type Rect } from "./route";
import type { Graph } from "@actiwave/dsl";

export type SceneRole = "start" | "key" | "minor" | "ending";

/** 节点 id → 造型角色 */
export function sceneRoles(graph: Graph, choices: ChoiceEdge[] = []): Map<string, SceneRole> {
  const targets = new Map<string, Set<string>>();
  const add = (from: string, to: string) => {
    const set = targets.get(from) ?? new Set<string>();
    set.add(to);
    targets.set(from, set);
  };
  for (const e of graph.edges) add(e.from, e.to);
  for (const c of choices) add(c.from, c.to);
  const firstScenes = new Set<string>();
  for (const n of graph.nodes) if (n.kind === "start") for (const to of targets.get(n.id) ?? []) firstScenes.add(to);
  const choiceNodes = new Set(choices.map((c) => c.from));

  const roles = new Map<string, SceneRole>();
  for (const n of graph.nodes) {
    if (n.kind === "start" || n.kind === "ending") roles.set(n.id, n.kind);
    else {
      const branches = (targets.get(n.id)?.size ?? 0) >= 2;
      roles.set(n.id, choiceNodes.has(n.id) || branches || firstScenes.has(n.id) ? "key" : "minor");
    }
  }
  return roles;
}

export type RoadStyle = "walked" | "wild";

export interface Segment {
  a: Point;
  b: Point;
}

export interface Road {
  /** 对应 Track.id */
  id: string;
  style: RoadStyle;
  /** 画成桥的几段（直段中间的一截） */
  bridges: Segment[];
}

export interface RoadOptions {
  /** 直段至少多长才架桥（模型坐标），缺省 240 */
  minSpan?: number;
  /** 桥长上限，缺省 96；不超过直段的 40% */
  maxBridge?: number;
}

/** 每条轨道的道路样式与桥（主干、选择线、图边都算道路） */
export function roadsOf<S>(model: Pick<ScrollModel<S>, "tracks" | "nodes">, options: RoadOptions = {}): Road[] {
  const minSpan = options.minSpan ?? 240;
  const maxBridge = options.maxBridge ?? 96;
  const outlines = model.nodes.map((n) => n.outline);
  return model.tracks.map((t) => ({ id: t.id, style: roadStyle(t), bridges: bridgesOf(t.points, outlines, minSpan, maxBridge) }));
}

export function roadStyle(track: Pick<Track, "tier" | "orphan">): RoadStyle {
  return track.tier === "route" && !track.orphan ? "walked" : "wild";
}

function bridgesOf(points: Point[], outlines: Rect[], minSpan: number, maxBridge: number): Segment[] {
  const out: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!;
    const q = points[i]!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < minSpan) continue;
    const half = Math.min(maxBridge, len * 0.4) / 2;
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    const ux = (q.x - p.x) / len;
    const uy = (q.y - p.y) / len;
    const seg = { a: { x: mid.x - ux * half, y: mid.y - uy * half }, b: { x: mid.x + ux * half, y: mid.y + uy * half } };
    if (outlines.some((r) => segmentHitsRect(seg.a, seg.b, r, 8))) continue;
    out.push(seg);
  }
  return out;
}

/** 点缀种类：纹样包给的外接框（相对原点）与图层 */
export interface DecorKind {
  id: string;
  /** ground：落地的（树木）；sky：飘在空中的（云、飞鸟） */
  layer: "ground" | "sky";
  box: Rect;
}

export interface DecorPlacement {
  /** DecorKind.id */
  id: string;
  layer: "ground" | "sky";
  x: number;
  y: number;
}

export interface DecorOptions {
  /** 种子（作品 id）：同一作品每次打开点缀位置都一样 */
  seed: string;
  /** 上方额外留给天空点缀的高度（回廊顶上留的那一截），缺省 80 */
  headroom?: number;
  /** 网格单元边长，缺省 180；每格最多放一个 */
  cell?: number;
  /** 每格放点缀的概率，缺省 0.45 */
  density?: number;
  /** 与节点、轨道、文字保持的距离，缺省 14 */
  margin?: number;
  /** 最多放几个，缺省 24 */
  max?: number;
}

/**
 * 回廊点缀散布（播放器皮肤 B2b）：在长卷范围里按网格抖动撒点，上部一带放天空点缀、其余放地面点缀；
 * 避开节点外框（含名牌与拍点）、轨道、选项点、条件闸和选项文字，点缀之间也不重叠，所以不会挡住可点的地方。
 * 同一种子同一模型结果一样。
 */
export function scatterDecor<S>(
  model: Pick<ScrollModel<S>, "nodes" | "tracks" | "choiceDots" | "gates" | "bounds">,
  kinds: DecorKind[],
  options: DecorOptions,
): DecorPlacement[] {
  const sky = kinds.filter((k) => k.layer === "sky");
  const ground = kinds.filter((k) => k.layer === "ground");
  if (!kinds.length) return [];
  const headroom = options.headroom ?? 80;
  const cell = options.cell ?? 180;
  const density = options.density ?? 0.45;
  const margin = options.margin ?? 14;
  const max = options.max ?? 24;
  const rand = mulberry32(hashSeed(options.seed));

  const blocks: Rect[] = [
    ...model.nodes.map((n) => n.outline),
    ...model.choiceDots.map((d) => ({ x: d.x - 16, y: d.y - 16, w: 32, h: 40 })),
    ...model.gates.map((g) => ({ x: g.x - 14 - g.text.length * 7, y: g.y - 30, w: 28 + g.text.length * 14, h: 60 })),
    ...model.tracks.flatMap((t) => (t.label ? [labelRect(t.label)] : [])),
  ];
  const segments = model.tracks.flatMap((t) => t.points.slice(1).map((q, i) => [t.points[i]!, q] as const));

  const area = { x: model.bounds.x, y: model.bounds.y - headroom, w: model.bounds.w, h: model.bounds.h + headroom };
  const skyBand = area.y + Math.max(headroom + 40, area.h * 0.3);
  const out: DecorPlacement[] = [];
  const placed: Rect[] = [];
  for (let y = area.y; y < area.y + area.h; y += cell) {
    for (let x = area.x; x < area.x + area.w; x += cell) {
      // 每格固定消耗三个随机数，格子之间互不影响
      const roll = rand();
      const jx = rand();
      const jy = rand();
      if (out.length >= max || roll > density) continue;
      const pool = y < skyBand && sky.length ? sky : ground.length ? ground : sky;
      const kind = pool[Math.floor(roll / density * pool.length) % pool.length]!;
      const px = x + jx * cell;
      const py = y + jy * cell;
      const box = { x: px + kind.box.x, y: py + kind.box.y, w: kind.box.w, h: kind.box.h };
      if (box.x < area.x || box.x + box.w > area.x + area.w || box.y < area.y || box.y + box.h > area.y + area.h) continue;
      const grown = inflate(box, margin);
      if (blocks.some((r) => overlaps(grown, r))) continue;
      if (placed.some((r) => overlaps(grown, r))) continue;
      if (segments.some(([a, b]) => segmentHitsRect(a, b, box, margin))) continue;
      placed.push(box);
      out.push({ id: kind.id, layer: kind.layer, x: px, y: py });
    }
  }
  return out;
}

/** 选项文字的大致外接框（中文约 13px 一字） */
function labelRect(label: { text: string; x: number; y: number; anchor: "middle" | "start" }): Rect {
  const w = label.text.length * 13 + 12;
  return { x: label.anchor === "middle" ? label.x - w / 2 : label.x - 6, y: label.y - 16, w, h: 22 };
}

function inflate(r: Rect, m: number): Rect {
  return { x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
