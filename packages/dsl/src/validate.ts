/**
 * 跨引用校验(单体结构校验在 types.ts 的 zod schema;本文件管"跨块引用完整性")。
 * 纯函数:API 保存路径与编辑器共用——不合法的内容进不了库,编辑器保存前红色提示。
 */
import { extractMentions } from "./types";
import type { ChoiceCard, Condition, Graph, Project, Shot, VariableDecl } from "./types";

export interface ValidationIssue {
  /** 出错位置:表名/节点 id/边 from→to 等人话 */
  at: string;
  message: string;
}

const OPS_NUMERIC = new Set(["gt", "gte", "lt", "lte"]);

/** 求值类型兼容:守卫比较值与声明类型一致(add 效果仅 number) */
function typeOf(v: unknown): "number" | "boolean" | "string" | "unknown" {
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "string") return "string";
  return "unknown";
}

/** 遍历条件树,收集叶子(带路径) */
function walkCondition(
  cond: Condition,
  path: string,
  visit: (leaf: { varName?: string; op?: string; value?: unknown }, path: string) => void,
): void {
  if ("all" in cond && cond.all) {
    cond.all.forEach((c, i) => walkCondition(c, `${path}.all[${i}]`, visit));
  } else if ("any" in cond && cond.any) {
    cond.any.forEach((c, i) => walkCondition(c, `${path}.any[${i}]`, visit));
  } else if ("not" in cond && cond.not) {
    walkCondition(cond.not, `${path}.not`, visit);
  } else if ("var" in cond && cond.var) {
    visit(cond as { varName?: string; op?: string; value?: unknown }, path);
  }
}

/** 检查一处 var 引用(存在性 + 类型匹配)——模块级:项目校验与图校验共用 */
function checkVarRef(
  vars: Map<string, VariableDecl>,
  issues: ValidationIssue[],
  varName: string,
  value: unknown,
  op: string | undefined,
  at: string,
): void {
  const decl = vars.get(varName);
  if (!decl) {
    issues.push({ at, message: `引用了未声明的变量 "${varName}"` });
    return;
  }
  if (typeOf(value) !== decl.type) {
    issues.push({ at, message: `比较值类型(${typeOf(value)})与变量 "${varName}" 声明(${decl.type})不符` });
  }
  if (op && OPS_NUMERIC.has(op) && decl.type !== "number") {
    issues.push({ at, message: `算子 ${op} 仅适用于 number 变量("${varName}" 是 ${decl.type})` });
  }
}

/** 校验入口:返回问题列表(空数组 = 合法)。 */
export function validateProject(project: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const vars = new Map<string, VariableDecl>();
  const entityIds = new Set(project.codex.map((c) => c.id));
  const shotIds = new Set(project.shots.map((s) => s.id));

  // ---------- 1. 变量声明自洽 ----------
  for (const v of project.variables) {
    if (vars.has(v.key)) issues.push({ at: `variables.${v.key}`, message: "变量重复声明" });
    vars.set(v.key, v);
    if (typeOf(v.initial) !== v.type) {
      issues.push({ at: `variables.${v.key}`, message: `initial 类型(${typeOf(v.initial)})与声明(${v.type})不符` });
    }
    if (v.min !== undefined && v.max !== undefined && v.min > v.max) {
      issues.push({ at: `variables.${v.key}`, message: `min(${v.min}) > max(${v.max})` });
    }
    if (v.type !== "number" && (v.min !== undefined || v.max !== undefined)) {
      issues.push({ at: `variables.${v.key}`, message: "min/max 仅适用于 number 变量" });
    }
  }

  /** 检查一组效果(set/add + 类型) */
  const checkEffects = (effects: Array<{ key: string; op: string; value: unknown }>, at: string): void => {
    for (const e of effects) {
      const decl = vars.get(e.key);
      if (!decl) {
        issues.push({ at, message: `效果引用了未声明的变量 "${e.key}"` });
        continue;
      }
      if (e.op === "add" && decl.type !== "number") {
        issues.push({ at, message: `add 仅适用于 number 变量("${e.key}" 是 ${decl.type})` });
      }
      if (typeOf(e.value) !== decl.type) {
        issues.push({ at, message: `效果值类型(${typeOf(e.value)})与变量 "${e.key}" 声明(${decl.type})不符` });
      }
    }
  };

  // ---------- 2. 实体卡引用 ----------
  for (const card of project.codex) {
    for (const [i, slot] of card.visual.slots.entries()) {
      if (!slot.asset.assetId) {
        issues.push({ at: `codex.${card.id}.visual.slots[${i}]`, message: "槽位缺 assetId" });
      }
    }
  }

  // ---------- 3. 分镜引用(@ 引用存在 + 效果变量 + 选择卡) ----------
  const entityNames = new Set<string>(project.codex.flatMap((c) => [c.id, c.name]));
  for (const shot of project.shots) {
    checkEffects(shot.effects as Array<{ key: string; op: string; value: unknown }>, `shots.${shot.id}.effects`);
    const checkMentions = (text: string, at: string): void => {
      for (const token of extractMentions(text)) {
        if (!entityNames.has(token)) {
          issues.push({ at, message: `@"${token}" 不在设定集中(引用实体名或 slug)` });
        }
      }
    };
    shot.beats.forEach((beat, i) => {
      const at = `shots.${shot.id}.beats[${i}]`;
      checkMentions(beat.description, at);
      beat.dialogue.forEach((line, j) => {
        checkMentions(line.speaker, `${at}.dialogue[${j}]`);
        checkMentions(line.text, `${at}.dialogue[${j}].text`);
      });
    });
    issues.push(
      ...checkShotChoices(shot, { vars, shotIds }).map((iss) => ({ ...iss, at: `shots.${shot.id}.${iss.at}` })),
    );
  }

  // ---------- 4. 分支图结构 ----------
  checkGraph(project.graph, { vars, shotIds }, issues);

  return issues;
}

/** 分支图结构校验:start 唯一/ending 至少一/shot 引用存在且唯一/ending 无出边/边端点存在/自环/守卫变量引用/兜底边顺序 */
function checkGraph(
  graph: Graph,
  ctx: { vars: Map<string, VariableDecl>; shotIds: Set<string> },
  issues: ValidationIssue[],
): void {
  const { vars, shotIds } = ctx;
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const starts = graph.nodes.filter((n) => n.kind === "start");
  if (starts.length !== 1) {
    issues.push({ at: "graph", message: `必须有且仅有一个 start 节点(当前 ${starts.length} 个)` });
  }
  if (graph.nodes.length > 0 && !graph.nodes.some((n) => n.kind === "ending")) {
    issues.push({ at: "graph", message: "至少需要一个 ending 节点" });
  }
  // shot/ending 节点都引用分镜:存在性 + 唯一性(一个分镜只挂一个节点)
  const refBy = new Map<string, string>();
  for (const n of graph.nodes) {
    if (n.kind !== "shot" && n.kind !== "ending") continue;
    if (!shotIds.has(n.shot)) {
      issues.push({ at: `graph.${n.id}`, message: `${n.kind === "ending" ? "结局" : "shot"}节点引用的分镜 "${n.shot}" 不存在` });
      continue;
    }
    const other = refBy.get(n.shot);
    if (other) {
      issues.push({ at: `graph.${n.id}`, message: `分镜 "${n.shot}" 已被节点 ${other} 引用(一个分镜只能挂一个图节点)` });
    } else {
      refBy.set(n.shot, n.id);
    }
  }
  const endingIds = new Set(graph.nodes.filter((n) => n.kind === "ending").map((n) => n.id));
  for (const [i, e] of graph.edges.entries()) {
    const at = `graph.edges[${i}](${e.from}→${e.to})`;
    if (!nodeIds.has(e.from)) issues.push({ at, message: `from 节点 "${e.from}" 不存在` });
    if (!nodeIds.has(e.to)) issues.push({ at, message: `to 节点 "${e.to}" 不存在` });
    if (e.from === e.to) issues.push({ at, message: "自环边" });
    if (endingIds.has(e.from)) issues.push({ at, message: "结局节点不能有出边(结局没有后续)" });
    if (e.guard) {
      walkCondition(e.guard, `${at}.guard`, (leaf, leafPath) => {
        checkVarRef(vars, issues, (leaf as { var: string }).var, leaf.value, leaf.op, leafPath);
      });
    }
  }
  // 求值按序(首个满足者通行),恒真兜底边之后不得再出现守卫边——否则该守卫永不命中
  const firstUnguarded = new Map<string, number>();
  for (const [i, e] of graph.edges.entries()) {
    if (!e.guard && !firstUnguarded.has(e.from)) firstUnguarded.set(e.from, i);
  }
  for (const [i, e] of graph.edges.entries()) {
    const fu = firstUnguarded.get(e.from);
    if (e.guard && fu !== undefined && i > fu) {
      issues.push({
        at: `graph.edges[${i}](${e.from}→${e.to})`,
        message: "守卫边排在了同源兜底边(无守卫)之后——求值按序,该守卫永不命中;请把兜底边移到末尾",
      });
    }
  }
}

/** 仅图结构校验(画布保存路径:graph + 变量声明集 + 已有分镜 id 集;空数组 = 合法) */
export function validateGraph(
  graph: Graph,
  ctx: { variables: VariableDecl[]; shotIds: Set<string> },
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const vars = new Map(ctx.variables.map((v) => [v.key, v]));
  checkGraph(graph, { vars, shotIds: ctx.shotIds }, issues);
  return issues;
}

/**
 * 选择卡跨引用校验(ADR-023;硬错误:保存拦截):
 * 锚点 beat 存在、一拍至多一卡、goto 目标分镜存在、effects 变量存在且类型匹配。
 * 单镜保存路径(server updateShot / 编辑器草稿检查)与项目级 validateProject 共用。
 */
export function validateShotChoices(
  shot: Shot,
  ctx: { variables: VariableDecl[]; shotIds: Set<string> },
): ValidationIssue[] {
  const vars = new Map(ctx.variables.map((v) => [v.key, v]));
  return checkShotChoices(shot, { vars, shotIds: ctx.shotIds });
}

function checkShotChoices(
  shot: Shot,
  ctx: { vars: Map<string, VariableDecl>; shotIds: Set<string> },
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const beatIds = new Set(shot.beats.map((b) => b.id).filter(Boolean) as string[]);
  const anchorOwner = new Map<string, string>(); // beatId → choiceId
  for (const [ci, card] of (shot.choices ?? []).entries()) {
    const at = `choices[${ci}]`;
    if (!beatIds.has(card.anchorBeat)) {
      issues.push({ at, message: `选择卡锚定的拍 "${card.anchorBeat}" 不存在(拍被删时须先删选择卡)` });
    } else {
      const other = anchorOwner.get(card.anchorBeat);
      if (other) issues.push({ at, message: `该拍已被选择卡 ${other} 挂载(一拍至多一张选择卡)` });
      else anchorOwner.set(card.anchorBeat, card.id);
    }
    for (const [oi, opt] of card.options.entries()) {
      const oat = `${at}.options[${oi}]`;
      if (opt.goto && !ctx.shotIds.has(opt.goto)) {
        issues.push({ at: oat, message: `跳转目标分镜 "${opt.goto}" 不存在` });
      }
      for (const e of opt.effects) {
        const decl = ctx.vars.get(e.key);
        if (!decl) issues.push({ at: oat, message: `效果引用了未声明的变量 "${e.key}"` });
        else if (e.op === "add" && decl.type !== "number") {
          issues.push({ at: oat, message: `add 仅适用于 number 变量("${e.key}" 是 ${decl.type})` });
        }
      }
    }
  }
  return issues;
}

/** 选择卡软警告(画布黄色提示,不拦保存):同卡选项 goto 重复、goto 自环 */
export function choiceWarnings(shot: Shot): ValidationIssue[] {
  const warnings: ValidationIssue[] = [];
  for (const [ci, card] of (shot.choices ?? []).entries()) {
    const byGoto = new Map<string, number>();
    for (const [oi, opt] of card.options.entries()) {
      if (!opt.goto) continue;
      if (opt.goto === shot.id) {
        warnings.push({ at: `choices[${ci}].options[${oi}]`, message: "跳转目标是自己所在分镜(自环)——确认是否有意循环" });
      }
      const prev = byGoto.get(opt.goto);
      if (prev !== undefined) {
        warnings.push({
          at: `choices[${ci}].options[${oi}]`,
          message: `与选项 ${prev + 1} 跳转目标相同(若效果也不同则合法)`,
        });
      } else {
        byGoto.set(opt.goto, oi);
      }
    }
  }
  return warnings;
}

/** 同源边排序修正:守卫边在前、无守卫(兜底)边在后(稳定排序;求值按序语义)。
 *  编辑器增改守卫后调用,保证通过 validateGraph;server 保存路径同样兜底。 */
export function ensureEdgeOrder<T extends { from: string; guard?: unknown }>(edges: T[]): T[] {
  // 升序:有守卫 → !guard=false → 0(在前);无守卫 → 1(殿后)
  return [...edges].sort((a, b) => Number(!a.guard) - Number(!b.guard));
}

/** 仅校验变量声明集(重名/initial 类型/min-max;项目级保存 variables 时用,不检查图/分镜) */
export function validateVariables(
  variables: VariableDecl[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const v of variables) {
    if (seen.has(v.key)) issues.push({ at: `variables.${v.key}`, message: "变量重复声明" });
    seen.add(v.key);
    if (typeOf(v.initial) !== v.type) {
      issues.push({ at: `variables.${v.key}`, message: `initial 类型(${typeOf(v.initial)})与声明(${v.type})不符` });
    }
    if (v.min !== undefined && v.max !== undefined && v.min > v.max) {
      issues.push({ at: `variables.${v.key}`, message: `min(${v.min}) > max(${v.max})` });
    }
    if (v.type !== "number" && (v.min !== undefined || v.max !== undefined)) {
      issues.push({ at: `variables.${v.key}`, message: "min/max 仅适用于 number 变量" });
    }
  }
  return issues;
}

/** 收集守卫条件树里出现的变量名(叶子级、按出现次数;变量引用计数用) */
export function collectConditionVars(cond: Condition): string[] {
  const names: string[] = [];
  walkCondition(cond, "guard", (leaf) => {
    const varName = (leaf as { var?: string }).var;
    if (varName) names.push(varName);
  });
  return names;
}
