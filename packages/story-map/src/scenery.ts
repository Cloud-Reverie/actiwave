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
