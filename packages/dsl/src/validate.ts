/**
 * 跨引用校验(单体结构校验在 types.ts 的 zod schema;本文件管"跨块引用完整性")。
 * 纯函数:API 保存路径与编辑器共用——不合法的内容进不了库,编辑器保存前红色提示。
 */
import type { Condition, Graph, Project, VariableDecl } from "./types";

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

  // ---------- 3. 分镜引用(场景/角色卡存在 + 效果变量) ----------
  for (const shot of project.shots) {
    if (!entityIds.has(shot.scene)) {
      issues.push({ at: `shots.${shot.id}`, message: `场景 "${shot.scene}" 不在设定集中` });
    }
    for (const ch of shot.characters) {
      if (!entityIds.has(ch)) {
        issues.push({ at: `shots.${shot.id}`, message: `角色 "${ch}" 不在设定集中` });
      }
    }
    checkEffects(shot.effects as Array<{ key: string; op: string; value: unknown }>, `shots.${shot.id}.effects`);
    for (const [i, beat] of shot.beats.entries()) {
      const at = `shots.${shot.id}.beats[${i}]`;
      if (beat.kind === "bg" && !entityIds.has(beat.scene)) {
        issues.push({ at, message: `bg 引用场景 "${beat.scene}" 不在设定集中` });
      }
      if (beat.kind === "sprite" && !entityIds.has(beat.character)) {
        issues.push({ at, message: `sprite 引用角色 "${beat.character}" 不在设定集中` });
      }
      if (beat.kind === "shot") {
        if (beat.scene && !entityIds.has(beat.scene)) {
          issues.push({ at, message: `镜头场景 "${beat.scene}" 不在设定集中` });
        }
        for (const ch of beat.characters) {
          if (!entityIds.has(ch)) {
            issues.push({ at, message: `镜头角色 "${ch}" 不在设定集中` });
          }
        }
      }
      if (beat.kind === "choice") {
        for (const [j, opt] of beat.options.entries()) {
          checkEffects(opt.effects as Array<{ key: string; op: string; value: unknown }>, `${at}.options[${j}].effects`);
        }
      }
    }
  }

  // ---------- 4. 分支图结构 ----------
  checkGraph(project.graph, { vars, shotIds }, issues);

  return issues;
}

/** 分支图结构校验:start 唯一/ending 至少一/shot 引用存在/边端点存在/自环/守卫变量引用/兜底边顺序 */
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
  for (const n of graph.nodes) {
    if (n.kind === "shot" && !shotIds.has(n.shot)) {
      issues.push({ at: `graph.${n.id}`, message: `shot 节点引用的分镜 "${n.shot}" 不存在` });
    }
  }
  for (const [i, e] of graph.edges.entries()) {
    const at = `graph.edges[${i}](${e.from}→${e.to})`;
    if (!nodeIds.has(e.from)) issues.push({ at, message: `from 节点 "${e.from}" 不存在` });
    if (!nodeIds.has(e.to)) issues.push({ at, message: `to 节点 "${e.to}" 不存在` });
    if (e.from === e.to) issues.push({ at, message: "自环边" });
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
