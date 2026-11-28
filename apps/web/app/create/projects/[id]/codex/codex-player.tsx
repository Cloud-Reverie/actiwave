"use client";
import { cleanEntityPlayer, type EntityPlayer } from "@actiwave/dsl";
import type { CodexEntityInfo } from "@actiwave/api";
import { useState } from "react";
import { api } from "@actiwave/api/client";
import { Select } from "@/components/select";
import { AiDraftButton, AiDraftField, AiDraftPreview, useAiDraft } from "@/components/ai-draft";

/** 图鉴资料的表单草稿（ADR-063）：文字原样保留，别称是一行文字，保存时再整理 */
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
const MAX_RELATED = 8;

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

/** 草稿 → 提交值；全空返回 null（= 清除，播放时按缺省：进图鉴、开提示） */
export function playerOfDraft(d: PlayerDraft): EntityPlayer | null {
  return (
    cleanEntityPlayer({
      visible: d.visible,
      announce: d.announce,
      title: d.title,
      intro: d.intro,
      bio: d.bio,
      aliases: aliasList(d.aliases),
      related: d.related,
    }) ?? null
  );
}

/** 提交前的校验（与契约同限）；没问题返回 null */
export function playerDraftError(d: PlayerDraft): string | null {
  const aliases = aliasList(d.aliases);
  if (aliases.length > MAX_ALIASES) return `别称最多 ${MAX_ALIASES} 个`;
  const long = aliases.find((a) => a.length > MAX_ALIAS);
  if (long) return `别称「${long}」超过 ${MAX_ALIAS} 个字`;
  return null;
}

/** 两份草稿提交值是否相同（判断有没有改动） */
export const samePlayer = (a: PlayerDraft, b: PlayerDraft) =>
  JSON.stringify(playerOfDraft(a)) === JSON.stringify(playerOfDraft(b));

const ANNOUNCE_LABEL: Record<CodexEntityInfo["type"], string | null> = {
  character: "第一次在场时亮出场卡",
  item: "第一次在场时提示「已出现」",
  custom: "第一次出现时提示「已收录」",
  scene: null,
};

const TITLE_PLACEHOLDER: Record<CodexEntityInfo["type"], string> = {
  character: "头衔，例：大理寺少卿",
  item: "类别，例：信物",
  scene: "类别，例：皇城",
  custom: "类别，例：官制",
};

/**
 * 实体卡的「图鉴资料」：玩家在图鉴、出场卡与小卡上看到的内容。
 * 简介是给作者与 AI 看的（可能有剧透），图鉴只显示这里写的。
 */
export function CodexPlayerFields({
  projectId,
  value,
  onChange,
  type,
  self,
  entities,
}: {
  projectId: string;
  value: PlayerDraft;
  onChange: (next: PlayerDraft) => void;
  type: CodexEntityInfo["type"];
  /** 本实体的引用标识（相关条目里排除自己） */
  self: string;
  entities: readonly Pick<CodexEntityInfo, "slug" | "name">[];
}) {
  const set = <K extends keyof PlayerDraft>(k: K, v: PlayerDraft[K]) => onChange({ ...value, [k]: v });
  // AI 起草（C4）：按设定与已保存的剧情写头衔、一句介绍与图鉴介绍；表单里没保存的文字一并带上，在它的基础上改写
  const ai = useAiDraft(() =>
    api.creatorDraftCodexEntry(projectId, { slug: self, current: { title: value.title, intro: value.intro, bio: value.bio } }),
  );
  const titleLabel = type === "character" ? "头衔" : "类别";
  const nameOf = new Map(entities.map((e) => [e.slug, e.name]));
  const addable = entities.filter((e) => e.slug !== self && !value.related.includes(e.slug));
  const announce = ANNOUNCE_LABEL[type];
  const off = !value.visible;
  // 只按打开时的资料决定是否展开（之后由作者自己收放，清空字段时不自动收起）
  const [openAtStart] = useState(() => Boolean(value.title || value.intro || value.bio || value.aliases || value.related.length) || !value.visible);
  return (
    <details className="entity-player-section" open={openAtStart}>
      <summary className="entity-slot-title">图鉴资料（玩家看到的）</summary>
      <div className="entity-player-body">
        <p className="graph-panel-hint dim">简介可能有剧透，只给你和 AI 看；图鉴、出场卡和字幕里的小卡只显示这里写的。</p>
        <AiDraftButton state={ai} disabled={off} title={`AI 按设定与已保存的剧情起草${titleLabel}、一句介绍与图鉴介绍，先预览再采用`} />
        <AiDraftPreview
          state={ai}
          heading="AI 草稿（采用后填进下面的表单，记得保存）"
          onAdopt={(d) => onChange({ ...value, title: d.title || value.title, intro: d.intro || value.intro, bio: d.bio || value.bio })}
        >
          {(d) => (
            <>
              <AiDraftField label={titleLabel} value={d.title} />
              <AiDraftField label="一句介绍" value={d.intro} />
              <AiDraftField label="图鉴介绍" value={d.bio} />
              <span className="graph-panel-hint dim">{d.snippets ? `参考了 ${d.snippets} 处剧情片段` : "剧情里还没写到它，只按设定起草"}</span>
            </>
          )}
        </AiDraftPreview>
        <label className="style-check-field">
          <input type="checkbox" checked={value.visible} onChange={(e) => set("visible", e.target.checked)} />
          放进图鉴（字幕里提到时高亮，可点开看）
        </label>
        {announce && (
          <label className="style-check-field">
            <input type="checkbox" checked={value.announce} disabled={off} onChange={(e) => set("announce", e.target.checked)} />
            {announce}
          </label>
        )}
        <div className="entity-player-row">
          <input value={value.title} maxLength={20} disabled={off} placeholder={TITLE_PLACEHOLDER[type]} aria-label={titleLabel} onChange={(e) => set("title", e.target.value)} />
          <input value={value.intro} maxLength={40} disabled={off} placeholder="一句介绍（40 字内）" aria-label="一句介绍" onChange={(e) => set("intro", e.target.value)} />
        </div>
        <textarea
          className="graph-panel-textarea"
          rows={4}
          maxLength={600}
          disabled={off}
          placeholder="图鉴里的介绍（600 字内），只写玩家此时该知道的。"
          aria-label="图鉴介绍"
          value={value.bio}
          onChange={(e) => set("bio", e.target.value)}
        />
        <input
          value={value.aliases}
          disabled={off}
          placeholder="别称，用顿号分隔，最多 5 个。例：林大人、照儿"
          aria-label="别称"
          onChange={(e) => set("aliases", e.target.value)}
        />
        <span className="graph-panel-hint dim">字幕里出现名字或别称就算收录；单字名字不参与，请用别称兜底。</span>
        <div className="entity-player-related" aria-label="相关条目">
          {value.related.map((slug) => (
            <span key={slug} className="entity-player-chip">
              {nameOf.get(slug) ?? slug}
              <button type="button" aria-label={`移除 ${nameOf.get(slug) ?? slug}`} disabled={off} onClick={() => set("related", value.related.filter((r) => r !== slug))}>
                ×
              </button>
            </span>
          ))}
          {value.related.length < MAX_RELATED && addable.length > 0 && (
            <Select<string>
              size="sm"
              value=""
              disabled={off}
              placeholder="＋ 相关条目"
              ariaLabel="添加相关条目"
              options={addable.map((e) => ({ value: e.slug, label: e.name }))}
              onChange={(slug) => set("related", [...value.related, slug])}
            />
          )}
        </div>
      </div>
    </details>
  );
}
