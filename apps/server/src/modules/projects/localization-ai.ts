/**
 * AI 翻译作品内容(ADR-074 第 2 期)的纯函数部分:挑这一批译什么、拼给模型看的条目与词表、收模型的译文。
 * 一次请求只译一批(几十条,一次模型调用),存进译文表;创作端反复调用直到译完,中途关掉页面也不丢进度。
 * 先译名字(作品名、设定集名字与别称、临时说话人)做词表,后面的正文都照词表译,全篇译名一致。
 */
import { z } from "zod";
import {
  extractMentions,
  isCjkLang,
  l10nKey,
  MENTION_RE,
  SENTENCE_STRETCH,
  translationMentions,
  type LocalizableWork,
  type LocalizationUnit,
} from "@actiwave/dsl";
import type { ResolvedText } from "./localization-layers";

/** 一批正文的原文总字数上限:推理模型连思考带输出也要控制在一分钟内(Cloudflare 100 秒上限) */
export const AI_BATCH_CHARS = 1000;
/** 一批最多几条 */
export const AI_BATCH_UNITS = 40;
/** 名字那一批最多几条(名字都短) */
export const AI_NAME_BATCH_UNITS = 120;

const ENTITY_NAME_RE = /^entity\/[^/]+\/(name|aliases)$/;

/** 词表条目:作品名、设定集的名字与别称、临时说话人 */
export function isNameUnit(u: Pick<LocalizationUnit, "key" | "group">): boolean {
  return u.key === l10nKey.workTitle || ENTITY_NAME_RE.test(u.key) || u.group.kind === "speaker";
}

/**
 * 这一轮要 AI 译的条目:还没译的,加上原文改过、由 AI 译的、还没人确认过的。
 * 人写的或人确认过的译文即使原文改了也不动(留给作者在翻译页改)。回退链上一级的译文算已译。
 */
export function aiTodo(units: readonly LocalizationUnit[], texts: ReadonlyMap<string, ResolvedText>, lang: string): LocalizationUnit[] {
  return units.filter((u) => {
    const t = texts.get(u.key);
    if (!t) return true;
    if (t.status === "done") return false;
    return t.lang === lang && t.row.origin === "ai" && !t.row.reviewed;
  });
}

export type AiPhase = "names" | "text";

/** 下一批:名字没译完先译名字;之后按登记顺序(同一幕的条目挨着)取,不超过字数与条数上限 */
export function nextBatch(todo: readonly LocalizationUnit[]): { phase: AiPhase; units: LocalizationUnit[] } {
  const names = todo.filter(isNameUnit);
  if (names.length) return { phase: "names", units: names.slice(0, AI_NAME_BATCH_UNITS) };
  const units: LocalizationUnit[] = [];
  let chars = 0;
  for (const u of todo) {
    const n = [...u.source].length;
    if (units.length && (units.length >= AI_BATCH_UNITS || chars + n > AI_BATCH_CHARS)) break;
    units.push(u);
    chars += n;
  }
  return { phase: "text", units };
}

/** 给模型看的原文:`@名字` 写成 `@{名字}`,引用的边界明确,模型照抄即可 */
export function braceMentions(text: string): string {
  return text.replace(MENTION_RE, (_m, token: string) => `@{${token}}`);
}

/** 自由文字(旁白、对白、简介)的上限只是防灌水,不提给模型,免得它当成目标长度 */
const FREE_TEXT_MAX = 2000;

/** 长度上限的说法:标签按显示宽度(西文约两个字母占一个汉字宽),句子西文放宽到 3 倍 */
export function limitText(u: Pick<LocalizationUnit, "form" | "max">, lang: string): string | undefined {
  if (!u.max || u.max >= FREE_TEXT_MAX) return undefined;
  const cjk = isCjkLang(lang);
  if (u.form === "sentence") return cjk ? `${u.max} 字以内` : `${u.max * SENTENCE_STRETCH} 个字符以内`;
  const each = u.form === "list" ? "每行" : "";
  return cjk ? `${each} ${u.max} 字以内`.trim() : `${each} ${u.max * 2} 个字母以内`.trim();
}

const TYPE_LABELS: Record<string, string> = { character: "人物", scene: "地点", item: "物品", custom: "词条" };

/** 条目在作品里的位置:翻译页的位置说明前面加上所属的幕、章、设定集条目,模型据此把握语境 */
export function whereOf(u: LocalizationUnit, work: Pick<LocalizableWork, "codex" | "shots" | "chapters" | "storylines">): string {
  const id = u.group.id;
  switch (u.group.kind) {
    case "shot": {
      const s = work.shots.find((x) => x.id === id);
      return s?.title ? `分镜「${s.title}」· ${u.label}` : u.label;
    }
    case "chapter": {
      const c = work.chapters?.find((x) => x.id === id);
      return c ? `章节「${c.title}」· ${u.label}` : u.label;
    }
    case "codex": {
      const e = work.codex.find((x) => x.id === id);
      return e ? `设定集${TYPE_LABELS[e.type] ?? ""}「${e.name}」· ${u.label}` : u.label;
    }
    case "storyline": {
      const l = work.storylines.find((x) => x.id === id);
      return l?.title ? `剧情线「${l.title}」· ${u.label}` : u.label;
    }
    default:
      return u.label;
  }
}

/** 一批条目 → 模型输入(一行一条 JSON);id 是批内序号 */
export function promptItems(units: readonly LocalizationUnit[], lang: string, where: (u: LocalizationUnit) => string): string {
  return units
    .map((u, i) => {
      const limit = limitText(u, lang);
      return JSON.stringify({ id: String(i + 1), where: where(u), ...(limit ? { limit } : {}), text: braceMentions(u.source) });
    })
    .join("\n");
}

/** 词表:已经定下的名字译法(原文 → 译文),别称一行一个时用「/」连起来 */
export function glossaryLines(units: readonly LocalizationUnit[], texts: ReadonlyMap<string, ResolvedText>): string {
  const lines: string[] = [];
  for (const u of units) {
    if (!isNameUnit(u)) continue;
    const t = texts.get(u.key);
    if (!t) continue;
    lines.push(`${u.source.split("\n").join(" / ")} → ${t.value.split("\n").join(" / ")}`);
  }
  return lines.join("\n");
}

/** 模型产物:id 有时写成数字,统一成字符串 */
export const AiTranslationSchema = z.object({
  items: z.array(z.object({ id: z.union([z.string(), z.number()]).transform(String), text: z.string() })),
});
export type AiTranslation = z.output<typeof AiTranslationSchema>;

/**
 * 补引用:模型偶尔把 @{名字} 写成了不带记号的名字。原文引用的实体在译文里没引用到、
 * 但译文里出现了它这种语言的名字时,把第一次出现的名字包成 @{名字}。
 */
export function repairMentions(
  unit: Pick<LocalizationUnit, "source">,
  value: string,
  resolve: (token: string) => string | undefined,
  nameOf: (entityId: string) => string | undefined,
): string {
  const wanted = [...new Set(extractMentions(unit.source).map((t) => resolve(t)).filter((v): v is string => Boolean(v)))];
  if (!wanted.length) return value;
  const have = new Set(translationMentions(value).map((t) => resolve(t)));
  let out = value;
  for (const id of wanted) {
    if (have.has(id)) continue;
    const name = nameOf(id);
    if (!name) continue;
    const at = out.indexOf(name);
    if (at < 0 || out.slice(Math.max(0, at - 2), at).includes("@")) continue;
    out = `${out.slice(0, at)}@{${name}}${out.slice(at + name.length)}`;
  }
  return out;
}

/** 收模型的译文:按批内 id 对回条目;空的、对不上的丢掉(下一轮重译);直双引号换成弯引号 */
export function acceptTranslations(
  units: readonly LocalizationUnit[],
  out: AiTranslation,
  fix: (unit: LocalizationUnit, value: string) => string,
): Array<{ unit: LocalizationUnit; value: string }> {
  const accepted = new Map<string, { unit: LocalizationUnit; value: string }>();
  for (const item of out.items) {
    const unit = units[Number(item.id) - 1];
    if (!unit || !/^\d+$/.test(item.id) || accepted.has(unit.key)) continue;
    let value = item.text.trim();
    if (unit.form === "list") value = value.split("\n").map((v) => v.trim()).filter(Boolean).join("\n");
    value = curlyQuotes(value);
    if (!value) continue;
    accepted.set(unit.key, { unit, value: fix(unit, value) });
  }
  return [...accepted.values()];
}

/** 直双引号按开合换成弯引号(译文显示在游戏里,弯引号更好看,也免得模型在 JSON 里写坏) */
export function curlyQuotes(text: string): string {
  let open = true;
  return text.replace(/"/g, () => {
    const q = open ? "“" : "”";
    open = !open;
    return q;
  });
}
