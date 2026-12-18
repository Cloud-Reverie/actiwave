/**
 * 拼操作:从画面上的内容里读出旧值,拼成带旧值的操作。网页的编辑器和 AI 小秘书用同一份。
 * 没有变化(值一样、要删的已经不在、顺序没变)时返回 undefined,调用方不用发。
 */
import type { Shot } from "@actiwave/dsl";
import type { ShotDoc } from "./doc";
import { cloneJson, jsonEqual } from "./json";
import { readFieldOf, readList, readTarget, type ListRef, type OpTarget, type ShotOp } from "./ops";

/** 改一个字段;value 为 undefined = 去掉这个字段 */
export function setOp(shot: Shot | ShotDoc, target: OpTarget, field: string, value: unknown): ShotOp | undefined {
  const obj = readTarget(shot, target);
  if (!obj) return undefined;
  const old = readFieldOf(obj, field);
  if (jsonEqual(old, value)) return undefined;
  const op: ShotOp = { op: "set", target, field };
  if (old !== undefined) op.old = cloneJson(old);
  if (value !== undefined) op.value = cloneJson(value);
  return op;
}

/** 加一项,排在 after 后面(null = 排第一;undefined = 排最后) */
export function insertOp(shot: Shot | ShotDoc, list: ListRef, item: Record<string, unknown>, after?: string | null): ShotOp {
  const items = readList(shot, list) ?? [];
  const last = items.length > 0 ? (items[items.length - 1]!.id as string) : null;
  return { op: "insert", list, item: cloneJson(item), after: after === undefined ? last : after };
}

/** 删一项:带上整项和它原来排在谁后面,撤销时原样加回 */
export function deleteOp(shot: Shot | ShotDoc, list: ListRef, id: string): ShotOp | undefined {
  const items = readList(shot, list);
  const i = items?.findIndex((x) => x.id === id) ?? -1;
  if (!items || i < 0) return undefined;
  return { op: "delete", list, id, old: cloneJson(items[i]!), after: i > 0 ? (items[i - 1]!.id as string) : null };
}

/** 调顺序:挪到 after 后面(null = 排第一) */
export function moveOp(shot: Shot | ShotDoc, list: ListRef, id: string, after: string | null): ShotOp | undefined {
  const items = readList(shot, list);
  const i = items?.findIndex((x) => x.id === id) ?? -1;
  if (!items || i < 0 || after === id) return undefined;
  const oldAfter = i > 0 ? (items[i - 1]!.id as string) : null;
  if (oldAfter === after) return undefined;
  return { op: "move", list, id, after, oldAfter };
}

/** 挪到第 index 位(0 起;按挪走之后的列表算):拖动排序用 */
export function moveToIndexOp(shot: Shot | ShotDoc, list: ListRef, id: string, index: number): ShotOp | undefined {
  const items = readList(shot, list);
  if (!items) return undefined;
  const rest = items.filter((x) => x.id !== id);
  const at = Math.max(0, Math.min(index, rest.length));
  return moveOp(shot, list, id, at === 0 ? null : (rest[at - 1]!.id as string));
}
