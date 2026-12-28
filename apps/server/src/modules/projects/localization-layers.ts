/**
 * 作品内容多语言(ADR-074)的服务端拼装:读库得到的译文行 → 每种语言对上条目 → 发布包上的语言叠加层。
 * 纯函数,读库在 ProjectsService / LocalizationsService 里做。
 */
import {
  langFallbacks,
  localizationUnits,
  matchTranslations,
  type LocalizableWork,
  type LocalizationUnit,
  type ProjectLanguages,
} from "@actiwave/dsl";
import { applyBundleLocalization, applyBundleVoices, localeOf, swapUrls, type PlayBundle, type PlayLocale, type PlayVoice } from "@actiwave/runtime-core";
import { withLineCues, type SpeechTranscript } from "./line-cues";

/** 一句译文的配音(ADR-074 第 4 期,同 ADR-058):text 是生成时的译文,与当前译文不一致就不播 */
export interface RowVoice {
  asset: { assetId: string };
  text: string;
}

/** 库里的 voice 列 → 配音;格式不对当作没有 */
export function readRowVoice(raw: unknown): RowVoice | null {
  const v = raw as { asset?: { assetId?: unknown }; text?: unknown } | null;
  return v && typeof v.asset?.assetId === "string" && typeof v.text === "string" ? { asset: { assetId: v.asset.assetId }, text: v.text } : null;
}

export interface LocalizationRowLite {
  lang: string;
  key: string;
  kind: "text" | "media" | "voice";
  value: string;
  source: string | null;
  speech?: boolean;
  origin?: "human" | "ai";
  reviewed?: boolean;
  voice?: RowVoice | null;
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

export interface LanguageLayers {
  languages: { source: string; available: string[] };
  locales: Record<string, PlayLocale>;
  /** 每种语言还没译的条目 */
  missing: Record<string, LocalizationUnit[]>;
}

/** 一种语言的素材地址替换表:plain 跟着语言换;speech 是带人声的视频版本,跟着配音设置换(ADR-074 第 4 期) */
export interface UrlSwaps {
  plain: ReadonlyMap<string, string>;
  speech: ReadonlyMap<string, string>;
}

/**
 * 一句译文在这种语言下的配音:有配音、生成时的译文与当前译文一致、音频可用才播(同 ADR-058);
 * 译过但对不上返回 null(不播);没有译文返回 undefined(画面是原文,原文配音照旧)
 */
export function translatedVoice(t: ResolvedText | undefined, media: ReadonlyMap<string, PlayVoice>): PlayVoice | null | undefined {
  if (!t) return undefined;
  const v = t.row.voice;
  return v && v.text === t.value ? (media.get(v.asset.assetId) ?? null) : null;
}

/**
 * 原文包 → 每种语言的叠加层。targets 是要做的语言(发布 = 对玩家开放的;草稿试玩 = 全部加上的);
 * urlSwaps 是每种语言的素材地址替换表(原地址 → 语言版本地址);voiceMedia 是译文配音的音频(资产 id → 地址与时长)。
 * 文字与不带人声的素材进 ops,配音与带人声的视频进 voice 一层(玩家选原声时不盖)
 */
export function buildLanguageLayers(input: {
  bundle: PlayBundle;
  units: readonly LocalizationUnit[];
  rows: readonly LocalizationRowLite[];
  languages: ProjectLanguages;
  targets: readonly string[];
  urlSwaps: ReadonlyMap<string, UrlSwaps>;
  voiceMedia?: ReadonlyMap<string, PlayVoice>;
  /** 视频地址 → 听写结果(ADR-101):语言版本的视频按这种语言的台词对时间 */
  speechAt?: (videoUrl: string) => SpeechTranscript | null | undefined;
}): LanguageLayers {
  const locales: Record<string, PlayLocale> = {};
  const missing: Record<string, LocalizationUnit[]> = {};
  const media = input.voiceMedia ?? new Map<string, PlayVoice>();
  for (const lang of input.targets) {
    const texts = resolveTexts(input.units, input.rows, lang);
    missing[lang] = input.units.filter((u) => !texts.has(u.key));
    const swaps = input.urlSwaps.get(lang);
    const localized = applyBundleLocalization(input.bundle, (key) => texts.get(key)?.value);
    const timed = (b: PlayBundle) => withLineCues(b, input.speechAt ?? (() => null), input.bundle);
    const shown = timed(swapUrls(localized, swaps?.plain ?? new Map()));
    const voiced = applyBundleVoices(shown, (key) => translatedVoice(texts.get(key), media), swaps?.speech ?? new Map());
    locales[lang] = localeOf(input.bundle, shown, timed(voiced));
  }
  return { languages: { source: input.languages.source, available: [input.languages.source, ...input.targets] }, locales, missing };
}
