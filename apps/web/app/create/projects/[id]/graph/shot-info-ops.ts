/**
 * 剧情分支页改分镜信息(标题、导演意图、所属章节)走分镜操作(ADR-080):
 * 只发改了的字段,每个都带旧值;同一字段在别处也改了才算冲突,冲突的那项不写。
 */
import type { ShotSummary } from "@actiwave/api";
import type { OpOutcome, ShotOp } from "@actiwave/canvas-model";

export type ShotInfoEdit = {
  title: string;
  intent: string;
  /** undefined = 没改章节;null = 改成未分章 */
  chapter?: string | null;
};

const LABEL: Record<string, string> = { title: "标题", intent: "导演意图", chapter: "所属章节" };

export function shotInfoOps(before: Pick<ShotSummary, "title" | "intent" | "chapter">, edit: ShotInfoEdit): ShotOp[] {
  const ops: ShotOp[] = [];
  const set = (field: string, old: string | undefined, value: string | undefined) => {
    if (old === value) return;
    ops.push({
      op: "set",
      target: { kind: "shot" },
      field,
      ...(old !== undefined ? { old } : {}),
      ...(value !== undefined ? { value } : {}),
    });
  };
  set("title", before.title ?? undefined, edit.title);
  set("intent", before.intent ?? "", edit.intent);
  if (edit.chapter !== undefined) set("chapter", before.chapter, edit.chapter ?? undefined);
  return ops;
}

/** 没写成的项,拼成一句给人看的话;都写成了返回 null */
export function shotInfoProblem(ops: ShotOp[], outcomes: OpOutcome[]): string | null {
  const conflicts: string[] = [];
  const rejected: string[] = [];
  outcomes.forEach((o, i) => {
    const op = ops[i];
    const label = op && op.op === "set" ? (LABEL[op.field] ?? op.field) : "这一项";
    if (o.status === "conflict") conflicts.push(label);
    else if (o.status === "rejected") rejected.push(`${label}：${o.message}`);
  });
  const parts: string[] = [];
  if (conflicts.length > 0) {
    parts.push(`${conflicts.join("、")}刚在别处改过，没有覆盖；面板里留着你填的，再点一次保存就用你的`);
  }
  parts.push(...rejected);
  return parts.length > 0 ? parts.join("；") : null;
}
