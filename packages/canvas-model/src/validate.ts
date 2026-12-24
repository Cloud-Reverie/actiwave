/**
 * 保存时的检查分两类(ADR-080):
 * - 当场拒绝:数据形状不对、连线不合端口规则、这次操作新接上的素材不属于本作品或不可用、所属章节不存在。
 *   前三样里纯函数能判的在 ops.ts 的 applyOp 里,素材归属由服务端按 newAssetIds 查库。
 * - 不拦保存、进问题清单:@ 引用对不上、题卡和回响用的不是人物、选择的锚点和跳转目标、变量、关键选择所在的分镜,
 *   以及画布板里后来失效的引用(设定被删、定妆照被清空、素材被删):标在连线所在的节点上,生成时按没接处理。
 *   这里把它们标到画布的节点上;试玩和发布前的整体校验(validateProject)照旧。
 */
import {
  choiceWarnings, displayVar, extractMentions, validateShotChoices, varKeyOf,
  type BoardSrc, type EntityCard, type Shot, type VariableDecl,
} from "@actiwave/dsl";
import type { NodeRef } from "./ids";
import type { ShotDoc } from "./doc";
import { entityImageOf } from "./board-auto";

export interface ShotIssue {
  node: NodeRef;
  /** 落在哪个字段(弹层里就地提示);缺省 = 整个节点 */
  field?: string;
  /** 台词问题带上台词 id */
  line?: string;
  message: string;
  /** issue = 试玩和发布前要清零;warning = 提示,不拦 */
  level: "issue" | "warning";
}

export interface ShotIssueContext {
  /** 带上 visual 才查「设定图还在不在」 */
  codex: ReadonlyArray<Pick<EntityCard, "id" | "name" | "type"> & Partial<Pick<EntityCard, "visual">>>;
  /** 素材还能不能用(画布板上的图);不给就不查 */
  assetOk?: (assetId: string) => boolean;
  variables: readonly VariableDecl[];
  shotIds: ReadonlySet<string>;
  /** 作品的章,查「去过某章」的条件;不给就不查 */
  chapterIds?: ReadonlySet<string>;
  /** 被结局节点引用的分镜(选择卡软警告用) */
  endingShots?: ReadonlySet<string>;
}

const CHOICE_AT = /^choices\[(\d+)\](?:\.options\[(\d+)\])?/;

export function shotIssues(shot: Shot | ShotDoc, ctx: ShotIssueContext): ShotIssue[] {
  const out: ShotIssue[] = [];
  const shotNode: NodeRef = { kind: "shot", id: shot.id };
  const names = new Set(ctx.codex.flatMap((c) => [c.id, c.name]));
  const byId = new Map(ctx.codex.map((c) => [c.id, c]));
  const mentions = (text: string): string[] => extractMentions(text).filter((t) => !names.has(t));

  for (const beat of shot.beats) {
    const node: NodeRef = { kind: "beat", id: beat.id };
    for (const t of mentions(beat.description)) out.push({ node, field: "description", message: `@${t} 不在设定集里`, level: "issue" });
    if (beat.card) {
      const ent = byId.get(beat.card.entity);
      if (!ent) out.push({ node, field: "card", message: "题卡的人物不在设定集里了", level: "issue" });
      else if (ent.type !== "character") out.push({ node, field: "card", message: `题卡只能用人物(「${ent.name}」不是人物)`, level: "issue" });
    }
    for (const line of beat.dialogue) {
      for (const t of mentions(line.speaker)) out.push({ node, line: line.id, field: "speaker", message: `说话人 @${t} 不在设定集里`, level: "issue" });
      for (const t of mentions(line.text)) out.push({ node, line: line.id, field: "text", message: `@${t} 不在设定集里`, level: "issue" });
    }
  }

  shot.echoes?.forEach((echo) => {
    const ent = byId.get(echo.speaker);
    if (!ent) out.push({ node: shotNode, field: "echoes", message: "回响的说话人不在设定集里了", level: "issue" });
    else if (ent.type !== "character") out.push({ node: shotNode, field: "echoes", message: `回响只能由人物来说(「${ent.name}」不是人物)`, level: "issue" });
    for (const t of mentions(echo.text)) out.push({ node: shotNode, field: "echoes", message: `回响里的 @${t} 不在设定集里`, level: "issue" });
  });
  if (shot.ending?.hintShot && !ctx.shotIds.has(shot.ending.hintShot)) {
    out.push({ node: shotNode, field: "ending.hintShot", message: "关键选择所在的分镜不在了", level: "issue" });
  }

  const mapChoiceAt = (at: string, message: string, level: ShotIssue["level"]): void => {
    const m = CHOICE_AT.exec(at);
    const card = m ? shot.choices[Number(m[1])] : undefined;
    if (!card) { out.push({ node: shotNode, field: at === "effects" ? "effects" : undefined, message, level }); return; }
    out.push({ node: { kind: "choice", id: card.id }, field: m?.[2] !== undefined ? `options.${card.options[Number(m[2])]?.id ?? m[2]}` : undefined, message, level });
  };
  for (const i of validateShotChoices(shot, { variables: [...ctx.variables], shotIds: new Set(ctx.shotIds), chapterIds: ctx.chapterIds })) mapChoiceAt(i.at, i.message, "issue");
  for (const w of choiceWarnings(shot, ctx.endingShots)) mapChoiceAt(w.at, w.message, "warning");
  if ("board" in shot) out.push(...boardIssues(shot, ctx, byId));
  return out;
}

const PORT_LABEL = { first: "首帧", last: "尾帧", refs: "参考图" } as const;

/** 画布板里后来失效的引用:不拦保存,标在节点上 */
function boardIssues(doc: ShotDoc, ctx: ShotIssueContext, byId: ReadonlyMap<string, ShotIssueContext["codex"][number]>): ShotIssue[] {
  const out: ShotIssue[] = [];
  const srcProblem = (src: BoardSrc): string | undefined => {
    if (!("entity" in src)) return undefined;
    const ent = byId.get(src.entity);
    if (!ent) return "接着的设定不在设定集里了";
    if (ent.visual && !entityImageOf({ visual: ent.visual }, src.slot)) return `「${ent.name}」还没有${src.slot ? "这张图" : "定妆照或主图"}`;
    return undefined;
  };
  for (const b of doc.board.beats) {
    const node: NodeRef = { kind: "beat", id: b.beatId };
    for (const field of ["first", "last"] as const) {
      const src = b[field];
      const problem = src && srcProblem(src);
      if (problem) out.push({ node, field, message: `${PORT_LABEL[field]}:${problem},生成时按没接处理`, level: "issue" });
    }
    for (const src of b.refs ?? []) {
      const problem = srcProblem(src);
      if (problem) out.push({ node, field: "refs", message: `参考图:${problem},生成时不带它`, level: "issue" });
    }
  }
  for (const n of doc.board.nodes) {
    const node: NodeRef = { kind: n.kind === "video" ? "video" : "image", id: n.id };
    if (n.kind !== "imageAi") {
      if (ctx.assetOk && !ctx.assetOk(n.asset.assetId)) out.push({ node, field: "asset", message: "文件不可用了(被删除或还没就绪)", level: "issue" });
      continue;
    }
    if (n.picked && ctx.assetOk && !ctx.assetOk(n.picked.assetId)) out.push({ node, field: "picked", message: "挑中的图不可用了,重新挑一张", level: "issue" });
    for (const src of n.refs ?? []) {
      const problem = srcProblem(src);
      if (problem) out.push({ node, field: "refs", message: `参考图:${problem},出图时不带它`, level: "issue" });
    }
  }
  return out;
}

/** 变量节点的标识:和 validate 里的复合键一致(实体变量带实体 id,全局变量带 $global) */
export function variableNodeId(entity: string | undefined, key: string): string {
  return varKeyOf(entity, key);
}

export function variableLabel(entity: string | undefined, key: string): string {
  return displayVar(entity, key);
}
