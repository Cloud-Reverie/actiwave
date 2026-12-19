/**
 * 改动卡片上的一行(方案「对话里的卡片」):按资源分组的逐项差异,每项标出「原」和「改」。
 * 按改动项算,不做文本比对:操作自带旧值和新值。位置写人话(第几拍、谁的台词),名字取改动之前的作品,新加的取工作副本。
 * 连带影响写在 notes 里:要重新配音的台词、会标「剧本已改」的视频提示词、删拍时一并清掉的画布板设置。
 */
import { fieldSpec, PROJECT_FIELDS, type ShotOp } from "@actiwave/canvas-model";
import type { Beat, DialogueLine, Project, Shot } from "@actiwave/dsl";
import { codexFieldSpec, newCodexCard, type CodexOp } from "./codex-ops";
import type { StagedChange, WorkCopy } from "./changeset";
import { clip } from "./format";

export type ChangeKind = "set" | "insert" | "delete" | "move" | "create" | "remove";

export interface ChangeGroup {
  res: StagedChange["res"];
  /** 分镜 id、条目 id;作品信息是 "project" */
  id: string;
  title: string;
}

export interface ChangeView {
  id: string;
  group: ChangeGroup;
  /** 在哪里:「第 2 拍 · 沈砚」 */
  where: string;
  /** 改的是什么:「台词」「新加一句」 */
  field: string;
  kind: ChangeKind;
  before: string | null;
  after: string | null;
  notes: string[];
}

const VALUE_MAX = 600;

export function valueText(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return clip(JSON.stringify(v), VALUE_MAX);
}

const lineText = (l: { speaker?: unknown; text?: unknown }) => `${String(l.speaker ?? "")}:${String(l.text ?? "")}`;

function beatAt(shot: Shot | undefined, beatId: string): { n: number; beat: Beat } | undefined {
  const i = shot?.beats.findIndex((b) => b.id === beatId) ?? -1;
  return i >= 0 ? { n: i + 1, beat: shot!.beats[i]! } : undefined;
}

function lineOf(shot: Shot | undefined, beatId: string, lineId: string): DialogueLine | undefined {
  return beatAt(shot, beatId)?.beat.dialogue.find((l) => l.id === lineId);
}

function shotTitle(shot: Shot | undefined, id: string): string {
  return shot?.title?.trim() || id;
}

/** AI 写的视频提示词会因为这一拍的剧本改了而标「剧本已改」 */
function promptNote(beat: Beat | undefined, kind: "beat" | "line", field: string): string | undefined {
  if (!beat || beat.videoprompt?.src !== "ai") return undefined;
  return fieldSpec(kind, field)?.feeds ? "这一拍 AI 写的视频提示词会标上「剧本已改」" : undefined;
}

function describeShot(change: Extract<StagedChange, { res: "shot" }>, base: Project, work: Project): Omit<ChangeView, "id" | "group"> {
  const before = base.shots.find((s) => s.id === change.shot);
  const after = work.shots.find((s) => s.id === change.shot);
  const main = change.ops[change.ops.length - 1]! as ShotOp;
  const notes: string[] = [];
  const beatLabel = (beatId: string) => {
    const at = beatAt(after, beatId) ?? beatAt(before, beatId);
    return at ? `第 ${at.n} 拍` : "某一拍";
  };
  switch (main.op) {
    case "set": {
      const t = main.target;
      const label = fieldSpec(t.kind, main.field)?.label ?? main.field;
      if (t.kind === "shot") return { where: "这一镜", field: label, kind: "set", before: valueText(main.old), after: valueText(main.value), notes };
      if (t.kind === "beat") {
        const note = promptNote(beatAt(before, t.beat)?.beat, "beat", main.field);
        if (note) notes.push(note);
        return { where: beatLabel(t.beat), field: label, kind: "set", before: valueText(main.old), after: valueText(main.value), notes };
      }
      if (t.kind === "line") {
        const old = lineOf(before, t.beat, t.line) ?? lineOf(after, t.beat, t.line);
        if (main.field === "text" && old?.voice) notes.push("这句已经配过音,改了以后要重新配音");
        const note = promptNote(beatAt(before, t.beat)?.beat, "line", main.field);
        if (note) notes.push(note);
        return { where: `${beatLabel(t.beat)} · ${old?.speaker ?? "台词"}`, field: label, kind: "set", before: valueText(main.old), after: valueText(main.value), notes };
      }
      if (t.kind === "choice") {
        const card = before?.choices.find((c) => c.id === t.choice);
        return { where: `选择卡${card ? `(${beatLabel(card.anchorBeat)}之后)` : ""}`, field: label, kind: "set", before: valueText(main.old), after: valueText(main.value), notes };
      }
      if (t.kind === "option") {
        const option = before?.choices.find((c) => c.id === t.choice)?.options.find((o) => o.id === t.option);
        return { where: `选项「${clip(option?.label ?? t.option, 20)}」`, field: label, kind: "set", before: valueText(main.old), after: valueText(main.value), notes };
      }
      return { where: "画布板", field: label, kind: "set", before: valueText(main.old), after: valueText(main.value), notes };
    }
    case "insert": {
      if (main.list.kind === "lines") {
        return { where: beatLabel(main.list.beat), field: "新加一句", kind: "insert", before: null, after: lineText(main.item), notes };
      }
      if (main.list.kind === "beats") {
        const item = main.item as Partial<Beat>;
        const lines = (item.dialogue ?? []).map(lineText);
        const text = [item.description ? `情节:${item.description}` : "", ...lines].filter(Boolean).join("\n");
        return { where: `新的一拍(${beatLabel(String(item.id))})`, field: "新加一拍", kind: "insert", before: null, after: text || "(空的一拍)", notes };
      }
      return { where: "这一镜", field: "新加", kind: "insert", before: null, after: valueText(main.item), notes };
    }
    case "delete": {
      if (main.list.kind === "lines") {
        if ((main.old as Partial<DialogueLine>).voice) notes.push("这句的配音文件留在素材库里");
        return { where: beatLabel(main.list.beat), field: "删去一句", kind: "delete", before: lineText(main.old), after: null, notes };
      }
      if (main.list.kind === "beats") {
        const old = main.old as Partial<Beat>;
        const cascade = change.ops.length - 1;
        if (cascade > 0) notes.push(`画布板上这一拍的 ${cascade} 处连线和设置一并清掉`);
        if (old.video) notes.push("这一拍指定的成片留在素材库里");
        const text = [old.description ? `情节:${old.description}` : "", ...(old.dialogue ?? []).map(lineText)].filter(Boolean).join("\n");
        const at = beatAt(before, main.id);
        return { where: at ? `第 ${at.n} 拍` : "某一拍", field: "删去这一拍", kind: "delete", before: text || "(空的一拍)", after: null, notes };
      }
      return { where: "这一镜", field: "删去", kind: "delete", before: valueText(main.old), after: null, notes };
    }
    case "move": {
      if (main.list.kind === "lines") {
        const line = lineOf(after, main.list.beat, main.id);
        const prev = main.after ? lineOf(after, main.list.beat, main.after) : undefined;
        return {
          where: `${beatLabel(main.list.beat)} · ${line?.speaker ?? "台词"}`, field: "调整顺序", kind: "move",
          before: line ? clip(line.text, 40) : null, after: prev ? `挪到「${clip(lineText(prev), 30)}」之后` : "挪到这一拍开头", notes,
        };
      }
      if (main.list.kind === "beats") {
        const from = beatAt(before, main.id);
        const to = beatAt(after, main.id);
        return { where: from ? `原第 ${from.n} 拍` : "某一拍", field: "调整顺序", kind: "move", before: from ? `第 ${from.n} 拍` : null, after: to ? `第 ${to.n} 拍` : null, notes };
      }
      return { where: "这一镜", field: "调整顺序", kind: "move", before: null, after: null, notes };
    }
  }
}

function describeProject(change: Extract<StagedChange, { res: "project" }>, base: Project): Omit<ChangeView, "id" | "group"> {
  const op = change.ops[change.ops.length - 1]!;
  const spec = PROJECT_FIELDS[op.target.kind].find((f) => f.field === op.field);
  const t = op.target;
  const where = t.kind === "project" ? "作品"
    : t.kind === "chapter" ? `章节「${base.chapters?.find((c) => c.id === t.chapter)?.title ?? t.chapter}」`
      : `变量「${t.entity ? `${base.codex.find((c) => c.id === t.entity)?.name ?? t.entity}.` : ""}${t.key}」`;
  return { where, field: spec?.label ?? op.field, kind: "set", before: valueText(op.old), after: valueText(op.value), notes: [] };
}

function describeCodex(change: Extract<StagedChange, { res: "codex" }>, base: Project, work: Project): Omit<ChangeView, "id" | "group"> {
  const op = change.ops[change.ops.length - 1]! as CodexOp;
  switch (op.op) {
    case "create": {
      const card = newCodexCard(op.card);
      return { where: "设定", field: "新建条目", kind: "create", before: null, after: [card.name, card.profile].filter(Boolean).join("\n"), notes: [] };
    }
    case "remove": return { where: "设定", field: "去掉条目", kind: "remove", before: valueText((op.old as { name?: unknown }).name), after: null, notes: [] };
    case "set": {
      const card = base.codex.find((c) => c.id === op.entity) ?? work.codex.find((c) => c.id === op.entity);
      const label = card ? codexFieldSpec(card.type, op.field)?.label ?? op.field : op.field;
      return { where: card?.name ?? op.entity, field: label, kind: "set", before: valueText(op.old), after: valueText(op.value), notes: [] };
    }
  }
}

function groupOf(change: StagedChange, base: Project, work: Project): ChangeGroup {
  switch (change.res) {
    case "shot": {
      const shot = base.shots.find((s) => s.id === change.shot) ?? work.shots.find((s) => s.id === change.shot);
      return { res: "shot", id: change.shot, title: shotTitle(shot, change.shot) };
    }
    case "project": return { res: "project", id: "project", title: "作品信息" };
    case "codex": {
      const op = change.ops[0]!;
      const id = op.op === "create" ? op.card.id : op.entity;
      const name = base.codex.find((c) => c.id === id)?.name ?? work.codex.find((c) => c.id === id)?.name ?? (op.op === "create" ? op.card.name : id);
      return { res: "codex", id, title: name };
    }
  }
}

/** 改动集的每一项 → 卡片上的一行;base 是暂存之前的作品,work 是工作副本 */
export function describeChanges(base: WorkCopy, work: WorkCopy, staged: readonly StagedChange[]): ChangeView[] {
  return staged.map((change) => {
    const group = groupOf(change, base.project, work.project);
    const body = change.res === "shot" ? describeShot(change, base.project, work.project)
      : change.res === "project" ? describeProject(change, base.project)
        : describeCodex(change, base.project, work.project);
    return { id: change.id, group, ...body };
  });
}

/** 一行文字的摘要(工具结果、给模型看的改动清单) */
export function changeLine(v: ChangeView): string {
  const arrow = v.kind === "set" ? `:「${clip(v.before ?? "(空)", 40)}」→「${clip(v.after ?? "(空)", 40)}」`
    : v.after ? `:${clip(v.after, 60)}` : v.before ? `:${clip(v.before, 60)}` : "";
  return `[${v.id}] ${v.group.title} · ${v.where} · ${v.field}${arrow}`;
}
