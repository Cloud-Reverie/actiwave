import { describe, expect, it } from "vitest";
import { Shot } from "@actiwave/dsl";
import { joinShotDoc, parseShotDoc, type ShotDoc } from "./doc";
import { invertOp, replayOps, type ShotOp } from "./ops";
import { shotCanvas, type ShotCanvasContext } from "./project-shot";
import {
  addVideoDraftOps,
  beatVideoState,
  removeVideoNodeOps,
  replaceVideoOps,
  setBeatVideoOps,
  unwireVideoOps,
  videoNodeAsset,
  wireVideoOps,
  wiredVideoBeat,
  wiredVideoNodeId,
} from "./video";

function doc(video?: { assetId: string } | null): ShotDoc {
  return joinShotDoc(
    Shot.parse({
      id: "s1",
      beats: [
        { id: "b1", description: "推门", ...(video !== undefined ? { video } : {}) },
        { id: "b2", description: "灯亮" },
      ],
    }),
  );
}

function run(d: ShotDoc, ops: ShotOp[] | { refused: string }): ShotDoc {
  if (!Array.isArray(ops)) throw new Error(ops.refused);
  const r = replayOps(d, ops);
  for (const o of r.outcomes) expect(o).toEqual({ status: "applied" });
  return r.shot;
}
const undoAll = (d: ShotDoc, ops: ShotOp[]) => run(d, [...ops].reverse().map(invertOp));

const ctx: ShotCanvasContext = { shots: [{ id: "s1" }], storylines: [], codex: [], variables: [] };
let seq = 0;
const newId = () => `node_v${++seq}`;

describe("指定成片:状态和画布", () => {
  it("三种状态沿用 ADR-050", () => {
    expect(beatVideoState({ video: { assetId: "v1" } })).toEqual({ kind: "asset", asset: { assetId: "v1" } });
    expect(beatVideoState({})).toEqual({ kind: "generated" });
    expect(beatVideoState({ video: null })).toEqual({ kind: "none" });
  });

  it("拍上的视频画成接在指定成片口上的节点(id 由拍 id 推出,排在这一拍画面带最后);草稿视频单独画", () => {
    let d = doc({ assetId: "v1" });
    d = run(d, addVideoDraftOps(d, "node_d", { assetId: "v2" }, { x: 10, y: -300 }));
    const c = shotCanvas(d, ctx);
    const wired = c.nodes.find((n) => n.ref.kind === "video" && n.ref.id === wiredVideoNodeId("b1"));
    expect(wired).toMatchObject({ band: "image", anchor: { beat: "b1" }, label: "第 1 拍 · 指定成片" });
    expect(c.edges).toContainEqual(expect.objectContaining({ from: { node: { kind: "video", id: "@b1" }, port: "video" }, to: { node: { kind: "beat", id: "b1" }, port: "video" }, style: "manual" }));
    expect(c.nodes.find((n) => n.ref.id === "node_d")).toMatchObject({ ref: { kind: "video" }, band: "draft", at: { x: 10, y: -300 } });
    // 不放视频:没有节点
    expect(shotCanvas(doc(null), ctx).nodes.some((n) => n.ref.kind === "video")).toBe(false);
    expect(wiredVideoBeat("@b1")).toBe("b1");
    expect(wiredVideoBeat("node_d")).toBeUndefined();
    expect(videoNodeAsset(d, "@b1")).toEqual({ assetId: "v1" });
    expect(videoNodeAsset(d, "node_d")).toEqual({ assetId: "v2" });
  });

  it("画布板节点不能占推出来的 id", () => {
    const d = doc();
    const bad = parseShotDoc({ ...d, board: { nodes: [{ id: "@b1", kind: "video", asset: { assetId: "v1" } }], beats: [] } });
    expect(bad.success).toBe(false);
  });
});

describe("指定成片:接线、拔线、删除", () => {
  it("草稿接到口上:写 Beat.video、删掉草稿;口上原来那段换下来变成草稿留在原处;撤销一次退回", () => {
    let d = doc({ assetId: "old" });
    d = run(d, addVideoDraftOps(d, "node_d", { assetId: "new" }, { x: 0, y: 0 }));
    const before = d;
    const ops = wireVideoOps(d, "b1", "node_d", { newNodeId: () => "node_back", replacedAt: { x: 40.4, y: -200 } }) as ShotOp[];
    d = run(d, ops);
    expect(d.beats[0]!.video).toEqual({ assetId: "new" });
    expect(d.board.nodes).toEqual([{ id: "node_back", kind: "video", asset: { assetId: "old" }, at: { x: 40, y: -200 } }]);
    expect(undoAll(d, ops)).toEqual(before);
  });

  it("口上的视频接到另一拍:两拍都指定它;接回自己不变;口上没有视频时不留草稿", () => {
    let d = doc({ assetId: "v1" });
    const ops = wireVideoOps(d, "b2", "@b1", { newNodeId: newId }) as ShotOp[];
    d = run(d, ops);
    expect(d.beats.map((b) => b.video)).toEqual([{ assetId: "v1" }, { assetId: "v1" }]);
    expect(d.board.nodes).toEqual([]);
    expect(wireVideoOps(d, "b1", "@b1", { newNodeId: newId })).toEqual([]);
    expect(wireVideoOps(d, "bx", "@b1", { newNodeId: newId })).toEqual({ refused: "这一拍已经不在了" });
    expect(wireVideoOps(d, "b1", "node_gone", { newNodeId: newId })).toEqual({ refused: "这个视频节点已经不在了" });
  });

  it("拔下:回到用生成的视频,原处留草稿;删口上的节点不留草稿;删草稿就是删节点", () => {
    let d = doc({ assetId: "v1" });
    const un = unwireVideoOps(d, "b1", { newNodeId: () => "node_u", at: { x: 5, y: 6 } });
    const after = run(d, un);
    expect(after.beats[0]!.video).toBeUndefined();
    expect(after.board.nodes).toEqual([{ id: "node_u", kind: "video", asset: { assetId: "v1" }, at: { x: 5, y: 6 } }]);
    expect(undoAll(after, un)).toEqual(d);
    expect(unwireVideoOps(doc(null), "b1", { newNodeId: newId })).toEqual([]);

    const del = removeVideoNodeOps(d, "@b1");
    d = run(d, del);
    expect(d.beats[0]!.video).toBeUndefined();
    expect(d.board.nodes).toEqual([]);
    const withDraft = run(d, addVideoDraftOps(d, "node_x", { assetId: "v9" }));
    expect(run(withDraft, removeVideoNodeOps(withDraft, "node_x")).board.nodes).toEqual([]);
  });

  it("弹层的四个操作和替换文件", () => {
    let d = doc();
    d = run(d, setBeatVideoOps(d, "b1", { assetId: "up" }));
    expect(d.beats[0]!.video).toEqual({ assetId: "up" });
    d = run(d, setBeatVideoOps(d, "b1", null));
    expect(d.beats[0]!.video).toBeNull();
    expect(shotCanvas(d, ctx).nodes.some((n) => n.ref.kind === "video")).toBe(false);
    d = run(d, setBeatVideoOps(d, "b1", undefined));
    expect("video" in d.beats[0]!).toBe(false);
    expect(setBeatVideoOps(d, "b1", undefined)).toEqual([]);
    expect(setBeatVideoOps(d, "bx", null)).toEqual([]);

    d = run(d, setBeatVideoOps(d, "b1", { assetId: "a" }));
    d = run(d, replaceVideoOps(d, "@b1", { assetId: "b" }));
    expect(d.beats[0]!.video).toEqual({ assetId: "b" });
    d = run(d, addVideoDraftOps(d, "node_y", { assetId: "c" }));
    d = run(d, replaceVideoOps(d, "node_y", { assetId: "e" }));
    expect(d.board.nodes[0]).toMatchObject({ id: "node_y", asset: { assetId: "e" } });
    expect(replaceVideoOps(d, "@b2", { assetId: "z" })).toEqual([]);
  });
});
