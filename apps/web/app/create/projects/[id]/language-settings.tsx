"use client";
/**
 * 发布页 · 语言(ADR-074 第 1 期):加上英文版、对玩家开放、翻译进度,以及英文版的封面与标题图。
 * 封面与标题图的英文版是「素材的语言版本」:挂在当前选的那张图上,换了中文封面要重新挑英文版。
 * AI 一键翻译(第 2 期):一批一批地译(先名字后正文),每批存下就算数,可以中途停下、下次接着译。
 * 发布检查(第 3 期):对玩家开放的语言还有没译的文字时这里先提示(发布会被拦下),原文改过的只提示;
 * 逐条查看与修改去翻译页。
 * 发布按钮旁(PublishLanguageNote):写明这次发布带哪些语言;加了却没对玩家开放的语言单独提醒,
 * 因为它不进发布版本,网页、App 与导出的安装包里都没有。
 */
import { useState } from "react";
import Link from "next/link";
import { api } from "@actiwave/api/react";
import type { ProjectDetail } from "@actiwave/api";
import { aiTodoCount, EN, langName, publishedLanguages, useAiTranslate, useLocalization, useRefreshLocalization } from "@/lib/localization";

type Languages = NonNullable<ProjectDetail["languages"]>;

export function LanguageSettings({
  id,
  project,
  images,
  disabled,
  onLanguages,
}: {
  id: string;
  project: ProjectDetail;
  images: Array<{ assetId: string; url: string | null; name: string; path?: string; variant?: string | null }>;
  disabled: boolean;
  onLanguages: (next: Languages) => Promise<void>;
}) {
  const langs: Languages = project.languages ?? { source: "zh", targets: [] };
  const en = langs.targets.find((t) => t.lang === EN);
  const { data: view, error } = useLocalization(id, EN, Boolean(en));
  const refresh = useRefreshLocalization(id, EN);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const setEn = (next: { lang: string; live: boolean } | null) =>
    onLanguages({ ...langs, targets: [...langs.targets.filter((t) => t.lang !== EN), ...(next ? [next] : [])] });

  const variantOf = (assetId: string | null | undefined) =>
    assetId ? (view?.media.find((m) => m.assetId === assetId)?.variantAssetId ?? null) : null;

  const pickVariant = async (assetId: string, variant: string | null) => {
    setBusy(true);
    setMsg(null);
    try {
      await api.creatorSaveLocalizations(id, EN, { entries: [{ key: `asset/${assetId}`, value: variant }] });
      await refresh();
      setMsg("已保存");
    } catch (err) {
      setMsg((err as Error).message || "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const counts = view?.counts;
  const off = disabled || busy;
  const ai = useAiTranslate(id, EN, refresh, "点「发布前试玩」，在顶部切到 English 看看效果；逐条校对去翻译页。");
  const todo = view ? aiTodoCount(view) : 0;
  return (
    <div className="publish-languages">
      <label className="graph-panel-hint" style={{ marginTop: 14 }}>
        语言（原文：中文）
      </label>
      <label className="publish-remix">
        <input type="checkbox" checked={Boolean(en)} disabled={off} onChange={(e) => void setEn(e.target.checked ? { lang: EN, live: false } : null)} />
        <span>
          英文版 English<small>加上后试玩时把播放器设置里的语言切到 English 就能看到英文版；去掉不会删掉已有译文。</small>
        </span>
      </label>
      {en && (
        <>
          <label className="publish-remix">
            <input type="checkbox" checked={en.live} disabled={off} onChange={(e) => void setEn({ lang: EN, live: e.target.checked })} />
            <span>
              对玩家开放英文版<small>界面语言是英文的玩家看到英文版。还有没译的文字时发布会被拦下。</small>
            </span>
          </label>
          {error ? (
            <p className="form-error">{(error as Error).message}</p>
          ) : counts ? (
            <>
              <p className="graph-panel-hint">
                翻译进度：{counts.done} / {counts.total} 条
                {counts.stale ? `,${counts.stale} 条原文改过（还显示旧译文，不拦发布）` : ""}
                {counts.missing ? `,${counts.missing} 条没译` : "，全部译完"}
                {" · "}
                <Link href={`/create/projects/${id}/translate`}>去翻译页逐条看 →</Link>
              </p>
              {en.live && counts.missing ? (
                <p className="form-error" role="alert">
                  英文版对玩家开放了，但还有 {counts.missing} 条没译，现在发布会被拦下。先 AI 补齐或在翻译页译完，或者先取消「对玩家开放」。
                </p>
              ) : null}
            </>
          ) : null}
          {view && (todo > 0 || ai.running) ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              {ai.running ? (
                <button type="button" className="graph-btn" onClick={ai.stop}>
                  停下
                </button>
              ) : (
                <button type="button" className="graph-btn primary" disabled={disabled} onClick={() => void ai.start()}>
                  {counts && counts.done > 0 ? `AI 翻译剩下的 ${todo} 条` : `AI 一键翻译（${todo} 条）`}
                </button>
              )}
              {ai.running ? <span className="graph-panel-hint">{ai.status}</span> : null}
            </div>
          ) : null}
          {!ai.running && ai.status ? <p className="graph-panel-hint">{ai.status}</p> : null}
          <VariantPicker
            label="英文版封面（不选 = 和中文一样）"
            source={project.coverAssetId}
            missing="先在上面选好中文封面，再挑它的英文版。"
            images={images}
            selected={variantOf(project.coverAssetId)}
            disabled={off}
            onPick={(v) => project.coverAssetId && void pickVariant(project.coverAssetId, v)}
          />
          <VariantPicker
            label="英文版标题图（不选 = 和中文一样）"
            source={project.titleImageAssetId ?? null}
            missing="中文版用的是文字标题，英文版也写文字（作品标题的译文）。"
            images={images}
            selected={variantOf(project.titleImageAssetId)}
            disabled={off}
            titleCells
            onPick={(v) => project.titleImageAssetId && void pickVariant(project.titleImageAssetId, v)}
          />
          {msg ? <p className="graph-panel-hint">{msg}</p> : null}
        </>
      )}
    </div>
  );
}

function VariantPicker({
  label,
  source,
  missing,
  images,
  selected,
  disabled,
  titleCells,
  onPick,
}: {
  label: string;
  source: string | null;
  missing: string;
  images: Array<{ assetId: string; url: string | null; name: string; path?: string; variant?: string | null }>;
  selected: string | null;
  disabled: boolean;
  titleCells?: boolean;
  onPick: (variant: string | null) => void;
}) {
  const cell = `cover-cell${titleCells ? " title-image-cell" : ""}`;
  return (
    <>
      <label className="graph-panel-hint" style={{ marginTop: 10 }}>
        {label}
      </label>
      {!source ? (
        <p className="graph-panel-hint">{missing}</p>
      ) : (
        <div className="cover-grid">
          <button type="button" disabled={disabled} className={`${cell}${selected === null ? " selected" : ""}`} onClick={() => onPick(null)}>
            同中文
          </button>
          {images
            .filter((f) => f.assetId !== source)
            .map((f) => (
              <button
                type="button"
                key={`${label}:${f.assetId}`}
                disabled={disabled}
                className={`${cell}${selected === f.assetId ? " selected" : ""}`}
                title={f.path}
                onClick={() => onPick(f.assetId)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.url ?? ""} alt={f.name} />
              </button>
            ))}
        </div>
      )}
    </>
  );
}

/**
 * 发布按钮旁的语言说明:这次发布带哪些语言。加了但没对玩家开放的语言不进发布版本
 * (网页、App、导出的安装包都没有),这里直接说清楚,并给一键开放;只有原文的作品不显示
 */
export function PublishLanguageNote({
  project,
  disabled,
  onLanguages,
}: {
  project: ProjectDetail;
  disabled: boolean;
  onLanguages: (next: Languages) => Promise<void>;
}) {
  const langs = project.languages;
  const { included, hidden } = publishedLanguages(langs);
  if (!langs || langs.targets.length === 0) return null;
  const names = (codes: string[]) => codes.map(langName).join("、");
  if (hidden.length === 0) return <p className="graph-panel-hint">这次发布包含：{names(included)}。</p>;
  return (
    <div className="chapters-loose publish-language-note" role="status">
      <span>
        {names(hidden)}版还没对玩家开放：这次发布只有{names(included)}，网页、App 和导出的安装包里都看不到{names(hidden)}。
      </span>
      <button
        type="button"
        className="chapters-loose-link"
        disabled={disabled}
        onClick={() => void onLanguages({ ...langs, targets: langs.targets.map((t) => (hidden.includes(t.lang) ? { ...t, live: true } : t)) })}
      >
        对玩家开放{names(hidden)}版
      </button>
    </div>
  );
}
