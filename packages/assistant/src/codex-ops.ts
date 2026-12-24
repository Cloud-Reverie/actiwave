/**
 * 设定条目(人物、场景、道具)的操作(ADR-087):设定在画布上只有引用形态,本体在「人物与场景」页编辑,
 * 所以它的操作留在小秘书自己的包里,写法和分镜的操作一样:带旧值,能重放、能求逆。
 * - set:改一个条目的名称、简介、外观描述、一项结构化设定(text.身份 这类,键取 ENTITY_FACT_FIELDS)
 *   一项图鉴资料(player.title / intro / bio,第二期起,只经 skill_draft 起草),或人物的配音音色(audio.voice,ADR-095,只经 voice_set);
 * - create:新建一个条目(id 由处理函数生成);remove 只作为 create 的逆操作出现(撤销新建),第一期不提供删除条目的工具。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import { ENTITY_FACT_FIELDS, EntityCard, EntityId } from "@actiwave/dsl";
import { cloneJson, jsonEqual, type Json, type OpOutcome, type RejectRule } from "@actiwave/canvas-model";

export const CODEX_TYPES = ["character", "scene", "item", "custom"] as const;
export type CodexType = (typeof CODEX_TYPES)[number];

const NewCard = z.object({
  id: EntityId,
  type: z.enum(CODEX_TYPES),
  name: z.string().trim().min(1).max(100),
  profile: z.string().max(20_000).default(""),
}).strict();

export const CodexOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("set"), entity: EntityId, field: z.string().min(1).max(64), old: z.unknown().optional(), value: z.unknown().optional() }).strict(),
  z.object({ op: z.literal("create"), card: NewCard }).strict(),
  z.object({ op: z.literal("remove"), entity: EntityId, old: z.record(z.string(), z.unknown()) }).strict(),
]);
export type CodexOp = z.infer<typeof CodexOp>;

/** 人物的配音音色存在这个字段 */
export const VOICE_FIELD = "audio.voice";

export interface CodexFieldSpec {
  field: string;
  label: string;
  max: number;
  optional: boolean;
}

/** 一类条目能改的字段:名称、简介、外观描述,加上这一类的结构化设定 */
export function codexFields(type: CodexType): CodexFieldSpec[] {
  return [
    { field: "name", label: "名称", max: 100, optional: false },
    { field: "profile", label: "简介", max: 20_000, optional: false },
    { field: "visual.prompt", label: "外观描述", max: 2000, optional: false },
    ...ENTITY_FACT_FIELDS[type].map((f) => ({ field: `text.${f.key}`, label: f.label, max: f.max, optional: true })),
    // 图鉴资料(玩家看到的,ADR-063 C4):小秘书只经 skill_draft 起草后暂存(ADR-088)
    { field: "player.title", label: type === "character" ? "图鉴头衔" : "图鉴类别", max: 20, optional: true },
    { field: "player.intro", label: "图鉴一句介绍", max: 40, optional: true },
    { field: "player.bio", label: "图鉴小传", max: 600, optional: true },
    // 配音音色(ADR-058)只有人物有:值是带供应商前缀的音色 id,由 voice_set 按音色表换算;
    // 这里不查是不是音色 id:撤销时可能要放回早期作品写的音色描述
    ...(type === "character" ? [{ field: VOICE_FIELD, label: "配音音色", max: 500, optional: true }] : []),
  ];
}

export function codexFieldSpec(type: CodexType, field: string): CodexFieldSpec | undefined {
  return codexFields(type).find((f) => f.field === field);
}

type Obj = Record<string, unknown>;

/** 读一个字段(一层点分:visual.prompt、text.identity) */
export function readCodexField(card: EntityCard, field: string): unknown {
  const [head, sub] = field.split(".", 2) as [string, string | undefined];
  const v = (card as unknown as Obj)[head];
  if (sub === undefined) return v;
  return v && typeof v === "object" ? (v as Obj)[sub] : undefined;
}

function writeCodexField(card: Obj, field: string, value: unknown): void {
  const [head, sub] = field.split(".", 2) as [string, string | undefined];
  if (sub === undefined) {
    if (value === undefined) delete card[head];
    else card[head] = value;
    return;
  }
  const parent = { ...((card[head] && typeof card[head] === "object" ? card[head] : {}) as Obj) };
  if (value === undefined) delete parent[sub];
  else parent[sub] = value;
  // 结构化设定、图鉴资料、声音全空时整个去掉(和设定页保存时一样);visual 一直在
  if ((head === "text" || head === "player" || head === "audio") && Object.keys(parent).length === 0) delete card[head];
  else card[head] = parent;
}

function rejected(rule: RejectRule, message: string): OpOutcome {
  return { status: "rejected", rule, message };
}

/** 新建条目在库里的样子(和「人物与场景」页新建时一样) */
export function newCodexCard(card: z.infer<typeof NewCard>): EntityCard {
  return EntityCard.parse({ id: card.id, type: card.type, name: card.name.trim(), profile: card.profile ?? "", visual: { prompt: "", slots: [] } });
}

function normalized(raw: unknown): EntityCard | undefined {
  const parsed = EntityCard.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** 执行一个操作:返回新的条目列表(没改动时是同一个数组)和结局 */
export function applyCodexOp(codex: readonly EntityCard[], op: CodexOp): { codex: EntityCard[]; outcome: OpOutcome } {
  const list = codex as EntityCard[];
  switch (op.op) {
    case "set": {
      const i = list.findIndex((c) => c.id === op.entity);
      if (i < 0) return { codex: list, outcome: rejected("target-missing", "这个设定条目已经不在了") };
      const card = list[i]!;
      const spec = codexFieldSpec(card.type, op.field);
      if (!spec) return { codex: list, outcome: rejected("field", `「${op.field}」不是这一类条目能改的字段`) };
      const current = readCodexField(card, op.field);
      if (jsonEqual(current, op.value)) return { codex: list, outcome: { status: "applied" } };
      if (!jsonEqual(current, op.old)) return { codex: list, outcome: { status: "conflict", ...(current === undefined ? {} : { current: cloneJson(current) as Json }) } };
      if (op.value === undefined) {
        if (!spec.optional) return { codex: list, outcome: rejected("shape", `${spec.label}不能去掉`) };
      } else if (typeof op.value !== "string") {
        return { codex: list, outcome: rejected("shape", `${spec.label}要是文字`) };
      } else {
        if (op.field === "name" && !op.value.trim()) return { codex: list, outcome: rejected("shape", "名称不能为空") };
        if ([...op.value].length > spec.max) return { codex: list, outcome: rejected("shape", `${spec.label}最多 ${spec.max} 字`) };
        if (op.field === "name" && list.some((c) => c.id !== card.id && c.name === op.value)) {
          return { codex: list, outcome: rejected("duplicate-id", `已经有叫「${op.value}」的条目了`) };
        }
      }
      const draft = cloneJson(card) as unknown as Obj;
      writeCodexField(draft, op.field, op.value);
      const next = normalized(draft);
      if (!next) return { codex: list, outcome: rejected("shape", `${spec.label}的值不对`) };
      const out = list.slice();
      out[i] = next;
      return { codex: out, outcome: { status: "applied" } };
    }
    case "create": {
      const card = newCodexCard(op.card);
      const existing = list.find((c) => c.id === card.id);
      if (existing) return { codex: list, outcome: jsonEqual(existing, card) ? { status: "applied" } : rejected("duplicate-id", `条目 id「${card.id}」已经有了`) };
      if (list.some((c) => c.name === card.name)) return { codex: list, outcome: rejected("duplicate-id", `已经有叫「${card.name}」的条目了`) };
      return { codex: [...list, card], outcome: { status: "applied" } };
    }
    case "remove": {
      const i = list.findIndex((c) => c.id === op.entity);
      if (i < 0) return { codex: list, outcome: { status: "applied" } }; // 已经不在了,目的已经达到
      const old = normalized(op.old);
      if (!old || !jsonEqual(list[i], old)) return { codex: list, outcome: { status: "conflict", current: cloneJson(list[i]) as unknown as Json } };
      return { codex: list.filter((_, j) => j !== i), outcome: { status: "applied" } };
    }
  }
}

/** 逆操作 */
export function invertCodexOp(op: CodexOp): CodexOp {
  switch (op.op) {
    case "set": {
      const inv: CodexOp = { op: "set", entity: op.entity, field: op.field };
      if (op.value !== undefined) inv.old = op.value;
      if (op.old !== undefined) inv.value = op.old;
      return inv;
    }
    case "create": return { op: "remove", entity: op.card.id, old: newCodexCard(op.card) as unknown as Record<string, unknown> };
    case "remove": {
      const old = normalized(op.old);
      return { op: "create", card: { id: op.entity, type: old?.type ?? "custom", name: old?.name ?? op.entity, profile: old?.profile ?? "" } };
    }
  }
}

/** 冲突时选「用我的」:旧值换成现在的值再发一次(remove 换成现在的整个条目) */
export function keepMineCodex(op: CodexOp, conflict: Extract<OpOutcome, { status: "conflict" }>): CodexOp {
  switch (op.op) {
    case "set": {
      const next: CodexOp = { op: "set", entity: op.entity, field: op.field };
      if (conflict.current !== undefined) next.old = conflict.current;
      if (op.value !== undefined) next.value = op.value;
      return next;
    }
    case "remove": return conflict.current && typeof conflict.current === "object" && !Array.isArray(conflict.current)
      ? { ...op, old: conflict.current as Record<string, unknown> } : op;
    case "create": return op;
  }
}
