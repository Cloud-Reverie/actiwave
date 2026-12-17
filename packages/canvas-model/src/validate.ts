/**
 * 保存时的检查分两类(ADR-080):
 * - 当场拒绝:数据形状不对、连线不合端口规则、这次操作新接上的素材不属于本作品或不可用、所属章节不存在。
 *   前三样里纯函数能判的在 ops.ts 的 applyOp 里,素材归属由服务端按 newAssetIds 查库。
 * - 不拦保存、进问题清单:@ 引用对不上、题卡和回响用的不是人物、选择的锚点和跳转目标、变量、关键选择所在的分镜。
 *   这里把它们标到画布的节点上;试玩和发布前的整体校验(validateProject)照旧。
 */
import {
  choiceWarnings, displayVar, extractMentions, validateShotChoices, varKeyOf,
  type EntityCard, type Shot, type VariableDecl,
} from "@actiwave/dsl";
import type { NodeRef } from "./ids";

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
  codex: ReadonlyArray<Pick<EntityCard, "id" | "name" | "type">>;
  variables: readonly VariableDecl[];
  shotIds: ReadonlySet<string>;
  /** 被结局节点引用的分镜(选择卡软警告用) */
  endingShots?: ReadonlySet<string>;
}

const CHOICE_AT = /^choices\[(\d+)\](?:\.options\[(\d+)\])?/;

export function shotIssues(shot: Shot, ctx: ShotIssueContext): ShotIssue[] {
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
  for (const i of validateShotChoices(shot, { variables: [...ctx.variables], shotIds: new Set(ctx.shotIds) })) mapChoiceAt(i.at, i.message, "issue");
  for (const w of choiceWarnings(shot, ctx.endingShots)) mapChoiceAt(w.at, w.message, "warning");
  return out;
}

/** 变量节点的标识:和 validate 里的复合键一致(实体变量带实体 id,全局变量带 $global) */
export function variableNodeId(entity: string | undefined, key: string): string {
  return varKeyOf(entity, key);
}

export function variableLabel(entity: string | undefined, key: string): string {
  return displayVar(entity, key);
}
