/**
 * 给模型看的文字:条件、变量效果、实体与分镜的名字。返回名字,不只返回 id(模型用名字推理更可靠)。
 */
import type { Condition, Project, VarEffect } from "@actiwave/dsl";

export interface Names {
  entity(id: string): string;
  shot(id: string): string;
  chapter(id: string): string;
}

export function namesOf(project: Project): Names {
  const entities = new Map(project.codex.map((c) => [c.id, c.name]));
  const shots = new Map(project.shots.map((s) => [s.id, s.title?.trim() || s.id]));
  const chapters = new Map((project.chapters ?? []).map((c) => [c.id, c.title.trim() || c.id]));
  return {
    entity: (id) => entities.get(id) ?? id,
    shot: (id) => shots.get(id) ?? id,
    chapter: (id) => chapters.get(id) ?? id,
  };
}

const OP: Record<string, string> = { eq: "=", ne: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤" };

function varLabel(names: Names, key: string | undefined, entity: string | undefined): string {
  return entity ? `${names.entity(entity)}.${key}` : String(key);
}

/** 条件树 → 一行文字,如「(线索 ≥ 2 且 顾晚秋.trust ≥ 3)」 */
export function conditionText(cond: Condition | undefined, names: Names): string {
  if (!cond) return "";
  if (cond.all) return cond.all.length ? `(${cond.all.map((c) => conditionText(c, names)).join(" 且 ")})` : "(恒真)";
  if (cond.any) return cond.any.length ? `(${cond.any.map((c) => conditionText(c, names)).join(" 或 ")})` : "(恒假)";
  if (cond.not) return `非${conditionText(cond.not, names)}`;
  if (cond.visited) return `${cond.value === false ? "没" : ""}去过「${names.chapter(cond.visited)}」`;
  return `${varLabel(names, cond.var, cond.entity)} ${OP[cond.op ?? "eq"] ?? cond.op} ${JSON.stringify(cond.value)}`;
}

/** 变量效果 → 「clues +1」「hp = 50」 */
export function effectText(e: VarEffect, names: Names): string {
  const label = varLabel(names, e.key, e.entity);
  if (e.op === "add") return `${label} ${typeof e.value === "number" && e.value < 0 ? "" : "+"}${e.value}`;
  return `${label} = ${JSON.stringify(e.value)}`;
}

/** 截断长文本,标出省略了多少字 */
export function clip(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  return `${chars.slice(0, max).join("")}…(还有 ${chars.length - max} 字)`;
}

/** 候选清单写成一行:超过 max 个时只列前面的,带上总数 */
export function candidates(list: string[], max = 30): string {
  return list.length > max ? `${list.slice(0, max).join("、")} 等 ${list.length} 个` : list.join("、");
}
