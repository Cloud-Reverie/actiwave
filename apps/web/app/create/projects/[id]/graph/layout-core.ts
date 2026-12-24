/**
 * 分支图画布 · 纯函数层:布局合成(算法本体在 @actiwave/story-map,ADR-065)、坐标换算、
 * DSL 文案化、localStorage 读取(迁移源)。
 * 布局事实源在服务端(c_storyboard_maps.layout,ADR-016);localStorage 只作首次迁移读取。
 */
import type { ChoiceLine, ShotSummary } from "@actiwave/api";
import type { Condition, Graph, GraphNode } from "@actiwave/dsl";
import { LAYER_GAP, layoutStory, type ChoiceEdge, type LayoutMap } from "@actiwave/story-map";
import type { Node } from "@xyflow/react";

export type { LayoutMap };
export type EdgePref = "l" | "r" | "t" | "b";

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
  if (c.not) return `非（${conditionText(c.not)}）`;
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

/** 列中心吸附(ADR-040):卡中心落在 k × LAYER_GAP 的列上,左上坐标 round 到列距即等价 */
export const snapColumn = (x: number): number => Math.round(x / LAYER_GAP) * LAYER_GAP;

/**
 * 选择线(ADR-023 派生视图):接口的 choiceLines 按分镜给出,映射到本线节点 id;
 * 同一分镜在图里多次出现时取第一个节点;不在本线的跳转忽略。问询选项标 ↺ 并带 revisit。
 */
export function choiceEdgesFrom(graph: Graph, lines: readonly ChoiceLine[]): ChoiceEdge[] {
  const nodeOfShot = new Map<string, string>();
  for (const n of graph.nodes) if (n.kind !== "start" && !nodeOfShot.has(n.shot)) nodeOfShot.set(n.shot, n.id);
  return lines.flatMap((line) => {
    const from = nodeOfShot.get(line.fromShot);
    const to = nodeOfShot.get(line.toShot);
    if (!from || !to) return [];
    // 问询选项(C5)标 ↺:跳去的那一镜播完回到选择卡,不是真正的分支
    return [{ id: `choice:${line.optionId}`, from, to, label: line.revisit ? `↺ ${line.label}` : line.label, ...(line.revisit ? { revisit: true } : {}) }];
  });
}

/**
 * 打开画布时的坐标:逐节点 服务端已存 > 本地缓存(迁移源) > 自动布局(ADR-040 起 x 也采信已存值,经吸附归整)。
 * 没有任何已存坐标的作品整张图按新算法排(ADR-065)。
 */
export function initialLayout(
  graph: Graph,
  choices: readonly ChoiceEdge[],
  prefs: Readonly<Record<string, EdgePref>>,
  stored: Readonly<LayoutMap> | undefined,
  local: Readonly<LayoutMap>,
  hops: ReadonlyArray<{ from: string; to: string }> = [],
): LayoutMap {
  const { pos } = layoutStory(graph, { choices, prefs, hops });
  return Object.fromEntries(
    Object.entries(pos).map(([nid, p]) => {
      const saved = stored?.[nid] ?? local[nid];
      return [nid, saved ? { x: snapColumn(saved.x), y: saved.y } : p];
    }),
  );
}

/**
 * 「自动布局」两档(ADR-065):
 * - rows「只整理上下」:保留每个节点当前所在的列(用户手调的列分配,ADR-040),只重排 y;
 * - all「全部重排」:列位也按剧情顺序重算,修好已经存坏的列。
 */
export type RelayoutMode = "rows" | "all";

export function relayout(
  graph: Graph,
  choices: readonly ChoiceEdge[],
  prefs: Readonly<Record<string, EdgePref>>,
  mode: RelayoutMode,
  current: Readonly<LayoutMap>,
  hops: ReadonlyArray<{ from: string; to: string }> = [],
): LayoutMap {
  const columns =
    mode === "rows"
      ? Object.fromEntries(Object.entries(current).map(([nid, p]) => [nid, snapColumn(p.x)]))
      : undefined;
  return layoutStory(graph, { choices, prefs, hops, ...(columns ? { columns } : {}) }).pos;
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

/**
 * 新加的分镜、结局自动接在哪里(ADR-094):「开始」还没有去向就接在开始后面;
 * 否则全图恰好只有一个走到头的分镜(没有连线,也没有选项跳走)时接在它后面。拿不准就不接,留给创作者连。
 */
export function openEndOf(graph: Graph, choices: ReadonlyArray<{ from: string }>): string | undefined {
  const leads = (nodeId: string) => graph.edges.some((e) => e.from === nodeId);
  const start = graph.nodes.find((n) => n.kind === "start");
  if (start && !leads(start.id)) return start.id;
  const ends = graph.nodes.filter((n) => n.kind === "shot" && !leads(n.id) && !choices.some((c) => c.from === n.id));
  return ends.length === 1 ? ends[0]!.id : undefined;
}

// ---------- 列表视图 ----------

export type SceneNode = Extract<GraphNode, { kind: "shot" | "ending" }>;

/**
 * 列表的顺序:从「开始」按连线、选项跳转和章节路线(hops,节点 id)广度优先;都连不到的节点归「未接入」。
 * 只靠选项跳到的分镜(没有连线进来)也算接入。
 */
export function sceneOrder(
  graph: Graph,
  choiceLines: ReadonlyArray<{ fromShot: string; toShot: string }> = [],
  hops: ReadonlyArray<{ from: string; to: string }> = [],
): { reached: SceneNode[]; loose: SceneNode[] } {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const start = graph.nodes.find((n) => n.kind === "start");
  const seen = new Set<string>();
  const reached: SceneNode[] = [];
  const queue = start ? [start.id] : [];
  while (queue.length) {
    const nid = queue.shift()!;
    const n = byId.get(nid);
    if (!n || seen.has(nid)) continue;
    seen.add(nid);
    if (n.kind !== "start") reached.push(n);
    for (const e of [...graph.edges, ...hops]) if (e.from === nid) queue.push(e.to);
    if (n.kind !== "shot") continue;
    for (const l of choiceLines) if (l.fromShot === n.shot) for (const m of graph.nodes) if (m.kind !== "start" && m.shot === l.toShot) queue.push(m.id);
  }
  return { reached, loose: graph.nodes.filter((n): n is SceneNode => n.kind !== "start" && !seen.has(n.id)) };
}
