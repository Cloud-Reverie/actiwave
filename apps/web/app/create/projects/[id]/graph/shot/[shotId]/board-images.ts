"use client";

/**
 * 画布板上的图从哪来、地址是什么(第 2A 期):
 * - 文件图片节点指向素材库里的一张(上传的,或存进素材库的 AI 图):从全项目可引用图片里找;
 * - AI 图片节点正在用的那张和各轮候选:从这一镜的「各轮候选」里找(有候选在生成时自己刷新);
 * - 设定图:设定轻表里带着定妆照和各槽位的地址。
 * 设定轻表还要换成 canvas-model 认识的设定卡形状(算自动接上的人物参考要看外观)。
 */
import { useMemo } from "react";
import { useCreatorAssetFiles, useCreatorNodeRounds } from "@actiwave/api/react";
import type { AssetFile, AssetInfo, CodexEntityInfo, NodeRound } from "@actiwave/api";
import { entityImageOf, type ShotDoc } from "@actiwave/canvas-model";
import { characterRefOf, type AssetRef, type BoardSrc, type EntityCard } from "@actiwave/dsl";
import { mainImageOf } from "@/components/mention-field";

export type CodexCard = Pick<EntityCard, "id" | "name" | "type" | "visual">;

/** 设定轻表 → 设定卡(只取外观里的图) */
export function entityCardOf(e: CodexEntityInfo): CodexCard {
  return {
    id: e.slug,
    name: e.name,
    type: e.type,
    visual: {
      prompt: e.visualPrompt,
      slots: e.media.slots.map((s) => ({ slot: s.slot, asset: { assetId: s.assetId, ...(s.variant ? { variant: s.variant } : {}) } })),
      ...(e.media.anchor ? { anchor: { assetId: e.media.anchor.assetId, ...(e.media.anchor.variant ? { variant: e.media.anchor.variant } : {}) } } : {}),
    },
  };
}

/** 设定能当图用吗(有定妆照或主图) */
export function entityHasImage(e: CodexEntityInfo): boolean {
  return characterRefOf(entityCardOf(e)) !== undefined;
}

/** 设定的小头像:先用定妆照,没有再用设定图 */
export const entityThumbUrl = (e: CodexEntityInfo): string | null => e.media.anchor?.url ?? mainImageOf(e);

/** AI 图片节点现在的样子:还没出过图、在出图、有图了(先出好的那张自动用上,ADR-093)、没出来 */
export type AiNodeStatus = "empty" | "busy" | "picked" | "failed";

export interface AiNodeState {
  status: AiNodeStatus;
  /** 正在用的那张 */
  url?: string;
  /** 刚出好、平台已经写进画布,页面手上的内容还没跟上的那张:有它就重新拉一次分镜 */
  arrived?: string;
  /** 最新一轮 */
  latest?: NodeRound;
  rounds: NodeRound[];
}

export interface BoardImages {
  /** 一条画面连线的来源现在显示哪张图 */
  urlOfSrc: (src: BoardSrc) => string | undefined;
  /** 文件图片节点的图 */
  urlOfAsset: (ref: AssetRef) => string | undefined;
  /** 素材库里这张图的名字 */
  nameOfAsset: (ref: AssetRef) => string | undefined;
  /** 素材库里这张图的文件卡(来源、路径、大小) */
  fileOf: (ref: AssetRef) => AssetFile | undefined;
  aiNode: (nodeId: string) => AiNodeState;
}

const keyOf = (assetId: string, variant?: string | null) => `${assetId}/${variant ?? ""}`;
const busy = (s: string) => s === "pending" || s === "generating";

export function useBoardImages(projectId: string, shotId: string, doc: ShotDoc | undefined, entities: readonly CodexEntityInfo[]): BoardImages {
  const hasFile = Boolean(doc?.board.nodes.some((n) => n.kind === "image"));
  const hasAi = Boolean(doc?.board.nodes.some((n) => n.kind === "imageAi"));
  const files = useCreatorAssetFiles(hasFile ? projectId : "", "image");
  const rounds = useCreatorNodeRounds(projectId, shotId, hasAi);
  return useMemo(() => {
    const fileUrl = new Map<string, string>();
    const fileCard = new Map<string, AssetFile>();
    for (const f of files.data?.files ?? []) {
      if (f.url) fileUrl.set(keyOf(f.assetId, f.variant), f.url);
      fileCard.set(keyOf(f.assetId, f.variant), f);
    }
    const roundsOf = new Map((rounds.data?.nodes ?? []).map((n) => [n.nodeId, n.rounds]));
    const infoById = new Map<string, AssetInfo>();
    for (const n of rounds.data?.nodes ?? []) for (const r of n.rounds) for (const c of r.candidates) infoById.set(c.id, c);
    const cards = new Map(entities.map((e) => [e.slug, e]));

    const urlOfAsset = (ref: AssetRef): string | undefined =>
      fileUrl.get(keyOf(ref.assetId, ref.variant)) ?? fileUrl.get(keyOf(ref.assetId)) ?? infoById.get(ref.assetId)?.url ?? undefined;
    const entityUrl = (id: string, slot?: string): string | undefined => {
      const e = cards.get(id);
      if (!e) return undefined;
      const ref = entityImageOf(entityCardOf(e), slot);
      if (!ref) return undefined;
      if (e.media.anchor && e.media.anchor.assetId === ref.assetId) return e.media.anchor.url ?? undefined;
      return e.media.slots.find((s) => s.assetId === ref.assetId && (s.variant ?? s.slot) === (ref.variant ?? s.slot))?.url ?? undefined;
    };
    const aiNode = (nodeId: string): AiNodeState => {
      const list = roundsOf.get(nodeId) ?? [];
      const node = doc?.board.nodes.find((n) => n.id === nodeId);
      const latest = list[0];
      const picked = node?.kind === "imageAi" ? node.picked : undefined;
      const pickedUrl = picked ? (infoById.get(picked.assetId)?.url ?? urlOfAsset(picked)) : undefined;
      if (latest?.candidates.some((c) => busy(c.status))) return { status: "busy", ...(pickedUrl ? { url: pickedUrl } : {}), latest, rounds: list };
      if (picked) return { status: "picked", ...(pickedUrl ? { url: pickedUrl } : {}), ...(latest ? { latest } : {}), rounds: list };
      const ready = latest?.candidates.find((c) => c.status === "ready" && c.url);
      if (ready) return { status: "picked", url: ready.url ?? undefined, arrived: ready.id, latest, rounds: list };
      if (latest && latest.candidates.every((c) => c.status === "failed")) return { status: "failed", latest, rounds: list };
      return { status: "empty", rounds: list };
    };
    const urlOfSrc = (src: BoardSrc): string | undefined => {
      if ("entity" in src) return entityUrl(src.entity, src.slot);
      if ("node" in src) {
        const n = doc?.board.nodes.find((x) => x.id === src.node);
        if (n?.kind === "image") return urlOfAsset(n.asset);
        if (n?.kind === "imageAi") return aiNode(n.id).url;
      }
      return undefined;
    };
    const fileOf = (ref: AssetRef) => fileCard.get(keyOf(ref.assetId, ref.variant)) ?? fileCard.get(keyOf(ref.assetId));
    const nameOfAsset = (ref: AssetRef) => fileOf(ref)?.name;
    return { urlOfSrc, urlOfAsset, nameOfAsset, fileOf, aiNode };
  }, [files.data, rounds.data, entities, doc]);
}
