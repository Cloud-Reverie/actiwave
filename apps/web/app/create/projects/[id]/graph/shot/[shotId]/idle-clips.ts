/**
 * 选择时的待机画面(ADR-063 C8)的纯逻辑:推荐片段、删拍时清掉引用、区间夹取。
 * 推荐不调模型:按分镜里已有的字段挑「动得少」的拍(镜头固定、没有对白、描述里没有激烈动作),
 * 锚定拍取最后几秒(与停住的画面衔接最自然),别的拍取中段。
 */
import { IDLE_CLIP_MIN_SEC, MAX_IDLE_CLIPS, type Beat, type ChoiceCard, type IdleClip } from "@actiwave/dsl";

/** 推荐片段的长度(秒) */
export const SUGGEST_CLIP_SEC = 3;
const ACTION_WORDS = /奔|跑|追|打|斗|砍|刺|冲|跳|摔|爆|炸|飞|逃|撞|翻|射|挥|扑|闪|厮杀|疾/;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** 动得少的程度:越高越适合拿来循环 */
export function calmScore(beat: Beat, anchorBeat: string): number {
  return (
    (beat.id === anchorBeat ? 3 : 0) +
    (beat.cameraMove === "固定" ? 2 : 0) +
    (beat.dialogue.length === 0 ? 1 : 0) -
    (ACTION_WORDS.test(beat.description) ? 2 : 0)
  );
}

/** 推荐一到两段:只在有视频的拍里挑;得分相同时按拍的顺序 */
export function suggestIdleClips(beats: Beat[], anchorBeat: string, hasVideo: (beatId: string) => boolean): IdleClip[] {
  const ranked = beats
    .map((b, order) => ({ b, order, score: calmScore(b, anchorBeat) }))
    .filter((x) => x.b.id && hasVideo(x.b.id))
    .sort((a, z) => z.score - a.score || a.order - z.order);
  if (!ranked.length) return [];
  const picked = ranked.filter((x, i) => i === 0 || x.score > 0).slice(0, 2);
  return picked.map(({ b }) => {
    const id = b.id!;
    const dur = b.durationMs / 1000;
    if (dur < SUGGEST_CLIP_SEC + IDLE_CLIP_MIN_SEC) return { src: { beat: id } };
    const from = id === anchorBeat ? dur - SUGGEST_CLIP_SEC : dur / 2 - SUGGEST_CLIP_SEC / 2;
    return { src: { beat: id }, from: round1(from), to: round1(from + SUGGEST_CLIP_SEC) };
  }).slice(0, MAX_IDLE_CLIPS);
}

/** 删拍时把选择卡里引用它的片段一起删掉,一段不剩就去掉待机画面 */
export function dropIdleBeat(card: ChoiceCard, beatId: string): ChoiceCard {
  if (!card.idle) return card;
  const clips = card.idle.clips.filter((c) => !("beat" in c.src) || c.src.beat !== beatId);
  if (clips.length === card.idle.clips.length) return card;
  const { idle: _idle, ...rest } = card;
  return clips.length ? { ...rest, idle: { clips } } : rest;
}

/**
 * 拖动开始/结束时的新区间:两端夹到 [0, duration],间隔不少于 IDLE_CLIP_MIN_SEC;
 * 开始为 0、结束为整段末尾时不写(缺省即整段,视频换了长度也跟着走)。
 */
export function setClipRange(clip: IdleClip, edge: "from" | "to", value: number, duration: number): IdleClip {
  const max = Math.max(duration, IDLE_CLIP_MIN_SEC);
  let from = clip.from ?? 0;
  let to = clip.to ?? max;
  if (edge === "from") from = Math.min(Math.max(0, value), to - IDLE_CLIP_MIN_SEC);
  else to = Math.max(Math.min(max, value), from + IDLE_CLIP_MIN_SEC);
  from = Math.max(0, round1(from));
  to = Math.min(max, round1(to));
  const { from: _f, to: _t, ...rest } = clip;
  return { ...rest, ...(from > 0 ? { from } : {}), ...(to < max ? { to } : {}) };
}
