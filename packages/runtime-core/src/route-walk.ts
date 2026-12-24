/**
 * 在章节路线上走一遍(ADR-097 第三期):不进播放器,像玩家那样一章一章走,看接下来能去哪、变量变成多少。
 * 创作端的「走一遍」和「从这一章试玩」共用。一章里面怎么走由引擎跑出来,不另写一套规则;纯函数。
 * - 一章走完的几种结果,只按「会被条件读到的变量」和「走到了哪」区分;其余变量取其中一种走法的值。
 * - 问询选项与路径表一样只分两种走法:不问直接离开,或全部问一遍再离开。
 */
import { closedByGoing, routeUpstream, stopProgress, varKeyOf, type Condition, type VarValue } from "@actiwave/dsl";
import {
  applyVarEffects,
  askedOf,
  enterChapter,
  evalCondition,
  leavesByRoute,
  newGame,
  nodeOfShot,
  optionOpen,
  routeView,
  transition,
  visitedChapters,
  type EngineEvent,
  type EngineState,
  type PlayBundle,
  type PlayStoryline,
} from "./engine";
import { readVars, Span, type PathChoice, type VarSpan } from "./paths";

/** 一章走完的一种结果 */
export interface ChapterOutcome {
  /** 停在哪:phase=route 该选下一章了;phase=ended 走到结局或没有路了 */
  state: EngineState;
  /** 怎么选到这里的,举一种 */
  choices: PathChoice[];
}

/** 走一遍里的一步:去哪一章、那一章取哪种结果(outcomeMark);缺省取每次都选第一个选项的那种 */
export interface WalkStep {
  chapter: string;
  mark?: string;
}

export interface WalkedChapter {
  chapter: string;
  outcomes: ChapterOutcome[];
  /** 取的是哪一种 */
  chosen: number;
  /** 进这一章之前的变量 */
  before: Record<string, VarValue>;
  /** 剧情从这一章直接带去的章,按先后 */
  carried: string[];
}

/** 走到现在,路线上一站是什么样子 */
export type WalkStop = { chapter: string } & (
  | { state: "visited"; order: number }
  /** closes = 去了会错过的章 */
  | { state: "open"; closes: string[] }
  | { state: "locked"; condition: Condition; hidden: boolean }
  /** 还要再走完几处 */
  | { state: "partial"; short: number }
  /** 没定从哪一幕开始 */
  | { state: "unready" }
  | { state: "ahead" | "missed" }
);

export interface RouteWalk {
  steps: WalkedChapter[];
  /** 走不成、收回了的那几步 */
  dropped: string[];
  state: EngineState;
  stops: WalkStop[];
  /** 走完了:走到的结局;一章都去不了、没有路了为 null。还能接着走时没有 */
  ending?: string | null;
}

/** 走到一章的一条路,和到那里时变量可能是多少 */
export interface Arrival {
  /** 之前去过的章,按先后 */
  chapters: string[];
  /** 到这一章门口时的状态(其中一种) */
  state: EngineState;
  vars: Record<string, VarSpan>;
}

/** 一章里最多展开几个状态、一条路上最多记几种状态:只为防止特别大的章把页面卡住 */
const MAX_STATES = 6_000;
const MAX_STANDS = 200;
/** 找路时最多看几组「去过哪几章」 */
const MAX_SETS = 400;

export interface RouteWalker {
  /** 开启条件用到的变量 */
  gates: string[];
  /** 这条线上任何条件会读到的变量(含 gates):别的变量改了也不影响去向 */
  reads: string[];
  walk(steps: readonly WalkStep[]): RouteWalk;
  /** 按这几章的先后往 chapter 走:走成了哪几章、还能再先去哪几章(去了就到不了 chapter 的不算)、现在到没到门口 */
  arrive(chapter: string, through: readonly string[]): { chapters: string[]; next: string[]; arrival: Arrival | null };
  /** 去的章最少的一条、能去的都去了的一条;谁也走不到时为 null */
  shortest(chapter: string): Arrival | null;
  fullest(chapter: string): Arrival | null;
}

/** 一种结果的记号:数字记变化了多少,别的记最后的值,再加上走到了哪。前面的步骤改了以后还认得出是同一种 */
export function outcomeMark(o: ChapterOutcome, before: Record<string, VarValue>, keys: readonly string[], walked: number): string {
  const diff = (k: string) => {
    const [a, b] = [before[k], o.state.vars[k]];
    return typeof a === "number" && typeof b === "number" ? b - a : (b ?? null);
  };
  return JSON.stringify([...keys.map(diff), o.state.endingShot ?? null, (o.state.visitedChapters ?? []).slice(walked + 1)]);
}

/**
 * 从走一遍停下的地方开始玩:只有一处能去、也没有锁着给人看的,和玩的时候一样直接进;否则停在选路页。
 */
export function playFrom(state: EngineState, bundle: PlayBundle): EngineState {
  const stops = state.phase === "route" ? (routeView(state, bundle)?.stops ?? []) : [];
  const open = stops.filter((s) => s.state === "open");
  const only = open.length === 1 && !stops.some((s) => s.state === "locked") ? enterChapter(state, bundle, open[0]!.chapter) : null;
  return only?.state ?? state;
}

/** 这条线没有打开章节路线、或玩家进不了这条线时为 null */
export function routeWalker(bundle: PlayBundle, storylineId: string): RouteWalker | null {
  const line = bundle.storylines.find((l) => l.id === storylineId);
  const route = line?.route;
  const opening = line && openLine(bundle, line);
  if (!line || !route || !opening) return null;

  const stopOf = new Map(route.stops.map((s) => [s.chapter, s]));
  const gateSet = new Set<string>();
  for (const s of route.stops) readVars(s.condition, gateSet);
  const readSet = new Set(gateSet);
  for (const e of line.graph.edges) readVars(e.guard, readSet);
  for (const n of line.graph.nodes) for (const c of (n.kind !== "start" && bundle.shots[n.shot]?.choices) || []) for (const o of c.options) readVars(o.condition, readSet);
  // 声明里没有的(删掉了的变量)不列
  const declared = bundle.variables.map((v) => varKeyOf(v.entity, v.key));
  const gates = declared.filter((k) => gateSet.has(k));
  const reads = declared.filter((k) => readSet.has(k));

  const standKey = (s: EngineState) => JSON.stringify([s.phase, s.endingShot ?? null, visitedChapters(s, bundle), reads.map((k) => s.vars[k])]);
  const ran = new Map<string, ChapterOutcome[]>();
  /** 从选路的地方去一章,走完以后的几种结果 */
  const go = (from: EngineState, chapter: string): ChapterOutcome[] => {
    const key = `${chapter}|${standKey(from)}`;
    let hit = ran.get(key);
    if (!hit) {
      const first = enterChapter(from, bundle, chapter)?.state;
      ran.set(key, (hit = first ? finish(bundle, line, first, standKey) : []));
    }
    return hit;
  };
  const opened = finish(bundle, line, opening, standKey);

  const stopsAt = (state: EngineState): WalkStop[] => {
    const visited = visitedChapters(state, bundle);
    const been = new Set(visited);
    const progress = stopProgress(route, been);
    return route.stops.map((s): WalkStop => {
      const at = progress.get(s.chapter)!;
      if (at.stage === "visited") return { chapter: s.chapter, state: "visited", order: visited.indexOf(s.chapter) + 1 };
      if (at.stage === "partial") return { chapter: s.chapter, state: "partial", short: at.short };
      if (at.stage !== "ready") return { chapter: s.chapter, state: at.stage };
      if (!s.entry || !bundle.shots[s.entry]) return { chapter: s.chapter, state: "unready" };
      if (s.condition && !evalCondition(s.condition, state.vars)) return { chapter: s.chapter, state: "locked", condition: s.condition, hidden: s.lockedDisplay === "hide" };
      return { chapter: s.chapter, state: "open", closes: closedByGoing(route, been, s.chapter) };
    });
  };
  const isOpen = (state: EngineState, chapter: string) => state.phase === "route" && stopsAt(state).some((s) => s.chapter === chapter && s.state === "open");

  const walk = (steps: readonly WalkStep[]): RouteWalk => {
    const done: WalkedChapter[] = [];
    let state = opening;
    const initial = Object.fromEntries(bundle.variables.map((v) => [varKeyOf(v.entity, v.key), v.initial]));
    let i = 0;
    for (; ; i++) {
      const step = steps[i];
      const start = i === 0;
      if (!start && (!step || !isOpen(state, step.chapter))) break;
      const outcomes = start ? opened : go(state, step!.chapter);
      if (outcomes.length === 0) break;
      const been = start ? 0 : visitedChapters(state, bundle).length;
      const before = start ? initial : state.vars;
      const chosen = step?.mark === undefined ? 0 : nearest(outcomes, step.mark, (o) => outcomeMark(o, before, reads, been));
      const next = outcomes[chosen]!.state;
      const visited = visitedChapters(next, bundle);
      done.push({ chapter: visited[been] ?? step?.chapter ?? "", outcomes, chosen, before, carried: visited.slice(been + 1) });
      state = next;
    }
    const stops = stopsAt(state);
    const over = state.phase !== "route" || !stops.some((s) => s.state === "open");
    const ending = state.phase === "ended" && state.endingShot && nodeOfShot(line, state.endingShot)?.kind === "ending" ? state.endingShot : null;
    return { steps: done, dropped: steps.slice(Math.max(i, 1)).map((s) => s.chapter), state, stops, ...(over ? { ending } : {}) };
  };

  // ---------- 走到某一章 ----------

  /** 同一条路上可能的状态,各留一个 */
  type Stand = { chapters: string[]; states: EngineState[] };
  const distinct = (states: EngineState[]) => {
    const seen = new Set<string>();
    return states.filter((s) => {
      const key = standKey(s);
      return !seen.has(key) && seen.add(key);
    }).slice(0, MAX_STANDS);
  };
  const begin = (): Stand => {
    const states = distinct(opened.map((o) => o.state).filter((s) => s.phase === "route"));
    return { chapters: states[0] ? visitedChapters(states[0], bundle) : [], states };
  };
  const onward = (at: Stand, chapter: string): Stand => ({
    chapters: [...at.chapters, chapter],
    // 剧情从这一章直接带去别的章的那些走法不算在这条路里
    states: distinct(
      at.states
        .filter((s) => isOpen(s, chapter))
        .flatMap((s) => go(s, chapter).flatMap((o) => (o.state.phase === "route" && visitedChapters(o.state, bundle).length === at.chapters.length + 1 ? [o.state] : []))),
    ),
  });
  const arrival = (at: Stand, chapter: string): Arrival | null => {
    const states = at.states.filter((s) => isOpen(s, chapter));
    if (states.length === 0) return null;
    const vars = Object.fromEntries(reads.map((k) => [k, states.reduce((span, s) => (s.vars[k] === undefined ? span : span.add(s.vars[k]!)), new Span()).toJSON()]));
    return { chapters: at.chapters, state: states[0]!, vars };
  };
  /** 还能先去哪几章:去了会错过 chapter 的不算 */
  const nextOf = (at: Stand, chapter: string, keep: (c: string) => boolean = () => true) =>
    route.stops
      .map((s) => s.chapter)
      .filter((c) => c !== chapter && keep(c) && at.states.some((s) => isOpen(s, c)) && !closedByGoing(route, new Set(at.chapters), c).includes(chapter));

  const arrive: RouteWalker["arrive"] = (chapter, through) => {
    let at = begin();
    for (const c of through) {
      if (at.chapters.includes(c)) continue;
      const next = onward(at, c);
      if (next.states.length === 0) break;
      at = next;
    }
    return { chapters: at.chapters, next: nextOf(at, chapter), arrival: arrival(at, chapter) };
  };

  const shortest = (chapter: string): Arrival | null => {
    // 先只走排在它前面的章;攒不够条件时再把别的章也算上
    const ahead = routeUpstream(route, chapter);
    for (const keep of [(c: string) => ahead.has(c), undefined]) {
      let layer = [begin()];
      const seen = new Set<string>();
      while (layer.length) {
        for (const at of layer) {
          const hit = arrival(at, chapter);
          if (hit) return hit;
        }
        const next: Stand[] = [];
        for (const at of layer)
          for (const c of nextOf(at, chapter, keep)) {
            const key = [...at.chapters, c].sort().join("|");
            if (seen.has(key) || seen.size >= MAX_SETS) continue;
            seen.add(key);
            const stand = onward(at, c);
            if (stand.states.length) next.push(stand);
          }
        layer = next;
      }
    }
    return null;
  };

  const fullest = (chapter: string): Arrival | null => {
    let at = begin();
    let best = arrival(at, chapter);
    for (;;) {
      // 去了会关掉别处的先不去;都会关的时候挑关得最少的
      const closing = (c: string) => closedByGoing(route, new Set(at.chapters), c).length;
      const step = nextOf(at, chapter)
        .sort((a, b) => closing(a) - closing(b))
        .map((c) => onward(at, c))
        .find((s) => s.states.length > 0);
      if (!step) return best ?? shortest(chapter);
      at = step;
      best = arrival(at, chapter) ?? best;
    }
  };

  return { gates, reads, walk, arrive, shortest, fullest };
}

/** 进这条线后的第一幕;进不去为 null */
function openLine(bundle: PlayBundle, line: PlayStoryline): EngineState | null {
  try {
    const first = newGame(bundle).state;
    const state = first.phase === "select_storyline" ? transition(first, { type: "SELECT_STORYLINE", storylineId: line.id }, bundle).state : first;
    return state.storylineId === line.id && state.phase !== "select_storyline" ? past(state, bundle) : null;
  } catch {
    return null;
  }
}

/** 停在结算页的,替玩家点「继续」 */
function past(state: EngineState, bundle: PlayBundle): EngineState {
  let cur = state;
  while (cur.phase === "recap") {
    const next = transition(cur, { type: "CONTINUE" }, bundle).state;
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/** 从一章的开头走到该选下一章(或结局),每种不同的结果各留一种走法;先走每张卡的第一个选项 */
function finish(bundle: PlayBundle, line: PlayStoryline, first: EngineState, standKey: (s: EngineState) => string): ChapterOutcome[] {
  const out = new Map<string, ChapterOutcome>();
  const seen = new Set<string>();
  const stack: ChapterOutcome[] = [{ state: first, choices: [] }];
  while (stack.length && seen.size < MAX_STATES) {
    const at = stack.pop()!;
    const s = at.state;
    if (s.phase === "ended" || s.phase === "route" || !s.position) {
      const key = standKey(s);
      if (!out.has(key)) out.set(key, at);
      continue;
    }
    const key = `${standKey(s)}|${s.position.shot}|${s.position.beatIndex}|${s.pendingCardId ?? ""}|${JSON.stringify([s.asked, s.returns])}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const nexts = movesAt(bundle, s).map((move): ChapterOutcome => {
        const next = transition(s, move.event, bundle).state;
        const choices = move.choice ? [...at.choices, move.choice] : at.choices;
        // 沿连线离开这一幕、下一步归路线定的,停在这里等着选
        const stays = next.position?.shot === s.position!.shot && (next.phase === "beat" || next.phase === "choices");
        const returned = (next.returns?.length ?? 0) < (s.returns?.length ?? 0);
        if (!stays && !returned && !move.jumps && leavesByRoute(bundle, line, s.position!.shot, move.vars)) {
          const { pendingCardId: _p, recap: _r, asked: _a, returns: _b, ...rest } = s;
          return { state: { ...rest, vars: move.vars, phase: "route", settledChapters: visitedChapters(s, bundle) }, choices };
        }
        return { state: past(next, bundle), choices };
      });
      // 后进先出:第一个选项最后放进去,就最先走完
      for (const n of nexts.reverse()) if (n.state !== s) stack.push(n);
    } catch {
      // 内容有误、引擎推不动的走法不算;路径表会列出来
    }
  }
  return [...out.values()];
}

interface Move {
  event: EngineEvent;
  choice?: PathChoice;
  /** 这一步之后的变量 */
  vars: Record<string, VarValue>;
  /** 选项直接跳去别处、或问一句再回来:不是沿连线离开 */
  jumps?: boolean;
}

function movesAt(bundle: PlayBundle, s: EngineState): Move[] {
  if (s.phase === "beat") return [{ event: { type: "ADVANCE" }, vars: s.vars }];
  const shot = bundle.shots[s.position!.shot];
  const card = s.phase === "choices" ? shot?.choices.find((c) => c.id === s.pendingCardId) : undefined;
  if (!shot || !card) return [];
  const asked = askedOf(s, shot.id, card.id);
  const open = card.options.filter((o) => !asked.includes(o.id) && optionOpen(o, s.vars));
  const asks = open.filter((o) => o.revisit);
  const leaves = open.filter((o) => !o.revisit);
  // 问询卡:不问直接离开,或按顺序全部问一遍
  const picks = asked.length === 0 ? [...leaves, ...asks.slice(0, 1)] : asks.length ? asks.slice(0, 1) : leaves;
  return picks.map((o) => ({
    event: { type: "SELECT_OPTION", optionId: o.id },
    choice: { kind: "option", storylineId: s.storylineId!, shot: shot.id, cardId: card.id, optionId: o.id, label: o.label, ...(o.revisit ? { revisit: true as const } : {}) },
    vars: applyVarEffects(s.vars, o.effects, bundle),
    ...(o.goto || o.revisit ? { jumps: true } : {}),
  }));
}

/** 记号最像的一种;一样像时取前面的 */
function nearest(outcomes: ChapterOutcome[], mark: string, markOf: (o: ChapterOutcome) => string): number {
  const want = JSON.parse(mark) as unknown[];
  let best = 0;
  let score = -1;
  outcomes.forEach((o, i) => {
    const have = JSON.parse(markOf(o)) as unknown[];
    const same = have.filter((x, j) => JSON.stringify(x) === JSON.stringify(want[j])).length;
    if (same > score) [best, score] = [i, same];
  });
  return best;
}
