/**
 * 第二期的多语言与发布前检查工具(ADR-088):
 * - l10n_status(读):各语言的完成度,某种语言还缺哪些、哪些原文改过了,带条目名、位置、原文和现在的译文;
 * - publish_check(读):在工作副本上跑一遍发布时的检查(校验、章节覆盖、选角卡绑定剧情线、对玩家开放的语言有没有译完),只列缺项,不发布;
 *   素材文件齐不齐要到发布时在服务端查,这里说明一句;
 * - l10n_edit(暂存):改某种语言的译文,一条一项;空字符串 = 删掉这种语言的译文(回到原文或回退语言)。
 * 批量补翻(l10n_translate)要花钱,走需确认的流程,不在这里。
 */
import { z } from "zod";
import { chapterCoverageIssues, CONTENT_LANGS, langFallbacks, projectWarnings, validateProject, type LocalizationUnit } from "@actiwave/dsl";
import type { ChangeDraft } from "./changeset";
import type { EditPlan, EditTool } from "./edit-tools";
import type { EditContext } from "./edit-refs";
import { clip } from "./format";
import { countsOf, entryOf, keyOf, langName, ownText, textsOf, unitsOf, type L10nState } from "./l10n";
import { candidates, findShot, type ReadTool, type WorkView } from "./read-tools";
import { ToolInputError, type ToolOutput, type ToolSpec } from "./tools";

const json = (value: unknown) => JSON.stringify(value);

function stateOrThrow(l10n: L10nState | undefined): L10nState {
  if (!l10n || !l10n.targets.length) {
    const source = l10n?.source ?? "zh";
    const addable = CONTENT_LANGS.filter((l) => !source.startsWith(l)).map(langName).join("、");
    throw new ToolInputError(`这部作品还没有加上别的语言。语言要用户自己在作品的「翻译」页(或发布页的「语言」)加上,目前能加的只有:${addable}。`);
  }
  return l10n;
}

/** 语言写法:代码(en、ja)或中文名(英语、日语) */
export function langOrThrow(state: L10nState, ref: string | undefined): string {
  if (!ref) {
    if (state.targets.length === 1) return state.targets[0]!.lang;
    throw new ToolInputError(`作品加了 ${state.targets.length} 种语言:${state.targets.map((t) => `${langName(t.lang)}(${t.lang})`).join("、")},要指明是哪一种。`);
  }
  const key = ref.trim();
  const bare = (name: string) => name.replace(/[语文]$/, "");
  const hit = state.targets.find((t) => t.lang.toLowerCase() === key.toLowerCase() || langName(t.lang) === key || bare(langName(t.lang)) === bare(key));
  if (!hit) throw new ToolInputError(`作品没有加上「${key}」。加上的语言:${state.targets.map((t) => `${langName(t.lang)}(${t.lang})`).join("、") || "没有"}。`);
  return hit.lang;
}

const Lang = z.string().max(40).optional().describe("语言:代码(en、ja)或名称(英语、日语);只加了一种语言时可以不填");

// ---------- l10n_status ----------

export const L10nStatusInput = z.object({
  lang: Lang,
  show: z.enum(["todo", "missing", "stale", "all"]).default("todo").describe("列哪些条目:todo 没译的和原文改过的(默认),missing 只列没译的,stale 只列原文改过的,all 全部"),
  shot: z.string().max(100).optional().describe("只看这一镜(分镜 id 或标题)"),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(40).default(20),
}).strict();

export const l10nStatusSpec: ToolSpec<z.infer<typeof L10nStatusInput>> = {
  name: "l10n_status",
  label: "看译文",
  tier: "read",
  description:
    "多语言的完成度:不给 lang 时列出各语言译完多少、原文改过的有多少、还缺多少;给了 lang 再按 show 列出条目," +
    "每条带条目名(entry,用 l10n_edit 改译文时照抄)、位置、原文和现在的译文。台词的条目名按台词 id 写,不怕前后插句。",
  input: L10nStatusInput,
};

function placeOf(unit: LocalizationUnit, view: WorkView): string {
  const m = /^shot\/([^/]+)\/(?:beat\/([^/]+)\/)?/.exec(unit.key);
  const shot = m ? view.project.shots.find((s) => s.id === m[1]) : undefined;
  if (!shot) return unit.label;
  const beat = m?.[2] ? shot.beats.findIndex((b) => b.id === m[2]) : -1;
  return `「${shot.title ?? shot.id}」${beat >= 0 ? `第 ${beat + 1} 拍` : ""} · ${unit.label}`;
}

export function l10nStatus(input: z.infer<typeof L10nStatusInput>, view: WorkView): ToolOutput {
  const state = stateOrThrow(view.l10n);
  const units = unitsOf(view.project, state);
  if (!input.lang && !input.shot && input.show === "todo" && input.offset === 0) {
    const langs = state.targets.map((t) => ({ lang: t.lang, name: langName(t.lang), openToPlayers: t.live, ...countsOf(units, textsOf(state, units, t.lang)) }));
    return {
      text: json({ source: { lang: state.source, name: langName(state.source) }, languages: langs, hint: "给 lang 再调一次可以列出缺的和原文改过的条目" }),
      summary: langs.map((l) => `${l.name} ${l.done}/${l.total}`).join(",") || "没有加上别的语言",
    };
  }
  const lang = langOrThrow(state, input.lang);
  const texts = textsOf(state, units, lang);
  let picked = units;
  if (input.shot) {
    const shot = findShot(view.project, input.shot);
    if (!shot) throw new ToolInputError(`没有找到分镜「${input.shot}」。现有分镜:${candidates(view.project.shots.map((s) => `${s.title ?? s.id}(${s.id})`))}。`);
    picked = units.filter((u) => u.key.startsWith(`shot/${shot.id}/`));
  }
  const statusOf = (u: LocalizationUnit) => {
    const t = texts.get(u.key);
    return !t ? "missing" : t.status;
  };
  const wanted = picked.filter((u) => {
    const st = statusOf(u);
    return input.show === "all" || (input.show === "todo" ? st !== "done" : st === input.show);
  });
  const page = wanted.slice(input.offset, input.offset + input.limit);
  const items = page.map((u) => {
    const t = texts.get(u.key);
    return {
      entry: entryOf(view.project, u.key),
      where: placeOf(u, view),
      source: u.source,
      ...(u.max ? { max: u.max } : {}),
      status: statusOf(u),
      ...(t ? { translation: t.value, ...(t.lang !== lang ? { fromLang: t.lang } : {}), ...(t.status === "stale" && t.row.source ? { translatedFrom: clip(t.row.source, 200) } : {}) } : {}),
    };
  });
  const more = input.offset + page.length < wanted.length;
  return {
    text: json({ lang, name: langName(lang), counts: countsOf(units, texts), total: wanted.length, offset: input.offset, items, ...(more ? { next: `还有 ${wanted.length - input.offset - page.length} 条,offset=${input.offset + page.length} 取下一页` } : {}) }),
    summary: `${langName(lang)}:列出 ${page.length} 条(共 ${wanted.length} 条)`,
  };
}

// ---------- publish_check ----------

export const PublishCheckInput = z.object({}).strict();

export const publishCheckSpec: ToolSpec<z.infer<typeof PublishCheckInput>> = {
  name: "publish_check",
  label: "发布前检查",
  tier: "read",
  description:
    "按发布时的规则检查作品(包括还没应用的暂存修改):会拦住发布的错误、章节覆盖、选角卡有没有绑上每条剧情线、对玩家开放的语言有没有译完,以及不拦发布的提醒。" +
    "只检查,不发布;发布和下线由用户自己在作品页操作。",
  input: PublishCheckInput,
};

export function publishCheck(_input: z.infer<typeof PublishCheckInput>, view: WorkView): ToolOutput {
  const { project } = view;
  const list = (items: Array<{ at: string; message: string }>) => items.slice(0, 30).map((i) => ({ at: i.at, message: i.message }));
  const blocking = [...validateProject(project), ...chapterCoverageIssues(project)];
  if (project.selection) {
    const bound = new Set(project.selection.candidates.map((c) => c.storyline));
    const loose = project.storylines.filter((l) => !bound.has(l.id));
    if (loose.length) blocking.push({ at: "selection", message: `这些剧情线没有绑到选角卡上,玩家进不去:${loose.map((l) => l.title || l.id).join("、")}` });
  }
  const languages: Array<Record<string, unknown>> = [];
  if (view.l10n?.targets.length) {
    const units = unitsOf(project, view.l10n);
    for (const t of view.l10n.targets) {
      const c = countsOf(units, textsOf(view.l10n, units, t.lang));
      languages.push({ lang: t.lang, name: langName(t.lang), openToPlayers: t.live, ...c,
        ...(t.live && c.missing + c.stale > 0 ? { note: `对玩家开放,但还有 ${c.missing} 条没译、${c.stale} 条原文改过;发布不拦,玩家会在这些地方看到原文` } : {}) });
    }
  }
  const warnings = projectWarnings(project);
  return {
    text: json({
      canPublish: blocking.length === 0,
      blocking: list(blocking),
      warnings: list(warnings),
      languages,
      note: "素材文件(图片、视频、配音)齐不齐要到发布时检查;发布由用户在作品页操作。",
    }),
    summary: blocking.length ? `有 ${blocking.length} 处会拦住发布` : `可以发布${warnings.length ? `,有 ${warnings.length} 条提醒` : ""}`,
  };
}

export const L10N_READ_TOOLS: ReadTool[] = [
  { spec: l10nStatusSpec, run: l10nStatus },
  { spec: publishCheckSpec, run: publishCheck },
];

// ---------- l10n_edit ----------

export const L10nEditInput = z.object({
  lang: Lang,
  edits: z.array(z.object({
    entry: z.string().min(1).max(300).describe("条目名,从 l10n_status 的结果里照抄"),
    text: z.string().max(4000).describe("新的译文;空字符串 = 删掉这种语言的译文"),
  }).strict()).min(1).max(40),
}).strict();

export const l10nEditSpec: ToolSpec<z.infer<typeof L10nEditInput>> = {
  name: "l10n_edit",
  label: "改译文",
  tier: "stage",
  description:
    "改某种语言的译文(一次可以改多条)。先用 l10n_status 拿到条目名和原文。只改译文,不动原文;要改原文用 shot_edit 等工具。" +
    "人名和 @ 引用按这种语言里已有的译名写,长度不超过原文的上限。修改只进暂存区,用户确认后才写进作品。" +
    "整批补翻缺的译文用 l10n_translate(要花点数,需要用户确认)。",
  input: L10nEditInput,
};

function l10nEditPlan(input: z.infer<typeof L10nEditInput>, ctx: EditContext): EditPlan {
  const state = stateOrThrow(ctx.work.l10n);
  const lang = langOrThrow(state, input.lang);
  const project = ctx.work.project;
  const units = unitsOf(project, state);
  const drafts: ChangeDraft[] = [];
  for (const edit of input.edits) {
    const key = keyOf(project, edit.entry.trim());
    const unit = key ? units.find((u) => u.key === key) : undefined;
    if (!unit) throw new ToolInputError(`没有条目「${edit.entry}」(原文可能已删掉)。先用 l10n_status 列出条目,条目名照抄。`);
    const text = edit.text.trim();
    if (unit.max && [...text].length > unit.max * 3) throw new ToolInputError(`「${edit.entry}」的译文太长了(原文上限 ${unit.max} 字)。`);
    const now = ownText(state, units, lang, unit.key);
    if ((now?.value ?? "") === text) continue;
    drafts.push({
      res: "l10n",
      ops: [{
        op: "set", lang, entry: entryOf(project, unit.key),
        old: now ? { value: now.value, source: now.row.source ?? "", ...(now.row.origin ? { origin: now.row.origin } : {}), ...(now.row.reviewed !== undefined ? { reviewed: now.row.reviewed } : {}) } : null,
        value: text ? { value: text, source: unit.source } : null,
      }],
    });
  }
  return { drafts, note: `${langName(lang)}的译文` };
}

export const L10N_EDIT_TOOLS: EditTool[] = [{ spec: l10nEditSpec, plan: l10nEditPlan } as EditTool];

/** 回退链(给服务端读译文行用) */
export const l10nLangsToLoad = (targets: readonly { lang: string }[]) => [...new Set(targets.flatMap((t) => langFallbacks(t.lang)))];
