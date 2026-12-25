"use client";
import type { CodexEntityInfo } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { AiDraftButton, AiDraftField, AiDraftPreview, useAiDraft } from "@/components/ai-draft";
import { Select } from "@/components/select";
import { playerTitleLabel, type PlayerDraft } from "@/lib/entity-player";

const MAX_RELATED = 8;

const ANNOUNCE_LABEL: Record<CodexEntityInfo["type"], string | null> = {
  character: "第一次在场时亮出场卡",
  item: "第一次在场时提示「已出现」",
  custom: "第一次出现时提示「已收录」",
  scene: null,
};

const TITLE_PLACEHOLDER: Record<CodexEntityInfo["type"], string> = {
  character: "例：大理寺少卿",
  item: "例：信物",
  scene: "例：皇城",
  custom: "例：官制",
};

/**
 * 「玩家在图鉴里看到的」(ADR-063)：图鉴、出场卡与字幕小卡上显示的内容。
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
  /** 本条目的引用标识（相关条目里排除自己） */
  self: string;
  entities: readonly Pick<CodexEntityInfo, "slug" | "name">[];
}) {
  const set = <K extends keyof PlayerDraft>(k: K, v: PlayerDraft[K]) => onChange({ ...value, [k]: v });
  // AI 起草（C4）：按设定与已保存的剧情写头衔、一句介绍与图鉴介绍；已经填的文字一并带上，在它的基础上改写
  const ai = useAiDraft(() =>
    api.creatorDraftCodexEntry(projectId, { slug: self, current: { title: value.title, intro: value.intro, bio: value.bio } }),
  );
  const titleLabel = playerTitleLabel(type);
  const nameOf = new Map(entities.map((e) => [e.slug, e.name]));
  const addable = entities.filter((e) => e.slug !== self && !value.related.includes(e.slug));
  const announce = ANNOUNCE_LABEL[type];
  const off = !value.visible;
  return (
    <div className="cast-player-body">
      <p>简介可能有剧透，只给你和 AI 看。图鉴、出场卡和字幕里的小卡只显示这里写的。</p>
      <label className="cast-check">
        <input type="checkbox" checked={value.visible} onChange={(e) => set("visible", e.target.checked)} />
        放进图鉴（字幕里提到时高亮，可点开看）
      </label>
      {announce && (
        <label className="cast-check">
          <input type="checkbox" checked={value.announce} disabled={off} onChange={(e) => set("announce", e.target.checked)} />
          {announce}
        </label>
      )}
      <div className="cast-pair">
        <label className="cast-field">
          <span className="cast-field-name">{titleLabel}</span>
          <input type="text" value={value.title} maxLength={20} disabled={off} placeholder={TITLE_PLACEHOLDER[type]} onChange={(e) => set("title", e.target.value)} />
        </label>
        <label className="cast-field">
          <span className="cast-field-name">一句介绍</span>
          <input type="text" value={value.intro} maxLength={40} disabled={off} placeholder="40 字内" onChange={(e) => set("intro", e.target.value)} />
        </label>
      </div>
      <label className="cast-field">
        <span className="cast-field-name">图鉴介绍</span>
        <textarea rows={4} maxLength={600} disabled={off} placeholder="600 字内，只写玩家此时该知道的" value={value.bio} onChange={(e) => set("bio", e.target.value)} />
      </label>
      <label className="cast-field">
        <span className="cast-field-name">别称</span>
        <input type="text" value={value.aliases} disabled={off} placeholder="用顿号分隔，最多 5 个。例：林大人、照儿" onChange={(e) => set("aliases", e.target.value)} />
      </label>
      <p>字幕里出现名字或别称就算收录。单字的名字不算，请写一个别称。</p>
      <div className="cast-related" role="group" aria-label="相关条目">
        {value.related.map((slug) => (
          <span key={slug}>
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
      <AiDraftButton state={ai} disabled={off} title={`AI 按设定与已保存的剧情起草${titleLabel}、一句介绍与图鉴介绍，先预览再采用`} />
      <AiDraftPreview state={ai} heading="AI 草稿（采用后填进上面，自动保存）" onAdopt={(d) => onChange({ ...value, title: d.title || value.title, intro: d.intro || value.intro, bio: d.bio || value.bio })}>
        {(d) => (
          <>
            <AiDraftField label={titleLabel} value={d.title} />
            <AiDraftField label="一句介绍" value={d.intro} />
            <AiDraftField label="图鉴介绍" value={d.bio} />
            <span className="graph-panel-hint dim">{d.snippets ? `参考了 ${d.snippets} 处剧情片段` : "剧情里还没写到它，只按设定起草"}</span>
          </>
        )}
      </AiDraftPreview>
    </div>
  );
}
