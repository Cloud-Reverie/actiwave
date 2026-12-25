/**
 * codex_generate(ADR-096、ADR-098):一次给很多个设定条目出图。anchor 给人物定长相(定妆照,一轮 2 张);
 * imageset 出设定图(人物:头像和四个朝向;场景:定场图;物品和其他:本体图),只补还空着的。
 * 出好的第一张自动用上,用户想换去「人物与场景」点图。这里换算目标,算出每个条目还缺什么;正在出的由服务端查任务后标出来。全部纯函数。
 */
import { z } from "zod";
import { ANCHOR_SLOT, CODEX_IMAGE_SLOTS, codexImageOf, mainCodexSlot, type EntityCard, type Project } from "@actiwave/dsl";
import { ENTITY_MEDIA_KINDS, type EntityMediaKind } from "./action-card";
import { characterOrThrow } from "./edit-refs";
import { candidates } from "./format";
import { findEntity } from "./read-tools";
import { ToolInputError, type ToolSpec } from "./tools";

export const CodexGenerateInput = z.object({
  kind: z.enum(ENTITY_MEDIA_KINDS).describe(
    `anchor 定妆照:只给人物出,一般每人 ${mainCodexSlot("character").count} 张,先出好的那张自动用上;imageset 设定图:人物是头像和四个朝向各 1 张,场景是定场图,物品和其他是本体图。两样各是一张卡`,
  ),
  entities: z.union([z.literal("all"), z.array(z.string().min(1).max(100)).min(1).max(100)]).describe("\"all\" = 全部(定妆照只算人物);或者设定条目的名字、id"),
  type: z.enum(["character", "scene", "item", "custom"]).optional().describe("entities=all 时只要这一类:character 人物、scene 场景、item 物品、custom 其他"),
  redo: z.boolean().optional().describe("已经有的也重新出;用户明确说重出时才填。不填 = 只补还没有的"),
  noAnchor: z.literal("go").optional().describe("用户明确说人物没有定妆照也直接出其他角度时才填;不填时这几个人物先跳过,用户在卡上还能选"),
}).strict();
export type CodexGenerateArgs = z.infer<typeof CodexGenerateInput>;

export const codexGenerateSpec: ToolSpec<CodexGenerateArgs> = {
  name: "codex_generate",
  label: "生成定妆照或设定图",
  tier: "confirm",
  description:
    "替用户给设定条目出图:人物的定妆照(anchor),或者人物的其他角度、场景的定场图、物品的本体图(imageset)。可以一次给全部条目出(entities=\"all\"),已经有的、正在出的不重出。" +
    "人物先定妆照、再其他角度:其他角度拿定妆照作参考,几张图里才是同一个人;要两样时先提定妆照,出好以后再提其他角度。" +
    "要花点数:调用后用户会看到一张确认卡,列出每个条目出几张、预计多少点;用户点确认才在后台生成,这一轮到此结束。" +
    "先出好的那张自动用上,不用采纳;用户想换,去「人物与场景」点那张图挑别的或再出一轮。你看不到图。画的内容按条目的外观描述和作品的画风,要换先用 codex_edit 改。",
  input: CodexGenerateInput,
};

export interface EntityTarget {
  entityId: string;
  name: string;
  type: EntityCard["type"];
  /** 要出的格子;空 = 已经齐了 */
  slots: string[];
  /** 用户点名要重出的 */
  named: boolean;
}

/** 一个条目还要出哪些图(格子名):没点名重出时只算还空着的 */
export function slotsToDraw(card: Pick<EntityCard, "type" | "visual">, kind: EntityMediaKind, redo: boolean): string[] {
  return CODEX_IMAGE_SLOTS[card.type].map((s) => s.slot)
    .filter((slot) => (slot === ANCHOR_SLOT) === (kind === "anchor") && (redo || !codexImageOf(card.visual, slot)));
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
