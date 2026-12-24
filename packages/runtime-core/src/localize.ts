/**
 * 作品内容多语言的播放端(ADR-074)。
 *
 * 发布包里是原文,另带每种语言一层叠加(PlayBundle.locales):对原文包的改动,按路径列出。
 * 发布时:组装原文包 → applyBundleLocalization 换上译文、swapUrls 换上素材的语言版本 → diffJson 得到叠加层。
 * 播放时:pickContentLang 选语言 → localizeBundle 盖上叠加层 → 交给引擎。引擎不知道语言这回事,
 * 引用(@、说话人)仍按原文解析(实体的 refNames 记着原文名字),显示的都是当前语言。
 */
import { edgeLabelKeys, l10nKey, NARRATOR_SPEAKER, renderTranslatedMentions } from "@actiwave/dsl";
import { CODEX_LABEL_KEYS, type DubbingMode, type OverlayOp, type OverlayPath, type PlayBundle, type PlayLanguages, type PlayLocale, type PlayVoice } from "./engine";

// ---------- 叠加层 ----------

type Json = unknown;
type JsonObject = Record<string, Json>;

const isObject = (v: Json): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);
const present = (o: JsonObject, k: string) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;
/** 路径里不许出现会改到原型的键 */
const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);

/**
 * 两份 JSON 的差异 → 叠加层。对象逐键比;数组等长逐项比,长度不同整个换掉
 * (叠加层只改文字和地址,正常不会出现长度不同)。值为 undefined 的键当作没有。
 */
export function diffJson(base: Json, target: Json, path: OverlayPath = [], out: OverlayOp[] = []): OverlayOp[] {
  if (Object.is(base, target)) return out;
  if (Array.isArray(base) && Array.isArray(target) && base.length === target.length) {
    for (let i = 0; i < base.length; i++) diffJson(base[i], target[i], [...path, i], out);
    return out;
  }
  if (isObject(base) && isObject(target)) {
    for (const k of Object.keys(target)) {
      if (!present(target, k)) continue;
      if (present(base, k)) diffJson(base[k], target[k], [...path, k], out);
      else out.push([[...path, k], target[k]]);
    }
    for (const k of Object.keys(base)) if (present(base, k) && !present(target, k)) out.push([[...path, k]]);
    return out;
  }
  out.push([path, target]);
  return out;
}

const shallowCopy = (v: Json): Json => (Array.isArray(v) ? v.slice() : { ...(v as JsonObject) });

/**
 * 盖上叠加层,得到新的一份;原件不动(只复制改到的那条路径上的对象)。
 * 路径走到不存在的地方时按下一级的类型补上对象或数组;删除只对对象的键生效。
 */
export function applyOverlay<T>(base: T, ops: readonly OverlayOp[]): T {
  if (!ops.length) return base;
  let root: Json = base;
  const own = new Set<Json>(); // 本次复制出来、可以直接改的容器
  const writable = (v: Json): Json => {
    if (own.has(v)) return v;
    const c = shallowCopy(v);
    own.add(c);
    return c;
  };
  for (const op of ops) {
    const path = op[0];
    if (path.some((k) => typeof k === "string" && UNSAFE_KEYS.has(k))) continue;
    if (path.length === 0) {
      if (op.length === 2) root = op[1];
      continue;
    }
    if (root === null || typeof root !== "object") continue;
    root = writable(root);
    let node = root as Record<string | number, Json>;
    for (let i = 0; i < path.length - 1; i++) {
      const k = path[i]!;
      const child = node[k];
      let next: Json;
      if (child !== null && typeof child === "object") next = writable(child);
      else {
        next = typeof path[i + 1] === "number" ? [] : {};
        own.add(next);
      }
      node[k] = next;
      node = next as Record<string | number, Json>;
    }
    const last = path[path.length - 1]!;
    if (op.length === 2) node[last] = op[1];
    else if (!Array.isArray(node)) delete node[last];
  }
  return root as T;
}

/**
 * 原文包 → 某种语言的叠加层。localized 是换上译文与素材语言版本的包;
 * voiced(可缺)是在它上面再换上这种语言配音的包,两者的差异成为跟随语言时才盖的 voice 一层
 */
export function localeOf(source: PlayBundle, localized: PlayBundle, voiced?: PlayBundle): PlayLocale {
  const strip = ({ languages: _l, locales: _o, ...rest }: PlayBundle) => rest;
  const shown = strip(localized);
  const ops = diffJson(strip(source), shown);
  if (!voiced) return { ops };
  const voice = diffJson(shown, strip(voiced));
  return voice.length ? { ops, voice } : { ops };
}

/**
 * 盖上这种语言的叠加层;原文语言、没有这层或旧包原样返回。
 * dubbing 是玩家的配音设置:跟随语言(缺省)再盖配音层,原声只换文字与不带人声的素材
 */
export function localizeBundle(bundle: PlayBundle, lang: string | null | undefined, dubbing: DubbingMode = "follow"): PlayBundle {
  if (!lang || lang === bundle.languages?.source) return bundle;
  const layer = bundle.locales?.[lang];
  if (!layer) return bundle;
  const shown = layer.ops.length ? applyOverlay(bundle, layer.ops) : bundle;
  return dubbing === "follow" && layer.voice?.length ? applyOverlay(shown, layer.voice) : shown;
}

/** 包里有没有任何一句配音(对白、回响、评语) */
function hasAnyVoice(b: Pick<PlayBundle, "shots" | "chapters">): boolean {
  for (const s of Object.values(b.shots)) {
    if (s.beats.some((beat) => beat.voices?.some(Boolean))) return true;
    if (s.echoes?.some((e) => e.voice)) return true;
  }
  return (b.chapters ?? []).some((c) => c.recap?.quotes.some((q) => q.voice));
}

/**
 * 设置页要不要给「配音语言」这一项:作品提供不止一种语言,而且原文有配音或某种语言有配音层。
 * 只有原文、或哪种语言都没配音时两档听起来一样,不给
 */
export function offersDubbingChoice(bundle: PlayBundle): boolean {
  const langs = bundle.languages;
  if (!langs || new Set([langs.source, ...langs.available]).size < 2) return false;
  return hasAnyVoice(bundle) || Object.values(bundle.locales ?? {}).some((l) => Boolean(l.voice?.length));
}

/**
 * 按玩家想要的语言挑作品提供的语言:完全一致 → 去掉地区(en-US → en)→ 同一语言的地区版(en → en-US)→ 原文。
 * 旧包没有语言信息时返回 undefined(只有原文)。
 */
export function pickContentLang(languages: PlayLanguages | undefined, wanted: string | null | undefined): string | undefined {
  if (!languages) return undefined;
  const available = languages.available.includes(languages.source) ? languages.available : [languages.source, ...languages.available];
  if (!wanted) return languages.source;
  const parts = wanted.split("-");
  for (let n = parts.length; n >= 1; n--) {
    const code = parts.slice(0, n).join("-");
    if (available.includes(code)) return code;
  }
  const base = parts[0]!;
  return available.find((l) => l.startsWith(`${base}-`)) ?? languages.source;
}

// ---------- 换上译文与素材 ----------

/** 按条目位置(l10nKey)取译文,source 是这里的原文;没有译文返回 undefined */
export type Translate = (key: string, source: string) => string | undefined;

function cloneJson<T>(v: T): T {
  if (Array.isArray(v)) return v.map(cloneJson) as T;
  if (isObject(v)) {
    const out: JsonObject = {};
    for (const [k, x] of Object.entries(v)) out[k] = cloneJson(x);
    return out as T;
  }
  return v;
}

/**
 * 把译文盖到原文包上,得到这种语言的完整包(原文包不动)。条目位置与 dsl localizationUnits 一一对应。
 * - 实体换了名字时把原文名字记进 refNames:@ 引用、说话人照旧按原文解析,画面上显示新名字;
 * - 译文里的 @ 引用(`@{名字或 id}` 或 `@名字`)换成当前语言的名字;
 * - 旁白译文放进 beat.narration,情节描述原样留给画面推导;
 * - 不是实体的临时说话人按 speaker/<原文> 换;
 * - 配音不动:这种语言的配音另做一层(applyBundleVoices),玩家选「原声」时不盖。
 */
export function applyBundleLocalization(source: PlayBundle, translate: Translate): PlayBundle {
  const b = cloneJson(source);
  const tr = (key: string, src: string): string | undefined => {
    const v = translate(key, src);
    return v !== undefined && v.trim() ? v : undefined;
  };

  // 名字先换好:其他文字里的引用要用新名字
  const nameById = new Map<string, string>();
  for (const e of b.codex) nameById.set(e.id, tr(l10nKey.entity(e.id, "name"), e.name)?.trim() ?? e.name);
  const idOfToken = new Map<string, string>();
  for (const e of source.codex) {
    idOfToken.set(e.id, e.id);
    if (!idOfToken.has(e.name)) idOfToken.set(e.name, e.id);
    for (const n of e.refNames ?? []) if (!idOfToken.has(n)) idOfToken.set(n, e.id);
  }
  for (const [id, n] of nameById) if (!idOfToken.has(n)) idOfToken.set(n, id);
  const nameOf = (token: string) => {
    const id = idOfToken.get(token);
    return id ? nameById.get(id) : undefined;
  };
  /** 显示文字:引用换成当前语言的名字 */
  const text = (key: string, src: string): string | undefined => {
    const v = tr(key, src);
    return v === undefined ? undefined : renderTranslatedMentions(v, nameOf);
  };
  const isEntitySpeaker = (speaker: string) => idOfToken.has(speaker.startsWith("@") ? speaker.slice(1) : speaker);

  // 作品信息
  b.meta.title = tr(l10nKey.workTitle, b.meta.title)?.trim() ?? b.meta.title;
  if (b.meta.synopsis) b.meta.synopsis = text(l10nKey.workSynopsis, b.meta.synopsis) ?? b.meta.synopsis;
  if (b.codexLabels) {
    for (const k of CODEX_LABEL_KEYS) if (b.codexLabels[k]) b.codexLabels[k] = tr(l10nKey.codexLabel(k), b.codexLabels[k])?.trim() ?? b.codexLabels[k];
  }
  if (b.selection) {
    if (b.selection.prompt) b.selection.prompt = text(l10nKey.selectionPrompt, b.selection.prompt) ?? b.selection.prompt;
    for (const c of b.selection.candidates) {
      c.name = nameById.get(c.character) ?? c.name;
      c.intro = text(l10nKey.candidateIntro(c.character), c.intro) ?? c.intro;
    }
  }

  // 设定集
  for (const e of b.codex) {
    const name = nameById.get(e.id)!;
    if (name !== e.name) {
      e.refNames = [...new Set([e.name, ...(e.refNames ?? [])])];
      e.name = name;
    }
    const p = e.player;
    if (!p) continue;
    if (p.title) p.title = tr(l10nKey.entity(e.id, "title"), p.title)?.trim() ?? p.title;
    if (p.intro) p.intro = text(l10nKey.entity(e.id, "intro"), p.intro) ?? p.intro;
    if (p.bio) p.bio = text(l10nKey.entity(e.id, "bio"), p.bio) ?? p.bio;
    if (p.aliases?.length) {
      const aliases = (tr(l10nKey.entity(e.id, "aliases"), p.aliases.join("\n")) ?? "").split("\n").map((a) => a.trim()).filter(Boolean);
      if (aliases.length) p.aliases = aliases;
    }
  }

  // 剧情线
  for (const l of b.storylines) {
    if (l.title) l.title = tr(l10nKey.storylineTitle(l.id), l.title)?.trim() ?? l.title;
    const keys = edgeLabelKeys(l.id, l.graph);
    l.graph.edges.forEach((edge, i) => {
      if (edge.label && keys[i]) edge.label = tr(keys[i]!, edge.label)?.trim() ?? edge.label;
    });
    if (l.route?.title) l.route.title = tr(l10nKey.routeTitle(l.id), l.route.title)?.trim() ?? l.route.title;
    const map = l.route?.map;
    if (map?.here) map.here = tr(l10nKey.routeMap(l.id, "here"), map.here)?.trim() ?? map.here;
    if (map?.aside) map.aside = tr(l10nKey.routeMap(l.id, "aside"), map.aside)?.trim() ?? map.aside;
    for (const s of l.route?.stops ?? []) {
      if (s.teaser) s.teaser = text(l10nKey.routeStop(l.id, s.chapter, "teaser"), s.teaser) ?? s.teaser;
      if (s.lockedHint) s.lockedHint = text(l10nKey.routeStop(l.id, s.chapter, "hint"), s.lockedHint) ?? s.lockedHint;
    }
  }

  // 各幕
  for (const s of Object.values(b.shots)) {
    if (s.title) s.title = tr(l10nKey.shot(s.id, "title"), s.title)?.trim() ?? s.title;
    if (s.summary) s.summary = text(l10nKey.shot(s.id, "summary"), s.summary) ?? s.summary;
    if (s.ending?.hint) s.ending.hint = text(l10nKey.shot(s.id, "ending-hint"), s.ending.hint) ?? s.ending.hint;
    s.echoes?.forEach((e, i) => {
      e.text = text(l10nKey.echo(s.id, i), e.text) ?? e.text;
    });
    for (const beat of s.beats) {
      if (!beat.id) continue;
      const beatId = beat.id;
      if (beat.dialogue.length === 0) {
        const narration = text(l10nKey.narration(s.id, beatId), beat.description);
        if (narration !== undefined) beat.narration = narration;
      }
      beat.dialogue.forEach((line, i) => {
        line.text = text(l10nKey.line(s.id, beatId, i), line.text) ?? line.text;
        if (line.speaker !== NARRATOR_SPEAKER && !isEntitySpeaker(line.speaker)) line.speaker = tr(l10nKey.speaker(line.speaker), line.speaker)?.trim() ?? line.speaker;
      });
      if (beat.card?.title) beat.card.title = tr(l10nKey.card(s.id, beatId), beat.card.title)?.trim() ?? beat.card.title;
    }
    for (const c of s.choices) {
      if (c.narration) c.narration = text(l10nKey.choiceNarration(s.id, c.id), c.narration) ?? c.narration;
      for (const o of c.options) {
        o.label = text(l10nKey.optionLabel(s.id, c.id, o.id), o.label) ?? o.label;
        if (o.lockedHint) o.lockedHint = text(l10nKey.optionHint(s.id, c.id, o.id), o.lockedHint) ?? o.lockedHint;
      }
    }
  }

  // 章节
  for (const c of b.chapters ?? []) {
    c.title = tr(l10nKey.chapter(c.id, "title"), c.title)?.trim() ?? c.title;
    if (c.epigraph) c.epigraph = text(l10nKey.chapter(c.id, "epigraph"), c.epigraph) ?? c.epigraph;
    if (c.recap) {
      c.recap.event = text(l10nKey.chapter(c.id, "recap-event"), c.recap.event) ?? c.recap.event;
      c.recap.quotes.forEach((q, i) => {
        q.text = text(l10nKey.quote(c.id, i), q.text) ?? q.text;
      });
    }
  }
  return b;
}

/**
 * 一句在这种语言下的配音:PlayVoice = 播这个;null = 译过了但没有这种语言的(或译文改过、配音对不上)配音,不播;
 * undefined = 这句没有译文(画面上还是原文),原文的配音照旧
 */
export type VoiceOf = (key: string) => PlayVoice | null | undefined;

/**
 * 跟随语言时的配音(ADR-074 第 4 期),在换好译文与素材的包上做:
 * - 带人声的视频换成这种语言的版本(speechUrls:原地址 → 语言版本地址),换上了的拍不再叠合成配音;
 * - 对白、回响、评语逐句换成这种语言的配音,条目位置同 applyBundleLocalization。
 * 原件不动;与输入的差异就是叠加层里的 voice 一层
 */
export function applyBundleVoices(shown: PlayBundle, voiceOf: VoiceOf, speechUrls: ReadonlyMap<string, string> = new Map()): PlayBundle {
  const b = cloneJson(swapUrls(shown, speechUrls));
  const pick = (key: string, current: PlayVoice | null | undefined): PlayVoice | null => {
    const v = voiceOf(key);
    return v === undefined ? (current ?? null) : v;
  };
  for (const s of Object.values(b.shots)) {
    const before = shown.shots[s.id];
    s.beats.forEach((beat, bi) => {
      if (!beat.id) return;
      const beatId = beat.id;
      const was = before?.beats[bi]?.videoUrl;
      const talking = Boolean(was && speechUrls.has(was));
      const voices = beat.dialogue.map((_line, i) => (talking ? null : pick(l10nKey.line(s.id, beatId, i), beat.voices?.[i])));
      if (voices.some(Boolean)) beat.voices = voices;
      else delete beat.voices;
    });
    s.echoes?.forEach((e, i) => {
      const v = pick(l10nKey.echo(s.id, i), e.voice);
      if (v) e.voice = v;
      else delete e.voice;
    });
  }
  for (const c of b.chapters ?? []) {
    c.recap?.quotes.forEach((q, i) => {
      const v = pick(l10nKey.quote(c.id, i), q.voice);
      if (v) q.voice = v;
      else delete q.voice;
    });
  }
  return b;
}

/**
 * 换上素材的语言版本:包里任何等于原地址的字符串都换成语言版本的地址(作品封面、标题图、立绘、视频……
 * 一个资产在哪里用到就在哪里换)。没换到的部分与原件共用。
 */
export function swapUrls<T>(value: T, urls: ReadonlyMap<string, string>): T {
  if (!urls.size) return value;
  const walk = (v: Json): Json => {
    if (typeof v === "string") return urls.get(v) ?? v;
    if (Array.isArray(v)) {
      let changed = false;
      const out = v.map((x) => {
        const y = walk(x);
        if (y !== x) changed = true;
        return y;
      });
      return changed ? out : v;
    }
    if (isObject(v)) {
      let out: JsonObject | null = null;
      for (const [k, x] of Object.entries(v)) {
        const y = walk(x);
        if (y !== x) (out ??= { ...v })[k] = y;
      }
      return out ?? v;
    }
    return v;
  };
  return walk(value) as T;
}
