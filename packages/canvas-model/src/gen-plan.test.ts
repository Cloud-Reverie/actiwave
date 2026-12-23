import { describe, expect, it } from "vitest";
import { EntityCard, Shot, type BeatBoard, type BoardNode } from "@actiwave/dsl";
import { joinShotDoc, type ShotDoc } from "./doc";
import { beatVideoImagesOf, beatVideoImagesText, planBeatVideo, planNodeImage, type GenAnswers, type PlanVideoCaps } from "./gen-plan";
import { FRAME_END_MOMENT, beatVideoPromptOf, nodeImagePromptOf } from "./prompt";

const codex = [
  EntityCard.parse({ id: "aqing", type: "character", name: "阿青", visual: { prompt: "短发", anchor: { assetId: "a-portrait" } } }),
  EntityCard.parse({ id: "alley", type: "scene", name: "雾巷", visual: { prompt: "", slots: [{ slot: "night", asset: { assetId: "a-alley" } }] } }),
];

function doc(nodes: BoardNode[] = [], entry?: Omit<BeatBoard, "beatId">): ShotDoc {
  return joinShotDoc(
    Shot.parse({
      id: "s1",
      beats: [
        { id: "b1", description: "@阿青 推门进屋", shotSize: "近景" },
        { id: "b2", description: "灯亮", shotSize: "全景" },
      ],
    }),
    { nodes, beats: entry ? [{ beatId: "b1", ...entry }] : [] },
  );
}

const img = (id: string, assetId = `a-${id}`): BoardNode => ({ id, kind: "image", asset: { assetId } });

const SEEDANCE: PlanVideoCaps = { firstFrame: true, lastFrame: true, subjectRefs: 30, refsExcludeFrames: true, textOnly: true, maxPromptChars: 2000 };
const HAILUO: PlanVideoCaps = { firstFrame: true, lastFrame: false, subjectRefs: 0, refsExcludeFrames: false, textOnly: true, maxPromptChars: 2000 };
const S2V: PlanVideoCaps = { firstFrame: false, lastFrame: false, subjectRefs: 1, refsExcludeFrames: false, textOnly: false, maxPromptChars: 2000 };
const MOCK: PlanVideoCaps = { firstFrame: true, lastFrame: true, subjectRefs: 2, refsExcludeFrames: false, textOnly: false, maxPromptChars: 2000 };

const plan = (d: ShotDoc, caps: PlanVideoCaps, answers?: GenAnswers, extra: { prompt?: string; assetOk?: (id: string) => boolean } = {}) =>
  planBeatVideo({
    doc: d, beatId: "b1", caps, modelLabel: "测试模型", prompt: extra.prompt ?? "画面", answers,
    src: { codex, ...(extra.assetOk ? { assetOk: (r) => extra.assetOk!(r.assetId) } : {}) },
  });

describe("生成前的检查:拍的视频", () => {
  it("一张图都不带:能只用提示词的先确认一次,回答「直接生成」后受理;不能的直接说明", () => {
    const d = doc();
    expect(plan(d, SEEDANCE)).toMatchObject({ status: "confirm", questions: [{ kind: "noImage" }] });
    expect(plan(d, SEEDANCE, { noImage: "go" })).toEqual({ status: "ready", refs: [], notices: [] });
    expect(plan(d, MOCK)).toMatchObject({ status: "blocked", reason: expect.stringContaining("不能只用提示词") });
  });

  it("首帧口上是还没出图的 AI 图片节点:按首帧空着处理,带上这个节点(「先去出首帧」打开它)", () => {
    const d = doc([{ id: "n1", kind: "imageAi", owner: { beatId: "b1", when: "start" } }], { first: { node: "n1" } });
    expect(plan(d, SEEDANCE)).toMatchObject({ status: "confirm", questions: [{ kind: "noImage", nodeId: "n1" }] });
    expect(plan(d, MOCK)).toMatchObject({ status: "blocked", nodeId: "n1" });
  });

  it("首尾帧和参考图都接了:二选一的模型先问;记在拍上之后按选的那边带", () => {
    const nodes = [img("f"), img("l"), img("r1"), img("r2")];
    const wires = { first: { node: "f" }, last: { node: "l" }, refs: [{ node: "r1" }, { node: "r2" }, { entity: "aqing" }] };
    expect(plan(doc(nodes, wires), SEEDANCE)).toMatchObject({ status: "confirm", questions: [{ kind: "prefer" }] });
    expect(plan(doc(nodes, { ...wires, prefer: "frames" }), SEEDANCE)).toEqual({
      status: "ready", first: { assetId: "a-f" }, last: { assetId: "a-l" }, refs: [], notices: [],
    });
    expect(plan(doc(nodes, { ...wires, prefer: "refs" }), SEEDANCE)).toEqual({
      status: "ready", refs: [{ assetId: "a-r1" }, { assetId: "a-r2" }, { assetId: "a-portrait" }], notices: [],
    });
  });

  it("模型用不上的图先拦下:选「这次不带它」后照常受理,线还在画布上", () => {
    const d = doc([img("f"), img("l"), img("r1")], { first: { node: "f" }, last: { node: "l" }, refs: [{ node: "r1" }] });
    const asked = plan(d, HAILUO);
    expect(asked).toMatchObject({ status: "confirm", questions: [{ kind: "unusable", items: [{ port: "last" }, { port: "refs" }] }] });
    expect(plan(d, HAILUO, { unusable: "drop" })).toEqual({ status: "ready", first: { assetId: "a-f" }, refs: [], notices: [] });
  });

  it("参考图超过上限:问「只带前 N 张」", () => {
    const d = doc([img("r1"), img("r2"), img("r3")], { refs: [{ node: "r1" }, { node: "r2" }, { node: "r3" }] });
    const asked = plan(d, MOCK);
    expect(asked).toMatchObject({ status: "confirm", questions: [{ kind: "unusable", keep: 2, message: expect.stringContaining("只带前 2 张") }] });
    expect(plan(d, MOCK, { unusable: "drop" })).toMatchObject({ status: "ready", refs: [{ assetId: "a-r1" }, { assetId: "a-r2" }] });
  });

  it("不带用不上的图之后一张都没有了:能只用提示词的一起问,不能的直接说明要换模型", () => {
    const d = doc([img("f")], { first: { node: "f" } });
    expect(plan(d, S2V)).toMatchObject({ status: "blocked", reason: expect.stringContaining("换一个模型") });
    const textOnly = { ...S2V, textOnly: true };
    expect(plan(d, textOnly)).toMatchObject({ status: "confirm", questions: [{ kind: "unusable" }, { kind: "noImage" }] });
    expect(plan(d, textOnly, { unusable: "drop", noImage: "go" })).toEqual({ status: "ready", refs: [], notices: [] });
  });

  it("失效的引用按没接处理并提示;首帧没有图时尾帧也不带", () => {
    const d = doc([img("f", "gone"), img("l")], { first: { node: "f" }, last: { node: "l" }, refs: [{ entity: "alley", slot: "night" }] });
    const r = plan(d, SEEDANCE, undefined, { assetOk: (id) => id !== "gone" });
    expect(r).toMatchObject({ status: "ready", refs: [{ assetId: "a-alley", variant: "night" }] });
    expect(r.status === "ready" && r.notices).toEqual(["首帧:接的图片已经不可用，这次按没接处理", "尾帧:首帧没有图，尾帧这次不带"]);
  });

  it("提示词超过模型的字数上限:不可生成,提示压缩", () => {
    expect(plan(doc(), SEEDANCE, { noImage: "go" }, { prompt: "字".repeat(2001) }))
      .toMatchObject({ status: "blocked", reason: expect.stringContaining("最多 2000 字") });
  });
});

describe("生成前的检查:AI 图片节点出图", () => {
  const ctx = { codex };

  it("归属的拍是近景、@ 到的人物有定妆照:自动带上;出图模型不收参考图时不发送,也不问", () => {
    const d = doc([{ id: "n1", kind: "imageAi", owner: { beatId: "b1", when: "start" } }]);
    expect(planNodeImage({ doc: d, nodeId: "n1", caps: { subjectRefs: 1 }, modelLabel: "出图", prompt: "画面", src: ctx }))
      .toEqual({ status: "ready", ref: { image: { assetId: "a-portrait" }, auto: true }, notices: [] });
    expect(planNodeImage({ doc: d, nodeId: "n1", caps: { subjectRefs: 0 }, modelLabel: "出图", prompt: "画面", src: ctx }))
      .toEqual({ status: "ready", notices: [] });
  });

  it("手动接的参考图优先;模型不收参考图时先问", () => {
    const d = doc([{ id: "n1", kind: "imageAi", owner: { beatId: "b1", when: "start" }, refs: [{ entity: "alley", slot: "night" }] }]);
    expect(planNodeImage({ doc: d, nodeId: "n1", caps: { subjectRefs: 1 }, modelLabel: "出图", prompt: "画面", src: ctx }))
      .toMatchObject({ status: "ready", ref: { image: { assetId: "a-alley", variant: "night" }, auto: false } });
    expect(planNodeImage({ doc: d, nodeId: "n1", caps: { subjectRefs: 0 }, modelLabel: "出图", prompt: "画面", src: ctx }))
      .toMatchObject({ status: "confirm", questions: [{ kind: "unusable" }] });
    expect(planNodeImage({ doc: d, nodeId: "n1", caps: { subjectRefs: 0 }, modelLabel: "出图", prompt: "画面", src: ctx, answers: { unusable: "drop" } }))
      .toEqual({ status: "ready", notices: [] });
  });

  it("没有归属又没写提示词的节点不能出图", () => {
    const d = doc([{ id: "n1", kind: "imageAi" }]);
    expect(planNodeImage({ doc: d, nodeId: "n1", caps: { subjectRefs: 1 }, modelLabel: "出图", prompt: undefined, src: ctx }))
      .toMatchObject({ status: "blocked" });
  });
});

describe("写视频提示词时读的「会带哪些图」", () => {
  const text = (d: ShotDoc, caps: PlanVideoCaps) => beatVideoImagesText(beatVideoImagesOf(d, "b1", caps, codex));

  it("什么都没接:不带图", () => {
    expect(text(doc(), HAILUO)).toBe("不带图(模型只按这段提示词出画面)");
  });

  it("接了首帧:模型收首帧就算;尾帧要模型收尾帧才算", () => {
    const d = doc([img("n1"), img("n2")], { first: { node: "n1" }, last: { node: "n2" } });
    expect(text(d, HAILUO)).toBe("首帧图(视频从这张图开始)");
    expect(text(d, MOCK)).toBe("首帧图(视频从这张图开始)、尾帧图(视频收在这张图上)");
    expect(text(d, S2V)).toBe("不带图(模型只按这段提示词出画面)");
  });

  it("参考图按接的设定分类;直接接的图片只计张数;模型不收参考图就不算", () => {
    const d = doc([img("n1")], { refs: [{ entity: "aqing" }, { entity: "alley", slot: "night" }, { node: "n1" }] });
    expect(text(d, SEEDANCE)).toBe("角色参考图(阿青)、场景参考图(雾巷)、其它参考图 1 张");
    expect(text(d, S2V)).toBe("角色参考图(阿青)");
    expect(text(d, HAILUO)).toBe("不带图(模型只按这段提示词出画面)");
  });

  it("首尾帧和参考图只能用一边:选了哪边算哪边,还没选两边都算", () => {
    const entry = { first: { node: "n1" }, refs: [{ entity: "aqing" }] };
    expect(text(doc([img("n1")], { ...entry, prefer: "frames" }), SEEDANCE)).toBe("首帧图(视频从这张图开始)");
    expect(text(doc([img("n1")], { ...entry, prefer: "refs" }), SEEDANCE)).toBe("角色参考图(阿青)");
    expect(text(doc([img("n1")], entry), SEEDANCE)).toBe("首帧图(视频从这张图开始)、角色参考图(阿青)");
    expect(text(doc([img("n1")], entry), MOCK)).toBe("首帧图(视频从这张图开始)、角色参考图(阿青)");
  });
});

describe("提示词现拼", () => {
  const pctx = { stylePrompt: "水墨", entities: codex };

  it("拍:写过的用写过的,没写过的跟随剧本", () => {
    const d = doc();
    const follow = beatVideoPromptOf(d.beats[0]!, pctx);
    expect(follow.follows).toBe(true);
    expect(follow.text).toContain("阿青(");
    expect(follow.text).toContain("视觉风格:水墨");
    const written = beatVideoPromptOf({ ...d.beats[0]!, videoprompt: { src: "mine", text: "我写的", writtenAt: "2026-12-17T00:00:00.000Z" } }, pctx);
    expect(written).toEqual({ text: "我写的", follows: false, warnings: [] });
  });

  it("AI 图片节点:跟随归属的那一拍;画结束时的画面多一句画面时刻;没有归属的拼不出来", () => {
    const d = doc([
      { id: "n1", kind: "imageAi", owner: { beatId: "b1", when: "start" } },
      { id: "n2", kind: "imageAi", owner: { beatId: "b1", when: "end" } },
      { id: "n3", kind: "imageAi" },
      { id: "n4", kind: "imageAi", prompt: { src: "mine", text: "自己写的", writtenAt: "2026-12-17T00:00:00.000Z" } },
    ]);
    const node = (id: string) => d.board.nodes.find((n) => n.id === id)!;
    const start = nodeImagePromptOf(d, node("n1"), pctx)!;
    expect(start.follows).toBe(true);
    expect(start.text).toContain("镜头规格:近景。");
    expect(start.text).toContain("画面内容:阿青");
    // 定格画面不带运镜、秒数和声音,和拍的视频提示词不是同一段
    expect(start.text).not.toMatch(/运镜:|声音:|秒/);
    expect(start.text).not.toBe(beatVideoPromptOf(d.beats[0]!, pctx).text);
    expect(nodeImagePromptOf(d, node("n2"), pctx)!.text.startsWith(FRAME_END_MOMENT)).toBe(true);
    expect(nodeImagePromptOf(d, node("n3"), pctx)).toBeUndefined();
    expect(nodeImagePromptOf(d, node("n4"), pctx)).toEqual({ text: "自己写的", follows: false, warnings: [] });
  });
});
