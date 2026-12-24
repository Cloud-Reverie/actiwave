import { describe, expect, it } from "vitest";
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { BATCH_TOOLS } from "./batch-tools";
import { applyChange, invertChange, type WorkCopy } from "./changeset";
import { describeChanges } from "./describe";
import { directApplicable } from "./direct";
import { EDIT_TOOLS, runEdit, type EditState } from "./edit-tools";
import { mediaSettingsPending, resolveMediaTargets, stagedForMedia } from "./media";
import { shotGet } from "./read-tools";
import { ToolInputError } from "./tools";

const TOOLS = [...BATCH_TOOLS, ...EDIT_TOOLS];
const music = [{ id: "11111111-1111-4111-8111-111111111111", name: "雨夜.mp3" }, { id: "22222222-2222-4222-8222-222222222222", name: "片尾.m4a" }];
const base: WorkCopy = { project: DEMO_PROJECT, boards: {}, music };
const start = (work: WorkCopy = base): EditState => ({ base: work, work, staged: [] });
const run = (name: string, input: unknown, state: EditState = start()) => {
  const tool = TOOLS.find((t) => t.spec.name === name)!;
  return runEdit(tool, tool.spec.input.parse(input), state);
};
const beats = (w: WorkCopy) => w.project.shots.flatMap((s) => s.beats);
const total = beats(base).length;

describe("shots_set:一次设很多个分镜", () => {
  it("全片每拍改成 5 秒:每拍一项,已经是 5 秒的不算;卡片上写秒数;能整批撤销", () => {
    const r = run("shots_set", { shots: "all", set: { durationSec: 5 } });
    expect(beats(r.state.work).every((b) => b.durationMs === 5000)).toBe(true);
    expect(r.state.staged).toHaveLength(beats(base).filter((b) => b.durationMs !== 5000).length);
    const [view] = describeChanges(base, r.state.work, r.state.staged);
    expect(view).toMatchObject({ field: "时长", after: "5 秒" });
    expect(view!.before).toMatch(/^[\d.]+ 秒$/);
    expect(JSON.parse(r.output.text).note).toContain(`符合条件的 ${total} 拍`);
    expect(directApplicable(r.state.staged)).toBe(false);
    let w = r.state.work;
    for (const c of [...r.state.staged].reverse()) w = applyChange(w, invertChange(c)).work;
    expect(beats(w).map((b) => b.durationMs)).toEqual(beats(base).map((b) => b.durationMs));
  });

  it("挑拍:第一拍、第几拍、按现在的值筛", () => {
    const first = run("shots_set", { shots: "all", beats: "first", set: { transition: "black" } });
    expect(first.state.work.project.shots.every((s) => s.beats[0]!.transition === "black")).toBe(true);
    expect(first.state.work.project.shots.every((s) => s.beats.slice(1).every((b) => b.transition !== "black"))).toBe(true);
    expect(describeChanges(base, first.state.work, first.state.staged)[0]).toMatchObject({ field: "过渡", after: "黑场渐亮" });
    // 淡入淡出是缺省值:改回去就等于没改
    expect(run("shots_set", { shots: "all", beats: "first", set: { transition: "fade" } }, first.state).state.staged.length).toBeLessThan(first.state.staged.length);

    const size = beats(base)[0]!.shotSize;
    const to = size === "特写" ? "中景" : "特写";
    const only = run("shots_set", { shots: "all", only: { shotSize: [size] }, set: { shotSize: to } });
    expect(only.state.staged).toHaveLength(beats(base).filter((b) => b.shotSize === size).length);
    expect(beats(only.state.work).some((b) => b.shotSize === size)).toBe(false);
  });

  it("配乐按文件名认(可以不写扩展名),卡片和读分镜都写文件名;null 去掉", () => {
    const r = run("shots_set", { shots: "all", bgm: "雨夜" });
    expect(r.state.staged).toHaveLength(DEMO_PROJECT.shots.length);
    expect(r.state.work.project.shots[0]!.bgm).toMatchObject({ asset: { assetId: music[0]!.id } });
    expect(describeChanges(base, r.state.work, r.state.staged)[0]).toMatchObject({ field: "配乐", after: "雨夜.mp3" });
    expect(JSON.parse(shotGet({ shots: [DEMO_PROJECT.shots[0]!.id], detail: "full" }, r.state.work).text).shots[0].bgm).toBe("雨夜.mp3");
    const off = run("shots_set", { shots: "all", bgm: null }, start(r.state.work));
    expect(off.state.work.project.shots.every((s) => !s.bgm?.asset)).toBe(true);
    expect(() => run("shots_set", { shots: "all", bgm: "没有的歌" })).toThrow("雨夜.mp3");
    expect(() => run("shots_set", { shots: "all", bgm: "雨夜" }, start({ project: DEMO_PROJECT, boards: {} }))).toThrow(/还没有上传过音频/);
  });

  it("范围和要改的项没给对时说明怎么改", () => {
    expect(() => run("shots_set", { set: { durationSec: 5 } })).toThrow(ToolInputError);
    expect(() => run("shots_set", { shots: "all" })).toThrow(/至少一项/);
    expect(() => run("shots_set", { shots: "all", only: { longerThanSec: 59 }, set: { durationSec: 5 } })).toThrow(/没有符合条件的拍/);
    expect(() => run("shots_set", { shots: "all", beats: "first", bgm: null })).toThrow(/只设配乐/);
    expect(() => run("shots_set", { shots: "all", set: { durationSec: 90 } })).toThrow();
  });

  it("一次改很多处:结果里只列前 60 行,其余写明还有多少;大作品一次改两千处也不慢", () => {
    const one = DEMO_PROJECT.shots[0]!;
    const shots = Array.from({ length: 250 }, (_, i) => ({ ...one, id: `s_${i}`, title: `第 ${i} 镜`, choices: [], beats: Array.from({ length: 4 }, (_x, j) => ({ ...one.beats[0]!, id: `b_${i}_${j}`, durationMs: 3000, dialogue: [] })) }));
    const big: WorkCopy = { project: { ...DEMO_PROJECT, storylines: [], shots }, boards: {} };
    const t = Date.now();
    const r = run("shots_set", { shots: "all", set: { durationSec: 5, transition: "cut" } }, start(big));
    const took = Date.now() - t;
    const out = JSON.parse(r.output.text);
    expect(r.state.staged).toHaveLength(2000);
    expect(out.staged).toHaveLength(60);
    expect(out.stagedMore).toContain("1940");
    expect(took).toBeLessThan(5000);
  });
});

describe("shot_edit:一拍怎么拍、这一镜的配乐", () => {
  const s = DEMO_PROJECT.shots[0]!;
  it("set_beat 改时长、镜位、运镜、运镜补充、过渡;set_shot 改配乐", () => {
    const r = run("shot_edit", { shot: s.id, edits: [
      { action: "set_beat", beat: 1, durationSec: 7.5, shotSize: "特写", cameraMove: "环绕", cameraMoveNote: "慢慢绕到背后", transition: "cut" },
      { action: "set_shot", bgm: "片尾.m4a" },
    ] });
    expect(r.state.work.project.shots[0]!.beats[0]).toMatchObject({ durationMs: 7500, shotSize: "特写", cameraMove: "环绕", cameraMoveNote: "慢慢绕到背后", transition: "cut" });
    expect(r.state.work.project.shots[0]!.bgm?.asset?.assetId).toBe(music[1]!.id);
    expect(describeChanges(base, r.state.work, r.state.staged).find((v) => v.field === "时长")?.after).toBe("7.5 秒");
    expect(() => run("shot_edit", { shot: s.id, edits: [{ action: "set_beat", beat: 1 }] })).toThrow(/至少一项/);
  });

  it("时长刚改过、还没应用时不出生成视频的卡,首帧不受影响", () => {
    const { staged } = run("shots_set", { shots: [s.id], set: { durationSec: 6.5 } }).state;
    const targets = resolveMediaTargets(DEMO_PROJECT, { kind: "video", shots: [{ shot: s.id }] } as never);
    expect(mediaSettingsPending("video", targets, stagedForMedia(staged))).toMatch(/的时长这一轮刚改过/);
    expect(mediaSettingsPending("frame", targets, stagedForMedia(staged))).toBeUndefined();
  });
});
