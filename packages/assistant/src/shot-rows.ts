/**
 * 新建分镜(ADR-088):shot_create 暂存的是整镜内容(剧本 + 画布板),应用时插入一行分镜;
 * 同一批里之后对这一镜的修改直接并进这一项(卡片上是一行「新建分镜」,写进去的就是最后的样子)。
 * remove 只作为 create 的逆操作出现(撤销新建):这一镜后来被改过就是冲突;还接在剧情线上、被选项跳转用着,就不删。
 * 产品里没有删分镜这一行的入口,「删分镜」指把它从剧情线上拿掉(story_edit 的 remove_node)。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import { EntityId, type Shot } from "@actiwave/dsl";
import { cloneJson, joinShotDoc, jsonEqual, parseShotDoc, splitShotDoc, type Json, type OpOutcome, type ShotDoc } from "@actiwave/canvas-model";
import type { WorkCopy } from "./changeset";

const Doc = z.record(z.string(), z.unknown());

export const ShotRowOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create"), shot: EntityId, doc: Doc }).strict(),
  z.object({ op: z.literal("remove"), shot: EntityId, doc: Doc }).strict(),
]);
export type ShotRowOp = z.infer<typeof ShotRowOp>;

/** 整镜内容按 schema 补齐缺省值后的样子(和库里、工作副本里的一样,比较时才不会误报冲突) */
export function normalizeShotDoc(doc: unknown): ShotDoc | undefined {
  const parsed = parseShotDoc(doc);
  return parsed.success ? parsed.data : undefined;
}

/** 这一镜在哪些剧情线上挂着(节点所在的线) */
export function linesUsingShot(work: WorkCopy, shotId: string): string[] {
  return work.project.storylines.filter((l) => l.graph.nodes.some((n) => n.kind !== "start" && n.shot === shotId)).map((l) => l.title?.trim() || l.id);
}

export function applyShotRowOp(work: WorkCopy, op: ShotRowOp): { work: WorkCopy; outcome: OpOutcome } {
  const { project } = work;
  const index = project.shots.findIndex((s) => s.id === op.shot);
  const doc = normalizeShotDoc(op.doc);
  if (!doc || doc.id !== op.shot) return { work, outcome: { status: "rejected", rule: "shape", message: "新分镜的内容不对" } };
  if (op.op === "create") {
    if (index >= 0) {
      const same = jsonEqual(joinShotDoc(project.shots[index]!, work.boards[op.shot]), doc);
      return { work, outcome: same ? { status: "applied" } : { status: "rejected", rule: "duplicate-id", message: `分镜 id「${op.shot}」已经有了` } };
    }
    const { shot, board } = splitShotDoc(doc);
    return { work: { ...work, project: { ...project, shots: [...project.shots, shot as Shot] }, boards: { ...work.boards, [op.shot]: board } }, outcome: { status: "applied" } };
  }
  if (index < 0) return { work, outcome: { status: "applied" } }; // 已经不在了,目的已经达到
  const current = joinShotDoc(project.shots[index]!, work.boards[op.shot]);
  if (!jsonEqual(current, doc)) return { work, outcome: { status: "conflict", current: cloneJson(current.title ?? current.id) as Json } };
  const lines = linesUsingShot(work, op.shot);
  if (lines.length) return { work, outcome: { status: "rejected", rule: "shape", message: `这一镜还接在剧情线「${lines.join("」「")}」上,不能删` } };
  const shots = project.shots.slice();
  shots.splice(index, 1);
  const { [op.shot]: _drop, ...boards } = work.boards;
  return { work: { ...work, project: { ...project, shots }, boards }, outcome: { status: "applied" } };
}

export function invertShotRowOp(op: ShotRowOp): ShotRowOp {
  return { ...op, op: op.op === "create" ? "remove" : "create" };
}

/** 撤销新建时选「仍然删掉」:按现在的内容删 */
export function keepMineShotRow(op: ShotRowOp, work: WorkCopy): ShotRowOp {
  if (op.op !== "remove") return op;
  const shot = work.project.shots.find((s) => s.id === op.shot);
  return shot ? { ...op, doc: joinShotDoc(shot, work.boards[op.shot]) as unknown as Record<string, unknown> } : op;
}
