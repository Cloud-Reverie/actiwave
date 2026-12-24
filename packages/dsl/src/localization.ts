/**
 * 作品内容多语言(ADR-074):原文一份 + 每种语言一层。
 *
 * 本文件是「可译条目登记表」:玩家能看到、听到的作品文字都在 localizationUnits 里登记一次,
 * 条目位置(key)由稳定 id 拼成。翻译页、AI 翻译、完成度统计、发布时的语言叠加层都按这里的 key 读写。
 * 结构(分支、选项、变量、章节归属、拍)不分语言;引用(@、说话人)永远按原文解析,显示时才换成译名。
 *
 * 对白行、回响、章节评语没有自己的 id:按所在的拍 / 分镜 / 章节 + 行序定位,
 * 行被挪动时按记下的原文在同一处找回译文(matchTranslations)。
 */
import { z } from "zod";
import { activeRoute } from "./route";
import { extractMentions, type Beat, type Chapter, type ChapterRoute, type EntityCard, type Graph, type ProjectSelection, type Shot } from "./types";

// ---------- 语言 ----------

/** 语言代码:BCP 47 的常用写法(zh、en、zh-Hant、ja…) */
export const LANG_CODE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
export const LangCode = z.string().regex(LANG_CODE_RE, "语言代码格式不对(如 zh、en)");

/** 作品没设语言时的原文语言 */
export const DEFAULT_SOURCE_LANG = "zh";
/** 目前开放的内容语言:播放器界面文案有这几套,字体也覆盖得到 */
export const CONTENT_LANGS = ["zh", "en"] as const;
/** 创作端提示里的语言名(创作端界面是中文) */
export const LANG_NAMES: Readonly<Record<string, string>> = { zh: "中文", en: "英文" };
export const MAX_TARGET_LANGS = 8;

/** 作品的语言设置:原文语言 + 加上的语言(live = 对玩家开放) */
export const ProjectLanguages = z
  .object({
    source: LangCode,
    targets: z.array(z.object({ lang: LangCode, live: z.boolean() }).strict()).max(MAX_TARGET_LANGS),
  })
  .strict()
  .refine((v) => new Set(v.targets.map((t) => t.lang)).size === v.targets.length, { message: "同一种语言只能加一次" })
  .refine((v) => v.targets.every((t) => t.lang !== v.source), { message: "加上的语言不能和原文语言相同" });
export type ProjectLanguages = z.infer<typeof ProjectLanguages>;

/** 读库、读旧数据:任何输入都得到合法设置;没设 = 只有中文原文 */
export function readLanguages(raw: unknown): ProjectLanguages {
  const parsed = ProjectLanguages.safeParse(raw);
  return parsed.success ? parsed.data : { source: DEFAULT_SOURCE_LANG, targets: [] };
}

/** 对玩家开放的语言(原文在前) */
export function liveLanguages(langs: ProjectLanguages): string[] {
  return [langs.source, ...langs.targets.filter((t) => t.live).map((t) => t.lang)];
}

/** 汉字、假名、谚文这类「一个字一格」的语言 */
export function isCjkLang(lang: string): boolean {
  return /^(zh|ja|ko)(-|$)/.test(lang);
}

// ---------- 条目 ----------

export const LOCALIZATION_KIND_VALUES = ["text", "media", "voice"] as const;
export type LocalizationKind = (typeof LOCALIZATION_KIND_VALUES)[number];

/** 图鉴名称的五项(与 runtime-core CODEX_LABEL_KEYS 一致) */
const CODEX_LABEL_FIELDS = ["title", "character", "item", "scene", "custom"] as const;
/** 旁白说话人(保留字,不显示、不翻译) */
export const NARRATOR_SPEAKER = "旁白";

/** 条目位置:登记表与发布叠加层共用,改这里两边一起变 */
export const l10nKey = {
  workTitle: "work/title",
  workSynopsis: "work/synopsis",
  codexLabel: (field: string) => `codexLabels/${field}`,
  selectionPrompt: "selection/prompt",
  candidateIntro: (character: string) => `selection/${character}/intro`,
  entity: (id: string, field: "name" | "title" | "intro" | "bio" | "aliases") => `entity/${id}/${field}`,
  storylineTitle: (id: string) => `storyline/${id}/title`,
  /** 同一对起止的第 n 条连线(从 1 数)带 #n */
  edgeLabel: (line: string, from: string, to: string, n: number) => `storyline/${line}/edge/${from}/${to}${n > 1 ? `#${n}` : ""}`,
  /** 章节路线(ADR-095):选路页标题、地图上的两处标注;每一站的一句话与锁着时的提示 */
  routeTitle: (line: string) => `storyline/${line}/route/title`,
  routeMap: (line: string, field: "here" | "aside") => `storyline/${line}/route-map/${field}`,
  routeStop: (line: string, chapter: string, field: "teaser" | "hint") => `storyline/${line}/route/${chapter}/${field}`,
  shot: (id: string, field: "title" | "summary" | "ending-hint") => `shot/${id}/${field}`,
  echo: (shot: string, index: number) => `shot/${shot}/echo/${index}`,
  narration: (shot: string, beat: string) => `shot/${shot}/beat/${beat}/narration`,
  line: (shot: string, beat: string, index: number) => `shot/${shot}/beat/${beat}/line/${index}`,
  card: (shot: string, beat: string) => `shot/${shot}/beat/${beat}/card`,
  choiceNarration: (shot: string, card: string) => `shot/${shot}/choice/${card}/narration`,
  optionLabel: (shot: string, card: string, option: string) => `shot/${shot}/choice/${card}/option/${option}/label`,
  optionHint: (shot: string, card: string, option: string) => `shot/${shot}/choice/${card}/option/${option}/hint`,
  chapter: (id: string, field: "title" | "epigraph" | "recap-event") => `chapter/${id}/${field}`,
  quote: (chapter: string, index: number) => `chapter/${chapter}/quote/${index}`,
  speaker: (name: string) => `speaker/${name}`,
  asset: (assetId: string) => `asset/${assetId}`,
  voice: (who: string) => `voice/${who}`,
} as const;

/**
 * 条目位置的前缀:一个对象名下的全部条目(就地编辑按它取一拍、一张选择卡、一个实体的条目,ADR-074 第 6 期)。
 * 与上面 l10nKey 的拼法一致,由测试守着
 */
export const l10nPrefix = {
  shot: (id: string) => `shot/${id}/`,
  beat: (shot: string, beat: string) => `shot/${shot}/beat/${beat}/`,
  choice: (shot: string, card: string) => `shot/${shot}/choice/${card}/`,
  entity: (id: string) => `entity/${id}/`,
  codexLabels: "codexLabels/",
} as const;

/**
 * 条目位置里的 id 换成新的(改编复制作品时 id 全部重新生成):按位置结构换,固定的词(title、line…)不动。
 * idOf 换实体 / 分镜 / 拍 / 选择卡 / 选项 / 章节 / 剧情线 / 节点 id,assetOf 换资产 id
 */
export function remapL10nKey(key: string, idOf: (id: string) => string, assetOf: (id: string) => string): string {
  const p = key.split("/");
  const at = (i: number) => {
    if (p[i] !== undefined) p[i] = idOf(p[i]!);
  };
  switch (p[0]) {
    case "selection":
      if (p.length === 3) at(1);
      break;
    case "entity":
    case "chapter":
    case "voice":
      at(1);
      break;
    case "storyline":
      at(1);
      if (p[2] === "edge" && p.length === 5) {
        at(3);
        const [to, n] = p[4]!.split("#");
        p[4] = idOf(to!) + (n ? `#${n}` : "");
      }
      if (p[2] === "route" && p.length === 5) at(3);
      break;
    case "shot":
      at(1);
      if (p[2] === "beat") at(3);
      if (p[2] === "choice") {
        at(3);
        if (p[4] === "option") at(5);
      }
      break;
    case "asset":
      if (p[1]) p[1] = assetOf(p[1]);
      break;
  }
  return p.join("/");
}

/** 素材条目的 key → 原资产 id */
export function assetIdOfKey(key: string): string | null {
  return key.startsWith("asset/") ? key.slice("asset/".length) || null : null;
}

/** 标签放进固定位置,按显示宽度限长;句子会换行,按字数限长(非 CJK 语言放宽 3 倍);list 一行一项 */
export const UNIT_FORM_VALUES = ["label", "sentence", "list"] as const;
export type UnitForm = (typeof UNIT_FORM_VALUES)[number];

/** 翻译页分组:作品信息 / 设定集 / 剧情线 / 章节 / 分镜 / 临时说话人 */
export const UNIT_GROUP_KIND_VALUES = ["work", "codex", "storyline", "chapter", "shot", "speaker"] as const;
export type UnitGroupKind = (typeof UNIT_GROUP_KIND_VALUES)[number];

export interface LocalizationUnit {
  key: string;
  /** 当前原文(对白、提问等保持作者写的样子,含 @ 引用) */
  source: string;
  form: UnitForm;
  /** 原文的长度上限(字);没有上限的不写 */
  max?: number;
  /** 翻译页分组;id 是实体 / 剧情线 / 章节 / 分镜的 id */
  group: { kind: UnitGroupKind; id?: string };
  /** 给译者与 AI 看的位置说明 */
  label: string;
  /** 对白、回响、评语的说话人(原文写法或实体 id),AI 翻译取口吻用 */
  speaker?: string;
}

/** 登记表读的作品内容(各处读库后拼起来;与 DSL Project 同构的部分直接用 DSL 类型) */
export interface LocalizableWork {
  title: string;
  synopsis?: string | null;
  codexLabels?: Partial<Record<string, string>> | null;
  selection?: ProjectSelection | null;
  codex: EntityCard[];
  storylines: Array<{ id: string; title?: string | null; graph: Graph; route?: ChapterRoute | null }>;
  shots: Shot[];
  chapters?: Chapter[] | null;
}

export interface UnitOptions {
  /**
   * 这一拍会不会把情节描述当旁白给玩家看(没有对白、没有视频)。
   * 服务端按发布包里有没有视频地址给出;缺省按「没有对白、没有显式视频」估。
   */
  beatShowsNarration?: (shotId: string, beat: Beat) => boolean;
}

const defaultShowsNarration = (_shot: string, b: Beat) => b.dialogue.length === 0 && !b.video;

/** 说话人写法 → 实体(名字、slug,允许带 @) */
export function speakerEntity(speaker: string, codex: readonly Pick<EntityCard, "id" | "name">[]): string | null {
  const token = speaker.startsWith("@") ? speaker.slice(1) : speaker;
  const hit = codex.find((c) => c.id === token || c.name === token);
  return hit ? hit.id : null;
}

/** 旁白在每种语言音色表里的位置:voice/narrator(ADR-074 第 4 期) */
export const NARRATOR_VOICE = "narrator";

/**
 * 说话人 → 音色表里的位置:旁白 → narrator,实体 → 实体 id;临时说话人(不是设定集里的人)没有音色,返回 null。
 * 对白的说话人是原文写法(可带 @),回响与评语的是实体 id。
 */
export function voiceWhoOf(speaker: string, codex: readonly Pick<EntityCard, "id" | "name">[]): string | null {
  const token = speaker.startsWith("@") ? speaker.slice(1).trim() : speaker.trim();
  if (token === NARRATOR_SPEAKER) return NARRATOR_VOICE;
  return speakerEntity(token, codex);
}

/** 连线标签的 key:按同一对起止出现的次序编号 */
export function edgeLabelKeys(line: string, graph: Graph): Array<string | null> {
  const seen = new Map<string, number>();
  return graph.edges.map((e) => {
    const pair = `${e.from}>${e.to}`;
    const n = (seen.get(pair) ?? 0) + 1;
    seen.set(pair, n);
    return e.label ? l10nKey.edgeLabel(line, e.from, e.to, n) : null;
  });
}

/**
 * 可译条目登记表:作品里玩家能看到的全部文字,按阅读顺序(作品信息 → 设定集 → 章节 → 剧情线 → 各幕)。
 * 空文字不登记;只给创作和 AI 用的字段(世界设定、画风、人设、镜头提示词、变量)不登记。
 */
export function localizationUnits(work: LocalizableWork, opts: UnitOptions = {}): LocalizationUnit[] {
  const out: LocalizationUnit[] = [];
  const add = (u: LocalizationUnit) => {
    if (u.source.trim()) out.push(u);
  };
  const showsNarration = opts.beatShowsNarration ?? defaultShowsNarration;
  const nameOf = new Map(work.codex.map((c) => [c.id, c.name]));

  // 作品信息
  add({ key: l10nKey.workTitle, source: work.title, form: "label", group: { kind: "work" }, label: "作品标题" });
  if (work.synopsis) add({ key: l10nKey.workSynopsis, source: work.synopsis, form: "sentence", max: 2000, group: { kind: "work" }, label: "作品简介" });
  for (const f of CODEX_LABEL_FIELDS) {
    const v = work.codexLabels?.[f];
    if (v) add({ key: l10nKey.codexLabel(f), source: v, form: "label", max: 8, group: { kind: "work" }, label: `图鉴名称 · ${f}` });
  }
  if (work.selection) {
    if (work.selection.prompt) add({ key: l10nKey.selectionPrompt, source: work.selection.prompt, form: "sentence", max: 2000, group: { kind: "work" }, label: "选角引导语" });
    for (const c of work.selection.candidates) {
      // 没写简介时玩家看到的是人设,翻译的就是那一段
      const intro = c.intro ?? work.codex.find((e) => e.id === c.character)?.profile ?? "";
      add({ key: l10nKey.candidateIntro(c.character), source: intro, form: "sentence", max: 2000, group: { kind: "work" }, label: `选角简介 · ${nameOf.get(c.character) ?? c.character}` });
    }
  }

  // 设定集
  for (const e of work.codex) {
    const g = { kind: "codex" as const, id: e.id };
    add({ key: l10nKey.entity(e.id, "name"), source: e.name, form: "label", max: 20, group: g, label: "名字" });
    const p = e.player;
    if (p?.title) add({ key: l10nKey.entity(e.id, "title"), source: p.title, form: "label", max: 20, group: g, label: "头衔" });
    if (p?.intro) add({ key: l10nKey.entity(e.id, "intro"), source: p.intro, form: "sentence", max: 40, group: g, label: "一句介绍" });
    if (p?.bio) add({ key: l10nKey.entity(e.id, "bio"), source: p.bio, form: "sentence", max: 600, group: g, label: "简介" });
    if (p?.aliases?.length) add({ key: l10nKey.entity(e.id, "aliases"), source: p.aliases.join("\n"), form: "list", max: 20, group: g, label: "别称(一行一个)" });
  }

  // 章节
  for (const c of work.chapters ?? []) {
    const g = { kind: "chapter" as const, id: c.id };
    add({ key: l10nKey.chapter(c.id, "title"), source: c.title, form: "label", max: 40, group: g, label: "章名" });
    if (c.epigraph) add({ key: l10nKey.chapter(c.id, "epigraph"), source: c.epigraph, form: "sentence", max: 120, group: g, label: "题记" });
    if (c.recap) {
      add({ key: l10nKey.chapter(c.id, "recap-event"), source: c.recap.event, form: "sentence", max: 60, group: g, label: "结算事件" });
      c.recap.quotes.forEach((q, i) => add({ key: l10nKey.quote(c.id, i), source: q.text, form: "sentence", max: 120, group: g, label: `结算评语 · ${nameOf.get(q.speaker) ?? q.speaker}`, speaker: q.speaker }));
    }
  }

  // 剧情线
  for (const l of work.storylines) {
    const g = { kind: "storyline" as const, id: l.id };
    if (l.title) add({ key: l10nKey.storylineTitle(l.id), source: l.title, form: "label", max: 40, group: g, label: "剧情线标题" });
    const keys = edgeLabelKeys(l.id, l.graph);
    l.graph.edges.forEach((e, i) => {
      if (e.label && keys[i]) add({ key: keys[i]!, source: e.label, form: "label", max: 40, group: g, label: "连线标签" });
    });
    // 选路页(ADR-095):路线关着时玩家看不到,不登记
    const route = activeRoute(l.route);
    if (route?.title) add({ key: l10nKey.routeTitle(l.id), source: route.title, form: "label", max: 40, group: g, label: "选路页标题" });
    if (route?.look === "map" && route.map?.here) add({ key: l10nKey.routeMap(l.id, "here"), source: route.map.here, form: "label", max: 20, group: g, label: "选路页 · 玩家所在处的标注" });
    if (route?.look === "map" && route.map?.aside) add({ key: l10nKey.routeMap(l.id, "aside"), source: route.map.aside, form: "label", max: 20, group: g, label: "选路页 · 角落的标题" });
    for (const s of route?.stops ?? []) {
      const chapter = work.chapters?.find((c) => c.id === s.chapter)?.title ?? s.chapter;
      if (s.teaser) add({ key: l10nKey.routeStop(l.id, s.chapter, "teaser"), source: s.teaser, form: "sentence", max: 60, group: g, label: `选路页 · ${chapter} · 一句话` });
      if (s.lockedHint) add({ key: l10nKey.routeStop(l.id, s.chapter, "hint"), source: s.lockedHint, form: "sentence", max: 60, group: g, label: `选路页 · ${chapter} · 锁着时的提示` });
    }
  }

  // 各幕
  const speakers = new Set<string>();
  for (const s of work.shots) {
    const g = { kind: "shot" as const, id: s.id };
    if (s.title) add({ key: l10nKey.shot(s.id, "title"), source: s.title, form: "label", max: 40, group: g, label: "分镜标题" });
    if (s.summary) add({ key: l10nKey.shot(s.id, "summary"), source: s.summary, form: "sentence", max: 200, group: g, label: "玩家简介" });
    if (s.ending?.hint) add({ key: l10nKey.shot(s.id, "ending-hint"), source: s.ending.hint, form: "sentence", max: 60, group: g, label: "结局提示" });
    for (const b of s.beats) {
      if (!b.id) continue; // 从未保存过的旧拍没有 id,保存一次后才能翻译
      if (b.dialogue.length === 0 && showsNarration(s.id, b)) add({ key: l10nKey.narration(s.id, b.id), source: b.description, form: "sentence", max: 2000, group: g, label: "旁白" });
      b.dialogue.forEach((line, i) => {
        const who = speakerEntity(line.speaker, work.codex);
        if (!who && line.speaker !== NARRATOR_SPEAKER) speakers.add(line.speaker);
        add({ key: l10nKey.line(s.id, b.id!, i), source: line.text, form: "sentence", max: 2000, group: g, label: line.speaker === NARRATOR_SPEAKER ? "旁白" : `对白 · ${who ? nameOf.get(who) : line.speaker}`, speaker: who ?? line.speaker });
      });
      if (b.card?.title) add({ key: l10nKey.card(s.id, b.id), source: b.card.title, form: "label", max: 20, group: g, label: `人名题卡 · ${nameOf.get(b.card.entity) ?? b.card.entity}` });
      for (const c of (s.choices ?? []).filter((c) => c.anchorBeat === b.id)) {
        if (c.narration) add({ key: l10nKey.choiceNarration(s.id, c.id), source: c.narration, form: "sentence", max: 2000, group: g, label: "选择提问" });
        for (const o of c.options) {
          add({ key: l10nKey.optionLabel(s.id, c.id, o.id), source: o.label, form: "label", max: 200, group: g, label: "选项" });
          if (o.lockedHint) add({ key: l10nKey.optionHint(s.id, c.id, o.id), source: o.lockedHint, form: "sentence", max: 60, group: g, label: "选项锁定提示" });
        }
      }
    }
    s.echoes?.forEach((e, i) => add({ key: l10nKey.echo(s.id, i), source: e.text, form: "sentence", max: 120, group: g, label: `回响 · ${nameOf.get(e.speaker) ?? e.speaker}`, speaker: e.speaker }));
  }

  // 不是实体的临时说话人(如「路人」):整部作品统一译一次
  for (const name of speakers) add({ key: l10nKey.speaker(name), source: name, form: "label", max: 20, group: { kind: "speaker" }, label: "临时说话人" });
  return out;
}

// ---------- 长度与引用 ----------

/** 一个字符占几格:汉字、假名、谚文与全角符号 1 格,其他 0.5 格 */
function charWidth(ch: string): number {
  const cp = ch.codePointAt(0)!;
  const wide =
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x3fffd);
  return wide ? 1 : 0.5;
}

/** 显示宽度(以汉字为 1) */
export function displayWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch);
  return w;
}

/** 西文句子比中文长得多:非 CJK 语言的句子上限放宽到原文上限的 3 倍 */
export const SENTENCE_STRETCH = 3;

/** 译文是否超长:标签按显示宽度,句子按字数 */
export function translationTooLong(unit: Pick<LocalizationUnit, "form" | "max">, value: string, lang: string): boolean {
  if (!unit.max) return false;
  if (unit.form === "list") return value.split("\n").some((v) => displayWidth(v.trim()) > unit.max!);
  if (unit.form === "label") return displayWidth(value) > unit.max;
  return [...value].length > unit.max * (isCjkLang(lang) ? 1 : SENTENCE_STRETCH);
}

/** 译文里的 @ 引用:`@{名字或 id}` 有明确边界(西文里不会吞掉后面的 's),也认原文那种 `@名字` */
const BRACED_MENTION_RE = /@\{([^{}\n]+)\}/g;

export function translationMentions(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(BRACED_MENTION_RE)) if (!out.includes(m[1]!)) out.push(m[1]!);
  for (const t of extractMentions(text.replace(BRACED_MENTION_RE, " "))) if (!out.includes(t)) out.push(t);
  return out;
}

/**
 * 把译文里的 @ 引用换成显示名(当前语言的名字);引用不上的原样留下 token。
 * 西文里引用前后的空格照常保留。
 */
export function renderTranslatedMentions(text: string, nameOf: (token: string) => string | undefined): string {
  const braced = text.replace(BRACED_MENTION_RE, (_m, token: string) => nameOf(token) ?? token);
  return braced.replace(/@([^\s@,\uFF0C。;\uFF1B:\uFF1A!\uFF01?\uFF1F()\uFF08\uFF09\u3010\u3011\u201C\u201D\u2018\u2019\n\r]+)/g, (full, token: string) => nameOf(token) ?? full);
}

export interface TranslationIssue {
  code: "empty" | "too_long" | "mentions";
  message: string;
}

/**
 * 校验一条译文:不为空、不超长、@ 引用与原文一致(按实体比,写名字或 id 都行)。
 * resolve 把引用 token 换成实体 id,引用不上返回 undefined。
 */
export function checkTranslation(unit: LocalizationUnit, value: string, lang: string, resolve: (token: string) => string | undefined): TranslationIssue[] {
  const issues: TranslationIssue[] = [];
  if (!value.trim()) return [{ code: "empty", message: "译文是空的" }];
  if (translationTooLong(unit, value, lang)) issues.push({ code: "too_long", message: unit.form === "label" || unit.form === "list" ? `太长了,放不下(上限约 ${unit.max} 个汉字宽)` : `太长了(上限 ${unit.max! * (isCjkLang(lang) ? 1 : SENTENCE_STRETCH)} 字)` });
  const ids = (tokens: string[]) => [...new Set(tokens.map((t) => resolve(t) ?? `?${t}`))].sort().join("|");
  if (ids(extractMentions(unit.source)) !== ids(translationMentions(value))) issues.push({ code: "mentions", message: "@ 引用和原文对不上(译文里要保留原文的每个 @ 引用,可以写成 @{名字})" });
  return issues;
}

/** 校验用:@ 引用 token → 实体 id(id、原文名字、译名都认) */
export function mentionResolver(codex: readonly Pick<EntityCard, "id" | "name">[], localizedNames: ReadonlyMap<string, string> = new Map()): (token: string) => string | undefined {
  const ids = new Map<string, string>();
  for (const c of codex) {
    ids.set(c.id, c.id);
    if (!ids.has(c.name)) ids.set(c.name, c.id);
  }
  for (const [id, name] of localizedNames) if (!ids.has(name)) ids.set(name, id);
  return (token) => ids.get(token);
}

/** 译文的问题(超长、@ 引用对不上);空译文不算(当作没译)。服务端存译文与翻译页实时提示共用 */
export function translationIssues(unit: LocalizationUnit, value: string, lang: string, resolve: (token: string) => string | undefined): TranslationIssue[] {
  if (!value.trim()) return [];
  // 原文没有 @ 引用时不查引用(省得把西文里普通的 @ 当问题)
  const issues = checkTranslation(unit, value, lang, resolve);
  return extractMentions(unit.source).length || value.includes("@") ? issues : issues.filter((i) => i.code !== "mentions");
}

// ---------- 对上译文 ----------

export interface StoredTranslation {
  key: string;
  value: string;
  /** 翻译时的原文;与当前原文不一致 = 原文已改 */
  source: string | null;
}

export type TranslationStatus = "done" | "stale" | "missing";

export interface MatchedTranslation {
  value: string;
  status: "done" | "stale";
  /** 译文存在哪个 key 下(行被挪动时与条目的 key 不同) */
  from: string;
}

/** 按行序定位的条目(对白、回响、评语):同一处里按原文找回挪动过的行 */
const MOVABLE_RE = /^(.*\/(?:line|echo|quote))\/\d+$/;

/**
 * 给每个条目对上译文:key 上的译文原文一致 → done;不一致时先在同一拍(回响:同一幕,评语:同一章)里
 * 找原文一致的译文(行被挪动),找到也是 done;都没有就用 key 上的译文,标 stale
 * (那条译文已经跟着句子挪走时不算,这里是新插进来的行,当作没译);没有译文不出现在结果里。
 */
export function matchTranslations(units: readonly LocalizationUnit[], stored: readonly StoredTranslation[]): Map<string, MatchedTranslation> {
  const byKey = new Map(stored.map((s) => [s.key, s]));
  const sourceOf = new Map(units.map((u) => [u.key, u.source]));
  const byPlace = new Map<string, StoredTranslation[]>();
  for (const s of stored) {
    const place = MOVABLE_RE.exec(s.key)?.[1];
    if (place) byPlace.set(place, [...(byPlace.get(place) ?? []), s]);
  }
  const out = new Map<string, MatchedTranslation>();
  const stale: string[] = [];
  const claimed = new Set<string>();
  for (const u of units) {
    const own = byKey.get(u.key);
    if (own && own.source === u.source) {
      out.set(u.key, { value: own.value, status: "done", from: u.key });
      continue;
    }
    const place = MOVABLE_RE.exec(u.key)?.[1];
    // 挪过来的:同一处、原文一致,且那条译文在自己的位置上已经对不上了
    const moved = place ? byPlace.get(place)?.find((s) => s.key !== u.key && s.source === u.source && sourceOf.get(s.key) !== s.source && !claimed.has(s.key)) : undefined;
    if (moved) {
      out.set(u.key, { value: moved.value, status: "done", from: moved.key });
      claimed.add(moved.key);
    } else if (own) stale.push(u.key);
  }
  for (const key of stale) if (!claimed.has(key)) out.set(key, { value: byKey.get(key)!.value, status: "stale", from: key });
  return out;
}

/**
 * 语言的回退链(不含原文):带地区的版本只存与上一级不同的地方,
 * 取译文和素材时依次找 en-US → en。
 */
export function langFallbacks(lang: string): string[] {
  const parts = lang.split("-");
  const out: string[] = [];
  for (let n = parts.length; n >= 1; n--) out.push(parts.slice(0, n).join("-"));
  return out;
}
