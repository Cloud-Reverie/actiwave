/**
 * 译文(ADR-088,ADR-074 的多语言):工作副本里带上各语言的文字译文,读类工具看覆盖情况,l10n_edit 暂存改译文。
 * - 条目和翻译页同一套登记(dsl localizationUnits)、同一套对法(matchTranslations:行被挪动时按原文找回)。
 * - 给模型看的条目名:台词写成「shot/<分镜>/line/<台词 id>」(按台词 id 认,不怕前面插了一句),别的条目就是译文的键。
 *   应用和撤销时再按当时的位置换算成译文的键;这一句已经不在了就是「目标不在了」。
 * - 改译文的操作带旧值(这种语言自己存的译文,回退链上别的语言的不算),对不上是冲突。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import {
  l10nKey,
  langFallbacks,
  LANG_NAMES,
  localizationUnits,
  matchTranslations,
  type LocalizableWork,
  type LocalizationUnit,
  type Project,
} from "@actiwave/dsl";
import { cloneJson, jsonEqual, type Json, type OpOutcome } from "@actiwave/canvas-model";

/** 一条文字译文(库里的一行) */
export interface L10nRow {
  key: string;
  value: string;
  /** 翻译时的原文;和现在的原文不一样 = 原文已改 */
  source: string | null;
  origin?: "human" | "ai";
  reviewed?: boolean;
}

/** 工作副本里的多语言:原文语言、加上的语言(live = 对玩家开放)、各语言(含回退链上的)的文字译文 */
export interface L10nState {
  source: string;
  targets: Array<{ lang: string; live: boolean }>;
  codexLabels?: Partial<Record<string, string>> | null;
  /** 放视频的拍(「分镜/拍」),这些拍不登记旁白 */
  videoBeats: string[];
  rows: Record<string, L10nRow[]>;
}

export const langName = (lang: string) => LANG_NAMES[lang] ?? lang;

/** 作品的可译条目(和翻译页一样) */
export function unitsOf(project: Project, state: L10nState): LocalizationUnit[] {
  const video = new Set(state.videoBeats);
  const work: LocalizableWork = {
    title: project.meta.title,
    synopsis: project.meta.synopsis ?? null,
    codexLabels: state.codexLabels ?? null,
    selection: project.selection ?? null,
    codex: project.codex,
    storylines: project.storylines,
    shots: project.shots,
    chapters: project.chapters ?? null,
  };
  return localizationUnits(work, { beatShowsNarration: (shot, b) => !(b.id && video.has(`${shot}/${b.id}`)) });
}

export interface ResolvedL10n {
  value: string;
  status: "done" | "stale";
  /** 存在哪种语言下(回退链上的哪一级) */
  lang: string;
  /** 存在哪个键下(行被挪动时和条目的键不一样) */
  from: string;
  row: L10nRow;
}

/** 一种语言的译文:按回退链逐级找,具体的一级优先(同服务端 resolveTexts) */
export function textsOf(state: L10nState, units: readonly LocalizationUnit[], lang: string): Map<string, ResolvedL10n> {
  const out = new Map<string, ResolvedL10n>();
  for (const code of langFallbacks(lang)) {
    const level = state.rows[code] ?? [];
    if (!level.length) continue;
    const byKey = new Map(level.map((r) => [r.key, r]));
    for (const [key, m] of matchTranslations(units, level)) {
      if (!out.has(key)) out.set(key, { value: m.value, status: m.status, lang: code, from: m.from, row: byKey.get(m.from)! });
    }
  }
  return out;
}

// ---------- 条目名 ----------

const LINE_KEY_RE = /^shot\/([^/]+)\/beat\/([^/]+)\/line\/(\d+)$/;
const LINE_ENTRY_RE = /^shot\/([^/]+)\/line\/([^/]+)$/;

/** 译文的键 → 给模型看的条目名(台词按台词 id) */
export function entryOf(project: Project, key: string): string {
  const m = LINE_KEY_RE.exec(key);
  if (!m) return key;
  const line = project.shots.find((s) => s.id === m[1])?.beats.find((b) => b.id === m[2])?.dialogue[Number(m[3])];
  return line ? `shot/${m[1]}/line/${line.id}` : key;
}

/** 条目名 → 现在的位置对应的译文的键;台词不在了返回 undefined */
export function keyOf(project: Project, entry: string): string | undefined {
  const m = LINE_ENTRY_RE.exec(entry);
  if (!m) return entry;
  const shot = project.shots.find((s) => s.id === m[1]);
  for (const beat of shot?.beats ?? []) {
    const i = beat.dialogue.findIndex((l) => l.id === m[2]);
    if (i >= 0) return l10nKey.line(m[1]!, beat.id, i);
  }
  return undefined;
}

// ---------- 改译文的操作 ----------

/** 一条译文:文字、翻译时的原文;撤销时放回原来那条的来源和「看过」标记(小秘书写的记 AI 写、用户在卡片上确认过) */
const L10nValue = z.object({
  value: z.string().min(1).max(4000),
  source: z.string().max(4000),
  origin: z.enum(["human", "ai"]).optional(),
  reviewed: z.boolean().optional(),
}).strict();
export type L10nValue = z.infer<typeof L10nValue>;

export const L10nOp = z.object({
  op: z.literal("set"),
  lang: z.string().min(2).max(20),
  entry: z.string().min(1).max(300),
  /** 这种语言自己存的译文(没有 = null) */
  old: L10nValue.nullable(),
  /** null = 删掉这种语言的译文 */
  value: L10nValue.nullable(),
}).strict();
export type L10nOp = z.infer<typeof L10nOp>;

/** 这种语言自己存的译文(回退链上别的语言的不算) */
export function ownText(state: L10nState, units: readonly LocalizationUnit[], lang: string, key: string): ResolvedL10n | undefined {
  const t = textsOf(state, units, lang).get(key);
  return t && t.lang === lang ? t : undefined;
}

export function applyL10nOp(project: Project, state: L10nState | undefined, op: L10nOp): { l10n: L10nState | undefined; outcome: OpOutcome } {
  if (!state) return { l10n: state, outcome: { status: "rejected", rule: "target-missing", message: "这部作品没有加上别的语言" } };
  if (!state.targets.some((t) => t.lang === op.lang)) {
    return { l10n: state, outcome: { status: "rejected", rule: "target-missing", message: `作品已经没有${langName(op.lang)}了` } };
  }
  const key = keyOf(project, op.entry);
  const units = unitsOf(project, state);
  if (!key || !units.some((u) => u.key === key)) return { l10n: state, outcome: { status: "rejected", rule: "target-missing", message: "原文已经不在了" } };
  const now = ownText(state, units, op.lang, key);
  if (op.value && now?.value === op.value.value) return { l10n: state, outcome: { status: "applied" } };
  if (!op.value && !now) return { l10n: state, outcome: { status: "applied" } };
  if ((now?.value ?? null) !== (op.old?.value ?? null)) {
    return { l10n: state, outcome: { status: "conflict", current: (now ? cloneJson(now.value) : null) as Json } };
  }
  // 挪过位置的句子:旧位置上的那条跟着句子走,新位置存下之后旧位置的删掉
  const rows = (state.rows[op.lang] ?? []).filter((r) => r.key !== key && r.key !== now?.from);
  if (op.value) rows.push({ key, value: op.value.value, source: op.value.source, origin: op.value.origin ?? "ai", reviewed: op.value.reviewed ?? true });
  return { l10n: { ...state, rows: { ...state.rows, [op.lang]: rows } }, outcome: { status: "applied" } };
}

export function invertL10nOp(op: L10nOp): L10nOp {
  return { ...op, old: op.value, value: op.old };
}

/** 冲突时选「用我的」:旧值换成现在的值 */
export function keepMineL10n(op: L10nOp, c: Extract<OpOutcome, { status: "conflict" }>): L10nOp {
  const current = typeof c.current === "string" ? c.current : null;
  return { ...op, old: current === null ? null : { value: current, source: op.old?.source ?? op.value?.source ?? "" } };
}

/** 两份工作副本的译文行差别:要写的(新的和改了的)和要删的键 */
export function l10nWrites(before: L10nState | undefined, after: L10nState | undefined, lang: string): { upserts: L10nRow[]; removes: string[] } {
  const old = new Map((before?.rows[lang] ?? []).map((r) => [r.key, r]));
  const now = new Map((after?.rows[lang] ?? []).map((r) => [r.key, r]));
  return {
    upserts: [...now.values()].filter((r) => !jsonEqual(old.get(r.key) as unknown as Json, r as unknown as Json)),
    removes: [...old.keys()].filter((k) => !now.has(k)),
  };
}

/** 一种语言的完成度 */
export function countsOf(units: readonly LocalizationUnit[], texts: ReadonlyMap<string, ResolvedL10n>): { total: number; done: number; stale: number; missing: number } {
  let done = 0;
  let stale = 0;
  for (const u of units) {
    const t = texts.get(u.key);
    if (t?.status === "done") done++;
    else if (t) stale++;
  }
  return { total: units.length, done, stale, missing: units.length - done - stale };
}
