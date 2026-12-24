/**
 * 一拍怎么拍(ADR-095):时长、镜位、运镜、运镜补充、入场过渡。shot_edit 的 set_beat 逐拍改,shots_set 一次改很多拍,用同一份字段和换算。
 * 取值和分镜编辑器一样:时长 0.5 到 60 秒,过渡的「淡入淡出」是缺省值、不存。
 */
import { z } from "zod";
import { BEAT_TRANSITION_VALUES, CameraMove, ShotSize, type Beat } from "@actiwave/dsl";
import { setOp, type ShotDoc, type ShotOp } from "@actiwave/canvas-model";
import type { WorkCopy } from "./changeset";
import { candidates } from "./format";
import { ToolInputError } from "./tools";

/** 时长的上下限(秒),和分镜编辑器一样 */
export const BEAT_SEC_MIN = 0.5;
export const BEAT_SEC_MAX = 60;

export const LOOK_FIELDS = {
  durationSec: z.number().min(BEAT_SEC_MIN).max(BEAT_SEC_MAX).optional().describe(`时长(秒),${BEAT_SEC_MIN} 到 ${BEAT_SEC_MAX}`),
  shotSize: ShotSize.optional().describe("镜位(景别)"),
  cameraMove: CameraMove.optional().describe("运镜"),
  cameraMoveNote: z.string().max(500).optional().describe("运镜补充(方向、节奏、目标);空字符串 = 去掉"),
  transition: z.enum(BEAT_TRANSITION_VALUES).optional().describe("进入这一拍时的过渡:fade 淡入淡出(默认)、cut 硬切、black 黑场渐亮"),
} as const;
const Look = z.object(LOOK_FIELDS);
export type Look = z.infer<typeof Look>;
export const LOOK_KEYS = Object.keys(LOOK_FIELDS) as Array<keyof Look>;

/** 过渡的名字,和分镜编辑器写的一样 */
export const TRANSITION_TEXT: Record<(typeof BEAT_TRANSITION_VALUES)[number], string> = { fade: "淡入淡出", cut: "硬切", black: "黑场渐亮" };

export const secondsText = (ms: number) => `${Number((ms / 1000).toFixed(1))} 秒`;

/** 要改的字段 → 一个字段一个操作(值没变的不出操作) */
export function lookOps(doc: ShotDoc, beatId: string, look: Look): ShotOp[] {
  const target = { kind: "beat" as const, beat: beatId };
  const transition = doc.beats.find((b) => b.id === beatId)?.transition ?? "fade";
  return [
    look.durationSec !== undefined ? setOp(doc, target, "durationMs", Math.round(look.durationSec * 1000)) : undefined,
    look.shotSize !== undefined ? setOp(doc, target, "shotSize", look.shotSize) : undefined,
    look.cameraMove !== undefined ? setOp(doc, target, "cameraMove", look.cameraMove) : undefined,
    look.cameraMoveNote !== undefined ? setOp(doc, target, "cameraMoveNote", look.cameraMoveNote.trim() || undefined) : undefined,
    look.transition !== undefined && look.transition !== transition ? setOp(doc, target, "transition", look.transition === "fade" ? undefined : look.transition) : undefined,
  ].filter((op): op is ShotOp => !!op);
}

/** 配乐:按素材库里的文件名或素材 id 认;null = 去掉(原来写的配乐描述留着) */
export function bgmOp(work: WorkCopy, doc: ShotDoc, ref: string | null): ShotOp | undefined {
  const { asset: _old, ...rest } = doc.bgm ?? {};
  const asset = ref === null ? undefined : { assetId: musicOrThrow(work, ref) };
  if (asset?.assetId === doc.bgm?.asset?.assetId) return undefined;
  const next = { ...(asset ? { asset } : {}), ...rest };
  return setOp(doc, { kind: "shot" }, "bgm", Object.keys(next).length ? next : undefined);
}

function musicOrThrow(work: WorkCopy, ref: string): string {
  const files = work.music ?? [];
  const key = ref.trim();
  const byId = files.find((f) => f.id === key);
  if (byId) return byId.id;
  const stem = (name: string) => name.replace(/\.[A-Za-z0-9]{2,4}$/, "");
  const named = files.filter((f) => f.name === key || stem(f.name) === stem(key));
  if (named.length === 1) return named[0]!.id;
  if (named.length > 1) throw new ToolInputError(`素材库里有 ${named.length} 个叫「${ref}」的音频,用素材 id 指明:${candidates(named.map((f) => f.id))}。`);
  throw new ToolInputError(files.length
    ? `素材库里没有音频「${ref}」。现有:${candidates(files.map((f) => f.name))}。`
    : "素材库里还没有上传过音频。配乐要用户自己先传(分镜页「配乐」里的「上传音频」),传好以后再选。");
}

/** 配乐写成文件名(卡片、读分镜时用);不在上传清单里的写「素材库里的音频」 */
export function bgmText(work: Pick<WorkCopy, "music">, bgm: unknown): string | null {
  const id = (bgm as { asset?: { assetId?: string } } | undefined)?.asset?.assetId;
  if (!id) return null;
  return work.music?.find((f) => f.id === id)?.name ?? "素材库里的音频";
}

/** 只改符合这些条件的拍(都要满足);不填 = 不限 */
export const BeatFilter = z.object({
  shotSize: z.array(ShotSize).min(1).optional().describe("现在是这几种镜位的"),
  cameraMove: z.array(CameraMove).min(1).optional().describe("现在是这几种运镜的"),
  transition: z.array(z.enum(BEAT_TRANSITION_VALUES)).min(1).optional().describe("现在是这几种过渡的"),
  longerThanSec: z.number().min(0).optional().describe("现在比这个秒数长的"),
  shorterThanSec: z.number().min(0).optional().describe("现在比这个秒数短的"),
}).strict();
export type BeatFilter = z.infer<typeof BeatFilter>;

export function beatMatches(beat: Beat, only: BeatFilter | undefined): boolean {
  if (!only) return true;
  if (only.shotSize && !only.shotSize.includes(beat.shotSize)) return false;
  if (only.cameraMove && !only.cameraMove.includes(beat.cameraMove)) return false;
  if (only.transition && !only.transition.includes(beat.transition ?? "fade")) return false;
  if (only.longerThanSec !== undefined && beat.durationMs <= only.longerThanSec * 1000) return false;
  if (only.shorterThanSec !== undefined && beat.durationMs >= only.shorterThanSec * 1000) return false;
  return true;
}
