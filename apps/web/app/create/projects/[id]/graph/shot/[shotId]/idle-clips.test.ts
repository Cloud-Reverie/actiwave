import { describe, expect, it } from "vitest";
import type { Beat, ChoiceCard } from "@actiwave/dsl";
import { calmScore, dropIdleBeat, setClipRange, suggestIdleClips } from "./idle-clips";

const beat = (id: string, patch: Partial<Beat> = {}): Beat => ({
  id,
  durationMs: 6000,
  description: "",
  shotSize: "中景",
  cameraMove: "推",
  lighting: "",
  dialogue: [],
  sfx: "",
  ...patch,
});

describe("推荐待机片段（ADR-063 C8）", () => {
  it("锚定拍、镜头固定、没有对白的拍得分高；描述里有激烈动作的扣分", () => {
    expect(calmScore(beat("a", { cameraMove: "固定" }), "a")).toBe(6);
    expect(calmScore(beat("b", { dialogue: [{ id: "line_t1", speaker: "su", text: "嗯" }] }), "a")).toBe(0);
    expect(calmScore(beat("c", { description: "他拔刀冲上前" }), "a")).toBe(-1);
  });

  it("锚定拍取最后三秒，别的拍取中段；最多两段；没视频的拍不挑", () => {
    const beats = [beat("a", { cameraMove: "固定" }), beat("b"), beat("c", { cameraMove: "固定" })];
    const clips = suggestIdleClips(beats, "b", (id) => id !== "a");
    expect(clips).toEqual([
      { src: { beat: "b" }, from: 3, to: 6 },
      { src: { beat: "c" }, from: 1.5, to: 4.5 },
    ]);
  });

  it("拍太短就用整段；一个有视频的拍都没有时不推荐", () => {
    expect(suggestIdleClips([beat("a", { durationMs: 3000 })], "a", () => true)).toEqual([{ src: { beat: "a" } }]);
    expect(suggestIdleClips([beat("a")], "a", () => false)).toEqual([]);
  });

  it("得分都不高时仍给最好的一段", () => {
    const clips = suggestIdleClips([beat("x", { description: "追", dialogue: [{ id: "line_t2", speaker: "su", text: "站住" }] })], "a", () => true);
    expect(clips).toHaveLength(1);
  });
});

describe("删拍与区间", () => {
  const card: ChoiceCard = {
    id: "c",
    anchorBeat: "a",
    narration: "",
    options: [],
    idle: { clips: [{ src: { beat: "a" } }, { src: { beat: "b" }, from: 1, to: 3 }] },
  };

  it("删拍时清掉引用它的片段，一段不剩就去掉待机画面", () => {
    expect(dropIdleBeat(card, "b").idle).toEqual({ clips: [{ src: { beat: "a" } }] });
    expect(dropIdleBeat(dropIdleBeat(card, "b"), "a")).not.toHaveProperty("idle");
    expect(dropIdleBeat(card, "z")).toBe(card);
  });

  it("拖动两端：夹到视频时长内，至少隔一秒；回到 0 或末尾就不写", () => {
    const clip = { src: { beat: "a" } };
    expect(setClipRange(clip, "from", 2.04, 6)).toEqual({ src: { beat: "a" }, from: 2 });
    expect(setClipRange({ ...clip, from: 2 }, "to", 2.5, 6)).toEqual({ src: { beat: "a" }, from: 2, to: 3 });
    expect(setClipRange({ ...clip, from: 2, to: 3 }, "to", 9, 6)).toEqual({ src: { beat: "a" }, from: 2 });
    expect(setClipRange({ ...clip, from: 2 }, "from", -1, 6)).toEqual({ src: { beat: "a" } });
  });
});
