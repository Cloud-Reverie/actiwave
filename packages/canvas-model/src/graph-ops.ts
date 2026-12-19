/**
 * 剧情图的操作与重放(ADR-088,写法同 ops.ts、project-ops.ts):一条剧情线的图上加、删节点和连线,改连线的条件和文字,
 * 调同一起点连线的先后,把一镜设成结局或改回普通分镜。
 * - 节点按 id 认;连线按「起点 → 终点」认,同一对起止只认一条(图里已经有重复的那一对,这些操作不碰它)。
 * - 带旧值:要加的已经在了且内容一样,算已经应用;要删的已经不在了,目的已经达到;改的字段现在的值和旧值对不上就是冲突。
 * - 连线的先后有意义(同一起点的连线按顺序求条件,第一条满足的通行),加、删、调顺序都记它在同一起点的连线里排第几(从 0 数)。
 * - 逆操作:加和删对调,旧值和新值对调,小秘书的撤销和应用走同一个重放。
 * - 这里只查一个操作自己看得出的结构问题:端点在不在、自己连自己、结局往后连、连回开始、一镜在一条线上只挂一个节点、
 *   节点上还连着线就删节点。条件里的变量、开始和结局的个数这类整图规则由调用方用 validateGraph 查。
 * 全部纯函数,不改入参。落库由服务端按这里算出的结果整图写回(沿用剧情图的版本号,写之前留一条历史)。
 */
import { z } from "zod";
import { Condition, EntityId, GraphEdge, type Graph, type GraphNode } from "@actiwave/dsl";
import { cloneJson, jsonEqual, type Json } from "./json";
import type { OpOutcome, RejectRule } from "./ops";

/** 分镜和结局节点(开始节点随剧情线建好,不经操作增删) */
const NodeKind = z.enum(["shot", "ending"]);
export const PlotNode = z.object({ id: EntityId, kind: NodeKind, shot: EntityId }).strict();
export type PlotNode = z.infer<typeof PlotNode>;

const Position = z.number().int().min(0).max(1000);

export const EDGE_LABEL_MAX = 200;

/** 连线上能改的字段:条件(guard,缺省 = 恒真)和图上显示的文字(label) */
export const EDGE_FIELDS = ["guard", "label"] as const;
export type EdgeField = (typeof EDGE_FIELDS)[number];

/** 节点排在谁后面(节点列表的先后只影响存下来的样子,撤销时按它放回原处);缺省排在最后 */
const NodeAfter = EntityId.nullable().optional();

export const GraphOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("node-add"), node: PlotNode, after: NodeAfter }).strict(),
  z.object({ op: z.literal("node-remove"), node: PlotNode, after: NodeAfter }).strict(),
  z.object({ op: z.literal("node-kind"), node: EntityId, old: NodeKind, value: NodeKind }).strict(),
  z.object({ op: z.literal("edge-add"), edge: GraphEdge, at: Position }).strict(),
  z.object({ op: z.literal("edge-remove"), edge: GraphEdge, at: Position }).strict(),
  z.object({ op: z.literal("edge-set"), from: EntityId, to: EntityId, field: z.enum(EDGE_FIELDS), old: z.unknown().optional(), value: z.unknown().optional() }).strict(),
  z.object({ op: z.literal("edge-move"), from: EntityId, to: EntityId, at: Position, oldAt: Position }).strict(),
]);
export type GraphOp = z.infer<typeof GraphOp>;

function rejected(rule: RejectRule, message: string): OpOutcome {
  return { status: "rejected", rule, message };
}

const conflict = (current: unknown): OpOutcome => ({ status: "conflict", ...(current === undefined ? {} : { current: cloneJson(current) as Json }) });

/** 这一对起止的连线在整张图里的下标 */
function edgeIndexes(graph: Graph, from: string, to: string): number[] {
  const out: number[] = [];
  graph.edges.forEach((e, i) => { if (e.from === from && e.to === to) out.push(i); });
  return out;
}

/** 同一起点的连线在整张图里的下标(按先后) */
function fromIndexes(graph: Graph, from: string): number[] {
  const out: number[] = [];
  graph.edges.forEach((e, i) => { if (e.from === from) out.push(i); });
  return out;
}

/** 一个节点排在谁后面(拼删节点的操作时用) */
export function nodeAfter(graph: Graph, id: string): string | null {
  const i = graph.nodes.findIndex((n) => n.id === id);
  return i > 0 ? graph.nodes[i - 1]!.id : null;
}

/** 一条连线(按起止认)现在在同一起点的连线里排第几;没有这条或有重复时返回 undefined */
export function edgePosition(graph: Graph, from: string, to: string): number | undefined {
  const hits = edgeIndexes(graph, from, to);
  if (hits.length !== 1) return undefined;
  return fromIndexes(graph, from).indexOf(hits[0]!);
}

/** 按起止读一条连线(拼操作时取旧值用;没有或有重复时返回 undefined) */
export function readEdge(graph: Graph, from: string, to: string): GraphEdge | undefined {
  const hits = edgeIndexes(graph, from, to);
  return hits.length === 1 ? graph.edges[hits[0]!] : undefined;
}

/** 放到同一起点的连线里第 at 条的位置;超出就排在这一起点的最后一条后面;这一起点还没有连线就排在整张图最后 */
function insertEdge(edges: GraphEdge[], edge: GraphEdge, at: number): void {
  const same: number[] = [];
  edges.forEach((e, i) => { if (e.from === edge.from) same.push(i); });
  const pos = same.length === 0 ? edges.length : at < same.length ? same[at]! : same[same.length - 1]! + 1;
  edges.splice(pos, 0, edge);
}

const nodeOf = (graph: Graph, id: string): GraphNode | undefined => graph.nodes.find((n) => n.id === id);

const DUPLICATE_EDGES = "这两镜之间有不止一条连线,请在剧情图页里处理";

/** 在 draft 上就地执行;返回 null 表示改了,否则返回结局(包括「已经是这样」的 applied) */
function mutate(draft: Graph, op: GraphOp): OpOutcome | null {
  switch (op.op) {
    case "node-add": {
      const existing = nodeOf(draft, op.node.id);
      if (existing) return jsonEqual(existing, op.node) ? { status: "applied" } : rejected("duplicate-id", `节点 id「${op.node.id}」已经有了`);
      if (draft.nodes.some((n) => n.kind !== "start" && n.shot === op.node.shot)) return rejected("duplicate-id", `分镜「${op.node.shot}」已经在这条剧情线上了`);
      const at = op.after === undefined ? -1 : op.after === null ? 0 : draft.nodes.findIndex((n) => n.id === op.after) + 1;
      if (at <= 0 && op.after !== null) draft.nodes.push(cloneJson(op.node));
      else draft.nodes.splice(at, 0, cloneJson(op.node));
      return null;
    }
    case "node-remove": {
      const existing = nodeOf(draft, op.node.id);
      if (!existing) return { status: "applied" }; // 别处已经删了,目的已经达到
      if (!jsonEqual(existing, op.node)) return conflict(existing);
      if (draft.edges.some((e) => e.from === op.node.id || e.to === op.node.id)) return rejected("shape", "这一镜在剧情线上还连着别的线,要先把这些连线删掉");
      draft.nodes.splice(draft.nodes.indexOf(existing), 1);
      return null;
    }
    case "node-kind": {
      const node = nodeOf(draft, op.node);
      if (!node || node.kind === "start") return rejected("target-missing", "这个节点已经不在了");
      if (node.kind === op.value) return { status: "applied" };
      if (node.kind !== op.old) return conflict(node.kind);
      if (op.value === "ending" && draft.edges.some((e) => e.from === op.node)) return rejected("shape", "结局没有后续:要先删掉从这一镜往后的连线");
      (node as { kind: string }).kind = op.value;
      return null;
    }
    case "edge-add": {
      const { from, to } = op.edge;
      const a = nodeOf(draft, from);
      const b = nodeOf(draft, to);
      if (!a || !b) return rejected("target-missing", "连线的一端已经不在这条剧情线上了");
      if (from === to) return rejected("shape", "不能自己连自己");
      if (a.kind === "ending") return rejected("shape", "结局没有后续,不能从结局往后连");
      if (b.kind === "start") return rejected("shape", "不能连回开始");
      const hits = edgeIndexes(draft, from, to);
      if (hits.length > 1) return rejected("shape", DUPLICATE_EDGES);
      if (hits.length === 1) return jsonEqual(draft.edges[hits[0]!], op.edge) ? { status: "applied" } : rejected("duplicate-id", "这两镜之间已经有一条连线了");
      insertEdge(draft.edges, cloneJson(op.edge), op.at);
      return null;
    }
    case "edge-remove": {
      const hits = edgeIndexes(draft, op.edge.from, op.edge.to);
      if (hits.length === 0) return { status: "applied" };
      if (hits.length > 1) return rejected("shape", DUPLICATE_EDGES);
      const existing = draft.edges[hits[0]!]!;
      if (!jsonEqual(existing, op.edge)) return conflict(existing);
      draft.edges.splice(hits[0]!, 1);
      return null;
    }
    case "edge-set": {
      const hits = edgeIndexes(draft, op.from, op.to);
      if (hits.length === 0) return rejected("target-missing", "这条连线已经不在了");
      if (hits.length > 1) return rejected("shape", DUPLICATE_EDGES);
      const edge = draft.edges[hits[0]!]! as Record<string, unknown>;
      const current = edge[op.field];
      if (jsonEqual(current, op.value)) return { status: "applied" };
      if (!jsonEqual(current, op.old)) return conflict(current);
      if (op.value !== undefined) {
        const ok = op.field === "guard" ? Condition.safeParse(op.value).success : typeof op.value === "string" && op.value.length <= EDGE_LABEL_MAX;
        if (!ok) return rejected("shape", op.field === "guard" ? "条件的写法不对" : `连线文字最多 ${EDGE_LABEL_MAX} 字`);
      }
      if (op.value === undefined) delete edge[op.field];
      else edge[op.field] = cloneJson(op.value);
      return null;
    }
    case "edge-move": {
      const hits = edgeIndexes(draft, op.from, op.to);
      if (hits.length === 0) return rejected("target-missing", "要调顺序的连线已经不在了");
      if (hits.length > 1) return rejected("shape", DUPLICATE_EDGES);
      const now = fromIndexes(draft, op.from).indexOf(hits[0]!);
      if (now === op.at) return { status: "applied" };
      if (now !== op.oldAt) return conflict(now);
      const [edge] = draft.edges.splice(hits[0]!, 1);
      insertEdge(draft.edges, edge!, op.at);
      return null;
    }
  }
}

/** 执行一个操作:返回新的图(没改动时是同一个对象)和这个操作的结局 */
export function applyGraphOp(graph: Graph, op: GraphOp): { graph: Graph; outcome: OpOutcome } {
  const draft = cloneJson(graph) as Graph;
  const result = mutate(draft, op);
  if (result) return { graph, outcome: result };
  return { graph: draft, outcome: { status: "applied" } };
}

/** 在最新的图上按顺序重放一串操作:冲突和被拒绝的跳过,其余照常应用 */
export function replayGraphOps(graph: Graph, ops: readonly GraphOp[]): { graph: Graph; outcomes: OpOutcome[]; changed: boolean } {
  let current = graph;
  const outcomes: OpOutcome[] = [];
  for (const op of ops) {
    const r = applyGraphOp(current, op);
    outcomes.push(r.outcome);
    current = r.graph;
  }
  return { graph: current, outcomes, changed: current !== graph };
}

/** 逆操作:加和删对调,旧值和新值对调 */
export function invertGraphOp(op: GraphOp): GraphOp {
  switch (op.op) {
    case "node-add": return { op: "node-remove", node: op.node, ...(op.after !== undefined ? { after: op.after } : {}) };
    case "node-remove": return { op: "node-add", node: op.node, ...(op.after !== undefined ? { after: op.after } : {}) };
    case "node-kind": return { op: "node-kind", node: op.node, old: op.value, value: op.old };
    case "edge-add": return { op: "edge-remove", edge: op.edge, at: op.at };
    case "edge-remove": return { op: "edge-add", edge: op.edge, at: op.at };
    case "edge-set": {
      const inv: GraphOp = { op: "edge-set", from: op.from, to: op.to, field: op.field };
      if (op.value !== undefined) inv.old = op.value;
      if (op.old !== undefined) inv.value = op.old;
      return inv;
    }
    case "edge-move": return { op: "edge-move", from: op.from, to: op.to, at: op.oldAt, oldAt: op.at };
  }
}

/** 冲突时选「用我的」:旧值换成现在的值再发一次 */
export function keepMineGraph(op: GraphOp, c: Extract<OpOutcome, { status: "conflict" }>): GraphOp {
  switch (op.op) {
    case "node-remove": {
      const parsed = PlotNode.safeParse(c.current);
      return parsed.success ? { ...op, node: parsed.data } : op;
    }
    case "node-kind": {
      const parsed = NodeKind.safeParse(c.current);
      return parsed.success ? { ...op, old: parsed.data } : op;
    }
    case "edge-remove": {
      const parsed = GraphEdge.safeParse(c.current);
      return parsed.success ? { ...op, edge: parsed.data } : op;
    }
    case "edge-set": {
      const next: GraphOp = { op: "edge-set", from: op.from, to: op.to, field: op.field };
      if (c.current !== undefined && c.current !== null) next.old = c.current;
      if (op.value !== undefined) next.value = op.value;
      return next;
    }
    case "edge-move": return typeof c.current === "number" ? { ...op, oldAt: c.current } : op;
    default: return op;
  }
}
