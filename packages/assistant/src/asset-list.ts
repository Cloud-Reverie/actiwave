/**
 * asset_list(第三期,ADR-089):某个分镜、某个设定条目或素材库里已有的图片、视频和配音。
 * 这里是纯逻辑:认参数(resolveAssetQuery)、把服务端查到的素材行写成给模型看的列表(assetListOutput)。查库在服务端。
 * - 分镜:这一镜生成过的首帧图、视频、配音(按溯源里的分镜 id),外加画布板上接着的上传图;标出现在用在哪里。
 * - 设定:它的设定图(定妆照、其他角度、定场图…)。素材库:上传的图片、视频和音频(配乐用),按文件名。
 * - 图片标出能不能接到画布板上(和生成时取图同一条规则,服务端判断)。新的在前,一次最多 50 个。
 */
import { z } from "zod";
import type { Project, Shot } from "@actiwave/dsl";
import { beatNo, nodeLabel, slotLabel } from "./board-view";
import { shotDocOf, type WorkCopy } from "./changeset";
import { candidates, clip } from "./format";
import { findEntity, findShot } from "./read-tools";
import { ToolInputError, type ToolOutput, type ToolSpec } from "./tools";

export const ASSET_KINDS = ["image", "video", "audio"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const AssetListInput = z.object({
  shot: z.string().min(1).max(100).optional().describe("分镜 id 或标题:列这一镜生成过的首帧图、视频、配音和画布板上接着的图"),
  entity: z.string().min(1).max(100).optional().describe("设定条目的名字或 id:列它的设定图(定妆照、其他角度、定场图…)"),
  library: z.boolean().optional().describe("true = 列素材库里上传的图片、视频和音频(带文件名)"),
  kind: z.enum(ASSET_KINDS).optional().describe("只列一类:image 图片、video 视频、audio 配音(素材库里是上传的音频,配乐用);不填 = 全部"),
  limit: z.number().int().min(1).max(50).default(20).describe("最多列几个(新的在前)"),
}).strict();
export type AssetListInput = z.infer<typeof AssetListInput>;

export const assetListSpec: ToolSpec<AssetListInput> = {
  name: "asset_list",
  label: "看素材",
  tier: "read",
  description:
    "列已有的素材:某个分镜生成过的首帧图、视频、配音(标出现在用在哪里、还在不在生成),某个设定条目的设定图,或素材库里上传的图片、视频和音频(选配乐先看这里)。" +
    "shot、entity、library 三选一。要把一张图接到画布板上(shot_board_edit 的 image.asset),素材 id 从这里拿,canConnect=true 的才能接;" +
    "想知道生成的进度和结果时也可以用它。",
  input: AssetListInput,
};

export type AssetQuery =
  | { scope: "shot"; shotId: string; kind?: AssetKind; limit: number }
  | { scope: "entity"; entityId: string; kind?: AssetKind; limit: number }
  | { scope: "library"; kind?: AssetKind; limit: number };

/** 认参数:三选一,分镜和设定要在作品里 */
export function resolveAssetQuery(input: AssetListInput, project: Project): AssetQuery {
  const given = [input.shot !== undefined, input.entity !== undefined, input.library === true].filter(Boolean).length;
  if (given !== 1) throw new ToolInputError("shot、entity、library 三个里填一个。");
  const extra = { ...(input.kind ? { kind: input.kind } : {}), limit: input.limit };
  if (input.shot !== undefined) {
    const shot = findShot(project, input.shot);
    if (!shot) throw new ToolInputError(`没有找到分镜「${input.shot}」。现有分镜:${candidates(project.shots.map((s) => `${s.title ?? s.id}(${s.id})`))}。`);
    return { scope: "shot", shotId: shot.id, ...extra };
  }
  if (input.entity !== undefined) {
    const card = findEntity(project, input.entity);
    if (!card) throw new ToolInputError(`没有找到设定条目「${input.entity}」。现有条目:${candidates(project.codex.map((c) => c.name))}。`);
    if (input.kind && input.kind !== "image") throw new ToolInputError("设定条目只有图片,kind 不填或填 image。");
    return { scope: "entity", entityId: card.id, ...extra };
  }
  return { scope: "library", ...extra };
}

/** 服务端查到的一个素材 */
export interface AssetRowLite {
  id: string;
  kind: string;
  status: string;
  adopted: boolean;
  source: string;
  name: string | null;
  createdAt: string;
  provenance: unknown;
  /** 能接到画布板上(已就绪的单张图或已采纳的图组) */
  usableImage: boolean;
}

const KIND_TEXT: Record<string, string> = { image: "图片", video: "视频", audio: "配音", other: "文件" };
const STATUS_TEXT: Record<string, string> = { pending: "排队中", generating: "生成中", ready: "已就绪", failed: "失败" };

type Prov = { skill?: string; beatId?: string; nodeId?: string; lineId?: string; text?: string; speaker?: string; candidate?: number; items?: Array<{ slot?: string }> };

/** 这一镜里每个素材现在用在哪里 */
function usesIn(work: WorkCopy, shot: Shot): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (id: string | undefined, what: string) => {
    if (!id) return;
    out.set(id, [...(out.get(id) ?? []), what]);
  };
  shot.beats.forEach((b, i) => {
    if (b.video) add(b.video.assetId, `第 ${i + 1} 拍指定的成片`);
    for (const l of b.dialogue) if (l.voice) add(l.voice.asset.assetId, `第 ${i + 1} 拍 ${l.speaker} 那句台词的配音`);
  });
  const doc = shotDocOf(work, shot.id);
  for (const n of doc?.board.nodes ?? []) {
    if (n.kind === "imageAi" && n.picked) add(n.picked.assetId, `${nodeLabel(doc!, n)} 挑中的图`);
    if (n.kind !== "imageAi") add(n.asset.assetId, `画布上的${n.kind === "image" ? "图片" : "视频"}节点 ${n.id}`);
  }
  return out;
}

function whereOf(row: AssetRowLite, shot: Shot | undefined): string | undefined {
  const p = (row.provenance ?? {}) as Prov;
  if (!shot) return undefined;
  const beat = p.beatId ? beatNo(shot, p.beatId) : undefined;
  if (p.lineId) {
    const line = shot.beats.flatMap((b) => b.dialogue).find((l) => l.id === p.lineId);
    return `${beat ?? "某一拍"} ${p.speaker ?? line?.speaker ?? ""}的台词「${clip(p.text ?? line?.text ?? "", 30)}」的配音`;
  }
  if (p.nodeId) return `${beat ? `${beat}的` : ""}AI 图(节点 ${p.nodeId}${p.candidate ? `,第 ${p.candidate} 张候选` : ""})`;
  if (row.kind === "video" && beat) return `${beat}生成的视频`;
  return beat;
}

export function assetListOutput(query: AssetQuery, rows: readonly AssetRowLite[], work: WorkCopy, total: number): ToolOutput {
  const shot = query.scope === "shot" ? work.project.shots.find((s) => s.id === query.shotId) : undefined;
  const card = query.scope === "entity" ? work.project.codex.find((c) => c.id === query.entityId) : undefined;
  const uses = shot ? usesIn(work, shot) : new Map<string, string[]>();
  const items = rows.map((r) => {
    const p = (r.provenance ?? {}) as Prov;
    const slots = card ? card.visual.slots.filter((s) => s.asset.assetId === r.id).map((s) => slotLabel(s.slot)) : [];
    if (card?.visual.anchor?.assetId === r.id) slots.unshift("定妆照");
    const groupSlots = (p.items ?? []).flatMap((it) => (typeof it.slot === "string" ? [slotLabel(it.slot)] : []));
    const where = whereOf(r, shot);
    const used = uses.get(r.id);
    return {
      id: r.id,
      kind: query.scope === "library" && r.kind === "audio" ? "音频" : KIND_TEXT[r.kind] ?? r.kind,
      status: STATUS_TEXT[r.status] ?? r.status,
      ...(r.name ? { name: r.name } : {}),
      ...(where ? { where } : {}),
      ...(groupSlots.length ? { images: groupSlots } : {}),
      ...(slots.length ? { usedBy: `设定上的${slots.join("、")}` } : {}),
      ...(used ? { usedIn: used } : {}),
      ...(r.kind === "image" ? { canConnect: r.usableImage } : {}),
      createdAt: r.createdAt.slice(0, 16).replace("T", " "),
    };
  });
  const scope = shot ? `分镜「${shot.title?.trim() || shot.id}」` : card ? `设定「${card.name}」` : "素材库";
  const out = {
    scope,
    items,
    ...(total > rows.length ? { more: total - rows.length, hint: "只列了最新的这些;要看某一类用 kind 缩小范围" } : {}),
    ...(rows.length === 0 ? { note: query.scope === "library" ? "素材库里还没有上传过这类文件" : "还没有素材" } : {}),
  };
  return { text: JSON.stringify(out), summary: `看了${scope}的素材(${total} 个)`, details: { scope: query.scope, count: total } };
}
