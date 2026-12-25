/**
 * media_generate 的目标换算(ADR-089):模型按分镜标题、第几拍、台词 id 指,这里换成作品里的 id。
 * 按工作副本换算(这一轮暂存的拍和台词也认);服务端出卡时再按库里已保存的内容逐项预检,还没应用的标成生成不了。
 */
import type { ShotOp } from "@actiwave/canvas-model";
import type { Project, Shot } from "@actiwave/dsl";
import type { MediaGenerateArgs } from "./actions";
import type { StagedChange } from "./changeset";
import { beatOrThrow, lineOrThrow, shotOrThrow, shotsInScope } from "./edit-refs";
import { VOICE_FIELD } from "./codex-ops";
import { candidates } from "./format";
import { ToolInputError } from "./tools";

/** 一张卡最多生成几拍(和手动批量生成一样)、几句配音;已经有了、不重出的不算 */
export const MEDIA_MAX_BEATS = 200;
export const MEDIA_MAX_LINES = 300;

export interface MediaTarget {
  shotId: string;
  title: string;
  /** 出首帧、生成视频:要生成的拍(按这一镜里的顺序);named = 用户点名的(已经有了也重出) */
  beats: Array<{ beatId: string; named: boolean }>;
  /** 配音:要配的句子;named = 用户点名的(已经配过也重配) */
  lines: Array<{ beatId: string; lineId: string; named: boolean }>;
}

/** 范围(ADR-096):全部、某一章的全部,或点名的分镜(可以细到拍和台词) */
function mediaScope(project: Project, args: MediaGenerateArgs): Array<{ shot: Shot; beats?: Array<string | number>; lines?: string[] }> {
  if (args.chapter !== undefined || args.shots === undefined || args.shots === "all") {
    return shotsInScope(project, { shots: args.shots as "all" | undefined, chapter: args.chapter }).filter((s) => s.beats.length > 0).map((shot) => ({ shot }));
  }
  return args.shots.map((t) => {
    const shot = shotOrThrow(project, t.shot);
    if (shot.beats.length === 0) throw new ToolInputError(`分镜「${shot.title ?? shot.id}」还没有拍,没有可以生成的。`);
    if (t.lines && args.kind !== "voice") throw new ToolInputError("lines 只在配音(kind=voice)时用;出首帧和视频按拍(beats)指。");
    return { shot, ...(t.beats ? { beats: t.beats } : {}), ...(t.lines ? { lines: t.lines } : {}) };
  });
}

export function resolveMediaTargets(project: Project, args: MediaGenerateArgs): MediaTarget[] {
  const byShot = new Map<string, MediaTarget>();
  const redo = args.redo === true;
  for (const t of mediaScope(project, args)) {
    const { shot } = t;
    const target = byShot.get(shot.id) ?? { shotId: shot.id, title: shot.title ?? shot.id, beats: [], lines: [] };
    byShot.set(shot.id, target);
    const chosen = new Map(target.beats.map((b) => [b.beatId, b.named]));
    for (const ref of t.beats ?? shot.beats.map((b) => b.id)) {
      const id = beatOrThrow(shot, ref).id;
      chosen.set(id, chosen.get(id) === true || redo || !!t.beats);
    }
    target.beats = shot.beats.flatMap((b) => (chosen.has(b.id) ? [{ beatId: b.id, named: chosen.get(b.id)! }] : []));
    if (args.kind !== "voice") continue;
    const seen = new Map(target.lines.map((l) => [l.lineId, l]));
    if (t.lines) {
      for (const id of t.lines) {
        const { beat } = lineOrThrow(shot, id);
        seen.set(id, { beatId: beat.id, lineId: id, named: true });
      }
    } else {
      for (const beat of shot.beats) {
        if (!chosen.has(beat.id)) continue;
        for (const line of beat.dialogue) if (!seen.has(line.id)) seen.set(line.id, { beatId: beat.id, lineId: line.id, named: redo });
      }
    }
    // 按这一镜里的顺序排
    const order = new Map(shot.beats.flatMap((b) => b.dialogue.map((l) => l.id)).map((id, i) => [id, i]));
    target.lines = [...seen.values()].sort((a, b) => (order.get(a.lineId) ?? 0) - (order.get(b.lineId) ?? 0));
  }
  const targets = [...byShot.values()];
  if (args.kind !== "voice") return targets;
  const spoken = targets.filter((t) => t.lines.length > 0);
  if (!spoken.length) throw new ToolInputError("所选的拍里没有台词,没有可以配音的。");
  return spoken;
}

/** 一张卡装不装得下(已经有了、不重出的不算);装不下时返回要告诉模型的话 */
export function mediaTooMany(kind: "frame" | "video" | "voice", n: number): string | undefined {
  const [max, unit] = kind === "voice" ? [MEDIA_MAX_LINES, "句"] : [MEDIA_MAX_BEATS, "拍"];
  return n > max ? `一张卡最多 ${max} ${unit},这次要生成 ${n} ${unit};用 chapter 按章,或者用 shots 点名,分几张卡提。` : undefined;
}

/** 这一轮暂存的改动里和生成卡有关的:动到哪些分镜、动到哪些分镜的画布板(首尾帧、参考图、生成设置、画布上的节点)、哪些分镜的时长、动没动作品的生成默认、画风、配音音色,动到哪些设定条目 */
export interface StagedForMedia {
  /** 改过名字、简介、外观、资料的,和新建的设定条目(定妆照、设定图按这些画) */
  entities: ReadonlySet<string>;
  /** 改过作品的画风 */
  style: boolean;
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
  const entities = new Set<string>();
  let style = false;
  let defaults = false;
  let voices = false;
  for (const c of staged) {
    if (c.res === "codex") for (const o of c.ops) {
      if (o.op === "create") entities.add(o.card.id);
      else if (o.op === "set" && o.field === VOICE_FIELD) voices = true;
      else if (o.op === "set" && !o.field.startsWith("player.")) entities.add(o.entity);
    }
    if (c.res === "project") for (const o of c.ops) {
      if (o.op === "set" && o.field === "narratorVoice") voices = true;
      if (o.op === "set" && o.field === "stylePrompt") style = true;
    }
    if (c.res === "gen") defaults = true;
    if (c.res === "newshot") shots.add(c.shot);
    if (c.res !== "shot") continue;
    shots.add(c.shot);
    if (c.ops.some(boardOp)) boards.add(c.shot);
    if (c.ops.some((o) => o.op === "set" && o.field === "durationMs")) durations.add(c.shot);
  }
  return { entities, style, shots, boards, durations, defaults, voices };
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

/** 定妆照、设定图按库里已应用的外观和画风画:这一轮刚改了、还没应用时不出卡,返回要告诉模型的话 */
export function entitySettingsPending(targets: ReadonlyArray<{ entityId: string; name: string }>, staged: Pick<StagedForMedia, "entities" | "style">): string | undefined {
  const names = candidates(targets.filter((t) => staged.entities.has(t.entityId)).map((t) => `「${t.name}」`), 8);
  const what = [names ? `${names}的设定` : "", staged.style ? "作品的画风" : ""].filter(Boolean).join("和");
  return what ? `${what}这一轮刚改过、还没应用;出图按已经应用的内容画,所以这次没有出卡。请用户先在改动卡片上应用,应用之后再说一声,就能出生成卡。` : undefined;
}
