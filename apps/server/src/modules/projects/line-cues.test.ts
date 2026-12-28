import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PlayBundle } from "@actiwave/runtime-core";
import { describe, expect, it } from "vitest";
import { lineCues, withLineCues, type SpeechTranscript } from "./line-cues";

/**
 * 样本都是 SenseVoice 的真实听写结果:seedance、h3 是两个渠道真出的说话视频;ambient 是《海底两万里·改编》里只有环境声、
 * 却被听出一两个字的视频;mixed、noisy 是合成的对白混进同一部作品的环境声(truth 是每句真正开始的时间,noisy 里两者一样响)。
 */
type Sample = SpeechTranscript & { lines: string[]; truth?: Array<number | null> };
const samples = JSON.parse(readFileSync(join(__dirname, "line-cues.fixture.json"), "utf8")) as { seedance: Sample; h3: Sample; ambient: Sample[]; mixed: Sample[]; noisy: Sample[] };
const cuesOf = (s: Sample) => lineCues(s.lines, s);

describe("视频里每句台词从什么时候开始(ADR-101)", () => {
  it("真出的说话视频:每句都对上", () => {
    expect(cuesOf(samples.seedance)).toEqual([60, 2100, 3480]);
    expect(cuesOf(samples.h3)).toEqual([60, 2640, 3660]);
  });

  it("只有环境声:听出的零星几个字不算台词", () => {
    expect(samples.ambient.length).toBeGreaterThan(0);
    for (const s of samples.ambient) expect(cuesOf(s)).toBeNull();
    expect(lineCues(["那就命名。"], { ms: 5000, tokens: [] })).toBeNull();
  });

  it("有环境声:多数句子误差在 0.2 秒内,时间不倒退、不超出视频", () => {
    const errors: number[] = [];
    for (const s of samples.mixed) {
      const cues = cuesOf(s)!;
      expect(cues).toHaveLength(s.lines.length);
      cues.forEach((ms, i) => {
        expect(ms).toBeGreaterThanOrEqual(cues[i - 1] ?? 0);
        expect(ms).toBeLessThanOrEqual(s.ms);
        const truth = s.truth![i];
        if (truth != null) errors.push(Math.abs(ms - truth));
      });
    }
    errors.sort((a, b) => a - b);
    expect(errors[Math.floor(errors.length * 0.75)]).toBeLessThan(200);
  });

  it("太吵、听到的不到一半:不硬对", () => {
    for (const s of samples.noisy) expect(cuesOf(s)).toBeNull();
  });

  it("说的是别的话:不算", () => {
    expect(lineCues(["今晚的月色真好。", "我们回家吧。"], samples.h3)).toBeNull();
  });

  it("没听清的句子和只有省略号的句子按前后估", () => {
    const tokens = (text: string, from: number): Array<[string, number]> => Array.from(text, (c, i) => [c, from + i * 200]);
    const cues = lineCues(["「把灯拿过来。」", "「……」", "「你听见了吗?」"], { ms: 6000, tokens: [...tokens("把灯拿过来", 400), ...tokens("你听见了吗", 3400)] })!;
    expect(cues[0]).toBe(400);
    expect(cues[1]).toBeGreaterThan(1200);
    expect(cues[1]).toBeLessThan(3400);
    expect(cues[2]).toBe(3400);
  });

  it("英文台词也能对", () => {
    expect(lineCues(["Then name it.", "Naming takes proof."], { ms: 4000, tokens: [["▁then", 300], ["▁name", 600], ["▁it", 800], ["▁naming", 1900], ["▁takes", 2300], ["▁proof", 2600]] })).toEqual([300, 1900]);
  });
});

describe("写进发布包", () => {
  const bundle = (videoUrl: string | undefined, lines: string[]) =>
    ({ shots: { s: { id: "s", beats: [{ id: "b", videoUrl, dialogue: lines.map((text) => ({ speaker: "军官甲", text })) }] } } }) as unknown as PlayBundle;
  const at = (url: string) => (url === "/a.mp4" ? samples.h3 : url === "/en.mp4" ? { ms: 3000, tokens: [["▁name", 500], ["▁it", 700]] as Array<[string, number]> } : null);

  it("对得上的拍带 lineCues,对不上的、没视频的不带", () => {
    expect(withLineCues(bundle("/a.mp4", samples.h3.lines), at).shots.s!.beats[0]!.lineCues).toEqual([60, 2640, 3660]);
    expect(withLineCues(bundle("/b.mp4", samples.h3.lines), at).shots.s!.beats[0]).not.toHaveProperty("lineCues");
    expect(withLineCues(bundle(undefined, samples.h3.lines), at).shots.s!.beats[0]).not.toHaveProperty("lineCues");
  });

  it("换了语言:视频没换就沿用原文的时间,换了视频就用那个视频重新对", () => {
    const base = withLineCues(bundle("/a.mp4", samples.h3.lines), at);
    expect(withLineCues(bundle("/a.mp4", ["One.", "Two.", "Three."]), at, base).shots.s!.beats[0]!.lineCues).toEqual([60, 2640, 3660]);
    expect(withLineCues(bundle("/en.mp4", ["Name it."]), at, base).shots.s!.beats[0]!.lineCues).toEqual([500]);
  });
});
