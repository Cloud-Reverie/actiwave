/**
 * 生成设置(第三期,ADR-089):作品的生成默认,以及小秘书改画布板、改生成默认时要看的模型清单。
 * - 作品的生成默认(默认视频模型、默认分辨率、写提示词的模型)存在作品行上,不在剧本里;小秘书改它也走改动集,
 *   操作带旧值(GenOp),应用时在同一个事务里按作品设置页的同一套规则检查后写入,撤销放回原来的值。
 * - 模型清单是读作品时一起带上的平台信息(创作者能选的视频、出图、写提示词模型,已下线的也列出,标 offline),
 *   不是作品内容,不进改动;工具用它认模型名、查分辨率档,卡片用它把模型标识写成名字。
 * - 每拍单独选的模型和分辨率在画布板上(board-tools.ts),和编辑器用同一套算法(canvas-model 的 beatGenSettings、nextBeatGen)。
 * 全部纯函数,不改入参。
 */
import { z } from "zod";
import { beatBoardOf, beatGenSettings, joinShotDoc, resolutionFor, workVideoModelOf, type GenVideoModel, type OpOutcome } from "@actiwave/canvas-model";
import { candidates } from "./format";
import { ToolInputError } from "./tools";
import type { WorkCopy } from "./changeset";

/** 作品的生成默认(和 @actiwave/api 的 ProjectGenDefaults 同形) */
export interface GenDefaults {
  videoModelKey?: string;
  resolution?: string;
  promptModelKey?: string;
}

/** 出图模型、写提示词模型的一项 */
export interface ModelChoice {
  key: string;
  label: string;
  /** 后台的默认模型 */
  isDefault: boolean;
  offline?: boolean;
}

/** 创作者能选的模型(读作品时一起带上) */
export interface GenModels {
  video: GenVideoModel[];
  image: ModelChoice[];
  text: ModelChoice[];
}

export const GEN_FIELDS = ["videoModelKey", "resolution", "promptModelKey"] as const;
export type GenField = (typeof GEN_FIELDS)[number];

export const GEN_FIELD_LABELS: Record<GenField, string> = {
  videoModelKey: "默认视频模型",
  resolution: "默认分辨率",
  promptModelKey: "写提示词的模型",
};

/** 改作品生成默认的一项;old、value 缺省 = 没有设(跟随后台) */
export const GenOp = z.object({
  op: z.literal("set"),
  field: z.enum(GEN_FIELDS),
  old: z.string().min(1).max(64).optional(),
  value: z.string().min(1).max(64).optional(),
}).strict();
export type GenOp = z.infer<typeof GenOp>;

export function applyGenOp(gen: GenDefaults | undefined, op: GenOp): { gen: GenDefaults | undefined; outcome: OpOutcome } {
  const now = gen?.[op.field];
  if (now === op.value) return { gen, outcome: { status: "applied" } };
  if (now !== op.old) return { gen, outcome: { status: "conflict", current: now ?? null } };
  const next: GenDefaults = { ...(gen ?? {}) };
  if (op.value === undefined) delete next[op.field];
  else next[op.field] = op.value;
  return { gen: next, outcome: { status: "applied" } };
}

export function invertGenOp(op: GenOp): GenOp {
  const out: GenOp = { op: "set", field: op.field };
  if (op.value !== undefined) out.old = op.value;
  if (op.old !== undefined) out.value = op.old;
  return out;
}

/** 冲突时选「用我的」:旧值换成现在的值 */
export function keepMineGen(op: GenOp, c: Extract<OpOutcome, { status: "conflict" }>): GenOp {
  const { old: _old, ...rest } = op;
  return typeof c.current === "string" ? { ...rest, old: c.current } : rest;
}

// ---------- 认模型 ----------

const norm = (s: string) => s.toLowerCase().replace(/[\s·・_-]+/g, "");

/** 按模型标识或名字找(不分大小写、不管空格和连字符);找不到时 undefined */
export function findModel<T extends { key: string; label: string }>(list: readonly T[], ref: string): T | undefined {
  const key = ref.trim();
  return list.find((m) => m.key === key)
    ?? list.find((m) => m.label === key)
    ?? list.find((m) => norm(m.label) === norm(key) || norm(m.key) === norm(key));
}

/** 能选的模型(没下线的),写成「名字」列表给模型看 */
export function choiceNames(list: readonly { label: string; offline?: boolean; isDefault: boolean }[]): string {
  return candidates(list.filter((m) => !m.offline).map((m) => (m.isDefault ? `${m.label}(后台默认)` : m.label)));
}

export function modelsOrThrow(work: WorkCopy): GenModels {
  if (!work.models) throw new ToolInputError("这次没有读到可选的模型清单,改不了生成设置;请稍后再试。");
  return work.models;
}

/** 认一个能用的模型:不认识、已下线都报错,写明能选哪些 */
export function pickModel<T extends { key: string; label: string; offline?: boolean; isDefault: boolean }>(list: readonly T[], ref: string, what: string): T {
  const hit = findModel(list, ref);
  if (!hit) throw new ToolInputError(`没有叫「${ref}」的${what}。能选的有:${choiceNames(list)}。`);
  if (hit.offline) throw new ToolInputError(`${what}「${hit.label}」已下线,不能再选。能选的有:${choiceNames(list)}。`);
  return hit;
}

/** 模型标识写成名字(清单里没有时原样) */
export function modelLabel(models: GenModels | undefined, key: string | undefined): string | undefined {
  if (!key) return undefined;
  const all: Array<{ key: string; label: string; offline?: boolean }> = [...(models?.video ?? []), ...(models?.image ?? []), ...(models?.text ?? [])];
  const hit = all.find((m) => m.key === key);
  return hit ? `${hit.label}${hit.offline ? "(已下线)" : ""}` : key;
}

/** 分辨率按模型的写法认(不分大小写);模型不限档时原样 */
export function resolutionOrThrow(model: GenVideoModel, wanted: string): string {
  const caps = model.capabilities.resolutions;
  if (caps.length === 0) return wanted.trim();
  const hit = caps.find((r) => r.toLowerCase() === wanted.trim().toLowerCase());
  if (!hit) throw new ToolInputError(`${model.label} 没有 ${wanted} 这一档,能选:${caps.join("、")}。`);
  return hit;
}

// ---------- 作品的生成默认 ----------

export const GenDefaultsInput = z.object({
  videoModel: z.string().min(1).max(100).nullable().optional().describe("默认视频模型(模型名);null = 跟随后台默认"),
  resolution: z.string().min(1).max(40).nullable().optional().describe("默认分辨率(如 720P,要是默认视频模型有的档);null = 用模型自己的默认档"),
  promptModel: z.string().min(1).max(100).nullable().optional().describe("写视频提示词和画面提示词用的模型(模型名);null = 跟随后台默认"),
}).strict();
export type GenDefaultsInput = z.infer<typeof GenDefaultsInput>;

const setGen = (field: GenField, old: string | undefined, value: string | undefined): GenOp | undefined => {
  if (old === value) return undefined;
  const op: GenOp = { op: "set", field };
  if (old !== undefined) op.old = old;
  if (value !== undefined) op.value = value;
  return op;
};

/** 单独选了视频模型的拍(不跟作品默认走):「分镜标题 第 2、3 拍」 */
export function beatsWithOwnModel(work: WorkCopy): string[] {
  const out: string[] = [];
  for (const shot of work.project.shots) {
    const board = work.boards[shot.id];
    if (!board) continue;
    const doc = joinShotDoc(shot, board);
    const ns = shot.beats.flatMap((b, i) => (beatBoardOf(doc, b.id)?.gen?.modelKey ? [i + 1] : []));
    if (ns.length) out.push(`「${shot.title?.trim() || shot.id}」第 ${ns.join("、")} 拍`);
  }
  return out;
}

/**
 * 改作品的生成默认:规则和作品设置页一样(视频模型要能选、没下线;分辨率要是默认会用的那个模型有的档;写提示词的模型要能选、没下线)。
 * 换了默认视频模型、原来的默认分辨率新模型没有时,默认分辨率一起去掉(回到模型自己的默认档),note 里写明。
 */
export function genDefaultsOps(work: WorkCopy, input: GenDefaultsInput): { ops: GenOp[]; notes: string[] } {
  const models = modelsOrThrow(work);
  const now = work.genDefaults ?? {};
  const notes: string[] = [];
  let videoKey = now.videoModelKey;
  if (input.videoModel !== undefined) videoKey = input.videoModel === null ? undefined : pickModel(models.video, input.videoModel, "视频模型").key;
  let resolution = now.resolution;
  const model = workVideoModelOf(models.video, { ...(videoKey ? { videoModelKey: videoKey } : {}) });
  if (input.resolution !== undefined) {
    if (input.resolution === null) resolution = undefined;
    else if (!model) throw new ToolInputError("后台还没有可用的视频模型,先不能定分辨率。");
    else resolution = resolutionOrThrow(model, input.resolution);
  } else if (resolution && model && model.capabilities.resolutions.length > 0 && !model.capabilities.resolutions.some((r) => r.toLowerCase() === resolution!.toLowerCase())) {
    notes.push(`${model.label} 没有原来默认的 ${resolution} 这一档,默认分辨率一起去掉,用 ${resolutionFor(model, undefined) ?? "模型自己的默认档"}`);
    resolution = undefined;
  }
  let promptKey = now.promptModelKey;
  if (input.promptModel !== undefined) promptKey = input.promptModel === null ? undefined : pickModel(models.text, input.promptModel, "写提示词的模型").key;
  const ops = [
    setGen("videoModelKey", now.videoModelKey, videoKey),
    setGen("resolution", now.resolution, resolution),
    setGen("promptModelKey", now.promptModelKey, promptKey),
  ].filter((o): o is GenOp => !!o);
  if (ops.some((o) => o.field !== "promptModelKey")) {
    const own = beatsWithOwnModel(work);
    if (own.length) notes.push(`这些拍单独选了视频模型,不跟着默认变:${own.slice(0, 8).join(";")}${own.length > 8 ? ` 等 ${own.length} 镜` : ""}。要一起换,问过用户后用 shot_board_edit 的 set_gen(model 填 null 回到跟随默认)`);
  }
  return { ops, notes };
}

/** 生成默认写成给人看的一行:「海螺 H3 · 768P;写提示词:DeepSeek」 */
export function genDefaultsView(work: Pick<WorkCopy, "genDefaults" | "models">) {
  const now = work.genDefaults ?? {};
  const models = work.models;
  const route = models?.video.find((m) => m.isDefault);
  const video = models ? workVideoModelOf(models.video, now) : undefined;
  const text = now.promptModelKey ? modelLabel(models, now.promptModelKey) : models?.text.find((m) => m.isDefault)?.label;
  return {
    videoModel: now.videoModelKey ? modelLabel(models, now.videoModelKey) : route ? `${route.label}(跟随后台默认)` : "跟随后台默认",
    resolution: now.resolution ?? (video ? `${resolutionFor(video, undefined) ?? "模型默认"}(模型默认档)` : "模型默认档"),
    promptModel: now.promptModelKey ? text : text ? `${text}(跟随后台默认)` : "跟随后台默认",
  };
}

/** 一拍现在会用的模型和分辨率(画布板视图、卡片注明用) */
export function beatGenView(work: WorkCopy, shotId: string, beatId: string) {
  const shot = work.project.shots.find((s) => s.id === shotId);
  if (!shot || !work.models) return undefined;
  const doc = joinShotDoc(shot, work.boards[shotId]);
  const s = beatGenSettings(doc, beatId, work.models.video, work.genDefaults ?? {});
  return {
    model: s.model?.label ?? "后台没有可用的视频模型",
    from: s.modelFrom === "beat" ? "这一拍单独选的" : s.modelFrom === "work" ? "作品默认" : "后台默认",
    ...(s.resolution ? { resolution: s.resolution } : {}),
    durationSec: s.durationSec,
    ...(s.notices.length ? { notices: s.notices } : {}),
    ...(s.blocked ? { blocked: s.blocked } : {}),
  };
}
