"use client";

/**
 * 样式面板（ADR-053，规格 §7.1）：左侧用本作真实分支图实时预览，右侧「预设 / 为本作生成 / 微调」。
 * 应用前不写入作品；「应用到本作」才保存（沿用 revision 乐观锁）。面板本身是平台层，不随主题变化。
 */
import type { ScrollModel } from "@actiwave/story-map";
import { StoryMapView, type ScrollNodeStatus } from "@actiwave/runtime-react/scroll";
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
  normalizeTheme,
  resolveTheme,
  type Palette,
  type ThemeSpec,
} from "@actiwave/theme";
import { useMemo, useState, type ReactNode } from "react";
import { Overlay } from "@/components/overlay";
import { Select } from "@/components/select";
import {
  ENDING_LABELS,
  FONT_LABELS,
  FRAME_LABELS,
  MARKER_LABELS,
  PALETTE_LABELS,
  PLAQUE_LABELS,
  TEXTURE_LABELS,
  TRACK_LABELS,
} from "@/lib/theme-labels";

export type PreviewView = "edit" | "player";

const clone = (t: ThemeSpec): ThemeSpec => JSON.parse(JSON.stringify(t)) as ThemeSpec;
const sameTheme = (a: ThemeSpec | null, b: ThemeSpec | null) => JSON.stringify(a) === JSON.stringify(b);
const options = (values: readonly string[], labels: Record<string, string>) => values.map((v) => ({ value: v, label: labels[v] ?? v }));

export function StylePanel({
  current,
  coverUrl,
  buildPreview,
  onApply,
  onClose,
}: {
  /** 作品当前主题（null = 凌波） */
  current: ThemeSpec | null;
  coverUrl?: string | null;
  buildPreview: (view: PreviewView) => ScrollModel<ScrollNodeStatus> | null;
  /** 保存主题；null = 恢复默认。失败时抛错，面板显示原因 */
  onApply: (theme: ThemeSpec | null) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ThemeSpec>(() => clone(current ?? DEFAULT_THEME));
  const [tab, setTab] = useState<"preset" | "ai" | "tune">("preset");
  const [view, setView] = useState<PreviewView>("edit");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const model = useMemo(() => buildPreview(view), [buildPreview, view]);
  const corrections = useMemo(() => resolveTheme(draft).corrections, [draft]);
  // 默认主题等同于「没有主题」：选凌波预设时存 null
  const target = draft.source === "preset" && draft.preset === "lingbo" && sameTheme(draft, DEFAULT_THEME) ? null : draft;
  const unchanged = sameTheme(target, current);

  /** 微调：任何改动都把来源改为自定义 */
  const tune = (patch: (t: ThemeSpec) => void, rename = false) =>
    setDraft((d) => {
      const next = clone(d);
      patch(next);
      if (next.source === "preset") {
        if (!rename) next.name = `${next.name} · 微调`.slice(0, 40);
        next.source = "custom";
        delete next.preset;
      }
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
                {(["edit", "player"] as const).map((v) => (
                  <button key={v} type="button" aria-pressed={view === v} className={view === v ? "active" : ""} onClick={() => setView(v)}>
                    {v === "edit" ? "编辑视图" : "玩家视图"}
                  </button>
                ))}
              </div>
            </header>
            {model ? (
              <StoryMapView key={`${view}`} model={model} theme={draft} coverUrl={coverUrl} className="style-preview-map" maxZoom={1.1} ariaLabel="主题预览" />
            ) : (
              <p className="style-preview-empty">这条剧情线还没有分支图</p>
            )}
            <p className="style-preview-note">工具条、插入点、设置面板不随主题变</p>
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
                <ul className="style-presets">
                  {PRESETS.map((p) => {
                    const active = draft.source === "preset" && draft.preset === p.id;
                    return (
                      <li key={p.id}>
                        <button type="button" className={active ? "active" : ""} aria-pressed={active} onClick={() => setDraft(clone(p.theme))}>
                          <span className="style-swatch-row" aria-hidden>
                            {[p.theme.palette.bg, p.theme.palette.primary, p.theme.palette.exit, p.theme.palette.accent].map((c, i) => (
                              <i key={i} style={{ background: c }} />
                            ))}
                          </span>
                          <span className="style-preset-text">
                            <strong>{p.theme.name}</strong>
                            <span className="style-tags">
                              {p.tags.map((t) => (
                                <em key={t}>{t}</em>
                              ))}
                            </span>
                            <small>{p.summary}</small>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {tab === "ai" && (
                <div className="style-ai">
                  <p>根据作品简介、画风与封面，让 AI 为本作配一套主题（一次给出三套方案）。</p>
                  <p className="muted">这项功能即将开放，现在可以先从预设开始，再到「微调」里改。</p>
                </div>
              )}
              {tab === "tune" && <TunePanel draft={draft} tune={tune} />}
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
              <div className="style-actions">
                <button type="button" className="graph-btn" disabled title="即将开放">
                  存为我的预设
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

function TunePanel({ draft, tune }: { draft: ThemeSpec; tune: (patch: (t: ThemeSpec) => void, rename?: boolean) => void }) {
  const slider = (label: string, value: number, min: number, max: number, step: number, set: (t: ThemeSpec, v: number) => void) => (
    <Field label={`${label} ${value}`}>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => tune((t) => set(t, Number(e.target.value)))} />
    </Field>
  );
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
          <Select value={draft.plaque} ariaLabel="名牌形状" options={options(PLAQUES, PLAQUE_LABELS)} onChange={(v) => tune((t) => void (t.plaque = v))} />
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
        <Field label="结局章">
          <Select value={draft.ending} ariaLabel="结局章" options={options(ENDINGS, ENDING_LABELS)} onChange={(v) => tune((t) => void (t.ending = v))} />
        </Field>
        <Field label="当前标记">
          <Select value={draft.marker} ariaLabel="当前标记" options={options(MARKERS, MARKER_LABELS)} onChange={(v) => tune((t) => void (t.marker = v))} />
        </Field>
        <Field label="标签字体">
          <Select value={draft.font} ariaLabel="标签字体" options={options(FONTS, FONT_LABELS)} onChange={(v) => tune((t) => void (t.font = v as ThemeSpec["font"]))} />
        </Field>
      </Group>
      <Group title="背景">
        <Field label="纹理">
          <Select value={draft.backdrop.texture} ariaLabel="背景纹理" options={options(TEXTURES, TEXTURE_LABELS)} onChange={(v) => tune((t) => void (t.backdrop.texture = v))} />
        </Field>
        {slider("封面不透明度", draft.backdrop.cover, 0, 1, 0.05, (t, v) => void (t.backdrop.cover = v))}
        {slider("封面模糊", draft.backdrop.blur, 0, 40, 1, (t, v) => void (t.backdrop.blur = v))}
        {slider("洗色", draft.backdrop.wash, 0, 1, 0.05, (t, v) => void (t.backdrop.wash = v))}
      </Group>
    </div>
  );
}
