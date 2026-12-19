import { describe, expect, it } from "vitest";
import { EntityCard, Shot, type ShotBoard } from "@actiwave/dsl";
import { joinShotDoc, type ShotDoc } from "./doc";
import { shotCanvas, type ShotCanvasContext } from "./project-shot";
import { beatModelOf, beatPortStates, type PortModel } from "./port-state";

const codex = [
  EntityCard.parse({ id: "aqing", type: "character", name: "阿青", visual: { prompt: "短发", anchor: { assetId: "a-portrait" } } }),
  EntityCard.parse({ id: "alley", type: "scene", name: "雾巷", visual: { prompt: "", slots: [{ slot: "establishing", asset: { assetId: "a-alley" } }] } }),
];

function doc(board: Partial<ShotBoard>): ShotDoc {
  return joinShotDoc(
    Shot.parse({
      id: "s1",
      beats: [
        { id: "b1", description: "@阿青 推门", shotSize: "近景" },
        { id: "b2", description: "灯亮", shotSize: "全景" },
      ],
    }),
    { nodes: [], beats: [], ...board },
  );
}

const ctx = (withVisual = true): ShotCanvasContext => ({
  shots: [{ id: "s1" }],
  storylines: [],
  codex: codex.map((c) => (withVisual ? { id: c.id, name: c.name, type: c.type, visual: c.visual } : { id: c.id, name: c.name, type: c.type })),
  variables: [],
});

describe("画布:画布板投到画面带和草稿", () => {
  it("接到拍上的图排在那一拍上方,喂给它的图跟着排;没接的是草稿,带着自己的位置", () => {
    const d = doc({
      nodes: [
        { id: "n1", kind: "imageAi", owner: { beatId: "b1", when: "start" }, refs: [{ node: "n3" }] },
        { id: "n2", kind: "image", asset: { assetId: "a2" } },
        { id: "n3", kind: "image", asset: { assetId: "a3" } },
        { id: "n4", kind: "image", asset: { assetId: "a4" }, at: { x: 10, y: -400 } },
        { id: "n5", kind: "imageAi", owner: { beatId: "b2", when: "end" } },
      ],
      beats: [
        { beatId: "b1", first: { node: "n1" }, refs: [{ entity: "alley" }] },
        { beatId: "b2", first: { node: "n2" }, last: { node: "n1" }, refs: [{ node: "n2" }] },
      ],
    });
    const c = shotCanvas(d, ctx());
    const node = (id: string) => c.nodes.find((n) => n.ref.kind === "image" && n.ref.id === id)!;
    expect(node("n1")).toMatchObject({ band: "image", anchor: { beat: "b1", rank: 0 }, label: "第 1 拍开始时" });
    expect(node("n3")).toMatchObject({ band: "image", anchor: { beat: "b1" } });
    expect(node("n3").order).toBeGreaterThan(node("n1").order);
    expect(node("n2")).toMatchObject({ band: "image", anchor: { beat: "b2", rank: 1000 } });
    expect(node("n4")).toMatchObject({ band: "draft", at: { x: 10, y: -400 } });
    expect(node("n5")).toMatchObject({ band: "draft", label: "第 2 拍结束时" });
    expect(node("n5").at).toBeUndefined();
    // 画面口上接着的设定图进引用层,标 wired
    expect(c.nodes.find((n) => n.ref.kind === "entity" && n.ref.id === "alley")).toMatchObject({ band: "reference", wired: true });
    const ids = c.edges.filter((e) => e.style === "manual").map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining([
      "image:n1/image->beat:b1/first",
      "entity:alley/portrait->beat:b1/refs",
      "image:n2/image->beat:b2/first",
      "image:n1/image->beat:b2/last",
      "image:n2/image->beat:b2/refs",
      "image:n3/image->image:n1/refs",
    ]));
    expect(c.edges.find((e) => e.id === "image:n2/image->beat:b2/refs")?.src).toEqual({ node: "n2" });
  });

  it("近景的拍:AI 图片节点自动接上 @ 到的人物定妆照(虚线);手动接了、移除过、没给外观的都不接", () => {
    const base = { nodes: [{ id: "n1", kind: "imageAi" as const, owner: { beatId: "b1", when: "start" as const } }], beats: [{ beatId: "b1", first: { node: "n1" } }] };
    const auto = shotCanvas(doc(base), ctx()).edges.filter((e) => e.style === "auto");
    expect(auto.map((e) => e.id)).toEqual(["entity:aqing/portrait->image:n1/refs"]);
    expect(shotCanvas(doc(base), ctx(false)).edges.some((e) => e.style === "auto")).toBe(false);
    const removed = doc({ ...base, nodes: [{ ...base.nodes[0]!, refsRemoved: ["aqing"] }] });
    expect(shotCanvas(removed, ctx()).edges.some((e) => e.style === "auto")).toBe(false);
    // 只有剧本(没有画布板)也画得出来
    const plain = shotCanvas(Shot.parse({ id: "s1", beats: [{ id: "b1" }] }), ctx());
    expect(plain.nodes.map((n) => n.band)).toEqual(["axis"]);
  });
});

const models: PortModel[] = [
  { key: "seedance", label: "Seedance 2.5", caps: { firstFrame: true, lastFrame: true, subjectRefs: 30, refsExcludeFrames: true } },
  { key: "h3", label: "H3", caps: { firstFrame: true, lastFrame: true, subjectRefs: 9, refsExcludeFrames: true } },
  { key: "hailuo", label: "海螺 2.3", caps: { firstFrame: true, lastFrame: false, subjectRefs: 0, refsExcludeFrames: false } },
  { key: "s2v", label: "S2V-01", caps: { firstFrame: false, lastFrame: false, subjectRefs: 1, refsExcludeFrames: false } },
];

describe("端口随模型能力亮灭", () => {
  it("模型不支持的口变灰并说明能用的模型;已经接着的线标琥珀色", () => {
    const d = doc({
      nodes: [{ id: "n1", kind: "image", asset: { assetId: "a1" } }, { id: "n2", kind: "image", asset: { assetId: "a2" } }],
      beats: [{ beatId: "b1", first: { node: "n1" }, last: { node: "n2" }, refs: [{ entity: "aqing" }], gen: { modelKey: "hailuo" } }],
    });
    const model = beatModelOf(d, "b1", models, "seedance")!;
    expect(model.key).toBe("hailuo");
    const v = beatPortStates(d, "b1", model, models);
    expect(v.first).toMatchObject({ enabled: true, used: 1, unusable: {} });
    expect(v.last).toMatchObject({ enabled: false, reason: "海螺 2.3 不支持尾帧，换 Seedance 2.5 可用" });
    expect(v.last.unusable).toEqual({ "node:n2": "这个模型用不上：海螺 2.3 不收尾帧" });
    expect(v.refs).toMatchObject({ enabled: false, limit: 0 });
    expect(v.refs.unusable["entity:aqing"]).toContain("不收参考图");
    expect(v.choose).toBeUndefined();
  });

  it("参考图超过上限的那几条标琥珀色;两边都接了的二选一:选了的那边亮,另一边变淡", () => {
    const refs = Array.from({ length: 3 }, (_, i) => ({ node: `r${i}` }));
    const d = doc({
      nodes: [{ id: "n1", kind: "image", asset: { assetId: "a1" } }, ...refs.map((r) => ({ id: r.node, kind: "image" as const, asset: { assetId: r.node } }))],
      beats: [{ beatId: "b1", first: { node: "n1" }, refs }],
    });
    const s2v = beatPortStates(d, "b1", models[3], models);
    expect(s2v.first.enabled).toBe(false);
    expect(s2v.first.reason).toBe("S2V-01 不支持首帧，换 Seedance 2.5 可用");
    expect(Object.keys(s2v.refs.unusable)).toEqual(["node:r1", "node:r2"]);
    const seed = beatPortStates(d, "b1", models[0], models);
    expect(seed.choose).toEqual({ current: undefined });
    expect(seed.refs.idle || seed.first.idle).toBe(false);
    const preferRefs = doc({ ...d.board, beats: [{ ...d.board.beats[0]!, prefer: "refs" }] });
    const v = beatPortStates(preferRefs, "b1", models[0], models);
    expect(v.choose).toEqual({ current: "refs" });
    expect([v.first.idle, v.last.idle, v.refs.idle]).toEqual([true, true, false]);
    // 模型还没读到:都亮着
    const none = beatPortStates(d, "b1", undefined);
    expect([none.first.enabled, none.last.enabled, none.refs.enabled]).toEqual([true, true, true]);
    expect(none.refs.unusable).toEqual({});
  });
});
