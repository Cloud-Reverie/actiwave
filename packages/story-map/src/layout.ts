/**
 * 分支图布局（编辑器画布与剧情回廊兜底共用，ADR-065）：列 = 剧情进度，行 = 分支。
 * 判定线（图边）与选择线（选择卡选项的跳转）一起算深度和上下位置；
 * 问询选项（revisit）的回跳线与会成环的线不参与深度。纯函数，对有环的图也必然结束。
 */
import type { Graph } from "@actiwave/dsl";
import { stableEdgeKeys } from "./keys";
import type { Side } from "./route";

/** 已存坐标：节点默认画框左上角（编辑器与发布包共用，ADR-016） */
export type LayoutMap = Record<string, { x: number; y: number }>;

/** 列距、行距（ADR-040 吸附列中心：卡中心落在 k × LAYER_GAP 的列上） */
export const LAYER_GAP = 300;
export const SLOT_GAP = 170;
/** 视为同列 / 同行的容差（卡宽 230 / 卡高约 78，长卷画框 160 × 100） */
const COL_W = 240;
const ROW_H = 90;
/** 走不到的节点与主图之间空出的行数 */
const ORPHAN_GAP_ROWS = 2;

/** 选择线的布局所需部分（与长卷模型的 ChoiceEdge 同形） */
export interface LayoutChoice {
  /** 稳定 id，也是端点方位偏好的 key（`choice:${optionId}`） */
  id: string;
  from: string;
  to: string;
  label?: string;
  /** 问询选项（ADR-063 C5）：播完跳去的那一镜回到同一张选择卡，不算前进 */
  revisit?: boolean;
}

export interface LayoutOptions {
  choices?: readonly LayoutChoice[];
  /** 不画出来、但玩家会这么走的下一幕（章节路线带来的，ADR-095） */
  hops?: ReadonlyArray<{ from: string; to: string }>;
  /** 源端出发方位偏好（ADR-023），以稳定边 key 或选择线 id 为索引：上出 → 上一行，下出 → 下一行，左右 → 同一行 */
  prefs?: Readonly<Record<string, Side>>;
  /** 给定列位（「只整理上下」：保留用户手调的 x，只重排 y）；缺省按深度分列 */
  columns?: Readonly<Record<string, number>>;
  /** 排在主图最右一列之后的节点（剧情回廊分章画卷的卷尾出口）；结局不在此列，留在自己的列 */
  tail?: readonly string[];
}

export interface StoryLayout {
  pos: LayoutMap;
  /** 列号：主图为从开始出发的最长路径；走不到的节点在自己那一片里从 0 数 */
  depth: Map<string, number>;
  /** 从开始走不到的节点（图边、选择线、问询线都算上也到不了） */
  orphans: Set<string>;
}

interface Link {
  key: string;
  from: string;
  to: string;
  /** 没有文字也没有条件的判定线：单后继时走直线 */
  plain: boolean;
  revisit: boolean;
}

/** 选择线在前（与检查器「出口与选项」同序），判定线在后；端点不在图里的、自环的忽略 */
function linksOf(graph: Graph, choices: readonly LayoutChoice[], hops: ReadonlyArray<{ from: string; to: string }> = []): Link[] {
  const ids = new Set(graph.nodes.map((n) => n.id));
  const keys = stableEdgeKeys(graph.edges);
  const out: Link[] = [];
  for (const c of choices) {
    if (ids.has(c.from) && ids.has(c.to) && c.from !== c.to) out.push({ key: c.id, from: c.from, to: c.to, plain: false, revisit: Boolean(c.revisit) });
  }
  graph.edges.forEach((e, i) => {
    if (ids.has(e.from) && ids.has(e.to) && e.from !== e.to) out.push({ key: keys[i]!, from: e.from, to: e.to, plain: !e.label && !e.guard, revisit: false });
  });
  for (const h of hops) if (ids.has(h.from) && ids.has(h.to) && h.from !== h.to) out.push({ key: `hop:${h.from}>${h.to}`, from: h.from, to: h.to, plain: true, revisit: false });
  return out;
}

/**
 * 分三轮深度优先，挑出参与布局的「前进」连线（必无环）：
 * 1. 从开始只走图边与普通选择线；
 * 2. 只能经问询线到达的小支，从发问那一镜接出去；
 * 3. 走不到的节点，按声明序各自成片。
 * 指回祖先的线（成环）、回到更早一轮的线、非树边的问询线都不算前进。
 */
function forwardLinks(graph: Graph, links: Link[]) {
  const outs = new Map<string, Link[]>();
  for (const l of links) outs.set(l.from, [...(outs.get(l.from) ?? []), l]);
  for (const list of outs.values()) list.sort((a, b) => Number(a.revisit) - Number(b.revisit));

  const color = new Map<string, 1 | 2>(); // 1 = 在栈上，2 = 已走完
  const round = new Map<string, number>();
  const order: string[] = [];
  const kept: Link[] = [];
  const dfs = (root: string, r: number, viaRevisit: boolean) => {
    color.set(root, 1);
    round.set(root, r);
    order.push(root);
    const stack: Array<{ id: string; i: number }> = [{ id: root, i: 0 }];
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const list = outs.get(top.id) ?? [];
      if (top.i >= list.length) {
        color.set(top.id, 2);
        stack.pop();
        continue;
      }
      const l = list[top.i++]!;
      if (l.revisit && !viaRevisit) continue;
      const c = color.get(l.to);
      if (c === undefined) {
        kept.push(l);
        color.set(l.to, 1);
        round.set(l.to, r);
        order.push(l.to);
        stack.push({ id: l.to, i: 0 });
      } else if (c === 2 && round.get(l.to)! === r && !l.revisit) {
        kept.push(l); // 前向边 / 横跨边
      }
    }
  };

  const start = graph.nodes.find((n) => n.kind === "start") ?? graph.nodes[0];
  if (start) dfs(start.id, 1, false);
  for (const l of links) {
    if (!l.revisit || color.has(l.to) || round.get(l.from) !== 1) continue;
    kept.push(l);
    dfs(l.to, 2, true);
  }
  const orphans = new Set<string>();
  for (const n of graph.nodes) {
    if (color.has(n.id)) continue;
    const before = order.length;
    dfs(n.id, 3, true);
    for (const id of order.slice(before)) orphans.add(id);
  }
  return { kept, order, orphans };
}

/**
 * 最长路径分层（拓扑序）；kept 无环，所有节点都会被处理。
 * depth：从入口走到这里的最长步数（列号）；reach：从这里往后还能走的最长步数（分叉时认主干）。
 */
function longestPath(graph: Graph, kept: Link[]) {
  const depth = new Map(graph.nodes.map((n) => [n.id, 0]));
  const reach = new Map(graph.nodes.map((n) => [n.id, 0]));
  const indeg = new Map(graph.nodes.map((n) => [n.id, 0]));
  const succ = new Map<string, string[]>();
  for (const l of kept) {
    indeg.set(l.to, indeg.get(l.to)! + 1);
    succ.set(l.from, [...(succ.get(l.from) ?? []), l.to]);
  }
  const queue = graph.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  for (let h = 0; h < queue.length; h++) {
    const id = queue[h]!;
    for (const to of succ.get(id) ?? []) {
      depth.set(to, Math.max(depth.get(to)!, depth.get(id)! + 1));
      const left = indeg.get(to)! - 1;
      indeg.set(to, left);
      if (left === 0) queue.push(to);
    }
  }
  for (let h = queue.length - 1; h >= 0; h--) {
    const id = queue[h]!;
    for (const to of succ.get(id) ?? []) reach.set(id, Math.max(reach.get(id)!, reach.get(to)! + 1));
  }
  return { depth, reach };
}

/** 拓扑深度（最长路径）：选择线参与，问询线与成环的线不参与；剧情回廊的「第几幕」也用它 */
export function computeDepth(graph: Graph, choices: readonly LayoutChoice[] = []): Map<string, number> {
  return longestPath(graph, forwardLinks(graph, linksOf(graph, choices)).kept).depth;
}

/** 第 k 个分支相对父节点的行偏移：偶数个上下对称、不留直线；奇数个中间那支走直线 */
function spread(n: number, k: number): number {
  if (n % 2 === 1) return k - (n - 1) / 2;
  const half = n / 2;
  return k < half ? k - half : k - half + 1;
}

/** 有主干的分叉里，第 k 个旁支（不含主干）的行偏移：先下后上交替挂在主干两旁 */
function hang(k: number): number {
  return k % 2 === 0 ? k / 2 + 1 : -(k + 1) / 2;
}

/** 汇合点回到各父节点行位的中位数；两个中间值的平均落在半行时取靠近第 0 行（开始所在行）的一侧 */
function medianRow(rows: number[]): number {
  const s = [...rows].sort((a, b) => a - b);
  const mid = s.length >> 1;
  if (s.length % 2 === 1) return s[mid]!;
  return Math.trunc((s[mid - 1]! + s[mid]!) / 2);
}

/**
 * 整张图的布局。
 * - 列：深度 × LAYER_GAP；给了 columns 时用给定列位（只整理上下）。
 * - 行（单位 SLOT_GAP，开始在第 0 行），按深度从左到右逐个放：
 *   - 只有一个父节点：用户手调过出发点的线优先（上出 → 上一行，下出 → 下一行，左右 → 同行）；
 *     其余后继只有一个、且连线没有文字也没有条件 → 同行（直线）；
 *     只有一个但带文字或条件 → 按父节点列号奇偶上下错开（文字落在弯折处）；
 *     多个后继、其中一支往后走得最远（唯一最长；一样远且各支不再汇合时比后面的节点数）→ 这支是主干，走直线；
 *     其余旁支（如一两拍的坏结局）按出口顺序先下后上交替挂在两旁，主线不随分叉逐级上移；
 *     多个后继、分不出主干（会汇合的对称分支、末尾的几个结局）→ 按出口顺序上下对称展开（spread）。
 *   - 多个父节点（汇合点）：各父节点行位的中位数。
 *   - 同列同行已有节点时就近找空行：下、上、下二、上二……
 * - 走不到的节点同样排成一片，整片放在主图下方。
 */
export function layoutStory(graph: Graph, options: LayoutOptions = {}): StoryLayout {
  const links = linksOf(graph, options.choices ?? [], options.hops);
  const { kept, order, orphans } = forwardLinks(graph, links);
  const { depth, reach } = longestPath(graph, kept);
  const tail =new Set((options.tail ?? []).filter((id) => depth.has(id) && !orphans.has(id)));
  if (tail.size) {
    const last = Math.max(0, ...graph.nodes.filter((n) => !tail.has(n.id) && !orphans.has(n.id)).map((n) => depth.get(n.id)!));
    for (const id of tail) depth.set(id, last + 1);
  }
  const prefs = options.prefs ?? {};
  const xOf = (id: string) => options.columns?.[id] ?? depth.get(id)! * LAYER_GAP;

  const outs = new Map<string, Link[]>();
  const parents = new Map<string, Set<string>>();
  for (const l of kept) {
    outs.set(l.from, [...(outs.get(l.from) ?? []), l]);
    parents.set(l.to, (parents.get(l.to) ?? new Set()).add(l.from));
  }
  /** 父节点 p 给子节点 to 的行偏移 */
  const offset = (p: string, to: string): number => {
    const list = outs.get(p) ?? [];
    const pref = list.find((l) => l.to === to && prefs[l.key])?.key;
    if (pref) return prefs[pref] === "t" ? -1 : prefs[pref] === "b" ? 1 : 0;
    // 只经问询线接出去的小支挂在发问那一镜下方，不占分叉名额（主线照样走直线）
    if (list.filter((l) => l.to === to).every((l) => l.revisit)) return 1;
    const auto = [...new Set(list.filter((l) => !l.revisit && !list.some((m) => m.to === l.to && prefs[m.key])).map((l) => l.to))];
    if (auto.length === 1) {
      if (list.filter((l) => l.to === to).every((l) => l.plain)) return 0;
      return depth.get(p)! % 2 === 0 ? 1 : -1;
    }
    const far = Math.max(...auto.map((t) => reach.get(t)!));
    let trunk = auto.filter((t) => reach.get(t) === far);
    if (trunk.length > 1 && apart(trunk)) {
      const big = Math.max(...trunk.map((t) => after(t).size));
      trunk = trunk.filter((t) => after(t).size === big);
    }
    if (trunk.length === 1) return to === trunk[0] ? 0 : hang(auto.filter((t) => t !== trunk[0]).indexOf(to));
    return spread(auto.length, auto.indexOf(to));
  };
  /** 从这里往后能走到的节点（含自己） */
  const afters = new Map<string, Set<string>>();
  const after = (id: string): Set<string> => {
    let seen = afters.get(id);
    if (!seen) {
      seen = new Set([id]);
      const stack = [id];
      while (stack.length) {
        for (const l of outs.get(stack.pop()!) ?? []) {
          if (!seen.has(l.to)) {
            seen.add(l.to);
            stack.push(l.to);
          }
        }
      }
      afters.set(id, seen);
    }
    return seen;
  };
  /**
   * 几支走得一样远、且彼此不再汇合（如末尾一个险关：主线只剩一镜加真结局，坏结局小支也是一两拍）时，
   * 后面节点多的那支是主干；会汇合的分支是并列的选项，照旧对称展开。
   */
  const apart = (ids: string[]): boolean =>
    ids.every((a, i) => ids.slice(i + 1).every((b) => [...after(a)].every((n) => !after(b).has(n))));

  const rank = new Map(order.map((id, i) => [id, i]));
  const sorted = [...graph.nodes.map((n) => n.id)].sort(
    (a, b) => Number(orphans.has(a)) - Number(orphans.has(b)) || depth.get(a)! - depth.get(b)! || rank.get(a)! - rank.get(b)!,
  );

  const row = new Map<string, number>();
  let occupied = new Map<number, Array<{ x: number; row: number }>>();
  const taken = (x: number, r: number) => {
    const c = Math.round(x / LAYER_GAP);
    for (const k of [c - 1, c, c + 1]) {
      for (const p of occupied.get(k) ?? []) if (Math.abs(p.x - x) < COL_W && Math.abs(p.row - r) * SLOT_GAP < ROW_H) return true;
    }
    return false;
  };
  let orphanBase: number | null = null;
  for (const id of sorted) {
    if (orphans.has(id) && orphanBase === null) {
      // 走不到的一片从主图最下一行之下起排，单独避让（整片最后再平移）
      orphanBase = Math.max(0, ...[...row.values()]) + ORPHAN_GAP_ROWS;
      occupied = new Map();
    }
    const ps = [...(parents.get(id) ?? [])].filter((p) => row.has(p));
    const want = ps.length === 0 ? (orphanBase ?? 0) : ps.length === 1 ? row.get(ps[0]!)! + offset(ps[0]!, id) : medianRow(ps.map((p) => row.get(p)!));
    const x = xOf(id);
    let r = want;
    for (let k = 1; taken(x, r); k++) r = want + (k % 2 === 1 ? (k + 1) / 2 : -k / 2);
    row.set(id, r);
    const c = Math.round(x / LAYER_GAP);
    occupied.set(c, [...(occupied.get(c) ?? []), { x, row: r }]);
  }

  // 走不到的一片若有分支向上展开，整体下移到主图下方
  const orphanRows = [...orphans].map((id) => row.get(id)!);
  const lift = orphanRows.length ? Math.max(0, orphanBase! - Math.min(...orphanRows)) : 0;
  const pos: LayoutMap = {};
  for (const n of graph.nodes) pos[n.id] = { x: xOf(n.id), y: (row.get(n.id)! + (orphans.has(n.id) ? lift : 0)) * SLOT_GAP };
  return { pos, depth, orphans };
}

/** 缺少已存坐标时的自动布局（剧情回廊兜底），与编辑器同一套规则 */
export function autoLayout(graph: Graph, options: LayoutOptions = {}): LayoutMap {
  return layoutStory(graph, options).pos;
}
