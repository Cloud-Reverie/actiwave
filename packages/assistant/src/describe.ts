/**
 * 改动卡片上的一行(方案「对话里的卡片」):按资源分组的逐项差异,每项标出「原」和「改」。
 * 按改动项算,不做文本比对:操作自带旧值和新值。位置写人话(第几拍、谁的台词),名字取改动之前的作品,新加的取工作副本。
 * 连带影响写在 notes 里:要重新配音的台词、会标「剧本已改」的视频提示词、删拍时一并清掉的画布板设置。
 */
import { fieldSpec, PROJECT_FIELDS, type GraphOp, type RouteOp, type ShotOp } from "@actiwave/canvas-model";
import { parseVoiceRef, type Beat, type ChapterRoute, type ChoiceCard, type ChoiceOption, type Condition, type DialogueLine, type Project, type Shot, type ShotEnding, type VarEffect, type VariableDecl } from "@actiwave/dsl";
import { codexFieldSpec, newCodexCard, VOICE_FIELD, type CodexOp } from "./codex-ops";
import { shotDocOf, type StagedChange, type WorkCopy } from "./changeset";
import { boardFieldText, nodeLabel } from "./board-view";
import { bgmText, secondsText, TRANSITION_TEXT } from "./beat-look";
import { beatsWithOwnModel, GEN_FIELD_LABELS, modelLabel, type GenOp } from "./gen";
import { NARRATOR } from "./search";
import { clip, conditionText, effectText, namesOf, type Names } from "./format";
import { keyOf, langName, unitsOf } from "./l10n";
import { lockedText, ROUTE_FIELD_LABELS, routeFieldText, routeText } from "./route-view";
import { dubbedNote, voiceLabel } from "./voice-names";

export type ChangeKind = "set" | "insert" | "delete" | "move" | "create" | "remove";

/** 卡片上的分组:新建的分镜和它所在的分镜同组(res 记成 shot) */
export type GroupRes = "shot" | "project" | "codex" | "graph" | "route" | "l10n";

export interface ChangeGroup {
  res: GroupRes;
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
  /** 选音色的项:新音色的 id,卡片上按它试听(ADR-095) */
  voice?: string;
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

const TONE: Record<string, string> = { good: "好结局", neutral: "中性结局", bad: "坏结局" };

function bothNames(base: Project, work: Project): Names {
  const a = namesOf(base);
  const b = namesOf(work);
  return { entity: (id) => (a.entity(id) !== id ? a.entity(id) : b.entity(id)), shot: (id) => (a.shot(id) !== id ? a.shot(id) : b.shot(id)), chapter: (id) => (a.chapter(id) !== id ? a.chapter(id) : b.chapter(id)) };
}

function effectsText(list: unknown, names: Names): string | null {
  if (!Array.isArray(list) || list.length === 0) return null;
  return (list as VarEffect[]).map((e) => effectText(e, names)).join(",");
}

/** 分镜里结构字段的值写成人话:章节写章节名,去向写分镜名,条件、效果、结局信息写成一行 */
function fieldValue(field: string, v: unknown, names: Names, base: Project, work: Project): string | null {
  if (field === "transition") return TRANSITION_TEXT[(v ?? "fade") as keyof typeof TRANSITION_TEXT] ?? valueText(v);
  if (v === undefined || v === null) return null;
  switch (field) {
    case "chapter": return [...(base.chapters ?? []), ...(work.chapters ?? [])].find((c) => c.id === v)?.title ?? String(v);
    case "goto": case "ending.hintShot": return `「${names.shot(String(v))}」`;
    case "condition": return conditionText(v as Condition, names) || null;
    case "effects": return effectsText(v, names);
    case "ending.tone": return TONE[String(v)] ?? String(v);
    case "ending.recap": return v ? "结局后出本章结算" : "结局后不出本章结算";
    case "revisit": return v ? "问询(问完回到这张卡)" : "普通选项";
    case "videoprompt": return typeof v === "object" && v && "text" in v ? String((v as { text: unknown }).text) : valueText(v);
    case "echoes": return Array.isArray(v) ? v.map((e: { speaker: string; text: string }) => `${names.entity(e.speaker)}:${e.text}`).join("\n") : valueText(v);
    case "anchorBeat": return valueText(v);
    case "durationMs": return typeof v === "number" ? secondsText(v) : valueText(v);
    default: return valueText(v);
  }
}

function optionText(o: Partial<ChoiceOption>, names: Names): string {
  const extra = [
    o.goto ? `去「${names.shot(o.goto)}」` : "",
    o.condition ? `出现条件 ${conditionText(o.condition, names)}` : "",
    effectsText(o.effects, names) ?? "",
    o.revisit ? "问询" : "",
  ].filter(Boolean);
  return `${o.label ?? ""}${extra.length ? `(${extra.join(";")})` : ""}`;
}

function describeShot(change: Extract<StagedChange, { res: "shot" }>, baseWork: WorkCopy, workCopy: WorkCopy): Omit<ChangeView, "id" | "group"> {
  const base = baseWork.project;
  const work = workCopy.project;
  const names = bothNames(base, work);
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
      const was = fieldValue(main.field, main.old, names, base, work);
      const now = fieldValue(main.field, main.value, names, base, work);
      if (t.kind === "shot" && main.field === "bgm") {
        const music = { music: workCopy.music ?? baseWork.music ?? [] };
        return { where: "这一镜", field: label, kind: "set", before: bgmText(music, main.old), after: bgmText(music, main.value), notes };
      }
      if (t.kind === "shot") return { where: main.field.startsWith("ending.") || main.field === "echoes" ? "结局信息" : "这一镜", field: label, kind: "set", before: was, after: now, notes };
      if (t.kind === "beat") {
        const note = promptNote(beatAt(before, t.beat)?.beat, "beat", main.field);
        if (note) notes.push(note);
        if (main.field === "videoprompt" && main.value === undefined) notes.push("清空后回到跟随剧本");
        return { where: beatLabel(t.beat), field: label, kind: "set", before: was, after: now, notes };
      }
      if (t.kind === "line") {
        const old = lineOf(before, t.beat, t.line) ?? lineOf(after, t.beat, t.line);
        if (main.field === "text" && old?.voice) notes.push("这句已经配过音,改了以后要重新配音");
        const note = promptNote(beatAt(before, t.beat)?.beat, "line", main.field);
        if (note) notes.push(note);
        return { where: `${beatLabel(t.beat)} · ${old?.speaker ?? "台词"}`, field: label, kind: "set", before: valueText(main.old), after: valueText(main.value), notes };
      }
      if (t.kind === "choice") {
        const card = (before ?? after)?.choices.find((c) => c.id === t.choice);
        if (main.field === "anchorBeat") {
          return { where: "选择卡", field: "弹出时机", kind: "set", before: main.old ? `${beatLabel(String(main.old))}之后` : null, after: main.value ? `${beatLabel(String(main.value))}之后` : null, notes };
        }
        return { where: `选择卡${card ? `(${beatLabel(card.anchorBeat)}之后)` : ""}`, field: label, kind: "set", before: valueText(main.old), after: valueText(main.value), notes };
      }
      if (t.kind === "option") {
        const option = (before ?? after)?.choices.find((c) => c.id === t.choice)?.options.find((o) => o.id === t.option);
        return { where: `选项「${clip(option?.label ?? t.option, 20)}」`, field: label, kind: "set", before: fieldValue(main.field, main.old, names, base, work), after: fieldValue(main.field, main.value, names, base, work), notes };
      }
      // 画布板(第三期):来源写成设定名、节点,模型写成名字
      const doc = shotDocOf(workCopy, change.shot) ?? shotDocOf(baseWork, change.shot);
      if (!doc) return { where: "画布板", field: label, kind: "set", before: valueText(main.old), after: valueText(main.value), notes };
      const codex = [...work.codex, ...base.codex];
      const text = (v: unknown) => boardFieldText(main.field, v, doc, codex, workCopy.models ?? baseWork.models);
      if (change.ops.some((o) => o.op === "insert" && o.list.kind === "nodes")) notes.push("在画布板上加一个图片节点接上");
      if (t.kind === "beatBoard" && main.field === "first" && change.ops.some((o) => o.op === "set" && o.field === "last" && o !== main)) notes.push("尾帧要先有首帧,尾帧一起断开");
      if (t.kind === "beatBoard") return { where: `${beatLabel(t.beat)} · 画布板`, field: label, kind: "set", before: text(main.old), after: text(main.value), notes };
      const node = doc.board.nodes.find((n) => n.id === t.node);
      return { where: `画布板 · ${node ? nodeLabel(doc, node, false) : "已经不在的节点"}`, field: label, kind: "set", before: text(main.old), after: text(main.value), notes };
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
      if (main.list.kind === "choices") {
        const card = main.item as Partial<ChoiceCard>;
        const text = [card.narration ?? "", ...(card.options ?? []).map((o) => `· ${optionText(o, names)}`)].filter(Boolean).join("\n");
        return { where: `${beatLabel(String(card.anchorBeat))}之后`, field: "新加选择卡", kind: "insert", before: null, after: text, notes };
      }
      if (main.list.kind === "options") {
        const card = (after ?? before)?.choices.find((c) => c.id === (main.list as { choice: string }).choice);
        return { where: `选择卡${card ? `(${beatLabel(card.anchorBeat)}之后)` : ""}`, field: "新加选项", kind: "insert", before: null, after: optionText(main.item as Partial<ChoiceOption>, names), notes };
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
      if (main.list.kind === "choices") {
        const card = main.old as Partial<ChoiceCard>;
        const text = [card.narration ?? "", ...(card.options ?? []).map((o) => `· ${optionText(o, names)}`)].filter(Boolean).join("\n");
        return { where: `${beatLabel(String(card.anchorBeat))}之后`, field: "删去选择卡", kind: "delete", before: text, after: null, notes };
      }
      if (main.list.kind === "options") {
        const card = (before ?? after)?.choices.find((c) => c.id === (main.list as { choice: string }).choice);
        return { where: `选择卡${card ? `(${beatLabel(card.anchorBeat)}之后)` : ""}`, field: "删去选项", kind: "delete", before: optionText(main.old as Partial<ChoiceOption>, names), after: null, notes };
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

function varDisplay(v: Partial<VariableDecl>, names: Names): string {
  return `${v.entity ? `${names.entity(v.entity)}.` : ""}${v.key ?? ""}`;
}

function variableText(v: Partial<VariableDecl>): string {
  const type = v.type === "number" ? "数字" : v.type === "boolean" ? "是非" : "文字";
  const range = v.min !== undefined || v.max !== undefined ? `,范围 ${v.min ?? "…"}~${v.max ?? "…"}` : "";
  return [`${type},初始 ${JSON.stringify(v.initial)}${range}`, v.description ?? ""].filter(Boolean).join("\n");
}

function describeProject(change: Extract<StagedChange, { res: "project" }>, base: Project, work: Project): Omit<ChangeView, "id" | "group"> {
  const op = change.ops[change.ops.length - 1]!;
  if (op.op !== "set") {
    const item = (op.op === "insert" ? op.item : op.old) as Record<string, unknown>;
    const inserting = op.op === "insert";
    if (op.list === "chapters") {
      const text = [String(item.title ?? ""), item.epigraph ? `题记:${String(item.epigraph)}` : ""].filter(Boolean).join("\n");
      const routed = !inserting && base.storylines.some((l) => l.route?.stops.some((s) => s.chapter === item.id));
      return { where: `章节「${String(item.title ?? item.id)}」`, field: inserting ? "新加章节" : "删掉章节", kind: inserting ? "insert" : "delete", before: inserting ? null : text, after: inserting ? text : null, notes: routed ? ["它在章节路线上,那一站和接着它的线也跟着没有了"] : [] };
    }
    const names = bothNames(base, work);
    const text = variableText(item as Partial<VariableDecl>);
    return { where: `变量「${varDisplay(item as Partial<VariableDecl>, names)}」`, field: inserting ? "新加变量" : "删掉变量", kind: inserting ? "insert" : "delete", before: inserting ? null : text, after: inserting ? text : null, notes: [] };
  }
  const spec = PROJECT_FIELDS[op.target.kind].find((f) => f.field === op.field);
  const t = op.target;
  const where = t.kind === "project" ? "作品"
    : t.kind === "chapter" ? `章节「${base.chapters?.find((c) => c.id === t.chapter)?.title ?? t.chapter}」`
      : `变量「${t.entity ? `${base.codex.find((c) => c.id === t.entity)?.name ?? t.entity}.` : ""}${t.key}」`;
  if (t.kind === "project" && op.field === "narratorVoice") return voiceView(NARRATOR, spec?.label ?? op.field, op, dubbedNote(base));
  if (op.field === "recap") {
    const names = bothNames(base, work);
    return { where, field: spec?.label ?? op.field, kind: "set", before: recapText(op.old, names), after: recapText(op.value, names), notes: [] };
  }
  return { where, field: spec?.label ?? op.field, kind: "set", before: valueText(op.old), after: valueText(op.value), notes: [] };
}

/** 配音音色:写音色的中文名,带上试听用的 id;已经配好的几句不跟着换 */
function voiceView(where: string, field: string, op: { old?: unknown; value?: unknown }, note: string | undefined): Omit<ChangeView, "id" | "group"> {
  const text = (v: unknown) => (typeof v === "string" ? voiceLabel(v) : null);
  const voice = typeof op.value === "string" && parseVoiceRef(op.value) ? op.value : undefined;
  return { where, field, kind: "set", before: text(op.old), after: text(op.value), notes: note ? [note] : [], ...(voice ? { voice } : {}) };
}

/** 章节结算写成人话:完成事件一行,评语一句一行(有条件的写明条件) */
function recapText(v: unknown, names: Names): string | null {
  if (!v || typeof v !== "object") return valueText(v);
  const r = v as { event?: unknown; quotes?: Array<{ speaker?: unknown; text?: unknown; condition?: Condition }> };
  const quotes = (r.quotes ?? []).map((q) => {
    const when = q.condition ? conditionText(q.condition, names) : "";
    return `${names.entity(String(q.speaker ?? ""))}:${String(q.text ?? "")}${when ? `(${when}时)` : ""}`;
  });
  return clip([`完成事件:${String(r.event ?? "")}`, ...quotes].join("\n"), VALUE_MAX);
}

function describeCodex(change: Extract<StagedChange, { res: "codex" }>, base: Project, work: Project): Omit<ChangeView, "id" | "group"> {
  const op = change.ops[change.ops.length - 1]! as CodexOp;
  switch (op.op) {
    case "create": {
      const card = newCodexCard(op.card);
      return { where: "设定", field: "新建条目", kind: "create", before: null, after: [card.name, card.profile].filter(Boolean).join("\n"), notes: [] };
    }
    case "remove": {
      const old = op.old as { name?: unknown; profile?: unknown; visual?: { slots?: unknown[] } };
      const notes = old.visual?.slots?.length ? ["这个条目的定妆照和槽位图留在素材库里"] : [];
      return { where: "设定", field: "删掉条目", kind: "remove", before: [valueText(old.name), clip(String(old.profile ?? ""), 120)].filter(Boolean).join("\n"), after: null, notes };
    }
    case "set": {
      const card = base.codex.find((c) => c.id === op.entity) ?? work.codex.find((c) => c.id === op.entity);
      const label = card ? codexFieldSpec(card.type, op.field)?.label ?? op.field : op.field;
      if (op.field === VOICE_FIELD) return voiceView(card?.name ?? op.entity, label, op, dubbedNote(base, card));
      return { where: card?.name ?? op.entity, field: label, kind: "set", before: valueText(op.old), after: valueText(op.value), notes: [] };
    }
  }
}

// ---------- 剧情图、新建分镜 ----------

function nodeName(project: Project, line: string, node: string, names: Names): string {
  const n = project.storylines.find((l) => l.id === line)?.graph.nodes.find((x) => x.id === node);
  if (!n) return node;
  return n.kind === "start" ? "开始" : names.shot(n.shot);
}

function edgeText(e: { guard?: Condition; label?: string }, names: Names): string {
  return [e.guard ? `条件 ${conditionText(e.guard, names)}` : "不设条件", e.label ? `连线上写「${e.label}」` : ""].filter(Boolean).join(",");
}

function describeGraph(change: Extract<StagedChange, { res: "graph" }>, base: Project, work: Project): Omit<ChangeView, "id" | "group"> {
  const names = bothNames(base, work);
  const node = (id: string) => {
    const a = nodeName(work, change.line, id, names);
    return a !== id ? a : nodeName(base, change.line, id, names);
  };
  const ops = change.ops as GraphOp[];
  const add = ops.find((o) => o.op === "node-add");
  const remove = ops.find((o) => o.op === "node-remove");
  const notes: string[] = [];
  if (add?.op === "node-add") {
    const into = ops.filter((o): o is Extract<GraphOp, { op: "edge-add" }> => o.op === "edge-add" && o.edge.to === add.node.id);
    const out = ops.filter((o): o is Extract<GraphOp, { op: "edge-add" }> => o.op === "edge-add" && o.edge.from === add.node.id);
    const lines = [
      `${add.node.kind === "ending" ? "结局" : "分镜"}「${names.shot(add.node.shot)}」`,
      ...into.map((o) => `从「${node(o.edge.from)}」接过来:${edgeText(o.edge, names)}`),
      ...out.map((o) => `往后接「${node(o.edge.to)}」:${edgeText(o.edge, names)}`),
    ];
    for (const o of ops) {
      if (o.op === "edge-remove" && into.some((i) => i.edge.from === o.edge.from) && out.some((i) => i.edge.to === o.edge.to)) {
        notes.push(`插在「${node(o.edge.from)}」和「${node(o.edge.to)}」之间,原来两镜直连的那条连线换成经过它`);
      }
    }
    return { where: into.length ? `「${node(into[0]!.edge.from)}」之后` : "剧情线上", field: "加进剧情线", kind: "insert", before: null, after: lines.join("\n"), notes };
  }
  if (remove?.op === "node-remove") {
    const cut = ops.filter((o) => o.op === "edge-remove").length;
    if (cut) notes.push(`连着它的 ${cut} 条连线一并删掉`);
    notes.push("这一镜的内容还在,只是不在这条剧情线上了");
    return { where: "剧情线上", field: "从剧情线拿掉", kind: "remove", before: `${remove.node.kind === "ending" ? "结局" : "分镜"}「${names.shot(remove.node.shot)}」`, after: null, notes };
  }
  const main = ops[ops.length - 1]!;
  switch (main.op) {
    case "node-kind": {
      const label = (k: string) => (k === "ending" ? "结局" : "普通分镜");
      return { where: `「${node(main.node)}」`, field: "是不是结局", kind: "set", before: label(main.old), after: label(main.value), notes };
    }
    case "edge-add":
      return { where: `「${node(main.edge.from)}」→「${node(main.edge.to)}」`, field: "新连线", kind: "insert", before: null, after: edgeText(main.edge, names), notes };
    case "edge-remove":
      return { where: `「${node(main.edge.from)}」→「${node(main.edge.to)}」`, field: "删掉连线", kind: "delete", before: edgeText(main.edge, names), after: null, notes };
    case "edge-set": {
      const text = (v: unknown) => (v === undefined || v === null ? null : main.field === "guard" ? conditionText(v as Condition, names) : String(v));
      return { where: `「${node(main.from)}」→「${node(main.to)}」`, field: main.field === "guard" ? "条件" : "连线文字", kind: "set", before: text(main.old), after: text(main.value), notes };
    }
    case "edge-move":
      return { where: `「${node(main.from)}」→「${node(main.to)}」`, field: "调整先后", kind: "move", before: `第 ${main.oldAt + 1} 条`, after: `第 ${main.at + 1} 条`, notes: ["同一镜往后的连线按先后判断条件,第一条满足的通行"] };
    default:
      return { where: "剧情线上", field: "改剧情图", kind: "set", before: null, after: null, notes };
  }
}

/** 章节路线的这一项(ADR-097):整条打开、接线断线、加减章,或改一章、改选路页的一个设置 */
function describeRoute(change: Extract<StagedChange, { res: "route" }>, base: Project, work: Project): Omit<ChangeView, "id" | "group"> {
  const names = bothNames(base, work);
  const at = (id: string) => `「${names.chapter(id)}」`;
  const ops = change.ops as RouteOp[];
  const main = ops[ops.length - 1]!;
  const whole = "整条路线";
  switch (main.op) {
    case "route-create":
      return { where: whole, field: "打开章节路线", kind: "create", before: null, after: routeText(main.route, names), notes: ["打开以后,走完一章由玩家自己挑下一章;关上就回到一章接一章"] };
    case "route-remove":
      return { where: whole, field: "去掉章节路线", kind: "remove", before: routeText(main.route, names), after: null, notes: ["章和分镜都还在,玩起来一章接一章"] };
    case "link-add": {
      const added = ops.flatMap((o) => (o.op === "stop-add" ? [at(o.stop.chapter)] : []));
      return { where: `${at(main.link.from)}→${at(main.link.to)}`, field: "新接线", kind: "insert", before: null, after: `走完${at(main.link.from)}可以去${at(main.link.to)}`, notes: added.length ? [`${added.join("、")}原来不在路线上,一起加进来`] : [] };
    }
    case "link-remove":
      return { where: `${at(main.link.from)}→${at(main.link.to)}`, field: "断开接线", kind: "set", before: `走完${at(main.link.from)}可以去${at(main.link.to)}`, after: "不能直接去", notes: [] };
    case "stop-add":
      return { where: at(main.stop.chapter), field: "加进路线", kind: "insert", before: null, after: at(main.stop.chapter), notes: [] };
    case "stop-remove": {
      const cut = ops.filter((o) => o.op === "link-remove").length;
      return { where: at(main.stop.chapter), field: "移出路线", kind: "remove", before: at(main.stop.chapter), after: null, notes: [...(cut ? [`接着它的 ${cut} 条线一并断开`] : []), "章和里面的分镜都还在,只是玩家在选路页上去不了"] };
    }
    case "route-set":
      return { where: main.field === "on" ? whole : "选路页", field: ROUTE_FIELD_LABELS[main.field]!, kind: "set", before: routeFieldText(main.field, main.old, names), after: routeFieldText(main.field, main.value, names), notes: main.field === "on" && !main.value ? ["接好的线留着,玩起来一章接一章"] : [] };
    case "stop-set": {
      const route = [work, base].flatMap((p) => p.storylines.find((l) => l.id === change.line)?.route ?? [])[0];
      const prev = route?.links.filter((l) => l.to === main.chapter).length;
      const stop = work.storylines.find((l) => l.id === change.line)?.route?.stops.find((s) => s.chapter === main.chapter);
      const notes = main.field === "condition" && main.value && stop ? [`没满足的玩家在选路页上看到的是:${lockedText(stop)}`] : [];
      return { where: at(main.chapter), field: ROUTE_FIELD_LABELS[main.field]!, kind: "set", before: routeFieldText(main.field, main.old, names, prev), after: routeFieldText(main.field, main.value, names, prev), notes };
    }
  }
}

function shotText(shot: Partial<Shot>, names: Names): string {
  const parts = [
    shot.intent ? `导演意图:${shot.intent}` : "",
    ...(shot.beats ?? []).map((b, i) => [`第 ${i + 1} 拍:${b.description ?? ""}`, ...(b.dialogue ?? []).map((l) => `  ${lineText(l)}`)].join("\n")),
    ...(shot.choices ?? []).map((c) => `选择卡:${[c.narration, ...c.options.map((o) => optionText(o, names))].filter(Boolean).join(" / ")}`),
  ].filter(Boolean);
  return clip(parts.join("\n"), VALUE_MAX);
}

function describeNewShot(change: Extract<StagedChange, { res: "newshot" }>, base: Project, work: Project): Omit<ChangeView, "id" | "group"> {
  const op = change.ops[0]!;
  const doc = op.doc as Partial<Shot> & { ending?: ShotEnding };
  const names = bothNames(base, work);
  const chapter = doc.chapter ? fieldValue("chapter", doc.chapter, names, base, work) : null;
  const notes = chapter ? [`归到章节「${chapter}」`] : [];
  if (op.op === "create") return { where: "新分镜", field: "新建分镜", kind: "create", before: null, after: `「${doc.title ?? change.shot}」\n${shotText(doc, names)}`, notes };
  return { where: "这一镜", field: "删掉新建的分镜", kind: "remove", before: `「${doc.title ?? change.shot}」`, after: null, notes };
}

/** 译文这一行:位置写「哪一镜第几拍 · 对白 · 谁」,说明里带原文 */
function describeL10n(change: Extract<StagedChange, { res: "l10n" }>, base: WorkCopy, work: WorkCopy): Omit<ChangeView, "id" | "group"> {
  const op = change.ops[0]!;
  const unit = [work, base].flatMap((w) => {
    const key = w.l10n ? keyOf(w.project, op.entry) : undefined;
    const hit = key ? unitsOf(w.project, w.l10n!).find((u) => u.key === key) : undefined;
    return hit ? [{ unit: hit, project: w.project }] : [];
  })[0];
  let where = op.entry;
  if (unit) {
    const m = /^shot\/([^/]+)\/(?:beat\/([^/]+)\/)?/.exec(unit.unit.key);
    const shot = m ? unit.project.shots.find((s) => s.id === m[1]) : undefined;
    const beat = shot && m?.[2] ? shot.beats.findIndex((b) => b.id === m[2]) : -1;
    where = `${shot ? `「${shotTitle(shot, shot.id)}」${beat >= 0 ? `第 ${beat + 1} 拍` : ""} · ` : ""}${unit.unit.label}`;
  }
  const notes = unit ? [`原文:${clip(unit.unit.source, 120)}`] : [];
  const kind = op.old && op.value ? "set" : op.value ? "insert" : "delete";
  return { where, field: "译文", kind, before: op.old?.value ?? null, after: op.value?.value ?? null, notes };
}

/** 作品的生成默认(第三期):一项里可能同时换模型和分辨率,写成一行 */
function describeGen(change: Extract<StagedChange, { res: "gen" }>, base: WorkCopy, work: WorkCopy): Omit<ChangeView, "id" | "group"> {
  const models = work.models ?? base.models;
  const shown = (op: GenOp, v: string | undefined) => {
    if (v === undefined) return op.field === "resolution" ? "模型默认档" : "跟随后台默认";
    return op.field === "resolution" ? v : modelLabel(models, v) ?? v;
  };
  const side = (which: "old" | "value") => change.ops.map((op) => `${GEN_FIELD_LABELS[op.field]}:${shown(op, op[which])}`).join("\n");
  const notes: string[] = [];
  if (change.ops.some((o) => o.field !== "promptModelKey")) {
    const own = beatsWithOwnModel(work);
    if (own.length) notes.push(`单独选了模型的拍不跟着变:${own.slice(0, 4).join(";")}${own.length > 4 ? ` 等 ${own.length} 镜` : ""}`);
  }
  return { where: "作品", field: "生成默认", kind: "set", before: side("old"), after: side("value"), notes };
}

function groupOf(change: StagedChange, base: Project, work: Project): ChangeGroup {
  switch (change.res) {
    case "l10n": {
      const lang = change.ops[0]!.lang;
      return { res: "l10n", id: lang, title: `译文 · ${langName(lang)}` };
    }
    case "graph": {
      const line = base.storylines.find((l) => l.id === change.line) ?? work.storylines.find((l) => l.id === change.line);
      return { res: "graph", id: change.line, title: `剧情线「${line?.title?.trim() || change.line}」` };
    }
    case "route": {
      const line = base.storylines.find((l) => l.id === change.line) ?? work.storylines.find((l) => l.id === change.line);
      return { res: "route", id: change.line, title: base.storylines.length > 1 ? `章节路线「${line?.title?.trim() || change.line}」` : "章节路线" };
    }
    case "newshot": {
      const title = (change.ops[0]!.doc as { title?: string }).title?.trim() || change.shot;
      return { res: "shot", id: change.shot, title };
    }
    case "shot": {
      const shot = base.shots.find((s) => s.id === change.shot) ?? work.shots.find((s) => s.id === change.shot);
      return { res: "shot", id: change.shot, title: shotTitle(shot, change.shot) };
    }
    case "project":
    case "gen": return { res: "project", id: "project", title: "作品信息" };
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
    const body = change.res === "shot" ? describeShot(change, base, work)
      : change.res === "project" ? describeProject(change, base.project, work.project)
        : change.res === "graph" ? describeGraph(change, base.project, work.project)
        : change.res === "route" ? describeRoute(change, base.project, work.project)
          : change.res === "newshot" ? describeNewShot(change, base.project, work.project)
            : change.res === "l10n" ? describeL10n(change, base, work)
              : change.res === "gen" ? describeGen(change, base, work)
                : describeCodex(change, base.project, work.project);
    return { id: change.id, group, ...body };
  });
}

/** 冲突时「现在的值」里存的不是给人看的文字的几项(时长、过渡、配乐、音色)写成卡片上的样子;别的项返回 undefined,由调用方照常写 */
export function settingText(change: StagedChange, at: number, value: unknown, work: WorkCopy): string | null | undefined {
  const op = change.ops[at] as { op: string; field?: string } | undefined;
  if (change.res === "route") {
    if (op?.op === "route-set" || op?.op === "stop-set") return routeFieldText(op.field!, value, namesOf(work.project));
    return change.ops[at]!.op === "stop-remove" ? "这一章的设置之后被改过" : value ? routeText(value as ChapterRoute, namesOf(work.project)) : null;
  }
  if (op?.op !== "set") return undefined;
  if (change.res === "shot" && (op.field === "durationMs" || op.field === "transition")) return fieldValue(op.field, value, namesOf(work.project), work.project, work.project);
  if (change.res === "shot" && op.field === "bgm") return bgmText(work, value);
  if ((change.res === "codex" && op.field === VOICE_FIELD) || (change.res === "project" && op.field === "narratorVoice")) return typeof value === "string" ? voiceLabel(value) : null;
  return undefined;
}

/** 一行文字的摘要(工具结果、给模型看的改动清单) */
export function changeLine(v: ChangeView): string {
  const arrow = v.kind === "set" ? `:「${clip(v.before ?? "(空)", 40)}」→「${clip(v.after ?? "(空)", 40)}」`
    : v.after ? `:${clip(v.after, 60)}` : v.before ? `:${clip(v.before, 60)}` : "";
  return `[${v.id}] ${v.group.title} · ${v.where} · ${v.field}${arrow}`;
}
