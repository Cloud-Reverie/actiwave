/**
 * 图鉴(播放器皮肤 C2a,ADR-063):发布包图鉴段的生成、字幕里的实体匹配、由已看过的拍推出的收录状态。
 * 纯函数:收录不另存进度字段,只看 PlayProgress.seenBeats;出场卡与收录提示(C2b)复用同一套匹配。
 */
import type { EntityCard } from "@actiwave/dsl";
import { beatCodexRefs, type PlayBundle, type PlayEntity, type PlayEntityPlayer, type PlayVoice } from "./engine";
import type { PlayProgress } from "./progress";

/** 设定集卡片 → 发布包图鉴段:缺省进图鉴、开提示;相关条目只留进图鉴的其他实体 */
export function playEntityPlayer(card: EntityCard, codex: readonly EntityCard[]): PlayEntityPlayer {
  const p = card.player ?? {};
  if (p.visible === false) return { visible: false, announce: false };
  const shown = new Set(codex.filter((c) => c.player?.visible !== false).map((c) => c.id));
  const related = (p.related ?? []).filter((r) => r !== card.id && shown.has(r));
  const aliases = (p.aliases ?? []).map((a) => a.trim()).filter(Boolean);
  return {
    visible: true,
    announce: p.announce !== false,
    ...(p.title?.trim() ? { title: p.title.trim() } : {}),
    ...(p.intro?.trim() ? { intro: p.intro.trim() } : {}),
    ...(p.bio?.trim() ? { bio: p.bio.trim() } : {}),
    ...(aliases.length ? { aliases } : {}),
    ...(related.length ? { related } : {}),
  };
}

/** 发布包有图鉴段才启用图鉴与出场提示(改版前发布的作品没有,外观不变) */
export function codexEnabled(bundle: PlayBundle): boolean {
  return bundle.codex.some((e) => e.player?.visible);
}

export interface CodexMatch {
  entity: string;
  /** 在文本里的起止(UTF-16 下标,end 不含) */
  start: number;
  end: number;
}

/** 名字或别称少于 2 个字的不参与文字匹配(避免「林」「玉」到处误伤),作者可用 @ 兜底 */
export const CODEX_MIN_TERM = 2;
const WORD = /[A-Za-z0-9_]/;

/**
 * 字幕与旁白里的图鉴实体匹配:进图鉴实体的名字与别称,最长匹配优先;重名时设定集里靠前的实体优先;
 * 由字母数字组成的名字不在单词中间断开(「Nemo」不匹配「Nemorous」)。返回的匹配互不重叠、按位置排序
 */
export function codexMatcher(codex: readonly PlayEntity[]): (text: string) => CodexMatch[] {
  const owner = new Map<string, string>();
  for (const e of codex) {
    if (!e.player?.visible) continue;
    for (const term of [e.name, ...(e.player.aliases ?? [])]) {
      if ([...term].length >= CODEX_MIN_TERM && !owner.has(term)) owner.set(term, e.id);
    }
  }
  const terms = [...owner.keys()].sort((a, b) => b.length - a.length);
  return (text) => {
    const out: CodexMatch[] = [];
    if (!terms.length || !text) return out;
    let i = 0;
    while (i < text.length) {
      const hit = terms.find((t) => {
        if (!text.startsWith(t, i)) return false;
        const end = i + t.length;
        if (WORD.test(t[0]!) && i > 0 && WORD.test(text[i - 1]!)) return false;
        if (WORD.test(t[t.length - 1]!) && end < text.length && WORD.test(text[end]!)) return false;
        return true;
      });
      if (hit) {
        out.push({ entity: owner.get(hit)!, start: i, end: i + hit.length });
        i += hit.length;
      } else i += 1;
    }
    return out;
  };
}

export type CodexCategory = PlayEntity["type"];
/** 分类的显示顺序:人物、物品、地点、词条 */
export const CODEX_CATEGORIES: readonly CodexCategory[] = ["character", "item", "scene", "custom"];

export interface CodexEntry {
  entity: PlayEntity;
  collected: boolean;
}

export interface CodexState {
  enabled: boolean;
  /** 进图鉴的条目,按设定集顺序 */
  entries: CodexEntry[];
  /** 已收录的实体 id */
  collected: Set<string>;
  /** 有条目的分类,按 CODEX_CATEGORIES 顺序(没有条目的分类不出现) */
  categories: Array<{ type: CodexCategory; entries: CodexEntry[] }>;
}

/** 由已看过的拍推出收录状态:在场或在玩家看到的文字里被提到即收录 */
export function codexState(bundle: PlayBundle, progress: Pick<PlayProgress, "seenBeats">): CodexState {
  const enabled = codexEnabled(bundle);
  const shown = bundle.codex.filter((e) => e.player?.visible);
  const visible = new Set(shown.map((e) => e.id));
  const collected = new Set<string>();
  if (enabled) {
    const match = codexMatcher(bundle.codex);
    for (const key of progress.seenBeats) {
      const cut = key.lastIndexOf("#");
      const refs = beatCodexRefs(bundle, key.slice(0, cut), Number(key.slice(cut + 1)), match);
      for (const id of [...refs.present, ...refs.mentioned]) if (visible.has(id)) collected.add(id);
    }
  }
  const entries = enabled ? shown.map((entity) => ({ entity, collected: collected.has(entity.id) })) : [];
  const categories = CODEX_CATEGORIES.map((type) => ({ type, entries: entries.filter((e) => e.entity.type === type) })).filter((c) => c.entries.length > 0);
  return { enabled, entries, collected, categories };
}

/** 已收录、还没在图鉴里点开看过的条目（「新内容」角标） */
export function codexNewIds(state: CodexState, progress: Pick<PlayProgress, "codexViewed">): Set<string> {
  const viewed = new Set(progress.codexViewed ?? []);
  return new Set([...state.collected].filter((id) => !viewed.has(id)));
}

/**
 * 人名题卡（ADR-063 C6）：这一拍作者点名的人物与这一刻的头衔（没写用图鉴头衔）。
 * 与自动出场卡不同，每次播到都亮，不看图鉴开关、是否已收录与 announce；实体不在发布包里或不是人物返回 null
 */
export function beatNameCard(bundle: PlayBundle, shotId: string, beatIndex: number): { entity: PlayEntity; title?: string } | null {
  const card = bundle.shots[shotId]?.beats[beatIndex]?.card;
  if (!card) return null;
  const entity = bundle.codex.find((e) => e.id === card.entity);
  if (!entity || entity.type !== "character") return null;
  const title = card.title?.trim() || entity.player?.title;
  return { entity, ...(title ? { title } : {}) };
}

/** 出场与收录提示（ADR-063 D2）：intro 人物出场卡，appear 物品「已出现」，collect 词条「已收录」 */
export type CodexAnnounceKind = "intro" | "appear" | "collect";
export interface CodexAnnouncement {
  kind: CodexAnnounceKind;
  entity: PlayEntity;
}

/**
 * 这一拍里第一次出现的图鉴条目：collected 是这一拍之前已收录的条目（之前的游玩见过的不再提示）。
 * 人物与物品要「在场」才提示，只在文字里提到的静默收录；词条在场或被提到都提示；地点只静默收录。
 * announce: false 的实体不提示（仍收录、仍高亮）；不进图鉴的实体不出现。
 */
export function beatAnnouncements(
  bundle: PlayBundle,
  shotId: string,
  beatIndex: number,
  collected: ReadonlySet<string>,
  match: (text: string) => CodexMatch[] = codexMatcher(bundle.codex),
): CodexAnnouncement[] {
  if (!codexEnabled(bundle)) return [];
  const byId = new Map(bundle.codex.map((e) => [e.id, e]));
  const refs = beatCodexRefs(bundle, shotId, beatIndex, match);
  const out: CodexAnnouncement[] = [];
  const consider = (id: string, present: boolean) => {
    const entity = byId.get(id);
    if (!entity?.player?.visible || !entity.player.announce || collected.has(id) || out.some((a) => a.entity.id === id)) return;
    const kind: CodexAnnounceKind | null =
      entity.type === "custom" ? "collect" : !present ? null : entity.type === "character" ? "intro" : entity.type === "item" ? "appear" : null;
    if (kind) out.push({ kind, entity });
  };
  for (const id of refs.present) consider(id, true);
  for (const id of refs.mentioned) consider(id, false);
  return out;
}

/** 结局页「聆听回响」的一行：说话人名字与头像取自发布包设定集 */
export interface EchoView {
  speaker: string;
  name: string;
  portraitUrl?: string;
  text: string;
  voice?: PlayVoice;
}

/**
 * 结局分镜的回响（ADR-063 C7）：按作者顺序，说话人不在发布包里的跳过（不依赖图鉴是否启用）。
 * 没有回响返回空数组，结局页不显示「聆听回响」。
 */
export function endingEchoes(bundle: PlayBundle, shotId: string): EchoView[] {
  const echoes = bundle.shots[shotId]?.echoes ?? [];
  return echoes.flatMap((e) => {
    const entity = bundle.codex.find((c) => c.id === e.speaker);
    if (!entity || !e.text.trim()) return [];
    const portraitUrl = entity.portraitUrl ?? entity.fullFrontUrl;
    return [{ speaker: entity.id, name: entity.name, ...(portraitUrl ? { portraitUrl } : {}), text: e.text, ...(e.voice ? { voice: e.voice } : {}) }];
  });
}
