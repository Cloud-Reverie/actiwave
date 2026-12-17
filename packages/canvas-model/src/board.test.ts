import { describe, expect, it } from "vitest";
import { Beat, EntityCard, Shot, type BoardNode } from "@actiwave/dsl";
import { joinShotDoc, parseShotDoc, splitShotDoc, type ShotDoc } from "./doc";
import { applyOp, invertOp, replayOps, type ShotOp } from "./ops";
import { addNodeOps, connectImageOps, disconnectImageOps, duplicateBeatOps, removeBeatOps, removeNodeOps } from "./board-ops";
import { autoRefOf, pinAutoRefOps, removeAutoRefOps } from "./board-auto";
import { shotIssues } from "./validate";
import { shotAssetUses } from "./assets";
import { jsonEqual } from "./json";

function doc(): ShotDoc {
  return joinShotDoc(
    Shot.parse({
      id: "s1",
      beats: [
        { id: "b1", description: "@阿青 推门", shotSize: "近景" },
        { id: "b2", description: "灯亮", shotSize: "全景" },
      ],
      choices: [{ id: "c1", anchorBeat: "b2", narration: "怎么办", options: [{ id: "o1", label: "留下" }, { id: "o2", label: "离开" }],
        idle: { clips: [{ src: { beat: "b1" } }, { src: { beat: "b2" } }] } }],
    }),
  );
}

const codex = [
  EntityCard.parse({ id: "aqing", type: "character", name: "阿青", visual: { prompt: "短发", anchor: { assetId: "a-portrait" } } }),
  EntityCard.parse({ id: "alley", type: "scene", name: "雾巷", visual: { prompt: "", slots: [{ slot: "establishing", asset: { assetId: "a-alley" } }] } }),
];

const aiNode = (id: string, owner?: string): BoardNode => ({ id, kind: "imageAi", ...(owner ? { owner: { beatId: owner, when: "start" as const } } : {}) });

/** 一串操作依次应用,全部要成功 */
function run(d: ShotDoc, ops: ShotOp[] | { refused: string }): ShotDoc {
  if (!Array.isArray(ops)) throw new Error(ops.refused);
  const r = replayOps(d, ops);
  for (const o of r.outcomes) expect(o).toEqual({ status: "applied" });
  return r.shot;
}

/** 撤销一串:逆操作倒着发 */
const undoAll = (d: ShotDoc, ops: ShotOp[]) => run(d, [...ops].reverse().map(invertOp));

describe("画布板:存取", () => {
  it("合起来、拆开;没有画布板按空的算;画布板引用剧本里没有的拍读不过", () => {
    const d = doc();
    expect(d.board).toEqual({ nodes: [], beats: [] });
    const { shot, board } = splitShotDoc(d);
    expect("board" in shot).toBe(false);
    expect(board).toEqual({ nodes: [], beats: [] });
    const bad = parseShotDoc({ ...d, board: { nodes: [], beats: [{ beatId: "bx", prefer: "refs" }] } });
    expect(bad.success).toBe(false);
  });
});

describe("画布板:接线断线", () => {
  it("接首帧会建出这一拍的条目;断完所有字段条目去掉", () => {
    let d = doc();
    const add = addNodeOps(d, { id: "n1", kind: "image", asset: { assetId: "a1" } }, { beat: "b1", port: "first" });
    d = run(d, add as ShotOp[]);
    expect(d.board.beats).toEqual([{ beatId: "b1", first: { node: "n1" } }]);
    d = run(d, disconnectImageOps(d, { beat: "b1", port: "first" }));
    expect(d.board.beats).toEqual([]);
    expect(d.board.nodes).toHaveLength(1);
  });

  it("尾帧要先有首帧;断首帧时尾帧一起断;参考图不重复", () => {
    let d = doc();
    d = run(d, addNodeOps(d, { id: "n1", kind: "image", asset: { assetId: "a1" } }) as ShotOp[]);
    expect(connectImageOps(d, { beat: "b1", port: "last" }, { node: "n1" })).toEqual({ refused: "尾帧要先有首帧" });
    d = run(d, connectImageOps(d, { beat: "b1", port: "first" }, { entity: "alley", slot: "establishing" }) as ShotOp[]);
    d = run(d, connectImageOps(d, { beat: "b1", port: "last" }, { node: "n1" }) as ShotOp[]);
    d = run(d, connectImageOps(d, { beat: "b1", port: "refs" }, { entity: "aqing" }) as ShotOp[]);
    expect(connectImageOps(d, { beat: "b1", port: "refs" }, { entity: "aqing" })).toEqual([]);
    d = run(d, disconnectImageOps(d, { beat: "b1", port: "first" }));
    expect(d.board.beats).toEqual([{ beatId: "b1", refs: [{ entity: "aqing" }] }]);
  });

  it("直接发「只设尾帧」或「删掉还被接着的节点」的操作会被拒绝", () => {
    let d = doc();
    const lone: ShotOp = { op: "set", target: { kind: "beatBoard", beat: "b1" }, field: "last", value: { entity: "aqing" } };
    expect(applyOp(d, lone).outcome.status).toBe("rejected");
    d = run(d, addNodeOps(d, { id: "n1", kind: "image", asset: { assetId: "a1" } }, { beat: "b1", port: "first" }) as ShotOp[]);
    const del: ShotOp = { op: "delete", list: { kind: "nodes" }, id: "n1", old: d.board.nodes[0]!, after: null };
    expect(applyOp(d, del).outcome).toMatchObject({ status: "rejected", rule: "shape" });
    d = run(d, removeNodeOps(d, "n1"));
    expect(d.board).toEqual({ nodes: [], beats: [] });
  });

  it("AI 图片节点的参考口容量 1:再接一张就换掉;不能参考自己", () => {
    let d = doc();
    d = run(d, addNodeOps(d, aiNode("n1", "b1")) as ShotOp[]);
    expect(connectImageOps(d, { node: "n1", port: "refs" }, { node: "n1" })).toEqual({ refused: "不能参考自己" });
    d = run(d, connectImageOps(d, { node: "n1", port: "refs" }, { entity: "aqing" }) as ShotOp[]);
    d = run(d, connectImageOps(d, { node: "n1", port: "refs" }, { entity: "alley" }) as ShotOp[]);
    expect(d.board.nodes[0]).toMatchObject({ refs: [{ entity: "alley" }] });
  });

  it("草稿节点的位置后写赢,不算冲突", () => {
    let d = doc();
    d = run(d, addNodeOps(d, { id: "n1", kind: "image", asset: { assetId: "a1" }, at: { x: 1, y: 1 } }) as ShotOp[]);
    const stale: ShotOp = { op: "set", target: { kind: "node", node: "n1" }, field: "at", old: { x: 0, y: 0 }, value: { x: 5, y: 5 } };
    const r = applyOp(d, stale);
    expect(r.outcome).toEqual({ status: "applied" });
    expect(r.shot.board.nodes[0]).toMatchObject({ at: { x: 5, y: 5 } });
  });
});

describe("画布板:删一拍、复制一拍", () => {
  it("单独删一拍被拒绝(画布板还接着);组合操作清掉连线、末帧线、待机片段,AI 图变草稿并固定提示词;撤销回到原样", () => {
    let d = doc();
    d = run(d, addNodeOps(d, aiNode("n1", "b1"), { beat: "b1", port: "first" }) as ShotOp[]);
    d = run(d, [{ op: "set", target: { kind: "beatBoard", beat: "b2" }, field: "first", value: { beatEnd: "b1" } }]);
    const lone: ShotOp = { op: "delete", list: { kind: "beats" }, id: "b1", old: d.beats[0]!, after: null };
    expect(applyOp(d, lone).outcome.status).toBe("rejected");
    const ops = removeBeatOps(d, "b1", { followText: () => "雾夜,阿青推门", now: "2026-12-17T00:00:00Z" });
    const after = run(d, ops);
    expect(after.beats.map((b) => b.id)).toEqual(["b2"]);
    expect(after.board.beats).toEqual([]);
    expect(after.board.nodes[0]).toEqual({ id: "n1", kind: "imageAi", prompt: { src: "mine", text: "雾夜,阿青推门", writtenAt: "2026-12-17T00:00:00Z" } });
    expect(after.choices[0]!.idle).toEqual({ clips: [{ src: { beat: "b2" } }] });
    expect(jsonEqual(undoAll(after, ops), d)).toBe(true);
  });

  it("复制一拍:归属于它的 AI 图一起复制并改归属,条目照抄并改指向复制出来的节点", () => {
    let d = doc();
    d = run(d, addNodeOps(d, { ...aiNode("n1", "b1"), picked: { assetId: "p1" } } as BoardNode, { beat: "b1", port: "first" }) as ShotOp[]);
    d = run(d, connectImageOps(d, { beat: "b1", port: "refs" }, { entity: "aqing" }) as ShotOp[]);
    const copy = Beat.parse({ ...d.beats[0]!, id: "b1c" });
    let n = 0;
    const after = run(d, duplicateBeatOps(d, "b1", copy, () => `n${++n + 1}`));
    expect(after.beats.map((b) => b.id)).toEqual(["b1", "b1c", "b2"]);
    expect(after.board.nodes.find((x) => x.id === "n2")).toMatchObject({ kind: "imageAi", owner: { beatId: "b1c", when: "start" }, picked: { assetId: "p1" } });
    expect(after.board.beats.find((b) => b.beatId === "b1c")).toEqual({ beatId: "b1c", first: { node: "n2" }, refs: [{ entity: "aqing" }] });
  });
});

describe("自动人物参考", () => {
  it("近景类景别、@ 到有定妆照的人物时自动接;全景不接;手动接了让位;移除后不再接;固定成手动", () => {
    let d = doc();
    d = run(d, addNodeOps(d, aiNode("n1", "b1")) as ShotOp[]);
    d = run(d, addNodeOps(d, aiNode("n2", "b2")) as ShotOp[]);
    const node = (id: string) => d.board.nodes.find((x) => x.id === id)!;
    expect(autoRefOf(d, node("n1"), codex)).toEqual({ entity: "aqing" });
    expect(autoRefOf(d, node("n2"), codex)).toBeUndefined();
    const pinned = run(d, pinAutoRefOps(d, "n1", codex));
    expect(pinned.board.nodes[0]).toMatchObject({ refs: [{ entity: "aqing" }] });
    expect(autoRefOf(pinned, pinned.board.nodes[0]!, codex)).toBeUndefined();
    d = run(d, removeAutoRefOps(d, "n1", codex));
    expect(node("n1")).toMatchObject({ refsRemoved: ["aqing"] });
    expect(autoRefOf(d, node("n1"), codex)).toBeUndefined();
  });
});

describe("问题清单与素材", () => {
  it("接着的设定被删、设定没有图、文件不可用,都进问题清单;画布板的图要查归属", () => {
    let d = doc();
    d = run(d, addNodeOps(d, { id: "n1", kind: "image", asset: { assetId: "gone" } }) as ShotOp[]);
    d = run(d, connectImageOps(d, { beat: "b1", port: "first" }, { entity: "ghost" }) as ShotOp[]);
    d = run(d, connectImageOps(d, { beat: "b1", port: "refs" }, { entity: "alley", slot: "night" }) as ShotOp[]);
    const issues = shotIssues(d, { codex, variables: [], shotIds: new Set(["s1"]), assetOk: (id) => id !== "gone" });
    const board = issues.filter((i) => ["first", "refs", "asset"].includes(i.field ?? ""));
    expect(board.map((i) => [i.node.kind, i.field])).toEqual([["beat", "first"], ["beat", "refs"], ["image", "asset"]]);
    expect(shotAssetUses(d).filter((u) => u.use === "image").map((u) => u.assetId)).toEqual(["gone"]);
  });
});

describe("画布板对齐剧本", () => {
  it("剧本里没有的拍:条目去掉、末帧线断开、归属清空", async () => {
    const { fitBoardToShot } = await import("./doc");
    const board = {
      nodes: [{ id: "n1", kind: "imageAi" as const, owner: { beatId: "gone", when: "start" as const }, refs: [{ beatEnd: "gone" }] }],
      beats: [{ beatId: "gone", prefer: "refs" as const }, { beatId: "b1", first: { beatEnd: "gone" }, last: { entity: "aqing" } }, { beatId: "b2", refs: [{ entity: "aqing" }] }],
    };
    const fitted = fitBoardToShot(board, doc());
    expect(fitted).toEqual({ nodes: [{ id: "n1", kind: "imageAi" }], beats: [{ beatId: "b2", refs: [{ entity: "aqing" }] }] });
    expect(parseShotDoc({ ...doc(), board: fitted }).success).toBe(true);
  });
});
