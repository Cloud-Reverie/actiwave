/**
 * 首帧口上接的是什么(第 2A 期,方案「首帧墙、缩略图与卷首图」):画面与视频不再有自己的「当前首帧」规则,
 * 显示的就是每一拍首帧口上的节点;缩略图和卷首图没有视频时也取首帧口上的图。
 * 上传的图、设定图和 AI 图都算;AI 图片节点要挑过一张才有图。纯函数,图能不能用由调用方判断。
 */
import type { AssetRef, EntityCard } from "@actiwave/dsl";
import type { ShotDoc } from "./doc";
import { beatBoardOf, boardNodeOf } from "./board-ops";
import { entityImageOf } from "./board-auto";

export type FirstPort =
  /** 空着 */
  | { kind: "none" }
  /** AI 图片节点;picked = 挑中的那张(还没挑就没有) */
  | { kind: "ai"; nodeId: string; picked?: AssetRef }
  /** 上传或素材库的图 */
  | { kind: "file"; nodeId: string; image: AssetRef }
  /** 设定图(定妆照、定场图或指定的槽位);设定没有图时没有 image */
  | { kind: "entity"; entityId: string; name: string; image?: AssetRef }
  /** 接了但拿不到图:节点不在了、设定删了、上一拍末帧(第 3 期接通) */
  | { kind: "other"; message: string };

type CardLike = Pick<EntityCard, "id" | "name" | "visual">;

export function firstPortOf(doc: ShotDoc, beatId: string, codex: readonly CardLike[]): FirstPort {
  const src = beatBoardOf(doc, beatId)?.first;
  if (!src) return { kind: "none" };
  if ("node" in src) {
    const node = boardNodeOf(doc, src.node);
    if (!node) return { kind: "other", message: "接的节点已经不在了" };
    if (node.kind === "image") return { kind: "file", nodeId: node.id, image: node.asset };
    if (node.kind === "imageAi") return { kind: "ai", nodeId: node.id, ...(node.picked ? { picked: node.picked } : {}) };
    return { kind: "other", message: "视频节点不能当首帧" };
  }
  if ("entity" in src) {
    const card = codex.find((c) => c.id === src.entity);
    if (!card) return { kind: "other", message: "接的设定已经删了" };
    const image = entityImageOf(card, src.slot);
    return { kind: "entity", entityId: card.id, name: card.name, ...(image ? { image } : {}) };
  }
  return { kind: "other", message: "接的是上一拍末帧，接续在后面一期接通" };
}

/** 首帧口上现在的图(AI 节点挑中的、上传的、设定图);没有就是 undefined */
export function firstImageOf(port: FirstPort): AssetRef | undefined {
  switch (port.kind) {
    case "ai": return port.picked;
    case "file": return port.image;
    case "entity": return port.image;
    default: return undefined;
  }
}
