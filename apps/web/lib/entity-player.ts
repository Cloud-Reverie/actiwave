/** 图鉴资料的表单草稿(ADR-063):文字原样保留,别称是一行文字,保存时再整理 */
import { cleanEntityPlayer, type EntityCard, type EntityPlayer } from "@actiwave/dsl";

export interface PlayerDraft {
  visible: boolean;
  announce: boolean;
  title: string;
  intro: string;
  bio: string;
  aliases: string;
  related: string[];
}

const ALIAS_SPLIT = /[,，、;；\n]/;
const MAX_ALIASES = 5;
const MAX_ALIAS = 20;

export function playerDraftOf(p: EntityPlayer | null | undefined): PlayerDraft {
  return {
    visible: p?.visible !== false,
    announce: p?.announce !== false,
    title: p?.title ?? "",
    intro: p?.intro ?? "",
    bio: p?.bio ?? "",
    aliases: (p?.aliases ?? []).join("、"),
    related: p?.related ?? [],
  };
}

const aliasList = (text: string) => text.split(ALIAS_SPLIT).map((a) => a.trim()).filter(Boolean);

/** 草稿 → 提交值;全空返回 null(= 清除,播放时按缺省:进图鉴、开提示) */
export function playerOfDraft(d: PlayerDraft): EntityPlayer | null {
  return cleanEntityPlayer({ visible: d.visible, announce: d.announce, title: d.title, intro: d.intro, bio: d.bio, aliases: aliasList(d.aliases), related: d.related }) ?? null;
}

/** 提交前的校验(与契约同限);没问题返回 null */
export function playerDraftError(d: PlayerDraft): string | null {
  const aliases = aliasList(d.aliases);
  if (aliases.length > MAX_ALIASES) return `别称最多 ${MAX_ALIASES} 个`;
  const long = aliases.find((a) => a.length > MAX_ALIAS);
  if (long) return `别称「${long}」超过 ${MAX_ALIAS} 个字`;
  return null;
}

/** 两份草稿提交值是否相同(判断有没有改动) */
export const samePlayer = (a: PlayerDraft, b: PlayerDraft) => JSON.stringify(playerOfDraft(a)) === JSON.stringify(playerOfDraft(b));

/** 人物写头衔,其他几类写类别 */
export const playerTitleLabel = (type: EntityCard["type"]) => (type === "character" ? "头衔" : "类别");

/** 收起时的一行:「头衔、一句介绍、别称 · 已填 3 项」 */
export function playerSummary(type: EntityCard["type"], d: PlayerDraft): string {
  if (!d.visible) return "不放进图鉴，玩家看不到它";
  const filled = [
    [playerTitleLabel(type), d.title], ["一句介绍", d.intro], ["图鉴介绍", d.bio], ["别称", d.aliases], ["相关条目", d.related.join("")],
  ].filter(([, v]) => v!.trim()).map(([k]) => k);
  return filled.length > 0 ? `${filled.slice(0, 3).join("、")} · 已填 ${filled.length} 项` : `${playerTitleLabel(type)}、一句介绍、别称 · 还没填`;
}
