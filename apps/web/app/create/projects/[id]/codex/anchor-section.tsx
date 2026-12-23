"use client";

/**
 * 定妆照(ADR-056):人物在全片中的唯一参考。独立于图组槽位,三种来源:
 * AI 一次生成 2 张候选挑一张、从资产库选、从图组某一张「设为定妆照」(在槽位行上)。
 * 采纳候选由服务端写入 visual.anchor;其余来源走 PUT …/anchor。两者都会改卡的 revision,
 * 成功后由 onChanged 让表单同步最新 revision,避免随后保存简介时报编辑冲突。
 */
import { useEffect, useState } from "react";
import { api } from "@actiwave/api/client";
import { useCreatorCodexSetAnchor, useCreatorImageset } from "@actiwave/api/react";
import type { AssetInfo, CodexEntityInfo } from "@actiwave/api";
import { TermHint } from "@/components/term-hint";
import { AssetPickerOverlay } from "./asset-picker";

/** 打开编辑面板时直接滚到定妆照(和图组槽位用同一个参数) */
export const ANCHOR_SLOT = "anchor";

type Candidates = { assetId: string; status: string; items: AssetInfo["items"]; error: string | null };

export function AnchorSection({
  projectId,
  entity,
  revision,
  disabled,
  focus,
  onChanged,
  onError,
}: {
  projectId: string;
  entity: CodexEntityInfo;
  /** 表单当前 revision(乐观锁) */
  revision: () => number;
  disabled: boolean;
  /** 从「定长相」进来:标出这一块 */
  focus: boolean;
  /** 卡被改过:传回新 revision(没有时由调用方重新拉取) */
  onChanged: (revision?: number) => Promise<void> | void;
  onError: (message: string | null) => void;
}) {
  const anchor = entity.media.anchor ?? null;
  const setAnchor = useCreatorCodexSetAnchor();
  const imageset = useCreatorImageset();
  const [candidates, setCandidates] = useState<Candidates | null>(null);
  const [picking, setPicking] = useState(false);
  const [choosing, setChoosing] = useState<string | null>(null);
  const busy = candidates?.status === "pending" || candidates?.status === "generating";

  const poll = async (assetId: string) => {
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const st = await api.creatorGetAsset(projectId, assetId);
      const error = st.items?.find((it) => it.error)?.error ?? null;
      setCandidates({ assetId, status: st.status, items: st.items, error });
      if (st.status === "ready" || st.status === "failed") return;
    }
  };

  // 重新打开面板时恢复上次没挑完的候选(生成中的接着轮询)
  const pending = entity.anchorCandidates;
  useEffect(() => {
    if (!pending || candidates) return;
    let dead = false;
    void api
      .creatorGetAsset(projectId, pending.assetId)
      .then((st) => {
        if (dead) return;
        setCandidates({ assetId: pending.assetId, status: st.status, items: st.items, error: st.items?.find((it) => it.error)?.error ?? null });
        if (st.status === "pending" || st.status === "generating") void poll(pending.assetId);
      })
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [pending?.assetId]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在待挑的任务变化时恢复

  const generate = async () => {
    onError(null);
    try {
      const res = await imageset.mutateAsync({ id: projectId, entitySlug: entity.slug, target: "anchor" });
      setCandidates({ assetId: res.id, status: "pending", items: [], error: null });
      await poll(res.id);
    } catch (err) {
      onError(err instanceof Error ? err.message : "定妆照生成失败");
      setCandidates(null);
    }
  };

  const choose = async (variant: string) => {
    if (!candidates) return;
    onError(null);
    setChoosing(variant);
    try {
      await api.creatorAdoptAsset(projectId, candidates.assetId, { variant });
      await onChanged();
      setCandidates(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : "采纳失败");
    } finally {
      setChoosing(null);
    }
  };

  const apply = async (assetId: string | null, variant?: string) => {
    onError(null);
    try {
      const updated = await setAnchor.mutateAsync({
        id: projectId,
        slug: entity.slug,
        baseRevision: revision(),
        assetId,
        variant,
      });
      await onChanged(updated.revision);
    } catch (err) {
      onError(err instanceof Error ? err.message : "定妆照设置失败");
    }
  };

  const ready = candidates?.status === "ready" || candidates?.status === "failed"
    ? (candidates.items ?? []).filter((it) => it.url)
    : [];

  return (
    <section id={`entity-slot-row-${ANCHOR_SLOT}`} className={`entity-anchor${focus ? " focus" : ""}`} aria-label="定妆照">
      <header className="entity-slot-header">
        <span className="entity-slot-title">
          <TermHint word="定妆照" />
          （全片引用这个人物时的唯一参考）
        </span>
      </header>
      <div className="entity-anchor-body">
        {anchor?.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="entity-anchor-img" src={anchor.url} alt={`${entity.name} 定妆照`} />
        ) : (
          <span className="entity-anchor-img empty" aria-hidden>
            未设
          </span>
        )}
        <div className="entity-anchor-actions">
          <button
            type="button"
            className={`graph-btn${anchor || ready.length ? "" : " primary"}`}
            disabled={disabled || busy}
            title="生成 2 张腰部以上的正面肖像，挑一张作定妆照"
            onClick={() => void generate()}
          >
            {busy ? "生成中…" : anchor ? "AI 重新生成" : "AI 生成 2 张候选"}
          </button>
          <button type="button" className="graph-btn" disabled={disabled} onClick={() => setPicking(true)}>
            从资产库选
          </button>
          {anchor && (
            <button
              type="button"
              className="graph-btn ghost"
              disabled={disabled || setAnchor.isPending}
              title="移除定妆照（文件保留在资产库）"
              onClick={() => void apply(null)}
            >
              清空
            </button>
          )}
          <p className="graph-panel-hint dim">
            有定妆照时，「生成全套」的每一张和近景首帧都以它为参考；也可以在下面的槽位上把某一张「设为定妆照」。
          </p>
        </div>
      </div>
      {candidates?.error && ready.length === 0 && (
        <p className="form-error">候选生成失败：{candidates.error}</p>
      )}
      {ready.length > 0 && (
        <div className="entity-anchor-candidates">
          {ready.map((it) => (
            <figure key={it.slot}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.url!} alt="定妆照候选" />
              <button
                type="button"
                className="graph-btn primary"
                disabled={choosing !== null}
                onClick={() => void choose(it.slot)}
              >
                {choosing === it.slot ? "采纳中…" : "用这张"}
              </button>
            </figure>
          ))}
        </div>
      )}
      {picking && (
        <AssetPickerOverlay
          projectId={projectId}
          slotName="定妆照"
          onClose={() => setPicking(false)}
          onPick={(file) => {
            setPicking(false);
            void apply(file.assetId, file.variant ?? undefined);
          }}
        />
      )}
    </section>
  );
}
