/**
 * 分支图画布 · 纯函数层:拓扑布局、坐标换算、DSL 文案化、localStorage 读取(迁移源)。
 * 布局事实源在服务端(c_storyboard_maps.layout,ADR-016);localStorage 只作首次迁移读取。
 */
import type { ShotSummary } from "@actiwave/api";
import type { Condition, Graph, GraphNode } from "@actiwave/dsl";
import type { Node } from "@xyflow/react";

export type LayoutMap = Record<string, { x: number; y: number }>;
export type EdgePref = "l" | "r" | "t" | "b";

export const LAYER_GAP = 300;
export const SLOT_GAP = 170;
/** 视为同列/同行的容差(卡宽 230 / 卡高约 78) */
const COL_W = 240;
const ROW_H = 90;

// v4 localStorage 布局缓存(迁移源:服务端无布局且本地有 → 自动上传)
export const layoutKeyOf = (projectId: string, storyline: string) => `actiwave.graph-layout:v4:${projectId}:${storyline}`;
export const prefKeyOf = (projectId: string, storyline: string) => `actiwave.graph-edge-pref:v1:${projectId}:${storyline}`;
/** 单线时代(ADR-028 之前)的旧 key,迁移读取用 */
export const legacyLayoutKeyOf = (projectId: string) => `actiwave.graph-layout:v4:${projectId}`;

/**
 * 稳定边 key:唯一 from→to 对无后缀;重复对按出现序加 #k。
 * 不用数组序号——ensureEdgeOrder 会重排数组,序号 key 会漂移
 * (面板丢失/出发点偏好失效);同一逻辑边在重排前后 key 恒定。
 */
export function stableEdgeKeys(edges: Array<{ from: string; to: string }>): string[] {
  const count = new Map<string, number>();
  const total = new Map<string, number>();
  for (const e of edges) {
    const pair = `${e.from}->${e.to}`;
    total.set(pair, (total.get(pair) ?? 0) + 1);
  }
  return edges.map((e) => {
    const pair = `${e.from}->${e.to}`;
    const k = count.get(pair) ?? 0;
    count.set(pair, k + 1);
    return (total.get(pair) ?? 1) > 1 ? `${pair}#${k}` : pair;
  });
}

function loadJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function loadLocalLayout(key: string): LayoutMap {
  return loadJson<LayoutMap>(key) ?? {};
}

export function loadLocalPrefs(key: string): Record<string, EdgePref> {
  return loadJson<Record<string, EdgePref>>(key) ?? {};
}

// ---------- 守卫条件 → 人类可读 ----------

const OP_SYMBOL: Record<string, string> = { eq: "=", ne: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤" };

export function conditionText(c: Condition): string {
  if (c.all) return c.all.map(conditionText).join(" 且 ");
  if (c.any) return c.any.map(conditionText).join(" 或 ");
  if (c.not) return `非(${conditionText(c.not)})`;
  const value = typeof c.value === "boolean" ? (c.value ? "真" : "假") : c.value;
  return `${c.var} ${OP_SYMBOL[c.op ?? ""] ?? c.op} ${value}`;
}

/** 递归收集守卫里引用的变量名(对照变量声明表,未声明标红) */
export function collectVars(c: Condition, acc: Set<string>) {
  if (c.all) c.all.forEach((x) => collectVars(x, acc));
  if (c.any) c.any.forEach((x) => collectVars(x, acc));
  if (c.not) collectVars(c.not, acc);
  if (c.var) acc.add(c.var);
}

export function edgeLabel(e: { label?: string; guard?: Condition }): string {
  const guard = e.guard ? conditionText(e.guard) : "";
  if (e.label && guard) return `${e.label} · ${guard}`;
  return e.label ?? guard;
}

// ---------- 布局 ----------

/** 拓扑深度(最长路径),初始布局的自左向右分层依据 */
export function computeDepth(graph: Graph): Map<string, number> {
  const depth = new Map<string, number>();
  for (let i = 0; i < graph.nodes.length; i++) {
    for (const e of graph.edges) {
      const d = (depth.get(e.from) ?? 0) + 1;
      if (d > (depth.get(e.to) ?? 0)) depth.set(e.to, d);
    }
  }
  return depth;
}

/** 屏幕坐标 → 画布坐标(读 viewport 的内联 transform;React Flow 输出 translate+scale,
 *  而非 matrix,且 translate 相对容器原点,需补容器在视口中的偏移——见 pitfalls P-26) */
export function screenToCanvas(clientX: number, clientY: number): { x: number; y: number } {
  const vp = document.querySelector(".react-flow__viewport") as HTMLElement | null;
  const m = vp?.style.transform.match(
    /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)(?:\s*scale\((-?[\d.]+)\))?/,
  );
  const box = vp?.parentElement?.getBoundingClientRect();
  const tx = (m ? Number(m[1]) : 0) + (box?.left ?? 0);
  const ty = (m ? Number(m[2]) : 0) + (box?.top ?? 0);
  const zoom = m && m[3] !== undefined ? Number(m[3]) : 1;
  return { x: (clientX - tx) / zoom, y: (clientY - ty) / zoom };
}

/** 画布视口中心(新节点落点) */
export function viewportCenter(): { x: number; y: number } {
  const vp = document.querySelector(".react-flow__viewport") as HTMLElement | null;
  const box = vp?.parentElement?.getBoundingClientRect();
  if (!box) return { x: 0, y: 0 };
  return screenToCanvas(box.left + box.width / 2, box.top + box.height / 2);
}

/**
 * 连线交互配置(ADR-023 抽象):每条边声明两端各自支持的方位与拖拽能力。
 * 判定线:出发 上/右/下 可拖,目标 仅左(固定);选择线:两端 上/下/左/右 全可拖。
 * 端点方位数 > 1 即可拖拽(拖拽 = 锚点沿允许边滑动);纯点击行为由 noEdit 决定。
 */
export interface EdgeInteraction {
  sourceSides: readonly EdgePref[];
  targetSides: readonly EdgePref[];
  /** 纯点击不开编辑面板(派生边:选择线无守卫可编) */
  noEdit?: boolean;
}

/** 判定线 / 选择线的标准交互配置(graph 页 edges 层注入 data.interaction) */
export const EDGE_INTERACTION = {
  guard: { sourceSides: ["t", "r", "b"], targetSides: ["l"] } as const satisfies EdgeInteraction,
  choice: {
    sourceSides: ["l", "t", "r", "b"],
    targetSides: ["l", "t", "r", "b"],
    noEdit: true,
  } as const satisfies EdgeInteraction,
};

/** 方位 → 连线两端 handle id(节点上的锚点命名;sl/sr/st/sb 为选择线新增的侧/上下锚) */
export const SOURCE_HANDLE: Record<EdgePref, string> = { l: "sl", r: "r", t: "t", b: "b" };
export const TARGET_HANDLE: Record<EdgePref, string> = { l: "l", r: "sr", t: "st", b: "sb" };

/**
 * 鼠标到源卡边缘的正交投影(限定允许方位集):上方带→上边、下方带→下边、
 * 卡高水平带→左右中较近的一侧(仅一侧可用则取该侧),再在边上取投影点(clamp 边长内)。
 * 拖拽时锚点沿允许边连续滑动;「最近点」方案会卡死在一条边,故按方位带选边。
 */
export function projectToEdge(
  rect: { x: number; y: number; w: number; h: number },
  m: { x: number; y: number },
  sides: readonly EdgePref[],
): { x: number; y: number; side: EdgePref } {
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  if (sides.includes("t") && m.y < rect.y) return { x: clamp(m.x, rect.x, rect.x + rect.w), y: rect.y, side: "t" };
  if (sides.includes("b") && m.y > rect.y + rect.h)
    return { x: clamp(m.x, rect.x, rect.x + rect.w), y: rect.y + rect.h, side: "b" };
  const horizontal = sides.filter((s) => s === "l" || s === "r");
  if (horizontal.length > 0) {
    const side: EdgePref =
      horizontal.length === 1 ? horizontal[0]! : m.x <= rect.x + rect.w / 2 ? "l" : "r";
    const y = clamp(m.y, rect.y, rect.y + rect.h);
    return side === "l" ? { x: rect.x, y, side } : { x: rect.x + rect.w, y, side };
  }
  // 允许集只有上下(现无此形态):按 y 落上/下边
  const side: EdgePref = m.y <= rect.y + rect.h / 2 ? "t" : "b";
  const x = clamp(m.x, rect.x, rect.x + rect.w);
  return side === "t" ? { x, y: rect.y, side } : { x, y: rect.y + rect.h, side };
}

/**
 * 纵向分配(返回的 pos.x 是拓扑深度列位,仅作缺省值——ADR-040 起用户可自由拖 x、
 * 松手吸附列中心,调用方(画布初始加载/自动布局)按「服务端/本地布局优先」采信 x)。
 * - 用户手调过出发点的边优先:上出 → 目标在父上方一格,下出 → 下方,右出 → 同排;
 * - 无偏好的边:该节点只有一个后继时按层号奇偶上下交替(主链波浪,不产生水平直边),
 *   多个后继按声明序交替上/下;
 * - 同列碰撞时向下顺延。目标是 label 与节点不相交,不追求消除全部边交叉(交给手调)。
 */
export function assignY(
  graph: Graph,
  prefs: Record<string, EdgePref>,
  edgeKeys?: string[],
): {
  pos: LayoutMap;
  depth: Map<string, number>;
} {
  const keys = edgeKeys ?? stableEdgeKeys(graph.edges);
  const depth = computeDepth(graph);
  const xOf = (id: string) => (depth.get(id) ?? 0) * LAYER_GAP;
  const placed: { x: number; y: number }[] = [];
  const collides = (x: number, y: number) =>
    placed.some((p) => Math.abs(p.x - x) < COL_W && Math.abs(p.y - y) < ROW_H);
  const resolve = (x: number, y: number) => {
    let yy = y;
    while (collides(x, yy)) yy += SLOT_GAP;
    return yy;
  };
  const place = (id: string, y: number, pos: LayoutMap) => {
    const x = xOf(id);
    const yy = resolve(x, y);
    pos[id] = { x, y: yy };
    placed.push({ x, y: yy });
  };

  const outsOf = new Map<string, number[]>();
  graph.edges.forEach((e, i) => {
    const list = outsOf.get(e.from) ?? [];
    list.push(i);
    outsOf.set(e.from, list);
  });

  const pos: LayoutMap = {};
  const root = graph.nodes.find((n) => n.kind === "start") ?? graph.nodes[0];
  if (root) {
    place(root.id, 0, pos);
  }

  const queue: string[] = root ? [root.id] : [];
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!;
    const p = pos[id]!;
    const outs = outsOf.get(id) ?? [];
    const prefEdges: { to: string; pref: EdgePref }[] = [];
    const autoEdges: { to: string }[] = [];
    for (const i of outs) {
      const to = graph.edges[i]!.to;
      const pref = prefs[keys[i]!];
      if (pref) prefEdges.push({ to, pref });
      else autoEdges.push({ to });
    }
    for (const { to, pref } of prefEdges) {
      if (pos[to]) continue;
      const dy = pref === "t" ? -SLOT_GAP : pref === "b" ? SLOT_GAP : 0;
      place(to, p.y + dy, pos);
      queue.push(to);
    }
    const n = autoEdges.length;
    for (let k = 0; k < n; k++) {
      const to = autoEdges[k]!.to;
      if (pos[to]) continue;
      // 所有子节点都相对父节点错开(不产生水平直边,label 始终落在弯线中点):
      // 单后继按层号奇偶上下交替(主链呈波浪);多后继按声明序交替上/下。
      let step: number;
      if (n === 1) {
        step = (depth.get(id) ?? 0) % 2 === 0 ? 1 : -1;
      } else {
        step = Math.ceil((k + 1) / 2) * (k % 2 === 0 ? -1 : 1);
      }
      place(to, p.y + step * SLOT_GAP, pos);
      queue.push(to);
    }
  }

  // 防御:孤立(不可达)节点按声明序排在画布下方
  let fallbackRow = 0;
  for (const n of graph.nodes) {
    if (!pos[n.id]) {
      place(n.id, 600 + fallbackRow * SLOT_GAP, pos);
      fallbackRow++;
    }
  }
  return { pos, depth };
}

// ---------- DSL → React Flow 节点 ----------

export function nodeData(
  n: GraphNode,
  shots: Map<string, ShotSummary>,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  // shot / ending 节点都引用分镜(结局同构化):卡片展示 title/intent,缺分镜给警示
  if (n.kind === "shot" || n.kind === "ending") {
    const s = shots.get(n.shot);
    return { title: s?.title ?? n.shot, intent: s?.intent ?? null, missing: !s, shotId: n.shot, ...extra };
  }
  return { ...extra };
}

/** start 节点 deletable=false:入口不可删(有且仅有一个 start 是 DSL 硬约束) */
export function toFlowNodes(
  graph: Graph,
  shots: ShotSummary[],
  layout: LayoutMap,
  extraData: Record<string, Record<string, unknown>> = {},
): Node[] {
  const intentOf = new Map(shots.map((s) => [s.id, s]));
  return graph.nodes.map((n) => ({
    id: n.id,
    type: n.kind,
    position: layout[n.id] ?? { x: 0, y: 0 },
    deletable: n.kind !== "start",
    data: nodeData(n, intentOf, extraData[n.id] ?? {}),
  }));
}

/** 前端生成节点 id(EntityId:^[a-z][a-z0-9_-]{1,63}$) */
export function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ---------- 大纲视图 ----------

type OutlineNode = Extract<GraphNode, { kind: "shot" | "ending" }>;

/**
 * 大纲的顺序:从「开始」按连线与选项跳转(选择线)广度优先;都连不到的节点归「未接入」。
 * 只靠选项跳到的分镜(没有连线进来)也算接入。
 */
export function outlineOrder(graph: Graph, choiceLines: ReadonlyArray<{ fromShot: string; toShot: string }> = []) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const start = graph.nodes.find((n) => n.kind === "start");
  const seen = new Set<string>();
  const order: GraphNode[] = [];
  const queue = start ? [start.id] : [];
  while (queue.length) {
    const nid = queue.shift()!;
    if (seen.has(nid)) continue;
    seen.add(nid);
    const n = byId.get(nid);
    if (!n) continue;
    order.push(n);
    for (const e of graph.edges) if (e.from === nid && !seen.has(e.to)) queue.push(e.to);
    if (n.kind === "shot") {
      for (const l of choiceLines) {
        if (l.fromShot !== n.shot) continue;
        for (const m of graph.nodes) if (m.kind !== "start" && m.shot === l.toShot && !seen.has(m.id)) queue.push(m.id);
      }
    }
  }
  const reached = order.filter((n): n is OutlineNode => n.kind !== "start");
  return {
    start,
    ordered: reached.filter((n) => n.kind === "shot"),
    ending: reached.filter((n) => n.kind === "ending"),
    orphan: graph.nodes.filter((n): n is OutlineNode => n.kind !== "start" && !seen.has(n.id)),
  };
}
