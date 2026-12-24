/**
 * media_generate 的目标换算(ADR-089):模型按分镜标题、第几拍、台词 id 指,这里换成作品里的 id。
 * 按工作副本换算(这一轮暂存的拍和台词也认);服务端出卡时再按库里已保存的内容逐项预检,还没应用的标成生成不了。
 */
import type { ShotOp } from "@actiwave/canvas-model";
import type { Project } from "@actiwave/dsl";
import type { MediaGenerateArgs } from "./actions";
import type { StagedChange } from "./changeset";
import { beatOrThrow, lineOrThrow, shotOrThrow } from "./edit-refs";
import { VOICE_FIELD } from "./codex-ops";
import { candidates } from "./format";
import { ToolInputError } from "./tools";

/** 一张卡最多几拍(和手动批量生成一样)、几句配音 */
export const MEDIA_MAX_BEATS = 50;
export const MEDIA_MAX_LINES = 100;

export interface MediaTarget {
  shotId: string;
  title: string;
  /** 出首帧、生成视频:要生成的拍(按这一镜里的顺序) */
  beats: string[];
  /** 配音:要配的句子;named = 模型点名的(已经配过也重配) */
  lines: Array<{ beatId: string; lineId: string; named: boolean }>;
}

export function resolveMediaTargets(project: Project, args: MediaGenerateArgs): MediaTarget[] {
  const byShot = new Map<string, MediaTarget>();
  for (const t of args.shots) {
    const shot = shotOrThrow(project, t.shot);
    if (shot.beats.length === 0) throw new ToolInputError(`分镜「${shot.title ?? shot.id}」还没有拍,没有可以生成的。`);
    if (t.lines && args.kind !== "voice") throw new ToolInputError("lines 只在配音(kind=voice)时用;出首帧和视频按拍(beats)指。");
    const target = byShot.get(shot.id) ?? { shotId: shot.id, title: shot.title ?? shot.id, beats: [], lines: [] };
    byShot.set(shot.id, target);
    const beatIds = new Set(target.beats);
    for (const ref of t.beats ?? shot.beats.map((b) => b.id)) beatIds.add(beatOrThrow(shot, ref).id);
    target.beats = shot.beats.filter((b) => beatIds.has(b.id)).map((b) => b.id);
    if (args.kind !== "voice") continue;
    const seen = new Map(target.lines.map((l) => [l.lineId, l]));
    if (t.lines) {
      for (const id of t.lines) {
        const { beat } = lineOrThrow(shot, id);
        seen.set(id, { beatId: beat.id, lineId: id, named: true });
      }
    } else {
      for (const beat of shot.beats) {
        if (!beatIds.has(beat.id)) continue;
        for (const line of beat.dialogue) if (!seen.has(line.id)) seen.set(line.id, { beatId: beat.id, lineId: line.id, named: false });
      }
    }
    // 按这一镜里的顺序排
    const order = new Map(shot.beats.flatMap((b) => b.dialogue.map((l) => l.id)).map((id, i) => [id, i]));
    target.lines = [...seen.values()].sort((a, b) => (order.get(a.lineId) ?? 0) - (order.get(b.lineId) ?? 0));
  }
  const targets = [...byShot.values()];
  if (args.kind === "voice") {
    const lines = targets.reduce((n, t) => n + t.lines.length, 0);
    if (lines === 0) throw new ToolInputError("所选的拍里没有台词,没有可以配音的。");
    if (lines > MEDIA_MAX_LINES) throw new ToolInputError(`一张卡最多配 ${MEDIA_MAX_LINES} 句,这次是 ${lines} 句;分几次提(比如一次一镜)。`);
  } else {
    const beats = targets.reduce((n, t) => n + t.beats.length, 0);
    if (beats > MEDIA_MAX_BEATS) throw new ToolInputError(`一张卡最多 ${MEDIA_MAX_BEATS} 拍,这次是 ${beats} 拍;分几次提。`);
  }
  return targets;
}

/** 这一轮暂存的改动里和生成卡有关的:动到哪些分镜、动到哪些分镜的画布板(首尾帧、参考图、生成设置、画布上的节点)、哪些分镜的时长、动没动作品的生成默认、动没动配音音色 */
export interface StagedForMedia {
  shots: ReadonlySet<string>;
  boards: ReadonlySet<string>;
  durations: ReadonlySet<string>;
  defaults: boolean;
  voices: boolean;
}

const boardOp = (op: ShotOp) => (op.op === "set" ? op.target.kind === "node" || op.target.kind === "beatBoard" : op.list.kind === "nodes");

export function stagedForMedia(staged: readonly StagedChange[]): StagedForMedia {
  const shots = new Set<string>();
  const boards = new Set<string>();
  const durations = new Set<string>();
  let defaults = false;
  let voices = false;
  for (const c of staged) {
    if (c.res === "codex" && c.ops.some((o) => o.op === "set" && o.field === VOICE_FIELD)) voices = true;
    if (c.res === "project" && c.ops.some((o) => o.op === "set" && o.field === "narratorVoice")) voices = true;
    if (c.res === "gen") defaults = true;
    if (c.res === "newshot") shots.add(c.shot);
    if (c.res !== "shot") continue;
    shots.add(c.shot);
    if (c.ops.some(boardOp)) boards.add(c.shot);
    if (c.ops.some((o) => o.op === "set" && o.field === "durationMs")) durations.add(c.shot);
  }
  return { shots, boards, durations, defaults, voices };
}

/**
 * 生成卡按库里已应用的设置预检和估价:这一轮刚改了这几镜的画布板、时长(生成视频时)或作品的生成默认、还没应用时不出卡,
 * 返回要告诉模型的话(先请用户应用,应用后再出卡)。配音的台词按暂存的算,音色按库里的算:刚选了音色还没应用时也不出卡。
 */
export function mediaSettingsPending(kind: MediaGenerateArgs["kind"], targets: readonly MediaTarget[], staged: StagedForMedia): string | undefined {
  const titles = (shots: ReadonlySet<string>) => candidates(targets.filter((t) => shots.has(t.shotId)).map((t) => `「${t.title}」`), 8);
  const boards = titles(staged.boards);
  const durations = kind === "video" ? titles(staged.durations) : "";
  const what = (kind === "voice" ? [staged.voices ? "配音音色" : ""] : [
    boards ? `${boards}的画布板设置` : "", durations ? `${durations}的时长` : "", staged.defaults ? "作品的生成默认" : "",
  ]).filter(Boolean).join("和");
  if (!what) return undefined;
  return `${what}这一轮刚改过、还没应用;生成卡按已经应用的设置预检和估价,现在出卡会不准,所以这次没有出卡。` +
    "请用户先在改动卡片上看过并应用,应用之后再说一声,就能按新设置出生成卡。";
}
