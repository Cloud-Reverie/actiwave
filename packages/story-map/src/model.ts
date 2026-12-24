/**
 * 长卷模型（改造方案 §2.3）：分支图 + 坐标 → 节点矩形、正交轨道、选项点、条件闸、结局、未接入。
 * 编辑器与剧情回廊共用；纯几何、纯函数，状态（素材 / 游玩进度）由调用方通过 status 注入。
 */
import type { Condition, Graph, GraphNode } from "@actiwave/dsl";
import { conditionText, stableEdgeKeys } from "./keys";
import { reachFrom, type ReachLink } from "./reach";
import { autoLayout, LAYER_GAP, SLOT_GAP, type LayoutMap } from "./layout";
import { NORMAL, pointAt, routeOrthogonal, roundedPath, type End, type Point, type Rect, type Side } from "./route";

export type Orientation = "lr" | "tb";
/** 轨道三档：路线（开始 → 焦点）、出口（焦点的出边）、闲置 */
export type Tier = "route" | "exit" | "idle";

export interface FrameSize {
  w: number;
  h: number;
}

export interface Geometry {
  frame: FrameSize;
  focus: FrameSize;
  /** 名牌与拍点在画框下方占的高度 */
  tail: number;
  startRadius: number;
  endingRadius: number;
  /** 端口到选项点圆心的距离 */
  choiceGap: number;
  choiceRadius: number;
  /** 分支离开选项点后共用的主干长度 */
  branchRun: number;
  /** 轨道转角半径 */
  cornerRadius: number;
}

/** 编辑视图（规格 §3.2）与竖屏回廊（§8.5）的默认尺寸 */
export const GEOMETRY: Record<Orientation, Geometry> = {
  lr: { frame: { w: 160, h: 100 }, focus: { w: 184, h: 112 }, tail: 30, startRadius: 15, endingRadius: 18, choiceGap: 34, choiceRadius: 11, branchRun: 26, cornerRadius: 12 },
  tb: { frame: { w: 120, h: 74 }, focus: { w: 132, h: 82 }, tail: 28, startRadius: 12, endingRadius: 16, choiceGap: 24, choiceRadius: 10, branchRun: 22, cornerRadius: 12 },
};

/** 竖屏把已存的横向坐标转置：列距 300 → 行距 190，行距 170 → 列距 170 */
const TB_ROW = 190;
const TB_COL = 170;

/** 选择线（ADR-023 派生视图）：选择卡选项的 goto，按节点 id 给出；与图边一起经过选项点 */
export interface ChoiceEdge {
  /** 稳定 id，也是端点方位偏好的 key（编辑器里为 `choice:${optionId}`） */
  id: string;
  from: string;
  to: string;
  label: string;
  /** 问询选项（ADR-063 C5）：跳去的那一镜播完回到选择卡；布局时不参与深度（ADR-065） */
  revisit?: boolean;
}

export interface ScrollModelInput<S> {
  graph: Graph;
  choices?: ChoiceEdge[];
  /** 不画出来、但玩家会这么走的下一幕（章节路线带来的，ADR-097）：只算走得到和先后，按节点 id 给出 */
  hops?: readonly ReachLink[];
  /** 条件闸上「去过某章」写的章名 */
  chapterTitle?: (id: string) => string | undefined;
  /** 编辑器 / 发布包里的已存坐标；缺的节点按 autoLayout 补（与编辑器同一套规则，选择线参与） */
  layout?: LayoutMap;
  /** 源端出发方位偏好（ADR-023），以稳定边 key 为索引 */
  edgePrefs?: Record<string, Side>;
  /** 目标端进入方位偏好 */
  targetEdgePrefs?: Record<string, Side>;
  orientation: Orientation;
  /** 选中或当前所在的节点 id */
  focus?: string;
  /** 编辑：素材状态；玩家：游玩进度 */
  status?: (shotId: string, nodeId: string) => S;
  /**
   * 剧情回廊：玩家真实走过的连线（参数为稳定边 key 或选择线 id）。
   * 给出时路线档 = 走过的连线、路线节点 = 它们的端点，不再按开始 → 焦点的最短路推算；也没有出口档。
   */
  walked?: (key: string) => boolean;
  geometry?: Partial<Geometry>;
}

export interface ScrollNode<S> {
  id: string;
  kind: GraphNode["kind"];
  shotId?: string;
  /** 画框（开始点、结局章为外接正方形） */
  rect: Rect;
  center: Point;
  /** 画框 + 名牌 + 拍点的外框，用于避让与命中 */
  outline: Rect;
  focus: boolean;
  onRoute: boolean;
  reachable: boolean;
  status?: S;
}

export interface TrackLabel {
  text: string;
  x: number;
  y: number;
  /** middle：水平段上方居中；start：竖直段右侧左对齐（竖屏直下的分支） */
  anchor: "middle" | "start";
}

export interface Track {
  /** 稳定边 key、选择线 id；选项点主干为 `${node}:trunk` */
  id: string;
  /** guard：分支图的边（可带条件闸）；choice：选择卡选项；trunk：端口到选项点的主干 */
  kind: "guard" | "choice" | "trunk";
  from: string;
  to?: string;
  /** graph.edges 里的序号；选择线与主干为 -1 */
  edgeIndex: number;
  tier: Tier;
  points: Point[];
  path: string;
  /** 任一端走不到（未接入） */
  orphan: boolean;
  /** 选项文字：离开选项点后最长的一段水平轨道上方 */
  label?: TrackLabel;
  /** 回纹装饰位置（长距离闲置轨道，主题开启 meander 时使用） */
  meander?: Point;
}

export interface ChoiceDot {
  node: string;
  x: number;
  y: number;
  tier: Tier;
}

export interface Gate {
  edge: string;
  edgeIndex: number;
  x: number;
  y: number;
  /** 守卫文字写在闸上方；与选项文字挤在同一段时改写到下方 */
  textSide: "above" | "below";
  /** 守卫文字的中点；字多、放在闸正下方会压到起点那个节点底下时往段尾挪，缺省与闸对齐 */
  textX?: number;
  text: string;
  guard: Condition;
  tier: Tier;
}

export interface ScrollModel<S> {
  orientation: Orientation;
  geometry: Geometry;
  nodes: ScrollNode<S>[];
  tracks: Track[];
  choiceDots: ChoiceDot[];
  gates: Gate[];
  /** 结局节点 id（按坐标排序：LR 自上而下，TB 自左而右） */
  endings: string[];
  /** 从开始走不到的节点 id，由调用方决定放进「未接入区」 */
  orphans: string[];
  /** 开始 → 焦点的节点序列（多条时取最短、同长取边序靠前者） */
  route: string[];
  bounds: Rect;
}

const MEANDER_MIN = 220;

export function buildScrollModel<S = undefined>(input: ScrollModelInput<S>): ScrollModel<S> {
  const { graph, orientation, focus } = input;
  const geo: Geometry = { ...GEOMETRY[orientation], ...input.geometry };
  const keys = stableEdgeKeys(graph.edges);
  const start = graph.nodes.find((n) => n.kind === "start");
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  // 图边与选择线合成一张表：玩家两种方式都能走到下一幕
  const links: Array<{ key: string; kind: "guard" | "choice"; from: string; to: string; label?: string; guard?: Condition; edgeIndex: number }> = [
    ...graph.edges.map((e, i) => ({ key: keys[i]!, kind: "guard" as const, from: e.from, to: e.to, label: e.label, guard: e.guard, edgeIndex: i })),
    ...(input.choices ?? [])
      .filter((c) => nodeIds.has(c.from) && nodeIds.has(c.to))
      .map((c) => ({ key: c.id, kind: "choice" as const, from: c.from, to: c.to, label: c.label, edgeIndex: -1 })),
  ];

  // ---------- 可达性与路线 ----------
  const outs = new Map<string, number[]>();
  links.forEach((e, i) => outs.set(e.from, [...(outs.get(e.from) ?? []), i]));
  // 下标超出 links 的是不画出来的下一幕：走得到，但没有连线可以点亮
  const steps: ReachLink[] = [...links, ...(input.hops ?? []).filter((h) => nodeIds.has(h.from) && nodeIds.has(h.to))];
  const { reachable, via } = reachFrom(start?.id, steps);
  const routeEdges = new Set<number>();
  const route: string[] = [];
  if (focus && reachable.has(focus)) {
    let cur: string | undefined = focus;
    while (cur) {
      route.unshift(cur);
      const i = via.get(cur);
      if (i === undefined) break;
      if (i < links.length) routeEdges.add(i);
      cur = steps[i]!.from;
    }
  }
  const onRoute = new Set(route);
  if (input.walked) {
    routeEdges.clear();
    onRoute.clear();
    links.forEach((l, i) => {
      if (!input.walked!(l.key)) return;
      routeEdges.add(i);
      onRoute.add(l.from);
      onRoute.add(l.to);
    });
  }
  const tierOf = (i: number): Tier =>
    routeEdges.has(i) ? "route" : !input.walked && links[i]!.from === focus ? "exit" : "idle";

  // ---------- 坐标 ----------
  const stored = input.layout ?? {};
  const fallback = graph.nodes.some((n) => !stored[n.id]) ? autoLayout(graph, { choices: input.choices, hops: input.hops, prefs: input.edgePrefs }) : {};
  const base = (id: string) => stored[id] ?? fallback[id] ?? { x: 0, y: 0 };
  const lrFrame = GEOMETRY.lr.frame;
  const centerOf = (id: string): Point => {
    const p = base(id);
    if (orientation === "lr") return { x: p.x + lrFrame.w / 2, y: p.y + lrFrame.h / 2 };
    return { x: (p.y + lrFrame.h / 2) * (TB_COL / SLOT_GAP), y: (p.x + lrFrame.w / 2) * (TB_ROW / LAYER_GAP) };
  };
  const centers = new Map(graph.nodes.map((n) => [n.id, centerOf(n.id)]));
  if (orientation === "tb") {
    // 竖屏：结局统一落在底部一行（规格 §8.5）
    const main = graph.nodes.filter((n) => reachable.has(n.id) && n.kind !== "ending");
    const bottom = Math.max(0, ...main.map((n) => centers.get(n.id)!.y)) + TB_ROW;
    for (const n of graph.nodes) if (n.kind === "ending" && reachable.has(n.id)) centers.get(n.id)!.y = Math.max(centers.get(n.id)!.y, bottom);
  }

  const nodes: ScrollNode<S>[] = graph.nodes.map((n) => {
    const c = centers.get(n.id)!;
    const isFocus = n.id === focus;
    let rect: Rect;
    let outline: Rect;
    if (n.kind === "start") {
      const r = geo.startRadius;
      rect = outline = { x: c.x - r, y: c.y - r, w: 2 * r, h: 2 * r };
    } else if (n.kind === "ending") {
      const r = geo.endingRadius + 6; // 花瓣外沿
      rect = { x: c.x - r, y: c.y - r, w: 2 * r, h: 2 * r };
      outline = { ...rect, h: rect.h + 30 }; // 结局名称与副标
    } else {
      const size = isFocus ? geo.focus : geo.frame;
      rect = { x: c.x - size.w / 2, y: c.y - size.h / 2, w: size.w, h: size.h };
      outline = { ...rect, h: rect.h + geo.tail };
    }
    const shotId = n.kind === "start" ? undefined : n.shot;
    return {
      id: n.id,
      kind: n.kind,
      ...(shotId ? { shotId } : {}),
      rect,
      center: c,
      outline,
      focus: isFocus,
      onRoute: onRoute.has(n.id),
      reachable: reachable.has(n.id),
      ...(input.status && shotId ? { status: input.status(shotId, n.id) } : {}),
    };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));

  // ---------- 端口 ----------
  const flowOut: Side = orientation === "lr" ? "r" : "b";
  const flowIn: Side = orientation === "lr" ? "l" : "t";
  const portOf = (node: ScrollNode<S>, side: Side): End => {
    const { rect, center } = node;
    const round = node.kind !== "shot";
    const r = round ? rect.w / 2 : 0;
    switch (side) {
      case "l":
        return { x: round ? center.x - r : rect.x, y: center.y, side, rect: node.outline };
      case "r":
        return { x: round ? center.x + r : rect.x + rect.w, y: center.y, side, rect: node.outline };
      case "t":
        return { x: center.x, y: round ? center.y - r : rect.y, side, rect: node.outline };
      case "b":
        return { x: center.x, y: node.kind === "shot" ? rect.y + rect.h + geo.tail : center.y + r, side, rect: node.outline };
    }
  };

  const tracks: Track[] = [];
  const choiceDots: ChoiceDot[] = [];
  const gates: Gate[] = [];
  const rank: Record<Tier, number> = { route: 2, exit: 1, idle: 0 };

  const obstaclesFor = (a: End, b: End, skip: Set<string>): Rect[] => {
    const pad = 260;
    const x0 = Math.min(a.x, b.x) - pad;
    const x1 = Math.max(a.x, b.x) + pad;
    const y0 = Math.min(a.y, b.y) - pad;
    const y1 = Math.max(a.y, b.y) + pad;
    return nodes
      .filter((n) => !skip.has(n.id))
      .map((n) => n.outline)
      .filter((r) => r.x < x1 && r.x + r.w > x0 && r.y < y1 && r.y + r.h > y0);
  };

  for (const node of nodes) {
    const edgeIdx = outs.get(node.id) ?? [];
    if (!edgeIdx.length) continue;
    const prefOf = (i: number) => input.edgePrefs?.[links[i]!.key];
    const viaDot = edgeIdx.filter((i) => !prefOf(i) || prefOf(i) === flowOut);
    const dot = viaDot.length >= 2 ? viaDot : [];

    let dotEnd: End | undefined;
    if (dot.length) {
      const port = portOf(node, flowOut);
      const n = NORMAL[flowOut];
      const cx = port.x + n.x * geo.choiceGap;
      const cy = port.y + n.y * geo.choiceGap;
      const tier = dot.map(tierOf).reduce((a, b) => (rank[b] > rank[a] ? b : a), "idle" as Tier);
      choiceDots.push({ node: node.id, x: cx, y: cy, tier });
      const r = geo.choiceRadius;
      const dotRect = { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r };
      dotEnd = { x: cx + n.x * r, y: cy + n.y * r, side: flowOut, rect: dotRect };
      const points = [{ x: port.x, y: port.y }, { x: cx - n.x * r, y: cy - n.y * r }];
      tracks.push({
        id: `${node.id}:trunk`,
        kind: "trunk",
        from: node.id,
        edgeIndex: -1,
        tier,
        points,
        path: roundedPath(points, geo.cornerRadius),
        orphan: !node.reachable,
      });
    }

    for (const i of edgeIdx) {
      const edge = links[i]!;
      const target = byId.get(edge.to);
      if (!target) continue;
      const fromDot = dotEnd && dot.includes(i);
      const src = fromDot ? dotEnd! : portOf(node, prefOf(i) ?? flowOut);
      const dst = portOf(target, input.targetEdgePrefs?.[edge.key] ?? flowIn);
      const n = NORMAL[flowOut];
      const points = routeOrthogonal(src, dst, {
        obstacles: obstaclesFor(src, dst, new Set([node.id, target.id])),
        ...(fromDot && orientation === "lr" ? { preferX: src.x + n.x * geo.branchRun } : {}),
        ...(fromDot && orientation === "tb" ? { preferY: src.y + n.y * geo.branchRun } : {}),
        stub: fromDot ? geo.branchRun : 20,
      });
      const tier = tierOf(i);
      const track: Track = {
        id: edge.key,
        kind: edge.kind,
        from: edge.from,
        to: edge.to,
        edgeIndex: edge.edgeIndex,
        tier,
        points,
        path: roundedPath(points, geo.cornerRadius),
        orphan: !node.reachable || !target.reachable,
      };
      const longest = longestHorizontal(points);
      if (edge.label) {
        if (longest) track.label = { text: edge.label, x: longest.mid.x, y: longest.mid.y - 8, anchor: "middle" };
        else {
          const v = longestSegment(points);
          const at = pointAt(v.points, (v.length * 2) / 3);
          track.label = { text: edge.label, x: at.x + 10, y: at.y + 4, anchor: "start" };
        }
      }
      if (edge.guard) {
        const { at, textSide } = gatePosition(points, longest, Boolean(fromDot));
        // 共段时选项文字往段尾让开闸
        if (textSide === "below" && track.label?.anchor === "middle" && longest && Math.abs(track.label.y + 8 - at.y) < 0.5) {
          const dir = Math.sign(longest.mid.x - at.x) || 1;
          const w = labelWidth(edge.label!);
          const end = longest.mid.x + (dir * longest.length) / 2;
          const want = at.x + dir * (GATE_CLEAR + w / 2);
          const limit = end - dir * (w / 2 + 4);
          track.label.x = dir > 0 ? Math.max(longest.mid.x, Math.min(want, limit)) : Math.min(longest.mid.x, Math.max(want, limit));
        }
        const text = conditionText(edge.guard, input.chapterTitle);
        let textX: number | undefined;
        if (textSide === "below" && longest) {
          const dir = Math.sign(longest.mid.x - at.x) || 1;
          const start = longest.mid.x - (dir * longest.length) / 2;
          const fit = start + dir * (labelWidth(text) / 2 + 4);
          if ((fit - at.x) * dir > 0) textX = fit;
        }
        gates.push({ edge: edge.key, edgeIndex: edge.edgeIndex, x: at.x, y: at.y, textSide, ...(textX === undefined ? {} : { textX }), text, guard: edge.guard, tier });
      }
      if (tier === "idle" && !track.label && !edge.guard && longest && longest.length >= MEANDER_MIN) track.meander = longest.mid;
      tracks.push(track);
    }
  }

  const endings = nodes
    .filter((n) => n.kind === "ending")
    .sort((a, b) => (orientation === "lr" ? a.center.y - b.center.y : a.center.x - b.center.x))
    .map((n) => n.id);

  const xs = [...nodes.flatMap((n) => [n.outline.x, n.outline.x + n.outline.w]), ...tracks.flatMap((t) => t.points.map((p) => p.x))];
  const ys = [...nodes.flatMap((n) => [n.outline.y, n.outline.y + n.outline.h]), ...tracks.flatMap((t) => t.points.map((p) => p.y))];
  const bounds = xs.length
    ? { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
    : { x: 0, y: 0, w: 0, h: 0 };

  return {
    orientation,
    geometry: geo,
    nodes,
    tracks,
    choiceDots,
    gates,
    endings,
    orphans: nodes.filter((n) => !n.reachable).map((n) => n.id),
    route,
    bounds,
  };
}

const GATE_MIN_SEGMENT = 40;
/** 与选项文字共段时，闸离段首的距离（让开圆角） */
const GATE_LEAD = 20;
/** 闸的半对角线 + 间隙 */
const GATE_CLEAR = 15;

/** 估算标签宽度（12px：中日韩 1em，其余 0.58em） */
function labelWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += /[\u2e80-\uffff]/.test(ch) ? 12 : 7;
  return w;
}

/**
 * 条件闸位置：放在选项文字所在段以外、最长的一段中点；分支的前两段（伸出段与共用主干）不放，
 * 免得几个闸叠在主干上。没有合适的段时，放在文字段的 3/4 处，守卫文字改写到下方。
 */
function gatePosition(
  points: Point[],
  labelSegment: { mid: Point; length: number } | null,
  fromDot: boolean,
): { at: Point; textSide: "above" | "below" } {
  let best: { at: Point; length: number } | null = null;
  for (let k = fromDot ? 3 : 2; k < points.length - 1; k++) {
    const a = points[k - 1]!;
    const b = points[k]!;
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const isLabel = labelSegment && Math.abs(a.y - b.y) < 0.5 && Math.abs(mid.x - labelSegment.mid.x) < 0.5 && Math.abs(mid.y - labelSegment.mid.y) < 0.5;
    if (isLabel || length < GATE_MIN_SEGMENT) continue;
    if (!best || length > best.length) best = { at: mid, length };
  }
  if (best) return { at: best.at, textSide: "above" };
  if (labelSegment) {
    // 与选项文字共用一段：闸放在段首（让开转角，远离目标端口），守卫文字写到下方，选项文字往段尾让
    const half = labelSegment.length / 2;
    const seg = points.findIndex((p, k) => k > 0 && Math.abs(p.y - points[k - 1]!.y) < 0.5 && Math.abs((p.x + points[k - 1]!.x) / 2 - labelSegment.mid.x) < 0.5);
    const dir = seg > 0 ? Math.sign(points[seg]!.x - points[seg - 1]!.x) : 1;
    const offset = Math.min(GATE_LEAD, labelSegment.length * 0.3);
    return { at: { x: labelSegment.mid.x - dir * (half - offset), y: labelSegment.mid.y }, textSide: "below" };
  }
  // 只有一段竖直轨道：闸放在前 1/3，选项文字（若有）在中段右侧
  const total = points.reduce((s, p, k) => (k ? s + Math.abs(p.x - points[k - 1]!.x) + Math.abs(p.y - points[k - 1]!.y) : 0), 0);
  return { at: pointAt(points, total / 3), textSide: "above" };
}

function longestSegment(points: Point[]): { points: Point[]; length: number } {
  let best = { points: points.slice(0, 2), length: 0 };
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!;
    const b = points[k]!;
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (length > best.length) best = { points: [a, b], length };
  }
  return best;
}

/** 最长的水平段（不含两端伸出段之外的判断：取整条折线里最长者） */
function longestHorizontal(points: Point[]): { mid: Point; length: number } | null {
  let best: { mid: Point; length: number } | null = null;
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!;
    const b = points[k]!;
    if (Math.abs(a.y - b.y) > 0.5) continue;
    const length = Math.abs(b.x - a.x);
    if (!best || length > best.length) best = { mid: { x: (a.x + b.x) / 2, y: a.y }, length };
  }
  return best;
}
