/**
 * 作品内容多语言(ADR-074)的服务端拼装:读库得到的译文行 → 每种语言对上条目 → 发布包上的语言叠加层。
 * 纯函数,读库在 ProjectsService / LocalizationsService 里做。
 */
import {
  checkTranslation,
  extractMentions,
  langFallbacks,
  localizationUnits,
  matchTranslations,
  type EntityCard,
  type LocalizableWork,
  type LocalizationUnit,
  type ProjectLanguages,
  type TranslationIssue,
} from "@actiwave/dsl";
import { applyBundleLocalization, localeOf, swapUrls, type PlayBundle, type PlayLocale } from "@actiwave/runtime-core";

export interface LocalizationRowLite {
  lang: string;
  key: string;
  kind: "text" | "media" | "voice";
  value: string;
  source: string | null;
  speech?: boolean;
  origin?: "human" | "ai";
  reviewed?: boolean;
}

/** 可译条目:放视频的拍不显示旁白,不登记(hasVideo 按组装出的发布包或资产查询给出) */
export function workUnits(work: LocalizableWork, hasVideo: (shotId: string, beatId: string) => boolean): LocalizationUnit[] {
  return localizationUnits(work, { beatShowsNarration: (shotId, b) => !(b.id && hasVideo(shotId, b.id)) });
}

export interface ResolvedText {
  value: string;
  status: "done" | "stale";
  /** 译文存在哪种语言下(回退链上的哪一级) */
  lang: string;
  /** 存在哪个 key 下(行被挪动时与条目的 key 不同) */
  from: string;
  row: LocalizationRowLite;
}

/** 一种语言的文字译文:按回退链(en-US → en)逐级找,具体的一级优先 */
export function resolveTexts(units: readonly LocalizationUnit[], rows: readonly LocalizationRowLite[], lang: string): Map<string, ResolvedText> {
  const out = new Map<string, ResolvedText>();
  for (const code of langFallbacks(lang)) {
    const level = rows.filter((r) => r.lang === code && r.kind === "text");
    if (!level.length) continue;
    const byKey = new Map(level.map((r) => [r.key, r]));
    for (const [key, m] of matchTranslations(units, level)) {
      if (!out.has(key)) out.set(key, { value: m.value, status: m.status, lang: code, from: m.from, row: byKey.get(m.from)! });
    }
  }
  return out;
}

/** 一种语言的素材版本:原资产 id → 语言版本(回退链上具体的一级优先) */
export function resolveMedia(rows: readonly LocalizationRowLite[], lang: string): Map<string, { variant: string; speech: boolean; lang: string }> {
  const out = new Map<string, { variant: string; speech: boolean; lang: string }>();
  for (const code of langFallbacks(lang)) {
    for (const r of rows) {
      if (r.lang !== code || r.kind !== "media" || !r.key.startsWith("asset/")) continue;
      const asset = r.key.slice("asset/".length);
      if (!out.has(asset)) out.set(asset, { variant: r.value, speech: Boolean(r.speech), lang: code });
    }
  }
  return out;
}

/** 校验用:@ 引用 token → 实体 id(名字、id 都认) */
export function mentionResolver(codex: readonly Pick<EntityCard, "id" | "name">[], localizedNames: ReadonlyMap<string, string> = new Map()): (token: string) => string | undefined {
  const ids = new Map<string, string>();
  for (const c of codex) {
    ids.set(c.id, c.id);
    if (!ids.has(c.name)) ids.set(c.name, c.id);
  }
  for (const [id, name] of localizedNames) if (!ids.has(name)) ids.set(name, id);
  return (token) => ids.get(token);
}

/** 译文的问题(超长、@ 引用对不上);空译文不算(当作没译) */
export function translationIssues(unit: LocalizationUnit, value: string, lang: string, resolve: (token: string) => string | undefined): TranslationIssue[] {
  if (!value.trim()) return [];
  // 原文没有 @ 引用时不查引用(省得把西文里普通的 @ 当问题)
  const issues = checkTranslation(unit, value, lang, resolve);
  return extractMentions(unit.source).length || value.includes("@") ? issues : issues.filter((i) => i.code !== "mentions");
}

export interface LanguageLayers {
  languages: { source: string; available: string[] };
  locales: Record<string, PlayLocale>;
  /** 每种语言还没译的条目 */
  missing: Record<string, LocalizationUnit[]>;
}

/**
 * 原文包 → 每种语言的叠加层。targets 是要做的语言(发布 = 对玩家开放的;草稿试玩 = 全部加上的);
 * urlSwaps 是每种语言的素材地址替换表(原地址 → 语言版本地址)。
 */
export function buildLanguageLayers(input: {
  bundle: PlayBundle;
  units: readonly LocalizationUnit[];
  rows: readonly LocalizationRowLite[];
  languages: ProjectLanguages;
  targets: readonly string[];
  urlSwaps: ReadonlyMap<string, ReadonlyMap<string, string>>;
}): LanguageLayers {
  const locales: Record<string, PlayLocale> = {};
  const missing: Record<string, LocalizationUnit[]> = {};
  for (const lang of input.targets) {
    const texts = resolveTexts(input.units, input.rows, lang);
    missing[lang] = input.units.filter((u) => !texts.has(u.key));
    const localized = applyBundleLocalization(input.bundle, (key) => texts.get(key)?.value);
    const swapped = swapUrls(localized, input.urlSwaps.get(lang) ?? new Map());
    locales[lang] = localeOf(input.bundle, swapped);
  }
  return { languages: { source: input.languages.source, available: [input.languages.source, ...input.targets] }, locales, missing };
}
