"use client";

/**
 * 样式面板（ADR-053，规格 §7.1）：左侧用本作真实分支图实时预览，右侧「预设 / 为本作生成 / 微调」。
 * 应用前不写入作品；「应用到本作」才保存（沿用 revision 乐观锁）。面板本身是平台层，不随主题变化。
 * 「为本作生成」调 AI（T7），失败时引导回预设，不阻塞；「存为我的预设」跨作品复用。
 */
import type { ScrollModel } from "@actiwave/story-map";
import { StoryMapView, type ScrollNodeStatus } from "@actiwave/runtime-react/scroll";
import { PlayerScreenPreview, type PlayerPreviewSample, type PlayerPreviewScreen } from "@actiwave/runtime-react";
import { l10nKey } from "@actiwave/dsl";
import { EN, displayTranslation, translationsBySource, useLocalization } from "@/lib/localization";
import {
  DEFAULT_THEME,
  ENDINGS,
  FONTS,
  FRAMES,
  MARKERS,
  PLAQUES,
  PRESETS,
  TEXTURES,
  TRACKS,
  getOrnament,
  listOrnaments,
  defaultPlayerKit,
  normalizeTheme,
  ornamentLabel,
  ownTheme,
  readyPlayerValues,
  resolvePlayerSkin,
  themeIdFrom,
  type OrnamentSlot,
  type PlayerSlot,
  type ThemePreset,
  resolveTheme,
  type Palette,
  type ThemeSpec,
} from "@actiwave/theme";
import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import type { ThemeGenerateResult, ThemePresetItem, ThemeSuggestion } from "@actiwave/api";
import { Overlay } from "@/components/overlay";
import { coverPalette } from "@/lib/cover-palette";
import { Select } from "@/components/select";
import {
  ENDING_LABELS,
  FONT_LABELS,
  FRAME_LABELS,
  MARKER_LABELS,
  PALETTE_LABELS,
  PLAQUE_LABELS,
  PLAYER_SLOT_LABELS,
  PLAYER_VALUE_LABELS,
  TEXTURE_LABELS,
  TRACK_LABELS,
} from "@/lib/theme-labels";

/** edit / player 是长卷（编辑视图、玩家回廊）；screens 是播放器各页（A11） */
export type PreviewView = "edit" | "player";
type PanelView = PreviewView | "screens";

/** 样式面板「播放器」预览用的作品信息与草稿片段 */
export interface PlayerPreviewInput {
  meta: { title: string; synopsis?: string; coverUrl?: string; titleImageUrl?: string };
  sample?: PlayerPreviewSample;
  /** 作品加了英文版(ADR-074):预览可切英文,文字按原文查译文,封面与标题图换英文版 */
  english?: { coverAssetId: string | null; titleImageAssetId: string | null };
}

const SCREENS: [PlayerPreviewScreen, string][] = [
  ["title", "主菜单"],
  ["game", "游戏内"],
  ["choices", "选择"],
  ["ending", "结局"],
  ["settings", "设置"],
];
/** 改了哪个版式就切到能看到它的那一页 */
const SCREEN_OF_SLOT: Partial<Record<PlayerSlot, PlayerPreviewScreen>> = {
  title: "title",
  badge: "title",
  subtitle: "game",
  choices: "choices",
  button: "choices",
  ending: "ending",
  panel: "settings",
  settings: "settings",
};
/** 面板里列出的槽位（只列有两个以上已实现取值的） */
const TUNE_SLOTS: PlayerSlot[] = ["title", "subtitle", "choices", "button", "badge", "ending", "panel", "controls", "settings"];

const clone = (t: ThemeSpec): ThemeSpec => JSON.parse(JSON.stringify(t)) as ThemeSpec;
const sameTheme = (a: ThemeSpec | null, b: ThemeSpec | null) => JSON.stringify(a) === JSON.stringify(b);
/**
 * 看起来是不是同一套：不比自有主题的 id，版式按解析结果比
 * （副本写了完整套装，原件可能没写，解析结果相同就算同一套）。
 */
const lookOf = (t: ThemeSpec | null) => {
  if (!t) return null;
  const { id: _id, player: _player, ...rest } = t;
  return { ...rest, kit: resolvePlayerSkin(t).kit };
};
const sameLook = (a: ThemeSpec | null, b: ThemeSpec | null) => JSON.stringify(lookOf(a)) === JSON.stringify(lookOf(b));
/** 作品自己的一份主题（ADR-061 补充六）：新 id + 完整版式套装 */
const own = (t: ThemeSpec) => ownTheme(clone(t), themeIdFrom(crypto.randomUUID()));
const options = (values: readonly string[], labels: Record<string, string>) => values.map((v) => ({ value: v, label: labels[v] ?? v }));

const MY_PRESETS_KEY = ["creator", "theme-presets"] as const;

export function StylePanel({
  projectId,
  current,
  coverUrl,
  buildPreview,
  playerPreview,
  onApply,
  onClose,
}: {
  projectId: string;
  /** 作品当前主题（null = 凌波） */
  current: ThemeSpec | null;
  coverUrl?: string | null;
  buildPreview: (view: PreviewView) => ScrollModel<ScrollNodeStatus> | null;
  /** 播放器预览的作品信息与草稿片段；缺省时只用示例文字 */
  playerPreview?: PlayerPreviewInput;
  /** 保存主题；null = 恢复默认。失败时抛错，面板显示原因 */
  onApply: (theme: ThemeSpec | null) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ThemeSpec>(() => clone(current ?? DEFAULT_THEME));
  const [tab, setTab] = useState<"preset" | "ai" | "tune">("preset");
  const [view, setView] = useState<PanelView>("edit");
  const [screen, setScreen] = useState<PlayerPreviewScreen>("title");
  const [previewLang, setPreviewLang] = useState<"zh" | "en">("zh");
  const showEn = Boolean(playerPreview?.english) && previewLang === "en";
  const { data: enView } = useLocalization(projectId, EN, showEn);
  const enImages = useQuery({ queryKey: ["creator", "projects", projectId, "cover-assets"], queryFn: () => api.creatorAssetFiles(projectId), enabled: showEn && Boolean(enView?.media.length) });
  const shownPreview = useMemo<PlayerPreviewInput | undefined>(() => {
    if (!showEn || !playerPreview || !enView) return playerPreview;
    const bySource = translationsBySource(enView);
    const tr = (s?: string) => (s && bySource.has(s) ? displayTranslation(bySource.get(s)!) : undefined);
    const unit = (key: string) => enView.units.find((u) => u.key === key)?.value ?? undefined;
    const variant = (assetId: string | null | undefined) => {
      const v = assetId ? enView.media.find((m) => m.assetId === assetId)?.variantAssetId : undefined;
      return v ? (enImages.data?.files.find((f) => f.assetId === v)?.url ?? undefined) : undefined;
    };
    const { meta, sample, english } = playerPreview;
    const title = unit(l10nKey.workTitle);
    const synopsis = unit(l10nKey.workSynopsis);
    return {
      meta: {
        ...meta,
        title: title ? displayTranslation(title) : meta.title,
        ...(synopsis ? { synopsis: displayTranslation(synopsis) } : {}),
        ...(variant(english?.coverAssetId) ? { coverUrl: variant(english?.coverAssetId) } : {}),
        ...(variant(english?.titleImageAssetId) ? { titleImageUrl: variant(english?.titleImageAssetId) } : {}),
      },
      // 没译的示例文字留空,播放器预览用英文示例补上
      sample: sample
        ? {
            sceneTitle: tr(sample.sceneTitle),
            options: sample.options?.map((o) => tr(o)).filter((o): o is string => Boolean(o)),
            endingTitle: tr(sample.endingTitle),
            bgUrl: sample.bgUrl,
          }
        : undefined,
    };
  }, [showEn, playerPreview, enView, enImages.data]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** AI 生成结果留在面板里，切换标签不丢 */
  const [aiResult, setAiResult] = useState<ThemeGenerateResult | null>(null);
  const queryClient = useQueryClient();
  const myPresets = useQuery({ queryKey: MY_PRESETS_KEY, queryFn: () => api.creatorThemePresets() });
  const savePreset = useMutation({
    mutationFn: () => api.creatorThemePresetCreate({ name: draft.name, theme: draft as unknown as Record<string, unknown> }),
    onSuccess: (item) => {
      setNotice(`已存为我的预设「${item.name}」`);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: MY_PRESETS_KEY });
    },
    onError: (err) => setError((err as Error).message || "保存预设失败"),
  });
  const deletePreset = useMutation({
    mutationFn: (presetId: string) => api.creatorThemePresetDelete(presetId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: MY_PRESETS_KEY }),
    onError: (err) => setError((err as Error).message || "删除预设失败"),
  });
  const model = useMemo(() => (view === "screens" ? null : buildPreview(view)), [buildPreview, view]);
  const corrections = useMemo(() => resolveTheme(draft).corrections, [draft]);
  // 默认主题等同于「没有主题」：选凌波预设时存 null
  const target = draft.source === "preset" && draft.preset === "lingbo" && sameTheme(draft, DEFAULT_THEME) ? null : draft;
  const unchanged = sameLook(target, current);

  /**
   * 微调：第一次改预设时先复制成作品自己的一份（新 id、完整版式套装、记下基于哪套预设），
   * 之后怎么改都只动这一份（ADR-061 补充六）。
   */
  const tune = (patch: (t: ThemeSpec) => void, rename = false) =>
    setDraft((d) => {
      let next = clone(d);
      if (next.source === "preset") {
        next = own(next);
        if (!rename) next.name = `${next.name} · 微调`.slice(0, 40);
      }
      patch(next);
      return normalizeTheme(next);
    });

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      await onApply(target);
      onClose();
    } catch (err) {
      setError((err as Error).message || "保存失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={onClose}>
      <div className="style-panel-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="style-panel" role="dialog" aria-modal="true" aria-label="作品样式">
          <section className="style-preview" aria-label="实时预览">
            <header>
              <strong>实时预览 · {draft.name}</strong>
              <div className="style-segment" role="group" aria-label="预览视图">
                {(
                  [
                    ["edit", "编辑视图"],
                    ["player", "玩家回廊"],
                    ["screens", "播放器"],
                  ] as const
                ).map(([v, label]) => (
                  <button key={v} type="button" aria-pressed={view === v} className={view === v ? "active" : ""} onClick={() => setView(v)}>
                    {label}
                  </button>
                ))}
              </div>
            </header>
            {view === "screens" ? (
              <div className="style-player">
                <div className="style-segment style-player-screens" role="group" aria-label="播放器页面">
                  {SCREENS.map(([k, label]) => (
                    <button key={k} type="button" aria-pressed={screen === k} className={screen === k ? "active" : ""} onClick={() => setScreen(k)}>
                      {label}
                    </button>
                  ))}
                </div>
                {playerPreview?.english ? (
                  <div className="style-segment" role="group" aria-label="预览语言">
                    {(
                      [
                        ["zh", "中文"],
                        ["en", "English"],
                      ] as const
                    ).map(([l, label]) => (
                      <button key={l} type="button" aria-pressed={previewLang === l} className={previewLang === l ? "active" : ""} onClick={() => setPreviewLang(l)}>
                        {label}
                      </button>
                    ))}
                  </div>
                ) : null}
                <PlayerScreenPreview
                  screen={screen}
                  meta={{
                    ...(coverUrl ? { coverUrl } : {}),
                    ...shownPreview?.meta,
                    title: shownPreview?.meta.title || draft.name,
                  }}
                  theme={target}
                  sample={shownPreview?.sample}
                  locale={showEn ? "en" : "zh"}
                  className="style-player-frame"
                />
              </div>
            ) : model ? (
              <StoryMapView key={`${view}`} model={model} theme={draft} coverUrl={coverUrl} className="style-preview-map" maxZoom={1.1} ariaLabel="主题预览" />
            ) : (
              <p className="style-preview-empty">这条剧情线还没有分支图</p>
            )}
            <p className="style-preview-note">
              {view === "screens" ? "示例文字取自本作草稿，缺的用示例；版式按发布时的规则解析" : "工具条、插入点、设置面板不随主题变"}
            </p>
          </section>
          <section className="style-side">
            <header>
              <h2>作品样式</h2>
              <button type="button" className="style-close" onClick={onClose} aria-label="关闭">
                ✕
              </button>
            </header>
            <div className="style-tabs" role="tablist">
              {(
                [
                  ["preset", "预设"],
                  ["ai", "为本作生成"],
                  ["tune", "微调"],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="style-body">
              {tab === "preset" && (
                <>
                <MyPresets
                  items={myPresets.data?.items ?? []}
                  draft={draft}
                  onPick={(p) => setDraft(own(p.theme))}
                  onDelete={(p) => deletePreset.mutate(p.id)}
                />
                {(myPresets.data?.items.length ?? 0) > 0 && <h3 className="style-subhead">基础预设</h3>}
                <PresetList presets={PRESETS.filter((p) => p.group === "base")} draft={draft} onPick={(p) => setDraft(clone(p.theme))} />
                <h3 className="style-subhead">文化主题</h3>
                <PresetList presets={PRESETS.filter((p) => p.group === "culture")} draft={draft} onPick={(p) => setDraft(clone(p.theme))} />
                </>
              )}
              {tab === "ai" && (
                <AiPanel
                  projectId={projectId}
                  coverUrl={coverUrl}
                  draft={draft}
                  result={aiResult}
                  onResult={setAiResult}
                  onPick={(s) => setDraft(own(s.theme))}
                  onFallback={() => setTab("preset")}
                />
              )}
              {tab === "tune" && (
                <TunePanel
                  draft={draft}
                  tune={tune}
                  onPlayerSlot={(slot) => {
                    setView("screens");
                    const next = SCREEN_OF_SLOT[slot];
                    if (next) setScreen(next);
                  }}
                />
              )}
            </div>
            <footer>
              <p className={`style-check${corrections.length ? " fixed" : ""}`} role="status">
                {corrections.length
                  ? `结构参数合法；${corrections.length} 处配色已自动修正（文字对比度 ≥ 4.5:1，主色避开错误红）`
                  : "结构参数合法；文字对比度均 ≥ 4.5:1"}
              </p>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              {notice && !error && (
                <p className="style-notice" role="status">
                  {notice}
                </p>
              )}
              <div className="style-actions">
                <button
                  type="button"
                  className="graph-btn"
                  disabled={savePreset.isPending}
                  title="把当前主题存进「我的预设」，其他作品也能用"
                  onClick={() => savePreset.mutate()}
                >
                  {savePreset.isPending ? "保存中…" : "存为我的预设"}
                </button>
                <button type="button" className="scroll-primary" disabled={busy || unchanged} onClick={apply}>
                  {busy ? "保存中…" : "应用到本作"}
                </button>
              </div>
            </footer>
          </section>
        </div>
      </div>
    </Overlay>
  );
}

function PresetList({ presets, draft, onPick }: { presets: readonly ThemePreset[]; draft: ThemeSpec; onPick: (p: ThemePreset) => void }) {
  return (
    <ul className="style-presets">
      {presets.map((p) => {
        const active = draft.source === "preset" && draft.preset === p.id;
        const note = active ? getOrnament(p.theme.ornament)?.note : undefined;
        return (
          <li key={p.id}>
            <button type="button" className={active ? "active" : ""} aria-pressed={active} onClick={() => onPick(p)}>
              <Swatches theme={p.theme} />
              <span className="style-preset-text">
                <strong>{p.theme.name}</strong>
                <span className="style-tags">
                  {p.tags.map((t) => (
                    <em key={t}>{t}</em>
                  ))}
                </span>
                <small>{p.summary}</small>
                {note && <small className="style-culture-note">{note}</small>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Swatches({ theme }: { theme: ThemeSpec }) {
  return (
    <span className="style-swatch-row" aria-hidden>
      {[theme.palette.bg, theme.palette.primary, theme.palette.exit, theme.palette.accent].map((c, i) => (
        <i key={i} style={{ background: c }} />
      ))}
    </span>
  );
}

function MyPresets({
  items,
  draft,
  onPick,
  onDelete,
}: {
  items: ThemePresetItem[];
  draft: ThemeSpec;
  onPick: (p: ThemePresetItem) => void;
  onDelete: (p: ThemePresetItem) => void;
}) {
  if (!items.length) return null;
  return (
    <>
      <h3 className="style-subhead">我的预设</h3>
      <ul className="style-presets style-my-presets">
        {items.map((p) => {
          const active = sameLook(draft, p.theme);
          return (
            <li key={p.id}>
              <button type="button" className={active ? "active" : ""} aria-pressed={active} onClick={() => onPick(p)}>
                <Swatches theme={p.theme} />
                <span className="style-preset-text">
                  <strong>{p.name}</strong>
                  <small>{new Date(p.createdAt).toLocaleDateString()} 保存</small>
                </span>
              </button>
              <button type="button" className="style-preset-delete" aria-label={`删除预设「${p.name}」`} onClick={() => onDelete(p)}>
                ✕
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function suggestionCheck(s: ThemeSuggestion): string {
  const parts: string[] = [];
  if (s.corrections.length) parts.push(`${s.corrections.length} 处配色已自动修正`);
  if (s.dropped.length) parts.push(`${s.dropped.length} 项不合法已回落默认`);
  return parts.length ? parts.join("；") : "检查通过";
}

function AiPanel({
  projectId,
  coverUrl,
  draft,
  result,
  onResult,
  onPick,
  onFallback,
}: {
  projectId: string;
  coverUrl?: string | null;
  draft: ThemeSpec;
  result: ThemeGenerateResult | null;
  onResult: (r: ThemeGenerateResult) => void;
  onPick: (s: ThemeSuggestion) => void;
  onFallback: () => void;
}) {
  const [feeling, setFeeling] = useState("");
  const [useImages, setUseImages] = useState(true);
  const [useCoverColors, setUseCoverColors] = useState(!!coverUrl);
  const generate = useMutation({
    mutationFn: async () => {
      const basePalette = useCoverColors && coverUrl ? await coverPalette(coverUrl) : [];
      return api.creatorThemeGenerate(projectId, {
        feeling: feeling.trim() || undefined,
        basePalette: basePalette.length ? basePalette : undefined,
        useImages,
      });
    },
    onSuccess: onResult,
  });
  return (
    <div className="style-ai">
      <p>根据作品简介、画风、结局与封面，让 AI 为本作配主题，一次给出三套方案。选中后可以再到「微调」里改。</p>
      <label className="style-field">
        <span>想要的感觉（可选）</span>
        <input value={feeling} maxLength={200} placeholder="例如：冷峻、潮湿的雨夜" onChange={(e) => setFeeling(e.target.value)} />
      </label>
      <label className="style-check-field">
        <input type="checkbox" checked={useImages} onChange={(e) => setUseImages(e.target.checked)} />
        参考封面与场景图
      </label>
      <label className="style-check-field">
        <input type="checkbox" checked={useCoverColors} disabled={!coverUrl} onChange={(e) => setUseCoverColors(e.target.checked)} />
        {coverUrl ? "从封面取色" : "从封面取色（作品还没有封面）"}
      </label>
      <button type="button" className="scroll-primary style-ai-go" disabled={generate.isPending} onClick={() => generate.mutate()}>
        {generate.isPending ? "生成中，约需半分钟…" : result ? "重新生成" : "生成三套方案"}
      </button>
      {generate.isError && (
        <div className="style-ai-error" role="alert">
          <p>{(generate.error as Error).message || "生成失败"}</p>
          <button type="button" className="graph-btn" onClick={onFallback}>
            先从预设开始
          </button>
        </div>
      )}
      {result && !generate.isPending && (
        <>
          {useImages && !result.imagesUsed && <p className="muted">这次只用了文字信息（作品还没有可用的图片，或当前模型不支持看图）。</p>}
          <ul className="style-presets style-ai-results">
            {result.suggestions.map((s, i) => {
              const active = sameLook(draft, s.theme);
              return (
                <li key={`${i}-${s.theme.name}`}>
                  <button type="button" className={active ? "active" : ""} aria-pressed={active} onClick={() => onPick(s)}>
                    <Swatches theme={s.theme} />
                    <span className="style-preset-text">
                      <strong>{s.theme.name}</strong>
                      {s.keywords.length > 0 && (
                        <span className="style-tags">
                          {s.keywords.map((k) => (
                            <em key={k}>{k}</em>
                          ))}
                        </span>
                      )}
                      {s.reason && <small>{s.reason}</small>}
                      <small className={s.corrections.length || s.dropped.length ? "style-ai-fixed" : "style-ai-ok"}>{suggestionCheck(s)}</small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="style-group">
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="style-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** 某槽位可选的版式：已实现的取值；纹样包追加的名牌与角标带上包名 */
function playerOptions(slot: PlayerSlot, theme: ThemeSpec) {
  const pack = getOrnament(theme.ornament);
  const labels = PLAYER_VALUE_LABELS[slot] ?? {};
  return readyPlayerValues(slot, theme.ornament).map((value) => {
    const packLabel = pack ? ornamentLabel(pack, slot === "button" ? "plaque" : "badge", value) : undefined;
    return { value, label: packLabel && (slot === "button" || slot === "badge") ? `${packLabel}（${pack!.name}）` : (labels[value] ?? value) };
  });
}

/**
 * 播放器版式（ADR-061，A11）：每个槽位一个下拉，只列已实现的取值；当前值按解析结果显示。
 * 改动写进自有主题的 player（预设先复制成自己的一份）；「恢复默认」回到纹样包与来源预设的套装。
 */
function PlayerGroup({ draft, tune, onSlot }: { draft: ThemeSpec; tune: (patch: (t: ThemeSpec) => void) => void; onSlot: (slot: PlayerSlot) => void }) {
  const kit = resolvePlayerSkin(draft).kit;
  const fallback = resolvePlayerSkin(normalizeTheme({ ...draft, player: defaultPlayerKit(draft) })).kit;
  const isDefault = JSON.stringify(kit) === JSON.stringify(fallback);
  const slots = TUNE_SLOTS.filter((slot) => readyPlayerValues(slot, draft.ornament).length > 1);
  return (
    <Group title="播放器">
      {slots.map((slot) => (
        <Field key={slot} label={PLAYER_SLOT_LABELS[slot] ?? slot}>
          <Select
            value={kit[slot]}
            ariaLabel={`播放器${PLAYER_SLOT_LABELS[slot] ?? slot}版式`}
            options={playerOptions(slot, draft)}
            onChange={(v) => {
              tune((t) => void (t.player = { ...(t.player ?? {}), [slot]: v }));
              onSlot(slot);
            }}
          />
        </Field>
      ))}
      <button
        type="button"
        className="graph-btn style-player-reset"
        disabled={isDefault}
        title="回到纹样包与基础预设配好的那一套版式"
        onClick={() => tune((t) => void (t.player = defaultPlayerKit(t)))}
      >
        恢复默认版式
      </button>
    </Group>
  );
}

function TunePanel({
  draft,
  tune,
  onPlayerSlot,
}: {
  draft: ThemeSpec;
  tune: (patch: (t: ThemeSpec) => void, rename?: boolean) => void;
  onPlayerSlot: (slot: PlayerSlot) => void;
}) {
  const slider = (label: string, value: number, min: number, max: number, step: number, set: (t: ThemeSpec, v: number) => void) => (
    <Field label={`${label} ${value}`}>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => tune((t) => set(t, Number(e.target.value)))} />
    </Field>
  );
  const pack = getOrnament(draft.ornament);
  /** 基础枚举 + 所选纹样包追加的取值 */
  const slotOptions = (slot: OrnamentSlot, base: readonly string[], labels: Record<string, string>) => [
    ...options(base, labels),
    ...(pack?.adds[slot] ?? []).map((value) => ({ value, label: `${ornamentLabel(pack, slot, value) ?? value}（${pack!.name}）` })),
  ];
  return (
    <div className="style-tune">
      <Field label="主题名">
        <input value={draft.name} maxLength={40} onChange={(e) => tune((t) => void (t.name = e.target.value || t.name), true)} />
      </Field>
      <Group title="色彩">
        <div className="style-colors">
          {(Object.keys(PALETTE_LABELS) as (keyof Palette)[]).map((k) => (
            <label key={k} className="style-color">
              <input type="color" value={draft.palette[k]} onChange={(e) => tune((t) => void (t.palette[k] = e.target.value))} />
              <span>{PALETTE_LABELS[k]}</span>
            </label>
          ))}
        </div>
        <Field label="明暗">
          <Select
            value={draft.mode}
            ariaLabel="明暗"
            options={[
              { value: "light", label: "浅色" },
              { value: "dark", label: "深色" },
            ]}
            onChange={(v) => tune((t) => void (t.mode = v as ThemeSpec["mode"]))}
          />
        </Field>
      </Group>
      <Group title="画框">
        <Field label="画框">
          <Select value={draft.frame} ariaLabel="画框形状" options={options(FRAMES, FRAME_LABELS)} onChange={(v) => tune((t) => void (t.frame = v))} />
        </Field>
        <Field label="名牌">
          <Select value={draft.plaque} ariaLabel="名牌形状" options={slotOptions("plaque", PLAQUES, PLAQUE_LABELS)} onChange={(v) => tune((t) => void (t.plaque = v))} />
        </Field>
      </Group>
      <Group title="轨道">
        <Field label="线型">
          <Select value={draft.track.style} ariaLabel="轨道线型" options={options(TRACKS, TRACK_LABELS)} onChange={(v) => tune((t) => void (t.track.style = v as ThemeSpec["track"]["style"]))} />
        </Field>
        <label className="style-check-field">
          <input type="checkbox" checked={draft.track.meander} onChange={(e) => tune((t) => void (t.track.meander = e.target.checked))} />
          长轨道加回纹装饰
        </label>
      </Group>
      <Group title="装饰">
        <Field label="纹样包">
          <Select
            value={draft.ornament ?? ""}
            ariaLabel="纹样包"
            options={[{ value: "", label: "不用纹样包" }, ...listOrnaments().map((o) => ({ value: o.id, label: o.name }))]}
            onChange={(v) => tune((t) => void (v ? (t.ornament = v) : delete t.ornament))}
          />
        </Field>
        <Field label="结局章">
          <Select value={draft.ending} ariaLabel="结局章" options={slotOptions("ending", ENDINGS, ENDING_LABELS)} onChange={(v) => tune((t) => void (t.ending = v))} />
        </Field>
        <Field label="当前标记">
          <Select value={draft.marker} ariaLabel="当前标记" options={slotOptions("marker", MARKERS, MARKER_LABELS)} onChange={(v) => tune((t) => void (t.marker = v))} />
        </Field>
        <Field label="标签字体">
          <Select value={draft.font} ariaLabel="标签字体" options={options(FONTS, FONT_LABELS)} onChange={(v) => tune((t) => void (t.font = v as ThemeSpec["font"]))} />
        </Field>
      </Group>
      <PlayerGroup draft={draft} tune={tune} onSlot={onPlayerSlot} />
      <Group title="背景">
        <Field label="纹理">
          <Select value={draft.backdrop.texture} ariaLabel="背景纹理" options={slotOptions("texture", TEXTURES, TEXTURE_LABELS)} onChange={(v) => tune((t) => void (t.backdrop.texture = v))} />
        </Field>
        {slider("封面不透明度", draft.backdrop.cover, 0, 1, 0.05, (t, v) => void (t.backdrop.cover = v))}
        {slider("封面模糊", draft.backdrop.blur, 0, 40, 1, (t, v) => void (t.backdrop.blur = v))}
        {slider("洗色", draft.backdrop.wash, 0, 1, 0.05, (t, v) => void (t.backdrop.wash = v))}
      </Group>
      {pack && (
        <section className="style-culture">
          <h3 className="style-subhead">文化小注 · {pack.name}</h3>
          <p>{pack.note}</p>
          <ul>
            {pack.sources.map((src) => (
              <li key={src}>{src}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
