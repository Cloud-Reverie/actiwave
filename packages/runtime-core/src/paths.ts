/**
 * 路径表(整改计划 3.1,第五节 D6):用引擎本身穷举全部选法,列出「选法 → 变量终值 → 结局」,
 * 并统计覆盖情况:走不到的结局、一次都没走过的连线、条件从来不成立的选项。
 *
 * 只驱动 transition,不复制路由规则,结果与玩家实际游玩一致。纯函数,前端放在 Web Worker 里跑。
 * - 每条选法在同一状态(位置 + 变量 + 问询记录)重复出现时判为循环,停止展开;
 * - 路径数超过 maxPaths 时截断,覆盖统计随之不完整(truncated=true)。
 * - 问询选项(ADR-063 C5)不逐一排列组合:每张问询卡只分两种走法——不问直接离开,或按卡上顺序全部问一遍再离开;
 *   全部问完变量与没问时一样(问询不影响去向),第二种就不再记,避免同一结局重复计数。
 */
import { varKeyOf, type VarValue } from "@actiwave/dsl";
import {
  applyVarEffects,
  askedKey,
  askedOf,
  newGame,
  nodeOfShot,
  optionOpen,
  pickEdge,
  transition,
  type EngineState,
  type PlayBundle,
  type PlayStoryline,
} from "./engine";

export interface PathChoice {
  kind: "storyline" | "option";
  storylineId: string;
  /** 选项所在分镜与选择卡(kind=option) */
  shot?: string;
  cardId?: string;
  optionId?: string;
  label: string;
  /** 问询选项(问完回到同一张卡) */
  revisit?: true;
}

/**
 * 一条选法的去向:ending 到达结局;dead_end 停在没有出路的分镜(非结局节点没有可走的出边);
 * stuck 选择卡上所有选项都被条件锁住;loop 回到了完全相同的状态(位置与变量都一样);
 * too_long 步数超限;error 内容有误,引擎无法推进。
 */
export type PathOutcome = "ending" | "dead_end" | "stuck" | "loop" | "too_long" | "error";

export interface PathRecord {
  storylineId?: string;
  choices: PathChoice[];
  outcome: PathOutcome;
  /** 结束的分镜(结局镜、死胡同、卡住或循环处) */
  shot?: string;
  vars: Record<string, VarValue>;
  error?: string;
}

export interface EndingCoverage {
  storylineId: string;
  shot: string;
  title?: string;
  /** 到达这个结局的路径数 */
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
  /** 走过这条连线的次数(跨全部路径累计) */
  taken: number;
}

/** 线图上每个分镜 / 结局节点被走到的次数(跨全部路径累计);0 即任何选法都到不了 */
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

export interface PathReport {
  paths: PathRecord[];
  /** 路径数达到上限,后面的没有展开;覆盖统计不完整 */
  truncated: boolean;
  maxPaths: number;
  endings: EndingCoverage[];
  edges: EdgeCoverage[];
  nodes: NodeCoverage[];
  options: OptionCoverage[];
}

export interface PathOptions {
  /** 最多展开的路径数,缺省 2000 */
  maxPaths?: number;
  /** 单条路径最多推进的步数,缺省 10000 */
  maxSteps?: number;
}

/** 状态指纹:pendingCardId 只在等待选择时有意义(进镜后引擎不清它,带上会让同一状态认不出来);
 *  问询记录与返回栈也算状态(问过一题回到同一张卡不是循环) */
const stateKey = (s: EngineState) =>
  JSON.stringify([s.phase, s.position, s.phase === "choices" ? s.pendingCardId : null, s.vars, s.asked ?? null, s.returns ?? null]);

const sameVars = (a: Record<string, VarValue>, b: Record<string, VarValue>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);

export function enumeratePaths(bundle: PlayBundle, opts: PathOptions = {}): PathReport {
  const maxPaths = opts.maxPaths ?? 2000;
  const maxSteps = opts.maxSteps ?? 10_000;
  const paths: PathRecord[] = [];
  let truncated = false;

  const lines = new Map(bundle.storylines.map((l) => [l.id, l]));
  const nodeShot = (line: PlayStoryline, nodeId: string) => {
    const n = line.graph.nodes.find((x) => x.id === nodeId);
    return n && n.kind !== "start" ? n.shot : undefined;
  };
  const edges: EdgeCoverage[] = bundle.storylines.flatMap((line) =>
    line.graph.edges.map((e, index) => ({
      storylineId: line.id,
      index,
      from: e.from,
      to: e.to,
      fromShot: nodeShot(line, e.from),
      toShot: nodeShot(line, e.to),
      ...(e.label ? { label: e.label } : {}),
      guarded: !!e.guard,
      taken: 0,
    })),
  );
  const edgeOf = new Map(edges.map((e) => [`${e.storylineId}#${e.index}`, e]));
  const endings: EndingCoverage[] = bundle.storylines.flatMap((line) =>
    line.graph.nodes.flatMap((n) =>
      n.kind === "ending" ? [{ storylineId: line.id, shot: n.shot, title: bundle.shots[n.shot]?.title, reached: 0 }] : [],
    ),
  );
  const nodes: NodeCoverage[] = bundle.storylines.flatMap((line) =>
    line.graph.nodes.flatMap((n) =>
      n.kind === "start" ? [] : [{ storylineId: line.id, nodeId: n.id, shot: n.shot, kind: n.kind, visits: 0 }],
    ),
  );
  const nodeOf = new Map(nodes.map((n) => [`${n.storylineId}|${n.nodeId}`, n]));
  /** 进镜(第 0 拍)时记一次到达 */
  const noteVisit = (s: EngineState) => {
    if (s.phase !== "beat" || !s.position || s.position.beatIndex !== 0 || !s.storylineId) return;
    const line = lines.get(s.storylineId);
    const node = line ? nodeOfShot(line, s.position.shot) : undefined;
    const hit = node ? nodeOf.get(`${line!.id}|${node.id}`) : undefined;
    if (hit) hit.visits++;
  };
  const options: OptionCoverage[] = Object.values(bundle.shots).flatMap((shot) =>
    (shot.choices ?? []).flatMap((card) =>
      card.options.map((o) => ({
        shot: shot.id,
        cardId: card.id,
        optionId: o.id,
        label: o.label,
        conditional: !!o.condition,
        shown: 0,
        open: 0,
      })),
    ),
  );
  const optionOf = new Map(options.map((o) => [`${o.shot}/${o.cardId}/${o.optionId}`, o]));

  /**
   * 推进一步;跨进后面的章时引擎先停在结算页(ADR-064 D7),这里替玩家点「下一章」进目标分镜。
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

  const takeEdge = (line: PlayStoryline, fromNode: string, vars: Record<string, VarValue>) => {
    const edge = pickEdge(line, fromNode, vars);
    if (!edge) return;
    const hit = edgeOf.get(`${line.id}#${line.graph.edges.indexOf(edge)}`);
    if (hit) hit.taken++;
  };

  /** 一次推进若离开了当前分镜(不是选项 goto 直跳),记下按图路由走的那条连线 */
  const noteExit = (before: EngineState, after: EngineState, routingVars: Record<string, VarValue>, viaGoto: boolean) => {
    if (viaGoto || !before.position || !before.storylineId) return;
    const left =
      after.phase === "ended" ||
      !after.position ||
      after.position.shot !== before.position.shot ||
      after.position.beatIndex <= before.position.beatIndex;
    if (!left) return;
    const line = lines.get(before.storylineId);
    const node = line ? nodeOfShot(line, before.position.shot) : undefined;
    if (line && node && node.kind !== "ending") takeEdge(line, node.id, routingVars);
  };

  const finish = (rec: PathRecord) => {
    paths.push(rec);
    if (rec.outcome === "ending" && rec.storylineId) {
      const hit = endings.find((e) => e.storylineId === rec.storylineId && e.shot === rec.shot);
      if (hit) hit.reached++;
    }
  };

  /** hubs:问询卡开始「全部问一遍」时的变量(键 askedKey),问完时比对,没变就不再走离开的选项 */
  const explore = (start: EngineState, choices: PathChoice[], seen: Set<string>, steps: number, hubs: Record<string, Record<string, VarValue>> = {}): void => {
    let cur = start;
    for (;;) {
      if (paths.length >= maxPaths) {
        truncated = true;
        return;
      }
      const base = { storylineId: cur.storylineId, choices, vars: cur.vars };
      if (cur.phase === "ended") {
        const line = cur.storylineId ? lines.get(cur.storylineId) : undefined;
        const node = line && cur.endingShot ? nodeOfShot(line, cur.endingShot) : undefined;
        finish({ ...base, outcome: node?.kind === "ending" ? "ending" : "dead_end", shot: cur.endingShot });
        return;
      }
      const key = stateKey(cur);
      if (!seen.has(key)) noteVisit(cur);
      if (seen.has(key)) {
        finish({ ...base, outcome: "loop", shot: cur.position?.shot });
        return;
      }
      seen.add(key);
      if (++steps > maxSteps) {
        finish({ ...base, outcome: "too_long", shot: cur.position?.shot });
        return;
      }
      try {
        if (cur.phase === "beat") {
          const next = step(cur, { type: "ADVANCE" });
          // 问询分支播完回到卡上:不是按连线离开
          const returned = (next.returns?.length ?? 0) < (cur.returns?.length ?? 0);
          noteExit(cur, next, cur.vars, returned);
          if (next === cur) {
            finish({ ...base, outcome: "error", shot: cur.position?.shot, error: "引擎无法推进" });
            return;
          }
          cur = next;
          continue;
        }
        if (cur.phase === "choices" && cur.position) {
          const shot = bundle.shots[cur.position.shot];
          const card = shot?.choices.find((c) => c.id === cur.pendingCardId);
          if (!shot || !card) {
            finish({ ...base, outcome: "error", shot: cur.position.shot, error: "选择卡不存在" });
            return;
          }
          const asked = askedOf(cur, shot.id, card.id);
          const shown = card.options.filter((o) => !asked.includes(o.id));
          const open = shown.filter((o) => optionOpen(o, cur.vars));
          for (const o of shown) {
            const cov = optionOf.get(`${shot.id}/${card.id}/${o.id}`);
            if (!cov) continue;
            cov.shown++;
            if (open.includes(o)) cov.open++;
          }
          if (open.length === 0) {
            finish({ ...base, outcome: "stuck", shot: shot.id });
            return;
          }
          // 问询卡:没问过 → 离开的选项各走一条,另起一条按顺序问第一题;问到一半 → 只问下一题;
          // 全问完 → 变量与开始问时相同就不再走(与直接离开的那几条一样),不同才按离开的选项分路
          const hubKey = askedKey(shot.id, card.id);
          const asks = open.filter((o) => o.revisit);
          const leaves = open.filter((o) => !o.revisit);
          let branch = open;
          let nextHubs = hubs;
          if (asks.length || asked.length) {
            if (!asked.length) {
              branch = [...leaves, ...asks.slice(0, 1)];
              nextHubs = { ...hubs, [hubKey]: cur.vars };
            } else if (asks.length) {
              branch = asks.slice(0, 1);
            } else {
              const entry = hubs[hubKey];
              if (entry && sameVars(entry, cur.vars)) return;
              branch = leaves;
            }
          }
          for (const o of branch) {
            if (paths.length >= maxPaths) {
              truncated = true;
              return;
            }
            const next = step(cur, { type: "SELECT_OPTION", optionId: o.id });
            noteExit(cur, next, applyVarEffects(cur.vars, o.effects, bundle), !!o.goto || !!o.revisit);
            const choice: PathChoice = {
              kind: "option", storylineId: cur.storylineId!, shot: shot.id, cardId: card.id, optionId: o.id, label: o.label,
              ...(o.revisit ? { revisit: true as const } : {}),
            };
            explore(next, [...choices, choice], new Set(seen), steps, o.revisit ? nextHubs : hubs);
          }
          return;
        }
        finish({ ...base, outcome: "error", shot: cur.position?.shot, error: `意外的状态 ${cur.phase}` });
        return;
      } catch (err) {
        finish({ ...base, outcome: "error", shot: cur.position?.shot, error: err instanceof Error ? err.message : String(err) });
        return;
      }
    }
  };

  const initial: Record<string, VarValue> = {};
  for (const v of bundle.variables) initial[varKeyOf(v.entity, v.key)] = v.initial;
  const enter = (line: PlayStoryline) => {
    const startNode = line.graph.nodes.find((n) => n.kind === "start");
    if (startNode) takeEdge(line, startNode.id, initial);
  };

  try {
    const first = newGame(bundle);
    if (first.state.phase === "select_storyline") {
      for (const cand of bundle.selection?.candidates ?? []) {
        if (paths.length >= maxPaths) {
          truncated = true;
          break;
        }
        const line = lines.get(cand.storylineId);
        if (line) enter(line);
        const choice: PathChoice = { kind: "storyline", storylineId: cand.storylineId, label: cand.name };
        try {
          const next = transition(first.state, { type: "SELECT_STORYLINE", storylineId: cand.storylineId }, bundle).state;
          explore(next, [choice], new Set(), 0);
        } catch (err) {
          finish({ storylineId: cand.storylineId, choices: [choice], vars: initial, outcome: "error", error: err instanceof Error ? err.message : String(err) });
        }
      }
    } else {
      const line = bundle.storylines[0];
      if (line) enter(line);
      explore(first.state, [], new Set(), 0);
    }
  } catch (err) {
    finish({ choices: [], vars: initial, outcome: "error", error: err instanceof Error ? err.message : String(err) });
  }

  return { paths, truncated, maxPaths, endings, edges, nodes, options };
}
