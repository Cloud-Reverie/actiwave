"use client";
/**
 * 发布页 · 语言(ADR-074 第 1 期):加上英文版、对玩家开放、翻译进度,以及英文版的封面与标题图。
 * 封面与标题图的英文版是「素材的语言版本」:挂在当前选的那张图上,换了中文封面要重新挑英文版。
 * 逐条翻译与 AI 一键翻译在后续的翻译页;这里只放发布前要看的东西。
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@actiwave/api/react";
import type { ProjectDetail } from "@actiwave/api";

type Languages = NonNullable<ProjectDetail["languages"]>;
const EN = "en";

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
  const queryClient = useQueryClient();
  const key = ["creator", "projects", id, "localizations", EN];
  const { data: view, error } = useQuery({
    queryKey: key,
    queryFn: () => api.creatorLocalizations(id, EN),
    enabled: Boolean(en),
  });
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
      await queryClient.invalidateQueries({ queryKey: key });
      setMsg("已保存");
    } catch (err) {
      setMsg((err as Error).message || "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const counts = view?.counts;
  const off = disabled || busy;
  return (
    <div className="publish-languages">
      <label className="graph-panel-hint" style={{ marginTop: 14 }}>
        语言(原文:中文)
      </label>
      <label className="publish-remix">
        <input type="checkbox" checked={Boolean(en)} disabled={off} onChange={(e) => void setEn(e.target.checked ? { lang: EN, live: false } : null)} />
        <span>
          英文版 English<small>加上后试玩时把播放器设置里的语言切到 English 就能看到英文版;去掉不会删掉已有译文。</small>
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
            <p className="graph-panel-hint">
              翻译进度:{counts.done} / {counts.total} 条
              {counts.stale ? `,${counts.stale} 条原文改过(还显示旧译文)` : ""}
              {counts.missing ? `,${counts.missing} 条没译` : ",全部译完"}
            </p>
          ) : null}
          <VariantPicker
            label="英文版封面(不选 = 和中文一样)"
            source={project.coverAssetId}
            missing="先在上面选好中文封面,再挑它的英文版。"
            images={images}
            selected={variantOf(project.coverAssetId)}
            disabled={off}
            onPick={(v) => project.coverAssetId && void pickVariant(project.coverAssetId, v)}
          />
          <VariantPicker
            label="英文版标题图(不选 = 和中文一样)"
            source={project.titleImageAssetId ?? null}
            missing="中文版用的是文字标题,英文版也写文字(作品标题的译文)。"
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
