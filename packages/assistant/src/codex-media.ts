/**
 * codex_generate(ADR-096):一次给很多个设定条目出图。anchor 给人物出定妆照候选(每人 2 张,用户挑一张);
 * imageset 出图组(人物:头像和四个朝向;场景:定场;物品和其他:本体),只补还空着的槽位。
 * 这里换算目标,算出每个条目还缺什么;正在出的、出好没采纳的由服务端查任务后标出来。全部纯函数。
 */
import { z } from "zod";
import { VISUAL_SLOT_TEMPLATES, type EntityCard, type Project } from "@actiwave/dsl";
import { ENTITY_MEDIA_KINDS, type EntityMediaKind } from "./action-card";
import { characterOrThrow } from "./edit-refs";
import { candidates } from "./format";
import { findEntity } from "./read-tools";
import { ToolInputError, type ToolSpec } from "./tools";

/** 定妆照一次出几张候选(和人物页的「AI 生成 2 张候选」一样) */
export const ANCHOR_CANDIDATES = 2;

export const CodexGenerateInput = z.object({
  kind: z.enum(ENTITY_MEDIA_KINDS).describe(
    `anchor 定妆照:只给人物出,每人 ${ANCHOR_CANDIDATES} 张候选,用户挑一张;imageset 图组:人物是头像和四个朝向共 5 张,场景是一张定场图,物品和其他是一张本体图。两样各是一张卡`,
  ),
  entities: z.union([z.literal("all"), z.array(z.string().min(1).max(100)).min(1).max(100)]).describe("\"all\" = 全部(定妆照只算人物);或者设定条目的名字、id"),
  type: z.enum(["character", "scene", "item", "custom"]).optional().describe("entities=all 时只要这一类:character 人物、scene 场景、item 物品、custom 其他"),
  redo: z.boolean().optional().describe("已经有的也重新出;用户明确说重出时才填。不填 = 只补还没有的"),
  noAnchor: z.literal("go").optional().describe("用户明确说人物没有定妆照也直接出图组时才填;不填时这几个人物先跳过,用户在卡上还能选"),
}).strict();
export type CodexGenerateArgs = z.infer<typeof CodexGenerateInput>;

export const codexGenerateSpec: ToolSpec<CodexGenerateArgs> = {
  name: "codex_generate",
  label: "生成定妆照或图组",
  tier: "confirm",
  description:
    "替用户给设定条目出图:人物的定妆照候选(anchor),或者人物、场景、物品的图组(imageset)。可以一次给全部条目出(entities=\"all\"),已经有的、正在出的、出好还没挑的不重出。" +
    "人物先定妆照、再图组:图组拿定妆照作参考,几张图里才是同一个人;要两样时先提定妆照,用户挑好以后再提图组。" +
    "要花点数:调用后用户会看到一张确认卡,列出每个条目出几张、预计多少点;用户点确认才在后台生成,这一轮到此结束。" +
    "你看不到图:定妆照由用户在人物页挑一张,图组由用户在「任务队列」页采纳,采纳后才写进设定。画的内容按条目的外观描述和作品的画风,要换先用 codex_edit 改。",
  input: CodexGenerateInput,
};

export interface EntityTarget {
  entityId: string;
  name: string;
  type: EntityCard["type"];
  /** 要出的槽位;空 = 已经齐了 */
  slots: string[];
  /** 用户点名要重出的 */
  named: boolean;
}

/** 一个条目还要出哪些图:没点名重出时只算还空着的;定妆照没有槽位,出候选 */
export function slotsToDraw(card: Pick<EntityCard, "type" | "visual">, kind: EntityMediaKind, redo: boolean): string[] {
  if (kind === "anchor") return card.visual.anchor?.assetId && !redo ? [] : ["anchor_a", "anchor_b"];
  const filled = new Set(card.visual.slots.filter((s) => s.asset.assetId).map((s) => s.slot));
  return VISUAL_SLOT_TEMPLATES[card.type].map((t) => t.slot).filter((s) => redo || !filled.has(s));
}

export function resolveEntityTargets(project: Project, args: CodexGenerateArgs): EntityTarget[] {
  if (args.kind === "anchor" && args.type && args.type !== "character") throw new ToolInputError("定妆照只有人物有;场景和物品用 kind=imageset。");
  if (args.type && args.entities !== "all") throw new ToolInputError("type 只在 entities=\"all\" 时用。");
  let cards: EntityCard[];
  if (args.entities === "all") {
    const type = args.kind === "anchor" ? "character" : args.type;
    cards = project.codex.filter((c) => !type || c.type === type);
    if (!cards.length) throw new ToolInputError(args.kind === "anchor" ? "设定里还没有人物。" : "设定里还没有这类条目。");
  } else {
    cards = [...new Set(args.entities.map((ref) => {
      if (args.kind === "anchor") return characterOrThrow(project, ref);
      const card = findEntity(project, ref);
      if (!card) throw new ToolInputError(`没有找到设定条目「${ref}」。现有:${candidates(project.codex.map((c) => c.name))}。`);
      return card;
    }))];
  }
  return cards.map((c) => ({ entityId: c.id, name: c.name, type: c.type, slots: slotsToDraw(c, args.kind, args.redo === true), named: args.redo === true }));
}
