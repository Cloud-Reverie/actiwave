/**
 * 路径表(整改计划 3.1;算法按 ADR-097 重写):用引擎本身把每种选法都走到,给出「走法 → 选法数、变量终值、结局」,
 * 并统计覆盖情况:走不到的结局、没走过的连线、条件从来不成立的选项和章节。
 *
 * 只驱动 transition,不复制路由规则,结果与玩家实际游玩一致。纯函数,前端放在 Web Worker 里跑。
 * - 合并状态:位置相同、后面还会读到的变量也相同的,往后的走向完全一样,只算一次;选法数在合并后的图上相乘得到。
 *   《海底两万里》第 21 版 37,908 种选法只有 53 个这样的状态。
 * - 一行 = 玩家看到的画面顺序相同的全部选法:有章节路线的线按去过的章排,其余按走过的分镜排。
 * - 走回已经经过的状态判为绕圈,这条走法到此为止(图里的回边)。
 * - 问询选项(ADR-063 C5)不逐一排列组合:每张问询卡只分两种走法——不问直接离开,或按卡上顺序全部问一遍再离开;
 *   全部问完变量与没问时一样(问询不影响去向),第二种就不再记,避免同一结局重复计数。
 */
import { varKeyOf, visitKeyOf, type Condition, type VarEffect, type VarValue } from "@actiwave/dsl";
import {
  applyVarEffects,
  askedKey,
  askedOf,
  evalCondition,
  leavesByRoute,
  newGame,
  nodeOfShot,
  optionOpen,
  pickEdge,
  playGraph,
  routeView,
  transition,
  visitedChapters,
  type EngineState,
  type PlayBundle,
  type PlayStoryline,
} from "./engine";

export interface PathChoice {
  kind: "storyline" | "option" | "chapter";
  storylineId: string;
  /** 选项所在分镜与选择卡(kind=option) */
  shot?: string;
  cardId?: string;
  optionId?: string;
  /** 选路页上挑的章(kind=chapter) */
  chapter?: string;
  label: string;
  /** 问询选项(问完回到同一张卡) */
  revisit?: true;
}

/**
 * 一条选法的去向:ending 到达结局;dead_end 停在没有出路的分镜(没有可走的连线,或一章都去不了);
 * stuck 选择卡上所有选项都被条件锁住;loop 走回了经过的地方,后面会用到的变量也都一样;
 * error 内容有误,引擎无法推进。
 */
export const PATH_OUTCOMES = ["ending", "dead_end", "stuck", "loop", "error"] as const;
export type PathOutcome = (typeof PATH_OUTCOMES)[number];

/** 一个变量可能的值:数字给范围,其他给取值 */
export interface VarSpan {
  values: VarValue[];
  /** 数字取值太多时只留范围 */
  min?: number;
  max?: number;
}

export interface PathEnd {
  outcome: PathOutcome;
  /** 结束的分镜(结局、死胡同、卡住或绕圈处) */
  shot?: string;
  ways: number;
  error?: string;
}

/** 一种具体的选法 */
export interface PathSample {
  choices: PathChoice[];
  vars: Record<string, VarValue>;
  outcome: PathOutcome;
  shot?: string;
}

/** 画面顺序相同的全部选法 */
export interface PathRow {
  storylineId?: string;
  /** steps 是章节 id 还是分镜 id */
  by: "chapter" | "shot";
  steps: string[];
  /** 选法数 */
  ways: number;
  ends: PathEnd[];
  vars: Record<string, VarSpan>;
  /** 具体选法,最多 maxSamples 种 */
  samples: PathSample[];
  /** 这样走会错过的章(有章节路线的线) */
  missed: string[];
}

export interface EndingCoverage {
  storylineId: string;
  shot: string;
  title?: string;
  /** 走到这个结局的选法数 */
  reached: number;
}

export interface EdgeCoverage {
  storylineId: string;
  /** 在线图 edges 数组中的下标(连线没有 id) */
  index: number;
  from: string;
  to: string;
  fromShot?: string;
  toShot?: string;
  label?: string;
  guarded: boolean;
  /** 本章结束那一幕接到下一章的连线:打开章节路线后,下一章去哪由路线定,这条线不走 */
  byRoute?: true;
  /** 有几种走法走过这条连线(只算到这里为止的选择) */
  taken: number;
}

/** 线图上每个分镜 / 结局节点被走到的次数(只算到这里为止的选择);0 即任何选法都到不了 */
export interface NodeCoverage {
  storylineId: string;
  nodeId: string;
  shot: string;
  kind: "shot" | "ending";
  visits: number;
}

export interface OptionCoverage {
  shot: string;
  cardId: string;
  optionId: string;
  label: string;
  conditional: boolean;
  /** 选择卡弹出的次数 */
  shown: number;
  /** 其中这个选项可选的次数 */
  open: number;
}

/** 选了一个选项以后还能走到哪些结局(关键选择候选用) */
export interface OptionReach {
  storylineId: string;
  shot: string;
  cardId: string;
  optionId: string;
  label: string;
  endings: string[];
}

/** 章节路线上一站的覆盖:前面的章走够以后,轮到它几次、条件到了几次 */
export interface StopCoverage {
  storylineId: string;
  chapter: string;
  conditional: boolean;
  /** 前面的章走够、只差条件的次数 */
  ready: number;
  /** 其中能去的次数 */
  open: number;
  /** 去过的次数 */
  entered: number;
  /** 轮到它时,开启条件用到的变量可能是多少 */
  vars: Record<string, VarSpan>;
  /** 不去这一章会少什么;没算完时没有 */
  loss?: StopLoss;
}

/** 不去一章,后面会少什么:每种选法都算过,只有去过它才会有的 */
export interface StopLoss {
  /** 谁都会经过这里:不来就走不到任何结局 */
  must?: true;
  /** 去不了的章 */
  chapters: string[];
  /** 一直打不开的选项;hidden = 玩家连看都看不到 */
  options: Array<{ shot: string; cardId: string; optionId: string; label: string; hidden?: true }>;
  /** 走不到的剧情:从 from 那一幕分出去的几幕 */
  scenes: Array<{ from?: string; shots: string[] }>;
  /** 走不到的结局 */
  endings: string[];
  /** 这一章会改、别的章会用到的变量 */
  helps: string[];
}

/** 一章走完却一章都去不了:停在 chapter 之后,那几处(locked)的条件都没到 */
export interface RouteStall {
  storylineId: string;
  chapter?: string;
  locked: string[];
  vars: Record<string, VarSpan>;
}

export interface PathReport {
  rows: PathRow[];
  /** 还有没列出来的走法 */
  moreRows: boolean;
  /** 全部选法数 */
  ways: number;
  outcomes: Record<PathOutcome, number>;
  /** 状态太多没有算完;覆盖统计不完整 */
  truncated: boolean;
  /** 合并后的状态数 */
  states: number;
  endings: EndingCoverage[];
  edges: EdgeCoverage[];
  nodes: NodeCoverage[];
  options: OptionCoverage[];
  optionReach: OptionReach[];
  stops: StopCoverage[];
  stalls: RouteStall[];
}

export interface PathOptions {
  /** 最多列几行,缺省 400 */
  maxRows?: number;
  /** 每行最多列几种具体选法,缺省 24 */
  maxSamples?: number;
  /** 最多展开几个状态,缺省 20000 */
  maxStates?: number;
}

// ---------- 后面还会读到哪些变量 ----------

/** 一个条件读到的变量,连同「去过某章」在变量表里的那一项 */
export function readVars(cond: Condition | undefined, into: Set<string>): void {
  if (!cond) return;
  for (const c of cond.all ?? []) readVars(c, into);
  for (const c of cond.any ?? []) readVars(c, into);
  if (cond.not) readVars(cond.not, into);
  if (cond.var !== undefined) into.add(varKeyOf(cond.entity, cond.var));
  if (cond.visited !== undefined) into.add(visitKeyOf(cond.visited));
}

/** 每一幕往后(不经过选路页)会读到的变量;endsTo 是会走到「本章结束」的幕 */
function liveness(bundle: PlayBundle, line: PlayStoryline): { reads: Map<string, Set<string>>; ends: Set<string> } {
  const shotOfNode = new Map(line.graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [[n.id, n.shot] as const])));
  const next = new Map<string, Set<string>>();
  const reads = new Map<string, Set<string>>();
  const ends = new Set<string>();
  for (const n of line.graph.nodes) {
    if (n.kind === "start") continue;
    const own = new Set<string>();
    const to = new Set<string>();
    for (const card of bundle.shots[n.shot]?.choices ?? [])
      for (const o of card.options) {
        readVars(o.condition, own);
        if (o.goto) to.add(o.goto);
      }
    for (const e of line.graph.edges) {
      if (e.from !== n.id) continue;
      readVars(e.guard, own);
      const s = shotOfNode.get(e.to);
      if (s) to.add(s);
    }
    reads.set(n.shot, own);
    next.set(n.shot, to);
    // 有没有路线都不细分哪一幕会交给路线:多留几个变量只会少合并一点,不会算错
    if (line.route && n.kind === "shot") ends.add(n.shot);
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const [shot, to] of next) {
      const mine = reads.get(shot)!;
      const size = mine.size;
      for (const t of to) for (const v of reads.get(t) ?? []) mine.add(v);
      if (mine.size > size) changed = true;
    }
  }
  return { reads, ends };
}

// ---------- 变量取值的合并 ----------

const MAX_VALUES = 24;

export class Span {
  values = new Set<VarValue>();
  min?: number;
  max?: number;
  add(v: VarValue): this {
    if (this.min !== undefined && typeof v === "number") {
      this.min = Math.min(this.min, v);
      this.max = Math.max(this.max!, v);
      return this;
    }
    this.values.add(v);
    if (this.values.size > MAX_VALUES && [...this.values].every((x) => typeof x === "number")) {
      const nums = [...this.values] as number[];
      this.min = Math.min(...nums);
      this.max = Math.max(...nums);
      this.values.clear();
    }
    return this;
  }
  merge(o: Span): this {
    for (const v of o.values) this.add(v);
    if (o.min !== undefined) {
      if (this.min === undefined) for (const v of this.values) if (typeof v === "number") this.min = Math.min(this.min ?? v, v);
      if (this.max === undefined) for (const v of this.values) if (typeof v === "number") this.max = Math.max(this.max ?? v, v);
      this.min = Math.min(this.min ?? o.min, o.min);
      this.max = Math.max(this.max ?? o.max!, o.max!);
      this.values.clear();
    }
    return this;
  }
  map(f: (v: VarValue) => VarValue): Span {
    const out = new Span();
    for (const v of this.values) out.add(f(v));
    if (this.min !== undefined) out.merge(Object.assign(new Span(), { min: f(this.min) as number, max: f(this.max!) as number }));
    return out;
  }
  toJSON(): VarSpan {
    if (this.min !== undefined) return { values: [], min: this.min, max: this.max };
    const values = [...this.values];
    const nums = values.every((v) => typeof v === "number");
    if (nums) values.sort((a, b) => (a as number) - (b as number));
    return { values, ...(nums && values.length ? { min: values[0] as number, max: values[values.length - 1] as number } : {}) };
  }
}

type Spans = Map<string, Span>;
const mergeSpans = (into: Spans, from: Spans) => {
  for (const [k, s] of from) into.set(k, (into.get(k) ?? new Span()).merge(s));
};
const spansJson = (spans: Spans): Record<string, VarSpan> => Object.fromEntries([...spans].map(([k, s]) => [k, s.toJSON()]));

// ---------- 合并后的状态图 ----------

/** 停一停的地方:刚进一幕、选择卡、选路页 */
interface StateNode {
  state: EngineState;
  /** 问询卡开始「全部问一遍」时的变量(键 askedKey),问完时比对,没变就不再走离开的选项 */
  hubs: Record<string, Record<string, VarValue>>;
  outs: Out[];
  /** 从开头到这里有几种选法 */
  ways: number;
  /** 拓扑次序 */
  order: number;
}

interface Out {
  to?: number;
  end?: { outcome: PathOutcome; shot?: string; error?: string };
  choice?: PathChoice;
  /** 这一步改的变量,按先后:选项的效果、进镜的效果 */
  effects: VarEffect[];
  /** 走过的连线(edges 的键) */
  edge?: string;
  /** 进入的分镜 */
  enters?: string;
  /** 走回了经过的状态 */
  back?: boolean;
}

export function analyzePaths(bundle: PlayBundle, opts: PathOptions = {}): PathReport {
  const maxRows = opts.maxRows ?? 400;
  const maxSamples = opts.maxSamples ?? 24;
  const maxStates = opts.maxStates ?? 20_000;
  const lines = new Map(bundle.storylines.map((l) => [l.id, l]));
  const live = new Map(bundle.storylines.map((l) => [l.id, liveness(bundle, l)]));
  let truncated = false;

  // ---- 覆盖统计的底表 ----
  const nodeShot = (line: PlayStoryline, nodeId: string) => {
    const n = line.graph.nodes.find((x) => x.id === nodeId);
    return n && n.kind !== "start" ? n.shot : undefined;
  };
  const edges: EdgeCoverage[] = bundle.storylines.flatMap((line) => {
    const walked = new Set(playGraph(bundle, line).edges);
    return line.graph.edges.map((e, index) => ({
      storylineId: line.id,
      index,
      from: e.from,
      to: e.to,
      fromShot: nodeShot(line, e.from),
      toShot: nodeShot(line, e.to),
      ...(e.label ? { label: e.label } : {}),
      guarded: !!e.guard,
      ...(walked.has(e) ? {} : { byRoute: true as const }),
      taken: 0,
    }));
  });
  const edgeOf = new Map(edges.map((e) => [`${e.storylineId}#${e.index}`, e]));
  const endings: EndingCoverage[] = bundle.storylines.flatMap((line) =>
    line.graph.nodes.flatMap((n) => (n.kind === "ending" ? [{ storylineId: line.id, shot: n.shot, title: bundle.shots[n.shot]?.title, reached: 0 }] : [])),
  );
  const nodeCover: NodeCoverage[] = bundle.storylines.flatMap((line) =>
    line.graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [{ storylineId: line.id, nodeId: n.id, shot: n.shot, kind: n.kind, visits: 0 }])),
  );
  const nodeOf = new Map(nodeCover.map((n) => [`${n.storylineId}|${n.shot}`, n]));
  const options: OptionCoverage[] = Object.values(bundle.shots).flatMap((shot) =>
    (shot.choices ?? []).flatMap((card) =>
      card.options.map((o) => ({ shot: shot.id, cardId: card.id, optionId: o.id, label: o.label, conditional: !!o.condition, shown: 0, open: 0 })),
    ),
  );
  const optionOf = new Map(options.map((o) => [`${o.shot}/${o.cardId}/${o.optionId}`, o]));
  const stops = bundle.storylines.flatMap((line) =>
    (line.route?.stops ?? []).map((s) => ({ storylineId: line.id, chapter: s.chapter, conditional: !!s.condition, ready: 0, open: 0, entered: 0, spans: new Map() as Spans, loss: undefined as StopLoss | undefined })),
  );
  const stopOf = new Map(stops.map((s) => [`${s.storylineId}|${s.chapter}`, s]));
  const stalls: Array<Omit<RouteStall, "vars"> & { spans: Spans }> = [];

  // ---- 合并键 ----
  /** 从这个状态往后还会读到的变量 */
  const liveVars = (s: EngineState): Set<string> => {
    const out = new Set<string>();
    const table = s.storylineId ? live.get(s.storylineId) : undefined;
    const line = s.storylineId ? lines.get(s.storylineId) : undefined;
    if (!table || !line || !s.position) return out;
    for (const shot of [s.position.shot, ...(s.returns ?? []).map((r) => r.shot)]) for (const v of table.reads.get(shot) ?? []) out.add(v);
    if (line.route && table.ends.has(s.position.shot)) {
      const visited = new Set(visitedChapters(s, bundle));
      for (const stop of line.route.stops) {
        if (visited.has(stop.chapter)) continue;
        readVars(stop.condition, out);
        for (const v of (stop.entry && table.reads.get(stop.entry)) || []) out.add(v);
      }
      // 剧情直接跳去的章也可能再交给路线:它们的读取已经含在 reads 里(沿连线与选项传递)
    }
    return out;
  };
  const keyOf = (s: EngineState): string => {
    const vars = [...liveVars(s)].sort().map((k) => [k, s.vars[k]]);
    const route = s.storylineId && lines.get(s.storylineId)?.route ? [...visitedChapters(s, bundle)].sort() : null;
    return JSON.stringify([s.storylineId, s.phase, s.position, s.phase === "choices" ? s.pendingCardId : null, vars, s.asked ?? null, s.returns ?? null, route]);
  };

  // ---- 展开 ----
  const graph: StateNode[] = [];
  const byKey = new Map<string, number>();
  const queue: number[] = [];
  const intern = (state: EngineState, hubs: StateNode["hubs"]): number | undefined => {
    const key = keyOf(state);
    const hit = byKey.get(key);
    if (hit !== undefined) return hit;
    if (graph.length >= maxStates) {
      truncated = true;
      return undefined;
    }
    byKey.set(key, graph.length);
    graph.push({ state, hubs, outs: [], ways: 0, order: 0 });
    queue.push(graph.length - 1);
    return graph.length - 1;
  };

  /**
   * 推进一步;跨章时引擎先停在结算页(ADR-064 D7),这里替玩家点「下一章」「选下一章」。
   * 结算页不改变量,对去向没有影响;目标分镜已不存在时引擎原样返回,留给下面按「意外的状态」报错。
   * 引擎再加需要玩家确认的阶段时这里要跟着处理(P-107)。
   */
  const step = (state: EngineState, event: Parameters<typeof transition>[1]): EngineState => {
    let next = transition(state, event, bundle).state;
    while (next.phase === "recap") {
      const after = transition(next, { type: "CONTINUE" }, bundle).state;
      if (after === next) break;
      next = after;
    }
    return next;
  };

  /** 按连线离开一幕:走的是哪条连线;交给路线时顺带记下轮到了哪些章 */
  const leave = (before: EngineState, vars: Record<string, VarValue>): string | undefined => {
    const line = before.storylineId ? lines.get(before.storylineId) : undefined;
    const node = line && before.position ? nodeOfShot(line, before.position.shot) : undefined;
    if (!line || !node || node.kind === "ending" || leavesByRoute(bundle, line, before.position!.shot, vars)) return undefined;
    const edge = pickEdge(line, node.id, vars);
    return edge ? `${line.id}#${line.graph.edges.indexOf(edge)}` : undefined;
  };

  /** 从一步之后的状态一直推进到下一个要停的地方 */
  const follow = (from: number, first: EngineState, seed: Omit<Out, "to" | "end">, hubs: StateNode["hubs"]): void => {
    let cur = first;
    const out: Out = { ...seed };
    const add = (o: Out) => graph[from]!.outs.push(o);
    const line = cur.storylineId ? lines.get(cur.storylineId) : undefined;
    if (cur.phase === "ended") {
      const node = line && cur.endingShot ? nodeOfShot(line, cur.endingShot) : undefined;
      const outcome = node?.kind === "ending" ? "ending" : "dead_end";
      add({ ...out, end: { outcome, shot: cur.endingShot } });
      return;
    }
    if (cur.phase === "beat" && cur.position?.beatIndex === 0) {
      out.enters = cur.position.shot;
      out.effects = [...out.effects, ...(bundle.shots[cur.position.shot]?.effects ?? [])];
    } else if (cur.phase === "beat") {
      // 选了不跳转的选项,接着本镜剩下的拍:一直推进到下一处要停的地方
      for (;;) {
        const next = step(cur, { type: "ADVANCE" });
        if (next === cur) {
          add({ ...out, end: { outcome: "error", shot: cur.position?.shot, error: "引擎无法推进" } });
          return;
        }
        if (next.phase === "beat" && next.position?.shot === cur.position?.shot && next.position!.beatIndex > cur.position!.beatIndex) {
          cur = next;
          continue;
        }
        const returned = (next.returns?.length ?? 0) < (cur.returns?.length ?? 0);
        const edge = returned || next.phase === "choices" ? undefined : leave(cur, cur.vars);
        follow(from, next, { ...out, ...(edge ? { edge } : {}) }, hubs);
        return;
      }
    }
    const to = intern(cur, hubs);
    if (to !== undefined) add({ ...out, to });
  };

  const expand = (index: number): void => {
    const node = graph[index]!;
    const cur = node.state;
    const fail = (error: string): void => void node.outs.push({ effects: [], end: { outcome: "error", shot: cur.position?.shot, error } });
    try {
      if (cur.phase === "beat") {
        // 进镜后的第 0 拍:与「接着本镜剩下的拍」走同一段
        let at = cur;
        for (;;) {
          const next = step(at, { type: "ADVANCE" });
          if (next === at) return fail("引擎无法推进");
          if (next.phase === "beat" && next.position?.shot === at.position?.shot && next.position!.beatIndex > at.position!.beatIndex) {
            at = next;
            continue;
          }
          const returned = (next.returns?.length ?? 0) < (at.returns?.length ?? 0);
          const stays = next.phase === "choices" && next.position?.shot === at.position?.shot;
          const edge = returned || stays ? undefined : leave(at, at.vars);
          return follow(index, next, { effects: [], ...(edge ? { edge } : {}) }, node.hubs);
        }
      }
      if (cur.phase === "choices" && cur.position) {
        const shot = bundle.shots[cur.position.shot];
        const card = shot?.choices.find((c) => c.id === cur.pendingCardId);
        if (!shot || !card) return fail("选择卡不存在");
        const { branch, hubs } = branchesOf(node, shot.id, card);
        if (branch === null) return;
        if (branch.length === 0) {
          node.outs.push({ effects: [], end: { outcome: "stuck", shot: shot.id } });
          return;
        }
        for (const o of branch) {
          const next = step(cur, { type: "SELECT_OPTION", optionId: o.id });
          if (next === cur) return fail("引擎无法推进");
          const vars = applyVarEffects(cur.vars, o.effects, bundle);
          const leaves = !o.goto && !o.revisit && !(next.phase === "beat" && next.position?.shot === shot.id && next.position.beatIndex > cur.position.beatIndex);
          const edge = leaves ? leave(cur, vars) : undefined;
          const choice: PathChoice = {
            kind: "option", storylineId: cur.storylineId!, shot: shot.id, cardId: card.id, optionId: o.id, label: o.label,
            ...(o.revisit ? { revisit: true as const } : {}),
          };
          follow(index, next, { choice, effects: o.effects, ...(edge ? { edge } : {}) }, o.revisit ? hubs : node.hubs);
        }
        return;
      }
      if (cur.phase === "route") {
        const view = routeView(cur, bundle);
        for (const s of view?.stops ?? []) {
          if (s.state !== "open") continue;
          const next = step(cur, { type: "SELECT_CHAPTER", chapter: s.chapter });
          follow(index, next, { choice: { kind: "chapter", storylineId: cur.storylineId!, chapter: s.chapter, label: s.title ?? s.chapter }, effects: [] }, node.hubs);
        }
        return;
      }
      fail(`意外的状态 ${cur.phase}`);
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  };

  /**
   * 选择卡上要展开的选项。问询卡:没问过 → 离开的选项各走一条,另起一条按顺序问第一题;问到一半 → 只问下一题;
   * 全问完 → 变量与开始问时相同就不再走(与直接离开的那几条一样,branch=null),不同才按离开的选项分路
   */
  function branchesOf(node: StateNode, shotId: string, card: PlayBundle["shots"][string]["choices"][number]) {
    const cur = node.state;
    const asked = askedOf(cur, shotId, card.id);
    const open = card.options.filter((o) => !asked.includes(o.id) && optionOpen(o, cur.vars));
    const hubKey = askedKey(shotId, card.id);
    const asks = open.filter((o) => o.revisit);
    const leaves = open.filter((o) => !o.revisit);
    if (!asks.length && !asked.length) return { branch: open, hubs: node.hubs };
    if (!asked.length) return { branch: [...leaves, ...asks.slice(0, 1)], hubs: { ...node.hubs, [hubKey]: cur.vars } };
    if (asks.length) return { branch: asks.slice(0, 1), hubs: node.hubs };
    const entry = node.hubs[hubKey];
    if (entry && Object.entries(entry).every(([k, v]) => cur.vars[k] === v)) return { branch: null, hubs: node.hubs };
    return { branch: leaves, hubs: node.hubs };
  }

  // ---- 起点:每条能进的线一个 ----
  const initial: Record<string, VarValue> = {};
  for (const v of bundle.variables) initial[varKeyOf(v.entity, v.key)] = v.initial;
  // 0 号是「开始」,它的出边就是进各条线
  graph.push({ state: { schemaVersion: 1, vars: initial, position: null, phase: "beat" }, hubs: {}, outs: [], ways: 1, order: 0 });
  const enter = (line: PlayStoryline): { edge?: string } => {
    const start = line.graph.nodes.find((n) => n.kind === "start");
    const edge = start ? pickEdge(line, start.id, initial) : undefined;
    return edge ? { edge: `${line.id}#${line.graph.edges.indexOf(edge)}` } : {};
  };
  try {
    const first = newGame(bundle);
    if (first.state.phase === "select_storyline") {
      for (const cand of bundle.selection?.candidates ?? []) {
        const line = lines.get(cand.storylineId);
        const choice: PathChoice = { kind: "storyline", storylineId: cand.storylineId, label: cand.name };
        try {
          const next = step(first.state, { type: "SELECT_STORYLINE", storylineId: cand.storylineId });
          follow(0, next, { choice, effects: [], ...(line ? enter(line) : {}) }, {});
        } catch (err) {
          graph[0]!.outs.push({ choice, effects: [], end: { outcome: "error", error: err instanceof Error ? err.message : String(err) } });
        }
      }
    } else {
      const line = bundle.storylines[0];
      follow(0, first.state, { effects: [], ...(line ? enter(line) : {}) }, {});
    }
  } catch (err) {
    graph[0]!.outs.push({ effects: [], end: { outcome: "error", error: err instanceof Error ? err.message : String(err) } });
  }
  while (queue.length) expand(queue.pop()!);

  // ---- 去掉回边,排出先后 ----
  const topo: number[] = [];
  {
    const mark = new Uint8Array(graph.length); // 0 没到 1 在栈上 2 走完
    // 从最后一个出边走起:倒过来以后,同一处的选项按原来的先后排
    const stack: Array<{ at: number; i: number }> = [{ at: 0, i: graph[0]!.outs.length }];
    mark[0] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const out = graph[top.at]!.outs[--top.i];
      if (!out) {
        mark[top.at] = 2;
        topo.push(top.at);
        stack.pop();
      } else if (out.to !== undefined) {
        if (mark[out.to] === 1) out.back = true;
        else if (mark[out.to] === 0) {
          mark[out.to] = 1;
          stack.push({ at: out.to, i: graph[out.to]!.outs.length });
        }
      }
    }
    topo.reverse();
    topo.forEach((n, i) => (graph[n]!.order = i));
  }
  /** 回边与结束都算这条走法到此为止 */
  const endOf = (out: Out): PathEnd | null => {
    if (out.end) return { ...out.end, ways: 0 };
    if (out.back) return { outcome: "loop", shot: graph[out.to!]!.state.position?.shot, ways: 0 };
    return null;
  };

  // ---- 选法数与覆盖 ----
  const outcomes = Object.fromEntries(PATH_OUTCOMES.map((o) => [o, 0])) as Record<PathOutcome, number>;
  for (const i of topo) {
    const node = graph[i]!;
    const s = node.state;
    if (s.phase === "choices" && s.position) {
      const shot = bundle.shots[s.position.shot];
      const card = shot?.choices.find((c) => c.id === s.pendingCardId);
      const asked = card ? askedOf(s, shot!.id, card.id) : [];
      for (const o of card?.options ?? []) {
        const cov = asked.includes(o.id) ? undefined : optionOf.get(`${shot!.id}/${card!.id}/${o.id}`);
        if (!cov) continue;
        cov.shown += node.ways;
        if (optionOpen(o, s.vars)) cov.open += node.ways;
      }
    }
    for (const out of node.outs) {
      const edge = out.edge ? edgeOf.get(out.edge) : undefined;
      if (edge) edge.taken += node.ways;
      const lineId = out.to !== undefined ? graph[out.to]!.state.storylineId : s.storylineId;
      if (out.enters && !out.back) {
        const hit = nodeOf.get(`${lineId}|${out.enters}`);
        if (hit) hit.visits += node.ways;
      }
      const end = endOf(out);
      if (end) {
        outcomes[end.outcome] += node.ways;
        if (end.outcome === "ending") {
          const hit = endings.find((e) => e.storylineId === s.storylineId && e.shot === end.shot);
          if (hit) hit.reached += node.ways;
        }
        continue;
      }
      graph[out.to!]!.ways += node.ways;
    }
  }

  // ---- 章节路线:轮到哪些章、条件到没到、有没有哪儿都去不了 ----
  for (const i of topo) {
    const node = graph[i]!;
    const s = node.state;
    const line = s.storylineId ? lines.get(s.storylineId) : undefined;
    if (!line?.route) continue;
    const visited = visitedChapters(s, bundle);
    for (const out of node.outs) {
      if (out.enters && out.to !== undefined && !out.back) {
        const chapter = bundle.shots[out.enters]?.chapter;
        const hit = chapter && !visited.includes(chapter) ? stopOf.get(`${line.id}|${chapter}`) : undefined;
        if (hit) hit.entered += node.ways;
      }
    }
    // 走完一章的那些步:选路页本身,和不停在选路页的(只有一章可去、或一章都去不了)
    const views = s.phase === "route" ? [s] : node.outs.flatMap((out) => handOffState(node, out, line));
    for (const at of views) {
      const view = routeView(at, bundle)!;
      const shown = new Map(view.stops.map((x) => [x.chapter, x]));
      const locked: string[] = [];
      for (const stop of line.route.stops) {
        const v = shown.get(stop.chapter);
        const ready = v?.state === "open" || (stop.condition && stop.entry && (!v || (v.state === "locked" && v.short === undefined)) && !evalCondition(stop.condition, at.vars) && stageReady(at, line, stop.chapter));
        if (!ready) continue;
        const hit = stopOf.get(`${line.id}|${stop.chapter}`)!;
        hit.ready += node.ways;
        if (v?.state === "open") hit.open += node.ways;
        else locked.push(stop.chapter);
        const reads = new Set<string>();
        readVars(stop.condition, reads);
        for (const k of reads) if (k in initial) hit.spans.set(k, (hit.spans.get(k) ?? new Span()).add(at.vars[k]!));
      }
      if (!view.stops.some((x) => x.state === "open")) {
        const from = view.from;
        let stall = stalls.find((x) => x.storylineId === line.id && x.chapter === from && x.locked.join() === locked.join());
        if (!stall) stalls.push((stall = { storylineId: line.id, ...(from ? { chapter: from } : {}), locked, spans: new Map() }));
        for (const c of locked) {
          const reads = new Set<string>();
          readVars(line.route.stops.find((x) => x.chapter === c)?.condition, reads);
          for (const k of reads) if (k in initial) stall.spans.set(k, (stall.spans.get(k) ?? new Span()).add(at.vars[k]!));
        }
      }
    }
  }

  /** 不经过选路页就离开了一章:还原当时的状态(用来看轮到了哪些章) */
  function handOffState(node: StateNode, out: Out, line: PlayStoryline): EngineState[] {
    const s = node.state;
    if (!s.position || out.edge || out.choice?.kind === "chapter") return [];
    if (out.to !== undefined && graph[out.to]!.state.phase === "route") return [];
    const option = out.choice?.optionId ? bundle.shots[s.position.shot]?.choices.flatMap((c) => c.options).find((o) => o.id === out.choice!.optionId) : undefined;
    if (option && (option.goto || option.revisit)) return [];
    const toChapter = out.enters ? bundle.shots[out.enters]?.chapter : undefined;
    const ended = out.end?.outcome === "dead_end";
    const crossed = toChapter !== undefined && toChapter !== bundle.shots[s.position.shot]?.chapter;
    if (!ended && !crossed) return [];
    const vars = option ? applyVarEffects(s.vars, option.effects, bundle) : s.vars;
    void line;
    return [{ ...s, vars }];
  }
  function stageReady(at: EngineState, line: PlayStoryline, chapter: string): boolean {
    const route = { ...line.route!, stops: line.route!.stops.map(({ condition: _c, ...rest }) => rest) };
    const free: PlayBundle = { ...bundle, storylines: [{ ...line, route }] };
    return routeView(at, free)?.stops.some((x) => x.chapter === chapter && x.state === "open") ?? false;
  }

  if (!truncated)
    for (const line of bundle.storylines) {
      if (!line.route) continue;
      const all = reachWithout(graph, bundle, line);
      for (const stop of stops) if (stop.storylineId === line.id && all.chapters.has(stop.chapter)) stop.loss = lossOf(bundle, line, stop.chapter, all, reachWithout(graph, bundle, line, stop.chapter));
    }

  // ---- 选了以后还能走到哪些结局 ----
  const optionReach = reachOfOptions(graph, topo);

  // ---- 走法:画面顺序相同的合成一行 ----
  const rows: PathRow[] = [];
  let moreRows = false;
  interface Entry {
    ways: number;
    spans: Spans;
    samples: Array<{ choices: PathChoice[]; vars: Record<string, VarValue> }>;
  }
  const byChapter = (lineId: string | undefined) => !!(lineId && lines.get(lineId)?.route);
  const advance = (e: Entry, out: Out): Entry => {
    const spans: Spans = new Map([...e.spans].map(([k, s]) => [k, new Span().merge(s)]));
    for (const f of out.effects) {
      const k = varKeyOf(f.entity, f.key);
      const cur = spans.get(k);
      if (cur) spans.set(k, cur.map((v) => applyVarEffects({ [k]: v }, [f], bundle)[k]!));
    }
    return {
      ways: e.ways,
      spans,
      samples: e.samples.map((x) => ({ choices: out.choice ? [...x.choices, out.choice] : x.choices, vars: applyVarEffects(x.vars, out.effects, bundle) })),
    };
  };
  const put = (into: Map<number, Entry>, at: number, e: Entry) => {
    const cur = into.get(at);
    if (!cur) {
      into.set(at, e);
      return;
    }
    cur.ways += e.ways;
    mergeSpans(cur.spans, e.spans);
    cur.samples = [...cur.samples, ...e.samples].slice(0, maxSamples);
  };
  const walk = (steps: string[], frontier: Map<number, Entry>, lineId: string | undefined): void => {
    if (rows.length >= maxRows) {
      moreRows = true;
      return;
    }
    const chapters = byChapter(lineId);
    const next = new Map<string, { line: string | undefined; at: Map<number, Entry> }>();
    const ends: Array<PathEnd & { entry: Entry }> = [];
    while (frontier.size) {
      let at = -1;
      for (const k of frontier.keys()) if (at < 0 || graph[k]!.order < graph[at]!.order) at = k;
      const entry = frontier.get(at)!;
      frontier.delete(at);
      for (const out of graph[at]!.outs) {
        const e = advance(entry, out);
        const end = endOf(out);
        if (end) {
          ends.push({ ...end, ways: e.ways, entry: e });
          continue;
        }
        const state = graph[out.to!]!.state;
        const lineNow = state.storylineId;
        const mark = !out.enters ? undefined : byChapter(lineNow) ? (bundle.shots[out.enters]?.chapter ?? out.enters) : out.enters;
        if (mark !== undefined && (mark !== steps[steps.length - 1] || !byChapter(lineNow))) {
          const key = `${lineNow}|${mark}`;
          if (!next.has(key)) next.set(key, { line: lineNow, at: new Map() });
          put(next.get(key)!.at, out.to!, e);
        } else put(frontier, out.to!, e);
      }
    }
    if (ends.length) {
      const spans: Spans = new Map();
      const merged: PathEnd[] = [];
      for (const x of ends) {
        mergeSpans(spans, x.entry.spans);
        const same = merged.find((m) => m.outcome === x.outcome && m.shot === x.shot && m.error === x.error);
        if (same) same.ways += x.ways;
        else merged.push({ outcome: x.outcome, ...(x.shot ? { shot: x.shot } : {}), ways: x.ways, ...(x.error ? { error: x.error } : {}) });
      }
      const route = lineId ? lines.get(lineId)?.route : undefined;
      rows.push({
        ...(lineId ? { storylineId: lineId } : {}),
        by: chapters ? "chapter" : "shot",
        steps,
        ways: merged.reduce((n, m) => n + m.ways, 0),
        ends: merged,
        vars: spansJson(spans),
        samples: ends.flatMap((x) => x.entry.samples.map((p) => ({ ...p, outcome: x.outcome, ...(x.shot ? { shot: x.shot } : {}) }))).slice(0, maxSamples),
        missed: route ? route.stops.map((s) => s.chapter).filter((c) => !steps.includes(c)) : [],
      });
    }
    for (const [key, n] of next) walk([...steps, key.slice(key.indexOf("|") + 1)], n.at, n.line);
  };
  walk([], new Map([[0, { ways: 1, spans: new Map(Object.entries(initial).map(([k, v]) => [k, new Span().add(v)])), samples: [{ choices: [], vars: initial }] }]]), undefined);

  return {
    rows,
    moreRows,
    ways: Object.values(outcomes).reduce((a, b) => a + b, 0),
    outcomes,
    truncated,
    states: graph.length - 1,
    endings,
    edges,
    nodes: nodeCover,
    options,
    optionReach,
    stops: stops.map(({ spans, loss, ...s }) => ({ ...s, vars: spansJson(spans), ...(loss ? { loss } : {}) })),
    stalls: stalls.map(({ spans, ...s }) => ({ ...s, vars: spansJson(spans) })),
  };
}

/** 一条线上走得到的东西 */
interface Reached {
  chapters: Set<string>;
  /** 走到过的分镜,和是从哪一幕、选哪个选项过去的 */
  shots: Map<string, Array<{ from?: string; option?: string }>>;
  endings: Set<string>;
  /** 弹出过的选择卡、能选的选项(键 askedKey / 加选项 id) */
  cards: Set<string>;
  options: Set<string>;
}

/** 这条线上走得到什么;给了 without 时,只算一次都没去过那一章的走法 */
function reachWithout(graph: StateNode[], bundle: PlayBundle, line: PlayStoryline, without?: string): Reached {
  const out: Reached = { chapters: new Set(), shots: new Map(), endings: new Set(), cards: new Set(), options: new Set() };
  const seen = new Set([0]);
  const stack = [0];
  while (stack.length) {
    const node = graph[stack.pop()!]!;
    const s = node.state;
    if (s.phase === "choices" && s.position) {
      const shot = bundle.shots[s.position.shot]!;
      const card = shot.choices.find((c) => c.id === s.pendingCardId);
      if (card) {
        const key = askedKey(shot.id, card.id);
        out.cards.add(key);
        for (const o of card.options) if (optionOpen(o, s.vars)) out.options.add(`${key}/${o.id}`);
      }
    }
    for (const step of node.outs) {
      const chapter = step.enters ? bundle.shots[step.enters]?.chapter : undefined;
      if (without !== undefined && chapter === without) continue;
      if (step.to !== undefined && graph[step.to]!.state.storylineId !== line.id) continue;
      if (step.enters) {
        const came = out.shots.get(step.enters) ?? [];
        const option = step.choice?.kind === "option" ? `${askedKey(step.choice.shot!, step.choice.cardId!)}/${step.choice.optionId}` : undefined;
        came.push({ ...(s.position ? { from: s.position.shot } : {}), ...(option ? { option } : {}) });
        out.shots.set(step.enters, came);
        if (chapter) out.chapters.add(chapter);
      }
      if (step.end?.outcome === "ending" && step.end.shot && s.storylineId === line.id) out.endings.add(step.end.shot);
      if (step.to !== undefined && !seen.has(step.to)) {
        seen.add(step.to);
        stack.push(step.to);
      }
    }
  }
  return out;
}

function lossOf(bundle: PlayBundle, line: PlayStoryline, stop: string, all: Reached, rest: Reached): StopLoss {
  const none: StopLoss = { chapters: [], options: [], scenes: [], endings: [], helps: [] };
  if (all.endings.size > 0 && rest.endings.size === 0) return { ...none, must: true };
  const chapterOf = (shot: string) => bundle.shots[shot]?.chapter;
  const chapters = line.route!.stops.map((s) => s.chapter).filter((c) => c !== stop && all.chapters.has(c) && !rest.chapters.has(c));
  const gone = new Set([stop, ...chapters]);
  const elsewhere = (shot: string) => !gone.has(chapterOf(shot) ?? "");
  const endings = [...all.endings].filter((e) => !rest.endings.has(e) && chapterOf(e) !== stop);
  // 选择卡弹得出来、那个选项却一次都选不了的
  const options = line.graph.nodes.flatMap((n) =>
    n.kind === "start" || !elsewhere(n.shot)
      ? []
      : (bundle.shots[n.shot]?.choices ?? []).flatMap((card) => {
          const key = askedKey(n.shot, card.id);
          if (!rest.cards.has(key)) return [];
          return card.options.flatMap((o) =>
            all.options.has(`${key}/${o.id}`) && !rest.options.has(`${key}/${o.id}`)
              ? [{ shot: n.shot, cardId: card.id, optionId: o.id, label: o.label, ...(o.lockedDisplay === "hide" ? { hidden: true as const } : {}) }]
              : [],
          );
        }),
  );
  const shut = new Set(options.map((o) => `${askedKey(o.shot, o.cardId)}/${o.optionId}`));
  // 走不到的幕按从哪一幕分出去合在一起;由锁住的选项通过去的、和结局本身,上面已经说过
  const lost = new Set([...all.shots.keys()].filter((s) => elsewhere(s) && !rest.shots.has(s)));
  const after = (shot: string) => [...all.shots].flatMap(([to, came]) => (lost.has(to) && came.some((c) => c.from === shot) ? [to] : []));
  const told = new Set<string>();
  const follow = (shot: string): string[] => {
    if (told.has(shot)) return [];
    told.add(shot);
    return [shot, ...after(shot).flatMap(follow)];
  };
  const doors = [...lost].flatMap((shot) => (all.shots.get(shot) ?? []).filter((c) => !c.from || !lost.has(c.from)).map((c) => ({ shot, ...c })));
  for (const d of doors) if (d.option && shut.has(d.option)) follow(d.shot);
  const scenes = doors.flatMap((d) => {
    const shots = follow(d.shot).filter((s) => !endings.includes(s));
    return shots.length ? [{ ...(d.from ? { from: d.from } : {}), shots }] : [];
  });
  return { chapters, options, scenes, endings, helps: helpsOf(bundle, line, stop) };
}

/** 一章里会改、别的章会读到的变量 */
function helpsOf(bundle: PlayBundle, line: PlayStoryline, stop: string): string[] {
  const reads = new Set<string>();
  const writes = new Set<string>();
  for (const s of line.route!.stops) if (s.chapter !== stop) readVars(s.condition, reads);
  const shotOf = new Map(line.graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [[n.id, n.shot] as const])));
  for (const shot of shotOf.values()) {
    const def = bundle.shots[shot];
    if (!def) continue;
    const here = def.chapter === stop;
    if (here) for (const f of [...def.effects, ...def.choices.flatMap((c) => c.options.flatMap((o) => o.effects))]) writes.add(varKeyOf(f.entity, f.key));
    else for (const o of def.choices.flatMap((c) => c.options)) readVars(o.condition, reads);
  }
  for (const e of line.graph.edges) if (bundle.shots[shotOf.get(e.from) ?? ""]?.chapter !== stop) readVars(e.guard, reads);
  return [...writes].filter((v) => reads.has(v));
}

/** 每个选项选了以后还能走到哪些结局(沿合并后的状态图往回传;绕圈的也算得到) */
function reachOfOptions(graph: StateNode[], topo: readonly number[]): OptionReach[] {
  const reach: Array<Set<string>> = graph.map(() => new Set());
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = topo.length - 1; i >= 0; i--) {
      const mine = reach[topo[i]!]!;
      const size = mine.size;
      for (const out of graph[topo[i]!]!.outs) {
        if (out.end?.outcome === "ending" && out.end.shot) mine.add(out.end.shot);
        if (out.to !== undefined) for (const x of reach[out.to]!) mine.add(x);
      }
      if (mine.size > size) changed = true;
    }
  }
  const byOption = new Map<string, OptionReach & { set: Set<string> }>();
  for (const at of topo)
    for (const out of graph[at]!.outs) {
      const c = out.choice;
      if (c?.kind !== "option") continue;
      const key = `${c.storylineId}|${c.shot}|${c.cardId}|${c.optionId}`;
      let hit = byOption.get(key);
      if (!hit) byOption.set(key, (hit = { storylineId: c.storylineId, shot: c.shot!, cardId: c.cardId!, optionId: c.optionId!, label: c.label, endings: [], set: new Set() }));
      if (out.end?.outcome === "ending" && out.end.shot) hit.set.add(out.end.shot);
      if (out.to !== undefined) for (const x of reach[out.to]!) hit.set.add(x);
    }
  return [...byOption.values()].map(({ set, ...o }) => ({ ...o, endings: [...set] }));
}
