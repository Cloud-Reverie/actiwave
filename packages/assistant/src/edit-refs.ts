/**
 * 写类工具共用的定位与换算:模型按名字或 id 指东西,这里换成作品里的 id;找不到时抛 ToolInputError,写明现有的有哪些。
 * 条件和变量效果给模型的是扁平写法(变量名、比较、值),这里换成剧本里的条件树和效果,并按变量的声明查类型。
 */
import { z } from "zod";
import { newContentId, storyShotOrder, type Beat, type Chapter, type Condition, type EntityCard, type Project, type Shot, type VarEffect, type VariableDecl } from "@actiwave/dsl";
import { candidates, findEntity, findShot } from "./read-tools";
import { NARRATOR } from "./search";
import { ToolInputError } from "./tools";
import type { WorkCopy } from "./changeset";

/** 处理函数的上下文:工作副本和 id 生成(测试里换成固定的) */
export interface EditContext {
  work: WorkCopy;
  newContentId?: (prefix: "beat" | "line" | "node") => string;
  newEntityId?: () => string;
  /** 分镜、剧情图节点、章节、选择卡、选项的 id(EntityId 的写法) */
  newId?: (prefix: "shot" | "n" | "ch" | "choice" | "opt") => string;
  /** 现在的时间(视频提示词记下写入时间) */
  now?: () => string;
  /** 本作品能接到画布板上的图片素材 id(第三期,服务端在调用改画布板的工具前按这次要接的素材查好) */
  usableImages?: ReadonlySet<string>;
}

export function randomId(prefix: string): string {
  const bytes = new Uint8Array(4);
  (globalThis as unknown as { crypto: { getRandomValues(a: Uint8Array): Uint8Array } }).crypto.getRandomValues(bytes);
  return `${prefix}_${Date.now().toString(36)}${Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 6)}`;
}

export function idsOf(ctx: EditContext) {
  return {
    content: (prefix: "beat" | "line" | "node") => (ctx.newContentId ?? newContentId)(prefix),
    id: (prefix: "shot" | "n" | "ch" | "choice" | "opt") => (ctx.newId ?? randomId)(prefix),
    now: () => (ctx.now ?? (() => new Date().toISOString()))(),
  };
}

// ---------- 分镜、拍、台词、说话人 ----------

export function shotOrThrow(project: Project, ref: string): Shot {
  const shot = findShot(project, ref);
  if (!shot) throw new ToolInputError(`没有找到分镜「${ref}」。现有分镜:${candidates(project.shots.map((s) => `${s.title ?? s.id}(${s.id})`))}。`);
  return shot;
}

export const BeatRef = z.union([z.string().min(1).max(200), z.number().int().min(1).max(500)]);

export function beatOrThrow(shot: Shot, ref: string | number): Beat {
  const beat = typeof ref === "number" ? shot.beats[ref - 1] : shot.beats.find((b) => b.id === ref) ?? (/^\d+$/.test(ref) ? shot.beats[Number(ref) - 1] : undefined);
  if (!beat) throw new ToolInputError(`分镜「${shot.title ?? shot.id}」里没有拍「${ref}」。这一镜有 ${shot.beats.length} 拍,拍 id:${candidates(shot.beats.map((b, i) => `${i + 1}=${b.id}`))}。`);
  return beat;
}

export function lineOrThrow(shot: Shot, lineId: string): { beat: Beat; index: number } {
  for (const beat of shot.beats) {
    const index = beat.dialogue.findIndex((l) => l.id === lineId);
    if (index >= 0) return { beat, index };
  }
  throw new ToolInputError(`分镜「${shot.title ?? shot.id}」里没有台词「${lineId}」。台词 id 用 shot_get 返回的 lines[].id。`);
}

/** 说话人:人物名、条目 id 或「旁白」,统一写成名字 */
export function speakerOrThrow(project: Project, ref: string): string {
  const key = ref.trim();
  if (key === NARRATOR) return NARRATOR;
  const entity = findEntity(project, key);
  if (entity) return entity.name;
  const people = project.codex.filter((c) => c.type === "character").map((c) => c.name);
  throw new ToolInputError(`说话人「${ref}」不在设定里。可以用:${candidates([NARRATOR, ...people])};要新人物先用 codex_edit 建条目。`);
}

/** 人物条目(回响、人物变量用):名字或 id → 条目 */
export function characterOrThrow(project: Project, ref: string): EntityCard {
  const entity = findEntity(project, ref);
  if (entity?.type === "character") return entity;
  const people = project.codex.filter((c) => c.type === "character").map((c) => c.name);
  throw new ToolInputError(`「${ref}」不是设定里的人物。现有人物:${candidates(people)}。`);
}

export function chapterOrThrow(project: Project, ref: string): Chapter {
  const chapters = project.chapters ?? [];
  const hit = chapters.find((x) => x.id === ref) ?? chapters.find((x) => x.title === ref.trim());
  if (!hit) throw new ToolInputError(`没有找到章节「${ref}」。${chapters.length ? `现有章节:${candidates(chapters.map((x) => `${x.title}(${x.id})`))}` : "这部作品没有分章节,要先用 work_edit_meta 的 addChapters 加章节"}。`);
  return hit;
}

/** 一次动很多个分镜时的范围(ADR-095):"all" 全部、点名的几个,或某一章的全部;按玩家看到的剧情顺序,没接进剧情的放最后 */
export function shotsInScope(project: Project, scope: { shots?: "all" | readonly string[]; chapter?: string }): Shot[] {
  if ((scope.shots === undefined) === (scope.chapter === undefined)) throw new ToolInputError("shots 和 chapter 填一个:全部分镜写 shots=\"all\"。");
  let picked: Shot[];
  if (scope.chapter !== undefined) {
    const chapter = chapterOrThrow(project, scope.chapter);
    picked = project.shots.filter((s) => s.chapter === chapter.id);
    if (!picked.length) throw new ToolInputError(`章节「${chapter.title}」里还没有分镜。`);
  } else if (scope.shots === "all") {
    picked = project.shots;
    if (!picked.length) throw new ToolInputError("这部作品还没有分镜。");
  } else return [...new Set(scope.shots!.map((r) => shotOrThrow(project, r)))];
  const byId = new Map(picked.map((s) => [s.id, s]));
  const gotosOf = (id: string) => (project.shots.find((s) => s.id === id)?.choices ?? []).flatMap((c) => c.options).flatMap((o) => (o.goto ? [o.goto] : []));
  return storyShotOrder(project.storylines.map((l) => l.graph), project.shots.map((s) => s.id), gotosOf).flatMap((id) => byId.get(id) ?? []);
}

// ---------- 变量、条件、效果 ----------

/** 变量的显示名:说明开头的中文名(如「人心所向(全局):…」里的人心所向),没有就用变量名 */
export function variableName(v: VariableDecl): string | undefined {
  const m = /^([^\s(（:：,，。]{1,20})[(（:：]/.exec(v.description ?? "");
  return m?.[1];
}

export function variableLabel(project: Project, v: VariableDecl): string {
  const owner = v.entity ? `${project.codex.find((c) => c.id === v.entity)?.name ?? v.entity}.` : "";
  const name = variableName(v);
  return `${owner}${v.key}${name && name !== v.key ? `(${name})` : ""}`;
}

/** 变量:变量名、「人物名.变量名」或说明开头的中文名 */
export function variableOrThrow(project: Project, ref: string): VariableDecl {
  const key = ref.trim();
  const [a, b] = key.includes(".") ? (key.split(".", 2) as [string, string]) : [undefined, key];
  const entity = a ? findEntity(project, a)?.id : undefined;
  const hit = a
    ? project.variables.find((v) => v.entity === entity && (v.key === b || variableName(v) === b))
    : project.variables.find((v) => !v.entity && v.key === b) ?? project.variables.find((v) => !v.entity && variableName(v) === b)
      ?? project.variables.find((v) => v.key === b || variableName(v) === b);
  if (!hit) {
    const list = project.variables.map((v) => `${variableLabel(project, v)}:${v.type}`);
    throw new ToolInputError(`没有变量「${ref}」。${list.length ? `现有变量:${candidates(list)}` : "这部作品还没有变量"};要新变量先用 work_edit_meta 的 addVariables 加。`);
  }
  return hit;
}

const VarValue = z.union([z.number(), z.boolean(), z.string().max(200)]);
const OPS = ["eq", "ne", "gt", "gte", "lt", "lte"] as const;

const VarLeafInput = z.object({
  var: z.string().min(1).max(100).describe("变量名;人物变量写成「人物名.变量名」"),
  op: z.enum(OPS).describe("eq 等于、ne 不等于、gt 大于、gte 大于等于、lt 小于、lte 小于等于"),
  value: VarValue,
}).strict();
const VisitedLeafInput = z.object({
  visited: z.string().min(1).max(100).describe("章节名:玩家这一局去过这一章(打开了章节路线的作品用)"),
  value: z.boolean().default(true).describe("true = 去过(默认),false = 没去过"),
}).strict();
export const CondLeafInput = z.union([VarLeafInput, VisitedLeafInput]);

export const ConditionInput = z.object({
  match: z.enum(["all", "any"]).optional().describe("all = 下面的都满足(默认),any = 满足一个就行"),
  when: z.array(CondLeafInput).min(1).max(8),
}).strict().describe("条件:变量满足什么、去过或没去过哪一章时成立");
export type ConditionInput = z.infer<typeof ConditionInput>;

export const EffectInput = z.object({
  var: z.string().min(1).max(100).describe("变量名;人物变量写成「人物名.变量名」"),
  op: z.enum(["set", "add"]).describe("set 设成、add 加上(数字变量,减就写负数)"),
  value: VarValue,
}).strict();
export type EffectInput = z.infer<typeof EffectInput>;

const typeOf = (v: unknown) => (typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "string");

function valueOrThrow(project: Project, decl: VariableDecl, value: unknown, what: string): void {
  if (typeOf(value) !== decl.type) throw new ToolInputError(`变量「${variableLabel(project, decl)}」是 ${decl.type},${what}的值 ${JSON.stringify(value)} 类型不对。`);
}

export function conditionOrThrow(project: Project, input: ConditionInput): Condition {
  const leaves: Condition[] = input.when.map((l) => {
    if ("visited" in l) return { visited: chapterOrThrow(project, l.visited).id, value: l.value };
    const decl = variableOrThrow(project, l.var);
    valueOrThrow(project, decl, l.value, "条件里");
    if (decl.type !== "number" && !["eq", "ne"].includes(l.op)) throw new ToolInputError(`变量「${variableLabel(project, decl)}」不是数字,只能用 eq 或 ne 比较。`);
    return { var: decl.key, ...(decl.entity ? { entity: decl.entity } : {}), op: l.op, value: l.value };
  });
  if (leaves.length === 1) return leaves[0]!;
  return input.match === "any" ? { any: leaves } : { all: leaves };
}

export function effectsOrThrow(project: Project, input: readonly EffectInput[]): VarEffect[] {
  return input.map((e) => {
    const decl = variableOrThrow(project, e.var);
    if (e.op === "add" && decl.type !== "number") throw new ToolInputError(`变量「${variableLabel(project, decl)}」不是数字,只能 set 不能 add。`);
    valueOrThrow(project, decl, e.value, "效果里");
    return { key: decl.key, ...(decl.entity ? { entity: decl.entity } : {}), op: e.op, value: e.value };
  });
}
