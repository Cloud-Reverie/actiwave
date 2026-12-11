"use client";
/**
 * 翻译页末尾的「素材」一节(ADR-074):列出玩家会看到、听到的图片、视频和音乐,标出哪些已有这种语言的版本。
 * 只提醒不强制:没有语言版本的素材,玩家看到原素材。画面里带字的(标题图、招牌)和说话的视频最需要换。
 */
import { useState } from "react";
import type { LocalizationView, PlayerAsset } from "@actiwave/api";
import { AssetThumb, AssetVariantPicker } from "@/components/asset-variant-picker";

export function MediaSection({
  projectId,
  view,
  langLabel,
  variantUrl,
  onPick,
}: {
  projectId: string;
  view: LocalizationView;
  /** 「英文版」 */
  langLabel: string;
  /** 语言版本资产的预览地址(从本作资产里查) */
  variantUrl: (assetId: string) => string | null;
  onPick: (assetId: string, variant: string | null, speech: boolean) => Promise<void>;
}) {
  const [picking, setPicking] = useState<PlayerAsset | null>(null);
  const [all, setAll] = useState(false);
  const variantOf = new Map(view.media.map((m) => [m.assetId, m]));
  const assets = view.assets ?? [];
  const done = assets.filter((a) => variantOf.has(a.assetId)).length;
  // 先列还没有语言版本的(同一类里保持服务端的顺序:封面、标题图在前)
  const sorted = [...assets].sort((a, b) => Number(variantOf.has(a.assetId)) - Number(variantOf.has(b.assetId)));
  const shown = all ? sorted : sorted.slice(0, 24);

  return (
    <section className="tr-media" aria-label="素材">
      <header className="tr-group-head">
        <h2>素材</h2>
        <span className="tr-group-count">
          {view.assets === null
            ? "草稿暂时组装不出试玩包,修好后这里会列出素材"
            : assets.length
              ? `${done} / ${assets.length} 个有${langLabel}`
              : "作品里还没有玩家会看到的图片、视频或音乐"}
        </span>
      </header>
      <p className="graph-panel-hint">
        玩家会看到、听到的图片、视频和音乐。不换也行,玩家看到原素材;画面里有中文字的(标题图、招牌、信件)和说话的视频最需要{langLabel}。
        在这里挂上的{langLabel},作品里所有用到这个素材的地方都会一起换。
      </p>
      <div className="tr-media-grid">
        {shown.map((a) => {
          const v = variantOf.get(a.assetId);
          return (
            <div key={a.assetId} className={`tr-media-card${v ? " has" : ""}`}>
              <div className="tr-media-pair">
                <AssetThumb kind={a.kind} url={a.url} name={a.name} />
                <span className="tr-media-arrow" aria-hidden>
                  →
                </span>
                {v ? <AssetThumb kind={a.kind} url={variantUrl(v.variantAssetId)} name={langLabel} /> : <span className="variant-thumb empty">同原文</span>}
              </div>
              <div className="tr-media-info">
                <strong title={a.name}>{a.name}</strong>
                <span className="tr-media-where" title={a.where.join("、")}>
                  {a.where.slice(0, 3).join("、")}
                  {a.where.length > 3 ? ` 等 ${a.where.length} 处` : ""}
                </span>
                {v?.speech ? <span className="tr-chip ok">带人声</span> : null}
              </div>
              <button type="button" className="graph-btn" onClick={() => setPicking(a)}>
                {v ? `换${langLabel}` : `挂${langLabel}`}
              </button>
            </div>
          );
        })}
      </div>
      {sorted.length > shown.length ? (
        <button type="button" className="graph-btn" onClick={() => setAll(true)}>
          还有 {sorted.length - shown.length} 个,全部列出
        </button>
      ) : null}
      {picking ? (
        <AssetVariantPicker
          projectId={projectId}
          kind={picking.kind}
          assetId={picking.assetId}
          assetName={picking.name}
          current={variantOf.get(picking.assetId)?.variantAssetId ?? null}
          speech={variantOf.get(picking.assetId)?.speech ?? false}
          langLabel={langLabel}
          onPick={(variant, speech) => onPick(picking.assetId, variant, speech)}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </section>
  );
}
