/**
 * 视频里每句台词从第几毫秒开始(ADR-101):听写出来的字和剧本的台词对齐。
 *
 * 听写会把字听成同音字(「阿龙纳斯」听成「阿隆那斯」),所以汉字按拼音对:不分声调,平翘舌、前后鼻音当成一样。
 * 有没有声音说明不了什么(多半是环境声),听出了话也可能不是台词:听到的和这一拍的台词对得上一半以上的句子才算数,
 * 否则返回 null,播放器按这一拍的时间依次展示。
 */
import { pinyin } from "pinyin-pro";
import type { PlayBundle } from "@actiwave/runtime-core";

/** 工具箱听写的结果:声音总长;每个片段的文字和开始时间(毫秒) */
export interface SpeechTranscript {
  ms: number;
  tokens: Array<[string, number]>;
}

/** 没听清的句子估时间用:说一个字大约多久 */
const MS_PER_CHAR = 200;
/** 一句里至少对上这么多才算听到了这一句 */
const LINE_MATCH = 0.4;
/** 台词总字数里至少对上这么多 */
const BEAT_MATCH = 0.3;
/** 对齐的规模上限(台词字数 × 听写字数),正常的一拍远远不到 */
const MAX_CELLS = 4_000_000;

const HAN = /\p{Script=Han}/u;

/** 一个字的比较键:汉字取模糊拼音,其他字母数字取小写 */
function soundOf(char: string): string {
  if (!HAN.test(char)) return char.toLowerCase();
  const p = pinyin(char, { toneType: "none", type: "array" })[0] ?? char;
  return p.replace(/^([zcs])h/, "$1").replace(/ng$/, "n");
}

const soundsOf = (text: string): string[] => Array.from(text.replace(/[^\p{L}\p{N}]/gu, ""), soundOf);

/** 两串的最佳对齐:script 的第 i 个字对上 heard 的第几个,没对上是 -1 */
function matchSounds(script: readonly string[], heard: readonly string[]): Int32Array {
  const n = script.length, m = heard.length, w = m + 1;
  const MATCH = 2, MISS = -1, SKIP = -0.5;
  const score = new Float32Array((n + 1) * w);
  for (let i = 1; i <= n; i++) score[i * w] = i * SKIP;
  for (let j = 1; j <= m; j++) score[j] = j * SKIP;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const both = score[(i - 1) * w + j - 1]! + (script[i - 1] === heard[j - 1] ? MATCH : MISS);
      score[i * w + j] = Math.max(both, score[(i - 1) * w + j]! + SKIP, score[i * w + j - 1]! + SKIP);
    }
  }
  const out = new Int32Array(n).fill(-1);
  for (let i = n, j = m; i > 0 && j > 0; ) {
    const here = score[i * w + j]!;
    const same = script[i - 1] === heard[j - 1];
    if (here === score[(i - 1) * w + j - 1]! + (same ? MATCH : MISS)) {
      if (same) out[i - 1] = j - 1;
      i--;
      j--;
    } else if (here === score[(i - 1) * w + j]! + SKIP) i--;
    else j--;
  }
  return out;
}

/** 每句台词开始的时间(毫秒,不倒退),与 lines 逐行对齐;视频里说的不是这些台词时返回 null */
export function lineCues(lines: readonly string[], speech: SpeechTranscript): number[] | null {
  const heard: string[] = [];
  const at: number[] = [];
  for (const [text, ms] of speech.tokens) for (const s of soundsOf(text)) heard.push(s), at.push(ms);
  const scripts = lines.map(soundsOf);
  const script = scripts.flat();
  if (!script.length || !heard.length || script.length * heard.length > MAX_CELLS) return null;

  const match = matchSounds(script, heard);
  const starts: Array<number | null> = [];
  let from = 0, matched = 0, spoken = 0, found = 0, floor = 0;
  for (const s of scripts) {
    const hits: Array<{ offset: number; ms: number }> = [];
    for (let k = 0; k < s.length; k++) {
      const j = match[from + k]!;
      if (j >= 0) hits.push({ offset: k, ms: at[j]! });
    }
    from += s.length;
    matched += hits.length;
    if (s.length) spoken++;
    if (!hits.length || hits.length < s.length * LINE_MATCH) {
      starts.push(null);
      continue;
    }
    found++;
    // 开头几个字没听清:按说话的速度往回推,不越过上一句已经听到的地方
    starts.push(Math.max(floor, hits[0]!.ms - hits[0]!.offset * MS_PER_CHAR));
    floor = hits[hits.length - 1]!.ms;
  }
  if (found * 2 < spoken || matched < script.length * BEAT_MATCH) return null;
  return fillMissing(starts, scripts.map((s) => Math.max(1, s.length)), speech.ms);
}

/** 没听清的句子(包括只有省略号、不出声的)按前后句和字数估一个时间 */
function fillMissing(starts: ReadonlyArray<number | null>, sizes: readonly number[], totalMs: number): number[] {
  const out = [...starts];
  const first = out.findIndex((x) => x !== null);
  for (let i = first - 1; i >= 0; i--) out[i] = Math.max(0, out[i + 1]! - sizes[i]! * MS_PER_CHAR);
  for (let i = first; i < out.length; ) {
    let next = i + 1;
    while (next < out.length && out[next] === null) next++;
    const known = out[i]!;
    const size = sizes.slice(i, next).reduce((a, b) => a + b, 0);
    // 后面还有听到的句子:在两句之间按字数分;到头了:按说话的速度排,但都要落在声音结束之前
    const span = next < out.length ? out[next]! - known : Math.min(size * MS_PER_CHAR, Math.max(0, totalMs - known));
    let passed = 0;
    for (let k = i + 1; k < next; k++) {
      passed += sizes[k - 1]!;
      out[k] = known + (span * passed) / size;
    }
    i = next;
  }
  return out.map((x) => Math.round(x!));
}

/**
 * 给发布包里有视频、有台词的拍写上每句的开始时间(beat.lineCues);听不出这些台词的拍不写。
 * base 是原文包:视频没换的拍说的还是原文,沿用原文对出来的时间(字幕换成译文也一样);
 * 换了语言版本视频的拍,拿那个视频的听写和这种语言的台词重新对。
 */
export function withLineCues(bundle: PlayBundle, speechAt: (videoUrl: string) => SpeechTranscript | null | undefined, base?: PlayBundle): PlayBundle {
  const shots = Object.fromEntries(Object.entries(bundle.shots).map(([id, shot]) => [id, {
    ...shot,
    beats: shot.beats.map((beat, i) => {
      const { lineCues: _old, ...rest } = beat;
      const source = base?.shots[id]?.beats[i];
      const speech = beat.videoUrl && beat.dialogue.length ? speechAt(beat.videoUrl) : null;
      const cues = source && source.videoUrl === beat.videoUrl ? source.lineCues : speech ? lineCues(beat.dialogue.map((l) => l.text), speech) : null;
      return cues ? { ...rest, lineCues: cues } : rest;
    }),
  }]));
  return { ...bundle, shots };
}
